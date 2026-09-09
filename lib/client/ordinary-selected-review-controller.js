'use strict';

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const controllerError = code => Object.assign(new Error(code), { code });
const BATCH_ID = /^ordinary-selected-review-batch:[a-f0-9]{64}$/;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;

function jobIdFromAnalysisLink(value) {
  if (typeof value !== 'string' || !value.trim() || JOB_ID.test(value.trim())) {
    throw controllerError('CORRECTION_SOURCE_LINK_INVALID');
  }
  let parsed;
  try { parsed = new URL(value.trim(), 'https://saved-analysis.local'); }
  catch { throw controllerError('CORRECTION_SOURCE_LINK_INVALID'); }
  const jobId = parsed.searchParams.get('job_id');
  if (!JOB_ID.test(jobId || '')) throw controllerError('CORRECTION_SOURCE_LINK_INVALID');
  return jobId;
}

function projectPendingDraft(operation) {
  if (operation?.status !== 'PENDING' || typeof operation.request_json !== 'string') return null;
  let request;
  try { request = JSON.parse(operation.request_json); } catch { return null; }
  if (!['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(request?.decision)
    || typeof request.reason !== 'string'
    || (request.decision === 'EDIT'
      ? !request.edited_value || typeof request.edited_value !== 'object' || Array.isArray(request.edited_value)
      : Object.hasOwn(request, 'edited_value'))) return null;
  return { decision: request.decision, reason: request.reason,
    edited_value: request.decision === 'EDIT' ? clone(request.edited_value) : null };
}

function createOrdinarySelectedReviewController({ job_id: jobId, scopeView, client, eventTarget,
  onChange = () => {}, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout }) {
  let scope = clone(scopeView);
  const diagnostics = new Map((scope.diagnostics?.items || []).map(item => [item.candidate_id, item]));
  const proposals = new Map((scope.proposals || []).map(item => [item.candidate_id, item]));
  let record = null;
  let createRecord = null;
  let state = 'LOADING';
  let mode = 'CALIBRATION';
  let message = null;
  let busy = false;
  let authoredWorkBlocked = false;
  let disposed = false;
  const selected = new Set();
  const overrides = new Map();
  const draftRevisions = new Map();
  const draftQueues = new Map();
  const saving = new Set();
  const terminalEditors = new Set();
  let localRevision = 0;
  let unsubscribeCreate = null;
  let unsubscribeBatch = null;
  let subscribedBatchId = null;
  let invalidationGeneration = 0;
  let discovered = { analysis_snapshot_id: null, total_group_count: 0, groups: [], next_cursor: null };
  let publication = { state: 'UNAVAILABLE', summary: null, acknowledgement: null,
    message: 'Publication summary is unavailable.' };
  let freshBatchAuthority = null;
  let negative = null;
  let negativePoll = null;
  let negativeReading = false;
  let negativeGeneration = 0;
  let correctionReuse = { state: 'IDLE', sourceLink: '', sourceJobId: null,
    sourceAnalysisSnapshotId: null, groups: [], sourceGroup: null, corrections: [],
    operation: null, result: null, message: null };

  const itemKey = (batchId, candidateId) => `${batchId}\u0000${candidateId}`;
  const displayedItemKey = candidateId => itemKey(record.selected_review_batch_id, candidateId);
  const activeBatchId = value => value?.status === 'ACKNOWLEDGED'
    ? value.selected_review_batch_id : null;
  function groupRequest(entry) {
    try {
      const request = JSON.parse(entry?.request_json);
      if (!['CALIBRATION', 'EXCEPTION'].includes(request.mode)
        || !Array.isArray(request.selected_candidate_ids)) return null;
      return request;
    } catch { return null; }
  }
  function reviewGroups(value = createRecord) {
    const indexed = new Map();
    const entries = [...(value?.history || []).filter(entry => entry.status === 'ACKNOWLEDGED'),
      ...(value?.status === 'ACKNOWLEDGED' ? [value] : [])];
    for (const entry of entries) {
      if (!BATCH_ID.test(entry.selected_review_batch_id || '')) continue;
      const request = groupRequest(entry);
      const displayed = record?.selected_review_batch_id === entry.selected_review_batch_id
        ? record.server_view : null;
      const group = { selected_review_batch_id: entry.selected_review_batch_id,
        mode: request?.mode || displayed?.mode || 'CALIBRATION',
        selectedCandidateCount: request?.selected_candidate_ids.length || displayed?.items.length || 0,
        isCurrent: activeBatchId(value) === entry.selected_review_batch_id,
        isDisplayed: record?.selected_review_batch_id === entry.selected_review_batch_id };
      indexed.delete(group.selected_review_batch_id);
      indexed.set(group.selected_review_batch_id, group);
    }
    return [...indexed.values()].reverse();
  }
  const hasReviewGroup = (value, batchId) => reviewGroups(value)
    .some(group => group.selected_review_batch_id === batchId);

  function assertCurrent(generation) {
    if (disposed || generation !== invalidationGeneration) throw controllerError('REVIEW_EXTERNALLY_CHANGED');
  }

  function batchExternalChange() {
    if (disposed) return;
    invalidationGeneration++;
    const canRefresh = record || createRecord?.status === 'ACKNOWLEDGED';
    state = canRefresh ? 'REFRESH_REQUIRED' : 'UNAVAILABLE';
    message = canRefresh ? 'Another tab changed this review. Refresh before submitting. Your text is retained.'
      : 'Another tab changed the saved selection. Reload to open it. No new request was submitted.';
    emit();
  }

  async function createExternalChange() {
    if (disposed) return;
    const wasInFlight = busy || saving.size > 0 || draftQueues.size > 0;
    const generation = ++invalidationGeneration;
    try {
      const latest = await client.readCreate({ job_id: jobId });
      if (disposed || generation !== invalidationGeneration) return;
      createRecord = latest;
      if (record && hasReviewGroup(latest, record.selected_review_batch_id) && !wasInFlight) {
        message = 'The review group list changed. This open group remains selected.';
      } else if (!record && !wasInFlight && !activeBatchId(latest)) {
        state = 'UNSAVED'; message = 'The review group list changed.';
      } else {
        state = record || activeBatchId(latest) ? 'REFRESH_REQUIRED' : 'UNAVAILABLE';
        message = 'Another tab changed the saved selection. Refresh before continuing.';
      }
    } catch {
      if (disposed || generation !== invalidationGeneration) return;
      state = 'REFRESH_REQUIRED';
      message = 'The review group list could not be refreshed.';
    }
    emit();
  }

  function getState() {
    const draftsByCandidateId = {};
    for (const candidate of record?.candidates || []) {
      const key = displayedItemKey(candidate.candidate_id);
      const local = overrides.get(key);
      const operation = candidate.operation;
      draftsByCandidateId[candidate.candidate_id] = { ...clone(local?.draft || candidate.draft
        || { decision: null, reason: '', edited_value: null }),
        draft_revision: candidate.draft_revision,
        dirty: Boolean(local?.unsaved || (operation
          ? candidate.draft_revision !== operation.captured_draft_revision
          : candidate.draft_revision > 0)),
        conflict: Boolean(local?.conflict || operation?.status === 'REBASE_REQUIRED'),
        pending: operation?.status === 'PENDING', saving: saving.has(key),
        editingTerminal: terminalEditors.has(key),
        acknowledgement: clone(operation?.acknowledgement || null),
        pendingDraft: projectPendingDraft(operation) };
    }
    const groups = reviewGroups();
    const currentBatchId = activeBatchId(createRecord);
    const displayedBatchId = record?.selected_review_batch_id || null;
    const draftRows = Object.values(draftsByCandidateId);
    const dirtyCandidates = (record?.candidates || []).filter(candidate =>
      draftsByCandidateId[candidate.candidate_id]?.dirty);
    const canRetainTerminalDrafts = state === 'SAVED' && !busy && saving.size === 0
      && draftQueues.size === 0 && displayedBatchId === currentBatchId && dirtyCandidates.length > 0
      && !authoredWorkBlocked
      && !['PENDING', 'SAVING'].includes(correctionReuse.state)
      && draftRows.every(draft => !draft.pending && !draft.conflict && !draft.saving)
      && dirtyCandidates.every(candidate => {
        const key = displayedItemKey(candidate.candidate_id);
        const item = record.server_view.items.find(row => row.candidate_id === candidate.candidate_id);
        return candidate.operation?.status === 'ACKNOWLEDGED' && !overrides.get(key)?.unsaved
          && ['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item?.current_review_state);
      });
    const negativeOnly = !record && negative?.status === 'HUMAN_CONFIRMATION_REQUIRED';
    const publicationBlocked = (negativeOnly ? state !== 'UNSAVED' || selected.size > 0
      || createRecord?.status === 'PENDING' || createRecord?.status === 'REBASE_REQUIRED'
      : state !== 'SAVED') || busy || saving.size > 0 || draftQueues.size > 0
      || draftRows.some(draft => draft.dirty || draft.pending || draft.conflict
        || draft.saving || draft.editingTerminal)
      || ['PENDING', 'SAVING'].includes(correctionReuse.state) || authoredWorkBlocked;
    return { state, mode, selectedCandidateIds: [...selected], batch: clone(record?.server_view || null),
      ...(negative === null ? {} : { negativeDisclosure: { ...clone(negative),
        ...(['PUBLISHED', 'CURRENT'].includes(publication.state)
          && publication.summary?.negative_disclosure?.ordinary_negative_disclosure_inventory_id
            === negative.negative_disclosure?.ordinary_negative_disclosure_inventory_id
          ? { status: 'PUBLISHED' } : {}) } }),
      draftsByCandidateId, busy, message, createPending: createRecord?.status === 'PENDING',
      createConflict: createRecord?.status === 'REBASE_REQUIRED', reviewGroups: clone(groups),
      discoveredReviewGroups: clone(discovered.groups), discoveredReviewGroupCount: discovered.total_group_count,
      discoveredReviewGroupsNextCursor: discovered.next_cursor,
      activeSelectedReviewBatchId: currentBatchId, displayedSelectedReviewBatchId: displayedBatchId,
      canRetainTerminalDrafts, reviewGroupNavigationBlocked: busy || saving.size > 0
        || draftQueues.size > 0 || authoredWorkBlocked,
      correctionReuse: clone(correctionReuse),
      correctionReuseTransitionBlocked: ['PENDING', 'SAVING'].includes(correctionReuse.state),
      publication: { ...clone(publication), canPublish:
        publication.state === 'READY' && !publicationBlocked } };
  }
  function emit() { if (!disposed) onChange(getState()); }
  function publicationScope(target = record?.selected_review_batch_id
    || negative?.negative_disclosure_job_id) {
    return { job_id: jobId, [/^ordinary-negative-disclosure-job:/.test(target || '')
      ? 'negative_disclosure_job_id' : 'selected_review_batch_id']: target };
  }
  async function refreshNegativeDisclosure() {
    if (disposed || negativeReading || typeof client.loadNegativeDisclosureStatus !== 'function') return;
    const generation = ++negativeGeneration;
    negativeReading = true;
    clearTimeoutImpl(negativePoll); negativePoll = null;
    try {
      const opened = await client.loadNegativeDisclosureStatus({ job_id: jobId });
      if (disposed || generation !== negativeGeneration) return;
      if (opened.analysis_snapshot_id !== null && opened.analysis_snapshot_id !== scope.analysis_snapshot_id) {
        throw controllerError('NEGATIVE_SCOPE_MISMATCH');
      }
      const metadata = opened.result;
      if (metadata === null) { negative = null; return; }
      const sameResult = negative?.negative_disclosure_job_id === metadata.negative_disclosure_job_id
        && negative?.version === metadata.version && negative?.resultLoaded;
      if (!sameResult) negative = { ...clone(metadata), busy: false, resultLoaded: false,
        source: null, message: null };
      if (metadata.status === 'READY' && !sameResult) {
        const result = await client.loadNegativeDisclosureResult({ job_id: jobId,
          negative_disclosure_job_id: metadata.negative_disclosure_job_id });
        if (disposed || generation !== negativeGeneration) return;
        if (result.analysis_snapshot_id !== scope.analysis_snapshot_id) throw controllerError('NEGATIVE_SCOPE_MISMATCH');
        negative = { ...negative, ...clone(result.result), resultLoaded: true };
      }
      if (negative.status === 'HUMAN_CONFIRMATION_REQUIRED') await loadPublication();
      if (['QUEUED', 'RUNNING', 'PAUSED'].includes(metadata.status)) {
        negativePoll = setTimeoutImpl(() => { void refreshNegativeDisclosure(); }, 3000);
        negativePoll?.unref?.();
      }
    } catch {
      if (!disposed && generation === negativeGeneration && negative !== null) {
        negative = { ...negative, status: 'UNAVAILABLE', busy: false,
          message: 'The examination could not be verified. No finding has been published.' };
      }
    } finally { negativeReading = false; emit(); }
  }
  async function startNegativeDisclosure() {
    const retrying = negative?.status === 'FAILED';
    if (disposed || busy || !['NOT_RUN', 'FAILED'].includes(negative?.status)
      || (!retrying && typeof client.prepareNegativeDisclosure !== 'function')
      || (retrying && typeof client.retryNegativeDisclosure !== 'function')) return;
    busy = true; negative.busy = true; emit();
    try {
      if (retrying) await client.retryNegativeDisclosure({ job_id: jobId,
        retry_of_negative_disclosure_job_id: negative.negative_disclosure_job_id });
      else await client.prepareNegativeDisclosure({ job_id: jobId });
    } catch { negative.message = 'The examination request is not yet confirmed. Checking its saved status.'; }
    finally { busy = false; negative.busy = false; }
    await refreshNegativeDisclosure();
  }
  async function readNegativeDisclosureSource() {
    if (disposed || !negative?.resultLoaded || negative.busy
      || typeof client.loadNegativeDisclosureSource !== 'function') return;
    const id = negative.negative_disclosure_job_id;
    const previous = negative.source;
    if (previous && previous.next_cursor === null) return;
    negative.busy = true; emit();
    try {
      const response = await client.loadNegativeDisclosureSource({ job_id: jobId,
        negative_disclosure_job_id: id, after: previous?.next_cursor || '' });
      if (disposed || negative.negative_disclosure_job_id !== id) return;
      if (response.analysis_snapshot_id !== scope.analysis_snapshot_id) throw new Error();
      const combined = [...(previous?.source_units || []), ...response.result.source_units];
      if (new Set(combined.map(unit => unit.source_unit_id)).size !== combined.length) throw new Error();
      const expected = negative.negative_disclosure?.source_scope.examined_source_unit_ids;
      if (expected && combined.some((unit, index) => expected[index] !== unit.source_unit_id)) throw new Error();
      if (expected && (response.result.next_cursor === null) !== (combined.length === expected.length)) {
        throw new Error();
      }
      negative.source = { source_units: combined, next_cursor: response.result.next_cursor };
      negative.message = null;
    } catch { if (!disposed) negative.message = 'The examined source could not be verified.'; }
    finally { if (!disposed) { negative.busy = false; emit(); } }
  }
  function setAuthoredWorkBlocked(blocked) {
    if (disposed || typeof blocked !== 'boolean' || authoredWorkBlocked === blocked) return;
    authoredWorkBlocked = blocked;
    emit();
  }
  function assertScope(value) {
    if (!value || value.job_id !== jobId || value.analysis_snapshot_id !== scope.analysis_snapshot_id
      || scope.scope_kind !== 'ANALYSIS_RUN' || !scope.diagnostics
      || scope.diagnostics.analysis_snapshot_id !== scope.analysis_snapshot_id
      || !Array.isArray(value.server_view?.items)) throw new Error('REVIEW_SCOPE_MISMATCH');
    let unloaded = false;
    if (value.server_view.items.some(item => {
        const original = diagnostics.get(item.candidate_id);
        if (!original) { unloaded = true; return false; }
        const proposal = proposals.get(item.candidate_id);
        return item.original_selected_revision_id !== original.selected_revision_id
          || item.original_selected_value_id !== original.selected_value_id
          || (proposal && JSON.stringify(item.current_evidence_span_ids)
            !== JSON.stringify(proposal.evidence_span_ids));
      })) throw new Error('REVIEW_SCOPE_MISMATCH');
    if (unloaded && (!freshBatchAuthority
      || freshBatchAuthority.selected_review_batch_id !== value.selected_review_batch_id
      || freshBatchAuthority.analysis_snapshot_id !== value.analysis_snapshot_id
      || JSON.stringify(freshBatchAuthority.server_view) !== JSON.stringify(value.server_view))) {
      throw new Error('REVIEW_SCOPE_UNLOADED');
    }
    return value;
  }
  async function loadBatch(generation = invalidationGeneration,
    expectedBatchId = record?.selected_review_batch_id || activeBatchId(createRecord)) {
    const beforeCreate = await client.readCreate({ job_id: jobId });
    assertCurrent(generation);
    if (!expectedBatchId || !hasReviewGroup(beforeCreate, expectedBatchId)) {
      throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
    }
    const next = await client.readBatch({ job_id: jobId,
      selected_review_batch_id: expectedBatchId });
    const latestCreate = await client.readCreate({ job_id: jobId });
    assertCurrent(generation);
    if (!hasReviewGroup(latestCreate, expectedBatchId)) {
      throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
    }
    const checked = assertScope(next);
    createRecord = latestCreate;
    record = checked;
    if (!disposed && subscribedBatchId !== record.selected_review_batch_id) {
      unsubscribeBatch?.();
      subscribedBatchId = record.selected_review_batch_id;
      unsubscribeBatch = client.subscribe?.({ job_id: jobId,
        selected_review_batch_id: subscribedBatchId }, batchExternalChange, eventTarget) || null;
    }
    for (const candidate of record.candidates) {
      const key = displayedItemKey(candidate.candidate_id);
      const local = overrides.get(key);
      if (local && draftRevisions.get(key) !== candidate.draft_revision) local.conflict = true;
      if (!draftQueues.has(key) && !local?.unsaved && !local?.conflict) {
        draftRevisions.set(key, candidate.draft_revision);
      }
    }
  }

  function rememberFreshBatch(value) {
    freshBatchAuthority = clone(value);
    return value;
  }

  async function refreshBatchAuthority(batchId) {
    return rememberFreshBatch(await client.refreshBatch({ job_id: jobId,
      selected_review_batch_id: batchId }));
  }

  function extendVerifiedScope(nextScopeView) {
    const next = clone(nextScopeView);
    const priorItems = scope.diagnostics?.items;
    const nextItems = next.diagnostics?.items;
    const priorProposals = scope.proposals;
    const nextProposals = next.proposals;
    const nextIds = nextItems?.map(item => item.candidate_id);
    const priorAssessments = scope.diagnostics?.automation?.assessments;
    const nextAssessments = next.diagnostics?.automation?.assessments;
    const withoutRows = value => {
      const copy = clone(value);
      if (copy?.diagnostics) {
        delete copy.diagnostics.items;
        if (copy.diagnostics.automation) delete copy.diagnostics.automation.assessments;
      }
      delete copy.proposals;
      delete copy.schema;
      return copy;
    };
    if (next.scope_kind !== 'ANALYSIS_RUN' || next.analysis_snapshot_id !== scope.analysis_snapshot_id
      || !Array.isArray(priorItems) || !Array.isArray(nextItems) || nextItems.length < priorItems.length
      || new Set(nextIds).size !== nextIds.length
      || JSON.stringify(nextItems.slice(0, priorItems.length)) !== JSON.stringify(priorItems)
      || (Array.isArray(priorAssessments) && (!Array.isArray(nextAssessments)
        || nextAssessments.length !== nextItems.length
        || JSON.stringify(nextAssessments.slice(0, priorAssessments.length))
          !== JSON.stringify(priorAssessments)
        || nextAssessments.some((assessment, index) =>
          assessment.candidate_id !== nextItems[index].candidate_id)))
      || JSON.stringify(withoutRows(next)) !== JSON.stringify(withoutRows(scope))
      || (Array.isArray(priorProposals) && (!Array.isArray(nextProposals)
        || nextProposals.length < priorProposals.length
        || nextProposals.length !== nextItems.length
        || nextProposals.some((proposal, index) => proposal.candidate_id !== nextItems[index].candidate_id)
        || JSON.stringify(nextProposals.slice(0, priorProposals.length)) !== JSON.stringify(priorProposals)))) {
      throw new Error('REVIEW_SCOPE_MISMATCH');
    }
    for (let index = priorItems.length; index < nextItems.length; index++) {
      const item = nextItems[index];
      const proposal = nextProposals?.[index];
      const authoritative = freshBatchAuthority?.server_view?.items
        ?.find(row => row.candidate_id === item.candidate_id);
      if (authoritative && (authoritative.original_selected_revision_id !== item.selected_revision_id
        || authoritative.original_selected_value_id !== item.selected_value_id
        || JSON.stringify(authoritative.current_evidence_span_ids)
          !== JSON.stringify(proposal?.evidence_span_ids))) throw new Error('REVIEW_SCOPE_MISMATCH');
    }
    scope = next;
    for (let index = priorItems.length; index < nextItems.length; index++) {
      diagnostics.set(nextItems[index].candidate_id, nextItems[index]);
      if (nextProposals) proposals.set(nextProposals[index].candidate_id, nextProposals[index]);
    }
    emit();
  }
  function publicationFromOperation(saved) {
    const operation = saved?.operation;
    if (!operation) return null;
    let displayed = null;
    try { displayed = JSON.parse(operation.summary_json); } catch { /* Client validation owns the record. */ }
    const summary = displayed?.summary || null;
    if (operation.status === 'PENDING') return { state: 'PENDING', summary,
      acknowledgement: null, message: 'The publication result is uncertain. Retry the same saved request.' };
    if (operation.status === 'REBASE_REQUIRED') return { state: 'REBASE_REQUIRED', summary,
      acknowledgement: null, message: 'The saved publication request no longer matches the review. Load a new summary.' };
    return { state: 'PUBLISHED', summary, acknowledgement: clone(operation.acknowledgement),
      message: 'Reviewed version published.' };
  }
  async function loadPublication(generation = invalidationGeneration, batchId = record?.selected_review_batch_id
    || (negative?.status === 'HUMAN_CONFIRMATION_REQUIRED' ? negative.negative_disclosure_job_id : null)) {
    if (!batchId || typeof client.readPublication !== 'function'
      || typeof client.loadPublicationSummary !== 'function') {
      publication = { state: 'UNAVAILABLE', summary: null, acknowledgement: null,
        message: 'Publication summary is unavailable.' };
      return;
    }
    try {
      const saved = await client.readPublication(publicationScope(batchId));
      assertCurrent(generation);
      const fromOperation = publicationFromOperation(saved);
      if (fromOperation && fromOperation.state !== 'PUBLISHED') {
        publication = fromOperation;
        return;
      }
      const operationStillCurrent = fromOperation?.summary
        && fromOperation.summary.expected_store_version === record?.server_view.store_version
        && fromOperation.summary.expected_overlay_head_id === record?.server_view.overlay_head_id;
      if (fromOperation && operationStillCurrent) {
        publication = fromOperation;
        return;
      }
      publication = { state: 'LOADING', summary: null,
        acknowledgement: fromOperation?.acknowledgement || null, message: 'Loading publication summary.' };
      emit();
      const displayed = await client.loadPublicationSummary(publicationScope(batchId));
      assertCurrent(generation);
      if (displayed.analysis_snapshot_id !== scope.analysis_snapshot_id) throw new Error('REVIEW_SCOPE_MISMATCH');
      publication = { state: displayed.summary.status, summary: clone(displayed.summary),
        acknowledgement: fromOperation?.acknowledgement || null,
        message: displayed.summary.status === 'READY' ? 'Ready to publish the displayed partial review.'
          : displayed.summary.status === 'CURRENT' ? 'This reviewed version is current.'
            : 'Publication is blocked until the displayed review issues are resolved.' };
    } catch (error) {
      if (error.code === 'REVIEW_EXTERNALLY_CHANGED') throw error;
      publication = { state: 'UNAVAILABLE', summary: null, acknowledgement: null,
        message: 'Publication summary is unavailable. The saved review remains open.' };
    }
  }
  function correctionOperationState(operation) {
    if (!operation) return { state: 'IDLE', operation: null, result: null, message: null };
    if (operation.status === 'PENDING') return { state: 'PENDING', operation, result: null,
      message: 'The correction result is uncertain. Retry the same saved request.' };
    if (operation.status === 'REBASE_REQUIRED') return { state: 'REBASE_REQUIRED', operation,
      result: null, message: 'The source or target review changed. This correction was not reused.' };
    return { state: 'ACKNOWLEDGED', operation, result: operation.acknowledgement,
      message: operation.acknowledgement?.disposition === 'REPLAYED'
        ? 'The saved correction was reused.'
        : 'The saved correction needs review in this extraction.' };
  }
  async function loadCorrectionOperation(batchId = record?.selected_review_batch_id) {
    if (!batchId || typeof client.readReplay !== 'function') return;
    const saved = await client.readReplay({ target_job_id: jobId,
      target_selected_review_batch_id: batchId });
    correctionReuse = { state: 'IDLE', sourceLink: '', sourceJobId: null,
      sourceAnalysisSnapshotId: null, groups: [], sourceGroup: null, corrections: [],
      operation: null, result: null, message: null,
      ...correctionOperationState(saved?.operation) };
  }
  async function initialise() {
    if (disposed || busy) return;
    const generation = invalidationGeneration;
    let confirmedAbsentBeforeDiscovery = false;
    busy = true; emit();
    try {
      if (scope.scope_kind !== 'ANALYSIS_RUN' || !scope.diagnostics) throw new Error('REVIEW_SCOPE_MISMATCH');
      if (!unsubscribeCreate) unsubscribeCreate = client.subscribeCreate?.({ job_id: jobId },
        () => { void createExternalChange(); }, eventTarget) || null;
      const nextCreate = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      createRecord = nextCreate;
      confirmedAbsentBeforeDiscovery = createRecord === null;
      if (createRecord?.status === 'ACKNOWLEDGED') {
        const batchId = createRecord.selected_review_batch_id;
        try { await loadBatch(generation, batchId); } catch (error) {
          if (error.message !== 'REVIEW_SCOPE_UNLOADED') throw error;
        }
        await refreshBatchAuthority(batchId);
        assertCurrent(generation);
        await loadBatch(generation, batchId);
        await loadPublication(generation, batchId);
        await loadCorrectionOperation(batchId);
        state = 'SAVED';
      } else {
        if (createRecord === null && typeof client.listReviewGroups === 'function') {
          discovered = await client.listReviewGroups({ job_id: jobId, limit: 10 });
          assertCurrent(generation);
          if (discovered.total_group_count === 1 && discovered.groups.length === 1) {
            rememberFreshBatch(await client.openDiscoveredGroup({ job_id: jobId,
              analysis_snapshot_id: discovered.analysis_snapshot_id, group: discovered.groups[0] }));
            assertCurrent(generation);
            createRecord = await client.readCreate({ job_id: jobId });
            await loadBatch(generation, createRecord.selected_review_batch_id);
            await loadPublication(generation, createRecord.selected_review_batch_id);
            await loadCorrectionOperation(createRecord.selected_review_batch_id);
            state = 'SAVED';
            message = 'Saved review group restored on this browser.';
          } else if (discovered.total_group_count > 1) {
            state = 'DISCOVERY_REQUIRED';
            message = 'Choose a saved review group to open on this browser.';
          } else state = 'UNSAVED';
        } else {
          state = 'UNSAVED';
          message = createRecord?.status === 'PENDING'
            ? 'The saved selection has not been confirmed. Retry that same selection.' : null;
        }
      }
    } catch (error) {
      if (error.message === 'REVIEW_SCOPE_MISMATCH') {
        record = null; state = 'UNAVAILABLE';
        message = 'Saved review belongs to a different draft. No decisions can be submitted here.';
      } else if (error.code === 'REVIEW_EXTERNALLY_CHANGED') {
        // The storage event already supplied the current state and message.
      } else if (createRecord?.status === 'ACKNOWLEDGED') {
        state = 'REFRESH_REQUIRED';
        message = error.code === 'REVIEW_CREATE_BINDING_CHANGED'
          ? 'The saved selection changed. Refresh before continuing.'
          : 'Saved review could not be loaded. Refresh to try the same saved group again.';
      } else if (confirmedAbsentBeforeDiscovery && error.message?.endsWith('_CREATE_EXISTS')) {
        const latest = await client.readCreate({ job_id: jobId }).catch(() => null);
        if (latest) createRecord = latest;
        if (latest?.status === 'ACKNOWLEDGED') {
          try {
            await loadBatch(generation, latest.selected_review_batch_id);
            await loadPublication(generation, latest.selected_review_batch_id);
            await loadCorrectionOperation(latest.selected_review_batch_id);
            state = 'SAVED'; message = 'The local review that appeared while restoring was retained.';
          } catch {
            state = 'REFRESH_REQUIRED';
            message = 'A local review appeared while restoring. Refresh to keep it.';
          }
        } else if (latest) {
          state = 'UNSAVED';
          message = latest.status === 'PENDING'
            ? 'The saved selection that appeared is not yet confirmed. Retry that same selection.'
            : latest.status === 'REBASE_REQUIRED'
              ? 'The saved selection that appeared needs an explicit new selection.' : null;
        } else {
          state = 'DISCOVERY_UNAVAILABLE';
          message = 'Local review state changed while saved groups were checked. Retry the read.';
        }
      } else if (confirmedAbsentBeforeDiscovery && createRecord === null) {
        record = null; state = 'DISCOVERY_UNAVAILABLE';
        message = 'Saved review groups could not be checked. Retry the read before creating a review group.';
      } else {
        record = null; state = 'UNAVAILABLE';
        message = 'Saved review is unavailable. No new selection or decision was submitted.';
      }
    } finally { busy = false; emit(); }
    await refreshNegativeDisclosure();
  }
  async function openDiscoveredReviewGroup(group) {
    if (disposed || busy || state !== 'DISCOVERY_REQUIRED' || createRecord !== null
      || !discovered.groups.some(row => row.selected_review_batch_id === group?.selected_review_batch_id)) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      rememberFreshBatch(await client.openDiscoveredGroup({ job_id: jobId,
        analysis_snapshot_id: discovered.analysis_snapshot_id, group }));
      assertCurrent(generation);
      createRecord = await client.readCreate({ job_id: jobId });
      await loadBatch(generation, group.selected_review_batch_id);
      await loadPublication(generation, group.selected_review_batch_id);
      await loadCorrectionOperation(group.selected_review_batch_id);
      state = 'SAVED'; message = 'Saved review group restored on this browser.';
    } catch (error) {
      const latest = await client.readCreate({ job_id: jobId }).catch(() => null);
      if (latest) {
        createRecord = latest;
        state = 'REFRESH_REQUIRED';
        message = 'A local review appeared while the saved group was opening. Refresh to keep it.';
      } else {
        state = 'DISCOVERY_REQUIRED';
        message = 'The saved review group could not be opened.';
      }
    } finally { busy = false; emit(); }
  }
  async function loadMoreDiscoveredReviewGroups() {
    if (disposed || busy || state !== 'DISCOVERY_REQUIRED' || !discovered.next_cursor) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      const page = await client.listReviewGroups({ job_id: jobId,
        after_selected_review_batch_id: discovered.next_cursor, limit: 10 });
      assertCurrent(generation);
      if (page.analysis_snapshot_id !== discovered.analysis_snapshot_id
        || page.total_group_count !== discovered.total_group_count) throw controllerError('REVIEW_SCOPE_MISMATCH');
      const ids = new Set(discovered.groups.map(row => row.selected_review_batch_id));
      if (page.groups.some(row => ids.has(row.selected_review_batch_id))) throw controllerError('REVIEW_SCOPE_MISMATCH');
      const prior = discovered.groups.at(-1);
      const first = page.groups[0];
      if (prior && first && (prior.created_at < first.created_at
        || (prior.created_at === first.created_at
          && prior.selected_review_batch_id >= first.selected_review_batch_id))) {
        throw controllerError('REVIEW_SCOPE_MISMATCH');
      }
      discovered.groups.push(...page.groups);
      discovered.next_cursor = page.next_cursor;
    } catch { message = 'Older saved review groups could not be loaded.'; }
    finally { busy = false; emit(); }
  }
  async function loadCorrectionSource(sourceLink) {
    if (disposed || busy || state !== 'SAVED' || !record
      || typeof client.listReviewGroups !== 'function' || typeof client.loadReviewGroup !== 'function'
      || correctionReuse.operation) return;
    let sourceJobId;
    try { sourceJobId = jobIdFromAnalysisLink(sourceLink); }
    catch {
      correctionReuse = { ...correctionReuse, state: 'ERROR', sourceLink,
        message: 'Paste a saved analysis link that contains a different analysis job.' };
      emit(); return;
    }
    if (sourceJobId === jobId) {
      correctionReuse = { ...correctionReuse, state: 'ERROR', sourceLink,
        message: 'Choose an earlier saved analysis, not this analysis.' };
      emit(); return;
    }
    busy = true;
    correctionReuse = { ...correctionReuse, state: 'LOADING', sourceLink,
      sourceJobId: null, sourceAnalysisSnapshotId: null, groups: [], sourceGroup: null,
      corrections: [], message: 'Loading saved review groups.' };
    emit();
    try {
      let page = await client.listReviewGroups({ job_id: sourceJobId, limit: 10 });
      const groups = [...page.groups];
      const snapshotId = page.analysis_snapshot_id;
      while (page.next_cursor && groups.length < 100) {
        page = await client.listReviewGroups({ job_id: sourceJobId,
          after_selected_review_batch_id: page.next_cursor, limit: 10 });
        if (page.analysis_snapshot_id !== snapshotId) throw controllerError('REVIEW_SCOPE_MISMATCH');
        groups.push(...page.groups);
      }
      correctionReuse = { ...correctionReuse, state: groups.length ? 'GROUPS_READY' : 'EMPTY',
        sourceJobId, sourceAnalysisSnapshotId: snapshotId, groups, sourceGroup: null,
        corrections: [], message: groups.length ? 'Choose a saved review group.'
          : 'This saved analysis has no review groups.' };
    } catch {
      correctionReuse = { ...correctionReuse, state: 'ERROR', sourceJobId: null,
        sourceAnalysisSnapshotId: null, groups: [], sourceGroup: null, corrections: [],
        message: 'Saved review groups could not be loaded from that link.' };
    } finally { busy = false; emit(); }
  }
  async function openCorrectionSourceGroup(group) {
    if (disposed || busy || correctionReuse.state !== 'GROUPS_READY'
      || !correctionReuse.groups.some(row => row.selected_review_batch_id === group?.selected_review_batch_id)) return;
    busy = true; correctionReuse.state = 'LOADING'; correctionReuse.message = 'Loading saved corrections.'; emit();
    try {
      const loaded = await client.loadReviewGroup({ job_id: correctionReuse.sourceJobId,
        analysis_snapshot_id: correctionReuse.sourceAnalysisSnapshotId, group });
      const corrections = loaded.server_view.items.filter(item => item.current_decision !== null)
        .map(item => ({ candidate_id: item.candidate_id, concept_id: item.concept_id,
          current_value: item.current_value, current_review_state: item.current_review_state,
          current_decision: item.current_decision }));
      if (corrections.length > 0 && loaded.server_view.overlay_head_id === null) {
        throw controllerError('REVIEW_SCOPE_MISMATCH');
      }
      correctionReuse = { ...correctionReuse, state: corrections.length ? 'CORRECTIONS_READY' : 'EMPTY',
        sourceGroup: { ...group, overlay_head_id: loaded.server_view.overlay_head_id }, corrections,
        message: corrections.length ? 'Choose a saved correction.'
          : 'This review group has no saved terminal decisions.' };
    } catch {
      correctionReuse = { ...correctionReuse, state: 'GROUPS_READY', sourceGroup: null,
        corrections: [], message: 'That saved review group could not be loaded.' };
    } finally { busy = false; emit(); }
  }
  async function refreshAfterReplay(generation, batchId) {
    rememberFreshBatch(await client.refreshBatch({ job_id: jobId,
      selected_review_batch_id: batchId }));
    assertCurrent(generation);
    await loadBatch(generation, batchId);
    await loadPublication(generation, batchId);
  }
  async function reuseCorrection(correction) {
    const group = correctionReuse.sourceGroup;
    const selected = correctionReuse.corrections.find(row => row.candidate_id === correction?.candidate_id
      && row.current_decision?.review_overlay_id === correction?.current_decision?.review_overlay_id);
    const batchId = record?.selected_review_batch_id;
    if (disposed || busy || state !== 'SAVED' || !batchId || !selected || !group
      || batchId !== activeBatchId(createRecord)
      || correctionReuse.operation || typeof client.prepareReplay !== 'function') return;
    const generation = invalidationGeneration;
    busy = true; correctionReuse.state = 'SAVING'; correctionReuse.message = 'Reusing the saved correction.'; emit();
    try {
      const result = await client.prepareReplay({ source_job_id: correctionReuse.sourceJobId,
        target_job_id: jobId, source_selected_review_batch_id: group.selected_review_batch_id,
        target_selected_review_batch_id: batchId,
        source_review_overlay_id: selected.current_decision.review_overlay_id,
        expected_source_overlay_head_id: group.overlay_head_id,
        expected_target_overlay_head_id: record.server_view.overlay_head_id });
      await refreshAfterReplay(generation, batchId);
      const saved = await client.readReplay({ target_job_id: jobId,
        target_selected_review_batch_id: batchId });
      correctionReuse = { ...correctionReuse, ...correctionOperationState(saved?.operation), result };
    } catch {
      const saved = await client.readReplay({ target_job_id: jobId,
        target_selected_review_batch_id: batchId }).catch(() => null);
      const operation = saved?.operation;
      correctionReuse = { ...correctionReuse, ...correctionOperationState(operation),
        state: operation ? correctionOperationState(operation).state : 'ERROR',
        message: operation ? correctionOperationState(operation).message
          : 'The saved correction could not be submitted.' };
      if (operation?.status === 'ACKNOWLEDGED') {
        state = 'REFRESH_REQUIRED';
        correctionReuse.message = 'The correction was saved. Refresh the saved review to show its result.';
      }
    } finally { busy = false; emit(); }
  }
  async function retryCorrectionReuse() {
    const batchId = record?.selected_review_batch_id;
    if (disposed || busy || correctionReuse.state !== 'PENDING' || !batchId
      || typeof client.retryReplay !== 'function') return;
    const generation = invalidationGeneration;
    busy = true; correctionReuse.message = 'Retrying the same saved correction request.'; emit();
    try {
      const result = await client.retryReplay({ target_job_id: jobId,
        target_selected_review_batch_id: batchId });
      await refreshAfterReplay(generation, batchId);
      const saved = await client.readReplay({ target_job_id: jobId,
        target_selected_review_batch_id: batchId });
      correctionReuse = { ...correctionReuse, ...correctionOperationState(saved?.operation), result };
    } catch {
      const saved = await client.readReplay({ target_job_id: jobId,
        target_selected_review_batch_id: batchId }).catch(() => null);
      const operation = saved?.operation || correctionReuse.operation;
      correctionReuse = { ...correctionReuse, ...correctionOperationState(operation) };
      if (operation?.status === 'ACKNOWLEDGED') {
        state = 'REFRESH_REQUIRED';
        correctionReuse.message = 'The correction was saved. Refresh the saved review to show its result.';
      }
    } finally { busy = false; emit(); }
  }
  async function beginNewCorrectionReuse() {
    const batchId = record?.selected_review_batch_id;
    const operation = correctionReuse.operation;
    if (disposed || busy || state !== 'SAVED' || !batchId || !operation
      || !['ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(operation.status)
      || typeof client.beginNewReplayIntent !== 'function') return;
    busy = true; emit();
    try {
      await client.beginNewReplayIntent({ target_job_id: jobId,
        target_selected_review_batch_id: batchId,
        expected_replay_request_id: operation.replay_request_id });
      if (operation.status === 'ACKNOWLEDGED' && correctionReuse.corrections.length > 0) {
        correctionReuse = { ...correctionReuse, state: 'CORRECTIONS_READY', operation: null,
          result: null, message: 'Choose another saved correction.' };
      } else {
        correctionReuse = { state: 'IDLE', sourceLink: '', sourceJobId: null,
          sourceAnalysisSnapshotId: null, groups: [], sourceGroup: null, corrections: [],
          operation: null, result: null, message: 'Reload the earlier saved analysis.' };
      }
    } catch { correctionReuse.message = 'A new correction choice could not be opened.'; }
    finally { busy = false; emit(); }
  }
  function setMode(next) {
    if (disposed || busy || record || ['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(createRecord?.status)
      || !['CALIBRATION', 'EXCEPTION'].includes(next) || state !== 'UNSAVED') return;
    mode = next;
    if (mode === 'EXCEPTION') {
      for (const id of selected) {
        if (diagnostics.get(id)?.exception_state !== 'FLAGGED') selected.delete(id);
      }
    }
    emit();
  }
  function toggle(id) {
    if (disposed || busy || record || ['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(createRecord?.status)
      || state !== 'UNSAVED'
      || !diagnostics.has(id) || (mode === 'EXCEPTION' && diagnostics.get(id).exception_state !== 'FLAGGED')) return;
    if (selected.has(id)) selected.delete(id);
    else if (selected.size < 100) selected.add(id);
    else message = 'Select no more than 100 findings in one review group.';
    emit();
  }
  async function create(retry = false) {
    if (disposed || busy || record || state !== 'UNSAVED' || createRecord?.status === 'REBASE_REQUIRED'
      || createRecord?.status === 'ACKNOWLEDGED'
      || (retry ? createRecord?.status !== 'PENDING' : createRecord?.status === 'PENDING' || selected.size === 0)) return;
    const generation = invalidationGeneration;
    busy = true; message = 'Saving the selected review group.'; emit();
    try {
      if (retry) await client.retryCreate({ job_id: jobId });
      else await client.prepareCreate({ job_id: jobId, mode, selected_candidate_ids: [...selected] });
      assertCurrent(generation);
      const nextCreate = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      createRecord = nextCreate;
      await loadBatch(generation);
      await loadPublication(generation);
      await loadCorrectionOperation(record.selected_review_batch_id);
      selected.clear(); state = 'SAVED'; message = 'Review group saved. Review is optional and does not qualify automation.';
    } catch (error) {
      try {
        const nextCreate = await client.readCreate({ job_id: jobId });
        if (generation === invalidationGeneration && !disposed) createRecord = nextCreate;
      } catch { /* Preserve the previous request state. */ }
      if (error.message === 'REVIEW_SCOPE_MISMATCH') {
        record = null; state = 'UNAVAILABLE'; message = 'Saved review belongs to a different draft.';
      } else if (error.code === 'REVIEW_EXTERNALLY_CHANGED') {
        // The storage event already supplied the current state and message.
      } else if (createRecord?.status === 'ACKNOWLEDGED') {
        selected.clear(); state = 'REFRESH_REQUIRED';
        message = 'Review group saved. The latest group could not be loaded. Refresh to continue.';
      } else message = 'The selection could not be confirmed. Its saved request has not been replaced.';
    } finally { busy = false; emit(); }
  }
  function candidateScope(batchId, candidateId) {
    return { job_id: jobId, selected_review_batch_id: batchId, candidate_id: candidateId };
  }
  function updateDraft(candidateId, patch) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    if (disposed || !candidate || state === 'UNAVAILABLE') return Promise.resolve(false);
    const batchId = record.selected_review_batch_id;
    const key = itemKey(batchId, candidateId);
    const current = overrides.get(key)?.draft || candidate.draft
      || { decision: null, reason: '', edited_value: null };
    const draft = { ...clone(current) };
    for (const key of ['decision', 'reason', 'edited_value']) {
      if (Object.hasOwn(patch, key)) draft[key] = clone(patch[key]);
    }
    if (Object.hasOwn(patch, 'edited_value') && draft.edited_value !== null) draft.decision = 'EDIT';
    if (draft.decision === 'EDIT' && !draft.edited_value) {
      draft.edited_value = clone(record.server_view.items.find(row => row.candidate_id === candidateId).current_value);
    }
    if (draft.decision !== 'EDIT') draft.edited_value = null;
    const version = ++localRevision;
    overrides.set(key, { draft, version, unsaved: true, conflict: false });
    emit();
    const task = (draftQueues.get(key) || Promise.resolve()).then(async () => {
      const generation = invalidationGeneration;
      let saved;
      try {
        saved = await client.updateDraft({ ...candidateScope(batchId, candidateId),
          expected_draft_revision: draftRevisions.get(key), draft });
      } catch (error) {
        const currentLocal = overrides.get(key);
        if (currentLocal) currentLocal.conflict = true;
        state = 'REFRESH_REQUIRED';
        message = error.message?.endsWith('CROSS_TAB_CONFLICT')
          ? 'Another tab changed this draft. Your text is still here. Refresh before submitting.'
          : 'This draft could not be saved in the browser. Your text is still here.';
        emit();
        return false;
      }
      draftRevisions.set(key, saved.draft_revision);
      if (overrides.get(key)?.version === version) {
        overrides.set(key, { draft, version, unsaved: false, conflict: false });
      }
      try {
        assertCurrent(generation);
        await loadBatch(generation, batchId);
      } catch (error) {
        state = 'REFRESH_REQUIRED';
        if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
          message = error.code === 'REVIEW_CREATE_BINDING_CHANGED'
            ? 'Draft saved. The saved selection changed. Refresh before continuing.'
            : 'Draft saved. The latest group could not be loaded. Refresh to continue.';
        }
      } finally { emit(); }
      return true;
    });
    draftQueues.set(key, task);
    task.finally(() => {
      if (draftQueues.get(key) === task) {
        draftQueues.delete(key);
        emit();
      }
    });
    return task;
  }
  function beginTerminalEdit(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const item = record?.server_view.items.find(row => row.candidate_id === candidateId);
    const key = record && itemKey(record.selected_review_batch_id, candidateId);
    if (disposed || busy || saving.size || state !== 'SAVED' || !candidate || !item
      || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
      || candidate.operation?.status === 'PENDING'
      || overrides.get(key)?.conflict || candidate.operation?.status === 'REBASE_REQUIRED') return;
    terminalEditors.add(key);
    emit();
  }
  function closeTerminalEdit(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const key = record && itemKey(record.selected_review_batch_id, candidateId);
    if (disposed || busy || saving.has(key) || !candidate || candidate.operation?.status === 'PENDING'
      || !terminalEditors.delete(key)) return;
    emit();
  }
  async function decide({ candidateId, decision, revisionIntent = null }) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const item = record?.server_view.items.find(row => row.candidate_id === candidateId);
    const batchId = record?.selected_review_batch_id;
    const key = batchId && itemKey(batchId, candidateId);
    const replacement = revisionIntent === 'REPLACE_TERMINAL';
    if (disposed || busy || saving.size || !candidate || !item || state !== 'SAVED'
      || (replacement
        ? !terminalEditors.has(key)
          || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
        : revisionIntent !== null || item.current_review_state !== 'PROPOSED')
      || overrides.get(key)?.conflict
      || ['PENDING', 'REBASE_REQUIRED'].includes(candidate.operation?.status)) return;
    const draft = overrides.get(key)?.draft || candidate.draft
      || { decision: null, reason: '', edited_value: null };
    saving.add(key); emit();
    try {
      const saved = await updateDraft(candidateId, { decision,
        reason: draft.reason.trim() ? draft.reason : `Selected review decision: ${decision}.`,
        edited_value: decision === 'EDIT' ? draft.edited_value || clone(item.current_value) : null });
      if (!saved || disposed || state !== 'SAVED') return;
      const generation = invalidationGeneration;
      await client.prepareDecision({ ...candidateScope(batchId, candidateId),
        expected_draft_revision: draftRevisions.get(key),
        ...(replacement ? { revision_intent: 'REPLACE_TERMINAL' } : {}) });
      assertCurrent(generation);
      await refreshBatchAuthority(batchId);
      assertCurrent(generation);
      await loadBatch(generation, batchId);
      await loadPublication(generation, batchId);
      await loadCorrectionOperation(batchId);
      state = 'SAVED'; message = 'Decision saved. Any newer draft text has not been submitted.';
      if (!getState().draftsByCandidateId[candidateId]?.dirty) terminalEditors.delete(key);
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        try { await loadBatch(invalidationGeneration, batchId); } catch { /* Keep the last checked group and local text. */ }
        state = 'REFRESH_REQUIRED';
        message = candidateAcknowledged(candidateId)
          ? 'Decision saved. The latest group could not be loaded. Refresh to continue.'
          : error.message?.endsWith('REBASE_REQUIRED')
          ? 'The saved review changed. Refresh it before making a new decision. Your draft is retained.'
          : 'The save could not be fully confirmed. Retry the saved request or refresh; your draft is retained.';
      }
    } finally { saving.delete(key); emit(); }
  }
  async function refresh() {
    if (disposed || busy || saving.size
      || (!record && !activeBatchId(createRecord))) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      await Promise.all([...draftQueues.values()]);
      assertCurrent(generation);
      const batchId = record?.selected_review_batch_id || activeBatchId(createRecord);
      if (!record) {
        try { await loadBatch(generation, batchId); } catch (error) {
          if (error.message !== 'REVIEW_SCOPE_UNLOADED') throw error;
        }
      }
      await refreshBatchAuthority(batchId);
      assertCurrent(generation);
      await loadBatch(generation, batchId);
      await loadPublication(generation, batchId);
      await loadCorrectionOperation(batchId);
      state = 'SAVED'; message = 'Latest saved review loaded. Unsent notes and edits are retained.';
      const currentDrafts = getState().draftsByCandidateId;
      for (const candidate of record.candidates) {
        const key = displayedItemKey(candidate.candidate_id);
        if (terminalEditors.has(key) && !currentDrafts[candidate.candidate_id]?.dirty
          && !currentDrafts[candidate.candidate_id]?.pending
          && !currentDrafts[candidate.candidate_id]?.conflict) terminalEditors.delete(key);
      }
    } catch (error) {
      state = 'REFRESH_REQUIRED';
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        message = error.code === 'REVIEW_CREATE_BINDING_CHANGED'
          ? 'The saved selection changed. Refresh before continuing.'
          : 'The saved review could not be refreshed. Your draft is retained.';
      }
    } finally { busy = false; emit(); }
  }
  async function retryPending(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const batchId = record?.selected_review_batch_id;
    const key = batchId && itemKey(batchId, candidateId);
    if (disposed || busy || saving.size || candidate?.operation?.status !== 'PENDING') return;
    const generation = invalidationGeneration;
    saving.add(key); emit();
    try {
      await client.retryPending(candidateScope(batchId, candidateId));
      assertCurrent(generation);
      await refreshBatchAuthority(batchId);
      assertCurrent(generation);
      await loadBatch(generation, batchId);
      await loadPublication(generation, batchId);
      state = 'SAVED'; message = 'The original decision is confirmed. Newer draft text has not been submitted.';
      if (!getState().draftsByCandidateId[candidateId]?.dirty) terminalEditors.delete(key);
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        try { await loadBatch(invalidationGeneration, batchId); } catch { /* Keep retained text when browser storage cannot be read. */ }
        state = 'REFRESH_REQUIRED';
        message = candidateAcknowledged(candidateId)
          ? 'Decision saved. The latest group could not be loaded. Refresh to continue.'
          : 'The original decision could not be confirmed. Its saved request is retained.';
      }
    } finally { saving.delete(key); emit(); }
  }
  function candidateAcknowledged(candidateId) {
    return record?.candidates.find(row => row.candidate_id === candidateId)?.operation?.status === 'ACKNOWLEDGED';
  }
  async function beginNewCreateIntent() {
    if (disposed || busy || record || createRecord?.status !== 'REBASE_REQUIRED') return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      await client.beginNewCreateIntent({ job_id: jobId, expected_request_id: createRecord.request_id });
      assertCurrent(generation);
      const nextCreate = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      if (nextCreate?.status !== 'READY_FOR_NEW_SELECTION') {
        throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
      }
      createRecord = nextCreate;
      selected.clear(); state = 'UNSAVED';
      message = 'Choose a new selection. The refused request has been retained.';
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'UNAVAILABLE'; message = 'The saved selection changed. Reload before creating a new group.';
      }
    }
    finally { busy = false; emit(); }
  }
  async function openReviewGroup(input) {
    if (!input || Object.keys(input).length !== 1
      || !BATCH_ID.test(input.selected_review_batch_id || '') || disposed || busy
      || saving.size || draftQueues.size) return;
    const batchId = input.selected_review_batch_id;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      try { await loadBatch(generation, batchId); } catch (error) {
        if (error.message !== 'REVIEW_SCOPE_UNLOADED') throw error;
      }
      await refreshBatchAuthority(batchId);
      assertCurrent(generation);
      await loadBatch(generation, batchId);
      await loadPublication(generation, batchId);
      await loadCorrectionOperation(batchId);
      state = 'SAVED';
      message = batchId === activeBatchId(createRecord)
        ? 'Current review group opened.' : 'Previous review group opened. The current group was not changed.';
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'REFRESH_REQUIRED';
        message = error.code === 'REVIEW_CREATE_BINDING_CHANGED'
          ? 'That review group is not in the saved history.'
          : 'The saved review group could not be opened.';
      }
    } finally { busy = false; emit(); }
  }
  async function showCurrentReview() {
    if (disposed || busy || saving.size || draftQueues.size) return;
    const generation = invalidationGeneration;
    const draftRevision = localRevision;
    busy = true; emit();
    try {
      const latest = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      if (localRevision !== draftRevision || saving.size || draftQueues.size) return;
      createRecord = latest;
      const batchId = activeBatchId(latest);
      if (batchId) {
        await loadBatch(generation, batchId);
        await refreshBatchAuthority(batchId);
        assertCurrent(generation);
        await loadBatch(generation, batchId);
        await loadPublication(generation, batchId);
        await loadCorrectionOperation(batchId);
        state = 'SAVED'; message = 'Current review group opened.';
      } else {
        unsubscribeBatch?.(); unsubscribeBatch = null; subscribedBatchId = null;
        record = null; state = 'UNSAVED';
        message = 'Choose a new review group. Previous groups remain available.';
      }
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'REFRESH_REQUIRED'; message = 'The current review group could not be opened.';
      }
    } finally { busy = false; emit(); }
  }
  async function beginNewSelection(input) {
    const preserveTerminalDrafts = input?.preserveTerminalDrafts === true;
    if (input !== undefined && (!input || Object.keys(input).length !== 1 || !preserveTerminalDrafts)) return;
    const controllerState = getState();
    const ordinaryReady = !Object.values(controllerState.draftsByCandidateId)
      .some(draft => draft.pending || draft.conflict || draft.dirty || draft.editingTerminal);
    if (disposed || busy || saving.size || draftQueues.size || !record || state !== 'SAVED'
      || record.selected_review_batch_id !== activeBatchId(createRecord)
      || ['PENDING', 'SAVING'].includes(correctionReuse.state)
      || (preserveTerminalDrafts ? !controllerState.canRetainTerminalDrafts : !ordinaryReady)) return;
    const generation = invalidationGeneration;
    const expectedBatchId = record.selected_review_batch_id;
    busy = true; emit();
    try {
      await client.beginNewSelection({ job_id: jobId,
        expected_selected_review_batch_id: expectedBatchId,
        ...(preserveTerminalDrafts ? { preserve_terminal_drafts: true } : {}) });
      assertCurrent(generation);
      const nextCreate = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      if (nextCreate?.status !== 'READY_FOR_NEW_SELECTION') {
        throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
      }
      createRecord = nextCreate;
      unsubscribeBatch?.(); unsubscribeBatch = null; subscribedBatchId = null;
      mode = record.server_view.mode;
      record = null; selected.clear(); state = 'UNSAVED';
      publication = { state: 'UNAVAILABLE', summary: null, acknowledgement: null,
        message: 'Publication summary is unavailable.' };
      correctionReuse = { state: 'IDLE', sourceLink: '', sourceJobId: null,
        sourceAnalysisSnapshotId: null, groups: [], sourceGroup: null, corrections: [],
        operation: null, result: null, message: null };
      message = preserveTerminalDrafts
        ? 'Choose another group. The unsent terminal drafts remain in the previous group.'
        : 'Choose another group. Previous review decisions remain saved.';
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'REFRESH_REQUIRED'; message = 'The saved group changed. Refresh before starting another group.';
      }
    } finally { busy = false; emit(); }
  }
  async function beginNewIntent(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const item = record?.server_view.items.find(row => row.candidate_id === candidateId);
    const batchId = record?.selected_review_batch_id;
    const key = batchId && itemKey(batchId, candidateId);
    const terminal = ['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item?.current_review_state);
    if (disposed || busy || saving.size || state !== 'SAVED' || !candidate
      || (item?.current_review_state !== 'PROPOSED' && !terminal)
      || candidate.operation?.status === 'PENDING'
      || !(overrides.get(key)?.conflict || candidate.operation?.status === 'REBASE_REQUIRED')) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      await Promise.all([...draftQueues.values()]);
      assertCurrent(generation);
      if (candidate.operation?.status === 'REBASE_REQUIRED') {
        await client.beginNewIntent({ ...candidateScope(batchId, candidateId),
          expected_decision_request_id: candidate.operation.decision_request_id });
        assertCurrent(generation);
      }
      // Only this explicit action can replace the latest saved draft with this tab's retained text.
      draftRevisions.set(key, candidate.draft_revision);
      if (await updateDraft(candidateId, {}) && state === 'SAVED') {
        assertCurrent(generation);
        await loadBatch(generation, batchId);
        if (terminal) terminalEditors.add(key);
        state = 'SAVED'; message = 'Your draft is ready for a new decision. Nothing has been submitted.';
      }
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'REFRESH_REQUIRED'; message = 'The draft changed again. Refresh before starting a new decision.';
      }
    } finally { busy = false; emit(); }
  }
  async function publishReviewedVersion() {
    const current = getState();
    const batchId = record?.selected_review_batch_id || negative?.negative_disclosure_job_id;
    if (disposed || !current.publication.canPublish || !batchId
      || ['PENDING', 'SAVING'].includes(correctionReuse.state)
      || typeof client.preparePublication !== 'function') return;
    const generation = invalidationGeneration;
    busy = true; publication.message = 'Publishing the displayed reviewed version.'; emit();
    try {
      const displayed = { analysis_snapshot_id: scope.analysis_snapshot_id,
        summary: clone(publication.summary) };
      const acknowledgement = await client.preparePublication({ ...publicationScope(batchId),
        publication_summary: displayed });
      assertCurrent(generation);
      publication = { state: 'PUBLISHED', summary: displayed.summary,
        acknowledgement: clone(acknowledgement), message: 'Reviewed version published.' };
    } catch (error) {
      try {
        const saved = await client.readPublication(publicationScope(batchId));
        if (!disposed && generation === invalidationGeneration) {
          publication = publicationFromOperation(saved) || { state: 'UNAVAILABLE', summary: null,
            acknowledgement: null, message: 'Publication could not be confirmed.' };
        }
      } catch { publication = { state: 'UNAVAILABLE', summary: null,
        acknowledgement: null, message: 'Publication could not be confirmed.' }; }
    } finally { busy = false; emit(); }
  }
  async function retryPublication() {
    const batchId = record?.selected_review_batch_id || negative?.negative_disclosure_job_id;
    if (disposed || busy || publication.state !== 'PENDING' || !batchId
      || typeof client.retryPublication !== 'function') return;
    const generation = invalidationGeneration;
    busy = true; publication.message = 'Retrying the same saved publication request.'; emit();
    try {
      const acknowledgement = await client.retryPublication(publicationScope(batchId));
      assertCurrent(generation);
      publication = { state: 'PUBLISHED', summary: publication.summary,
        acknowledgement: clone(acknowledgement), message: 'Reviewed version published.' };
    } catch {
      try {
        publication = publicationFromOperation(await client.readPublication(publicationScope(batchId))) || publication;
      } catch { publication.message = 'The saved publication request could not be confirmed.'; }
    } finally { busy = false; emit(); }
  }
  async function beginNewPublicationIntent() {
    const batchId = record?.selected_review_batch_id || negative?.negative_disclosure_job_id;
    const confirmationId = publication.summary?.publication_confirmation_id;
    if (disposed || busy || publication.state !== 'REBASE_REQUIRED' || !batchId || !confirmationId
      || typeof client.beginNewPublicationIntent !== 'function') return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      await client.beginNewPublicationIntent({ ...publicationScope(batchId),
        expected_publication_confirmation_id: confirmationId });
      assertCurrent(generation);
      await loadPublication(generation, batchId);
    } catch { publication.message = 'A new publication summary could not be loaded.'; }
    finally { busy = false; emit(); }
  }
  return { getState, initialise, setMode, toggle, create: () => create(false), retryCreate: () => create(true),
    refreshNegativeDisclosure, startNegativeDisclosure, readNegativeDisclosureSource,
    updateDraft, beginTerminalEdit, closeTerminalEdit, decide, refresh, beginNewIntent, retryPending,
    beginNewCreateIntent, beginNewSelection, openReviewGroup, showCurrentReview,
    openDiscoveredReviewGroup, retryDiscovery: initialise,
    loadMoreDiscoveredReviewGroups, extendVerifiedScope,
    setAuthoredWorkBlocked,
    publishReviewedVersion, retryPublication, beginNewPublicationIntent,
    loadCorrectionSource, openCorrectionSourceGroup, reuseCorrection, retryCorrectionReuse,
    beginNewCorrectionReuse,
    dispose() { disposed = true; negativeGeneration++; clearTimeoutImpl(negativePoll);
      unsubscribeCreate?.(); unsubscribeBatch?.();
      unsubscribeCreate = null; unsubscribeBatch = null; } };
}

module.exports = { createOrdinarySelectedReviewController };
