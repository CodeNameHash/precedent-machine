'use strict';

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const controllerError = code => Object.assign(new Error(code), { code });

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

function createOrdinarySelectedReviewController({ job_id: jobId, scopeView, client, eventTarget, onChange = () => {} }) {
  const scope = clone(scopeView);
  const diagnostics = new Map((scope.diagnostics?.items || []).map(item => [item.candidate_id, item]));
  let record = null;
  let createRecord = null;
  let state = 'LOADING';
  let mode = 'CALIBRATION';
  let message = null;
  let busy = false;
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

  function assertCurrent(generation) {
    if (disposed || generation !== invalidationGeneration) throw controllerError('REVIEW_EXTERNALLY_CHANGED');
  }

  function externalChange() {
    if (disposed) return;
    invalidationGeneration++;
    const canRefresh = record || createRecord?.status === 'ACKNOWLEDGED';
    state = canRefresh ? 'REFRESH_REQUIRED' : 'UNAVAILABLE';
    message = canRefresh ? 'Another tab changed this review. Refresh before submitting. Your text is retained.'
      : 'Another tab changed the saved selection. Reload to open it. No new request was submitted.';
    emit();
  }

  function getState() {
    const draftsByCandidateId = {};
    for (const candidate of record?.candidates || []) {
      const local = overrides.get(candidate.candidate_id);
      const operation = candidate.operation;
      draftsByCandidateId[candidate.candidate_id] = { ...clone(local?.draft || candidate.draft
        || { decision: null, reason: '', edited_value: null }),
        draft_revision: candidate.draft_revision,
        dirty: Boolean(local?.unsaved || (operation
          ? candidate.draft_revision !== operation.captured_draft_revision
          : candidate.draft_revision > 0)),
        conflict: Boolean(local?.conflict || operation?.status === 'REBASE_REQUIRED'),
        pending: operation?.status === 'PENDING', saving: saving.has(candidate.candidate_id),
        editingTerminal: terminalEditors.has(candidate.candidate_id),
        acknowledgement: clone(operation?.acknowledgement || null),
        pendingDraft: projectPendingDraft(operation) };
    }
    return { state, mode, selectedCandidateIds: [...selected], batch: clone(record?.server_view || null),
      draftsByCandidateId, busy, message, createPending: createRecord?.status === 'PENDING',
      createConflict: createRecord?.status === 'REBASE_REQUIRED' };
  }
  function emit() { if (!disposed) onChange(getState()); }
  function assertScope(value) {
    if (!value || value.job_id !== jobId || value.analysis_snapshot_id !== scope.analysis_snapshot_id
      || scope.scope_kind !== 'ANALYSIS_RUN' || !scope.diagnostics
      || scope.diagnostics.analysis_snapshot_id !== scope.analysis_snapshot_id
      || !Array.isArray(value.server_view?.items)
      || value.server_view.items.some(item => {
        const original = diagnostics.get(item.candidate_id);
        return !original || item.original_selected_revision_id !== original.selected_revision_id
          || item.original_selected_value_id !== original.selected_value_id;
      })) throw new Error('REVIEW_SCOPE_MISMATCH');
    return value;
  }
  async function loadBatch(generation = invalidationGeneration) {
    const expectedBatchId = createRecord?.selected_review_batch_id;
    if (createRecord?.status !== 'ACKNOWLEDGED' || !expectedBatchId) {
      throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
    }
    const next = await client.readBatch({ job_id: jobId,
      selected_review_batch_id: expectedBatchId });
    const latestCreate = await client.readCreate({ job_id: jobId });
    assertCurrent(generation);
    if (latestCreate?.status !== 'ACKNOWLEDGED'
      || latestCreate.selected_review_batch_id !== expectedBatchId) {
      throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
    }
    const checked = assertScope(next);
    createRecord = latestCreate;
    record = checked;
    mode = record.server_view.mode;
    if (!disposed && subscribedBatchId !== record.selected_review_batch_id) {
      unsubscribeBatch?.();
      subscribedBatchId = record.selected_review_batch_id;
      unsubscribeBatch = client.subscribe?.({ job_id: jobId,
        selected_review_batch_id: subscribedBatchId }, externalChange, eventTarget) || null;
    }
    for (const candidate of record.candidates) {
      const local = overrides.get(candidate.candidate_id);
      if (local && draftRevisions.get(candidate.candidate_id) !== candidate.draft_revision) local.conflict = true;
      if (!draftQueues.has(candidate.candidate_id) && !local?.unsaved && !local?.conflict) {
        draftRevisions.set(candidate.candidate_id, candidate.draft_revision);
      }
    }
  }
  async function initialise() {
    if (disposed || busy) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      if (scope.scope_kind !== 'ANALYSIS_RUN' || !scope.diagnostics) throw new Error('REVIEW_SCOPE_MISMATCH');
      if (!unsubscribeCreate) unsubscribeCreate = client.subscribeCreate?.({ job_id: jobId }, externalChange, eventTarget) || null;
      const nextCreate = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      createRecord = nextCreate;
      if (createRecord?.status === 'ACKNOWLEDGED') {
        await loadBatch(generation);
        await client.refreshBatch({ job_id: jobId, selected_review_batch_id: createRecord.selected_review_batch_id });
        assertCurrent(generation);
        await loadBatch(generation);
        state = 'SAVED';
      } else {
        state = 'UNSAVED';
        message = createRecord?.status === 'PENDING'
          ? 'The saved selection has not been confirmed. Retry that same selection.' : null;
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
      } else {
        record = null; state = 'UNAVAILABLE';
        message = 'Saved review is unavailable. No new selection or decision was submitted.';
      }
    } finally { busy = false; emit(); }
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
  function candidateScope(candidateId) {
    return { job_id: jobId, selected_review_batch_id: record.selected_review_batch_id, candidate_id: candidateId };
  }
  function updateDraft(candidateId, patch) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    if (disposed || !candidate || state === 'UNAVAILABLE') return Promise.resolve(false);
    const current = overrides.get(candidateId)?.draft || candidate.draft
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
    overrides.set(candidateId, { draft, version, unsaved: true, conflict: false });
    emit();
    const task = (draftQueues.get(candidateId) || Promise.resolve()).then(async () => {
      const generation = invalidationGeneration;
      let saved;
      try {
        saved = await client.updateDraft({ ...candidateScope(candidateId),
          expected_draft_revision: draftRevisions.get(candidateId), draft });
      } catch (error) {
        const currentLocal = overrides.get(candidateId);
        if (currentLocal) currentLocal.conflict = true;
        state = 'REFRESH_REQUIRED';
        message = error.message?.endsWith('CROSS_TAB_CONFLICT')
          ? 'Another tab changed this draft. Your text is still here. Refresh before submitting.'
          : 'This draft could not be saved in the browser. Your text is still here.';
        emit();
        return false;
      }
      draftRevisions.set(candidateId, saved.draft_revision);
      if (overrides.get(candidateId)?.version === version) {
        overrides.set(candidateId, { draft, version, unsaved: false, conflict: false });
      }
      try {
        assertCurrent(generation);
        await loadBatch(generation);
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
    draftQueues.set(candidateId, task);
    task.finally(() => { if (draftQueues.get(candidateId) === task) draftQueues.delete(candidateId); });
    return task;
  }
  function beginTerminalEdit(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const item = record?.server_view.items.find(row => row.candidate_id === candidateId);
    if (disposed || busy || saving.size || state !== 'SAVED' || !candidate || !item
      || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
      || candidate.operation?.status === 'PENDING'
      || overrides.get(candidateId)?.conflict || candidate.operation?.status === 'REBASE_REQUIRED') return;
    terminalEditors.add(candidateId);
    emit();
  }
  function closeTerminalEdit(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    if (disposed || busy || saving.has(candidateId) || !candidate || candidate.operation?.status === 'PENDING'
      || !terminalEditors.delete(candidateId)) return;
    emit();
  }
  async function decide({ candidateId, decision, revisionIntent = null }) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const item = record?.server_view.items.find(row => row.candidate_id === candidateId);
    const replacement = revisionIntent === 'REPLACE_TERMINAL';
    if (disposed || busy || saving.size || !candidate || !item || state !== 'SAVED'
      || (replacement
        ? !terminalEditors.has(candidateId)
          || !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
        : revisionIntent !== null || item.current_review_state !== 'PROPOSED')
      || overrides.get(candidateId)?.conflict
      || ['PENDING', 'REBASE_REQUIRED'].includes(candidate.operation?.status)) return;
    const draft = overrides.get(candidateId)?.draft || candidate.draft
      || { decision: null, reason: '', edited_value: null };
    saving.add(candidateId); emit();
    try {
      const saved = await updateDraft(candidateId, { decision,
        reason: draft.reason.trim() ? draft.reason : `Selected review decision: ${decision}.`,
        edited_value: decision === 'EDIT' ? draft.edited_value || clone(item.current_value) : null });
      if (!saved || disposed || state !== 'SAVED') return;
      const generation = invalidationGeneration;
      await client.prepareDecision({ ...candidateScope(candidateId),
        expected_draft_revision: draftRevisions.get(candidateId),
        ...(replacement ? { revision_intent: 'REPLACE_TERMINAL' } : {}) });
      assertCurrent(generation);
      await client.refreshBatch({ job_id: jobId, selected_review_batch_id: record.selected_review_batch_id });
      assertCurrent(generation);
      await loadBatch(generation);
      state = 'SAVED'; message = 'Decision saved. Any newer draft text has not been submitted.';
      if (!getState().draftsByCandidateId[candidateId]?.dirty) terminalEditors.delete(candidateId);
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        try { await loadBatch(invalidationGeneration); } catch { /* Keep the last checked group and local text. */ }
        state = 'REFRESH_REQUIRED';
        message = candidateAcknowledged(candidateId)
          ? 'Decision saved. The latest group could not be loaded. Refresh to continue.'
          : error.message?.endsWith('REBASE_REQUIRED')
          ? 'The saved review changed. Refresh it before making a new decision. Your draft is retained.'
          : 'The save could not be fully confirmed. Retry the saved request or refresh; your draft is retained.';
      }
    } finally { saving.delete(candidateId); emit(); }
  }
  async function refresh() {
    if (disposed || busy || saving.size
      || (!record && createRecord?.status !== 'ACKNOWLEDGED')) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      await Promise.all([...draftQueues.values()]);
      assertCurrent(generation);
      if (!record) await loadBatch(generation);
      await client.refreshBatch({ job_id: jobId, selected_review_batch_id: record.selected_review_batch_id });
      assertCurrent(generation);
      await loadBatch(generation);
      state = 'SAVED'; message = 'Latest saved review loaded. Unsent notes and edits are retained.';
      const currentDrafts = getState().draftsByCandidateId;
      for (const candidateId of terminalEditors) {
        if (!currentDrafts[candidateId]?.dirty && !currentDrafts[candidateId]?.pending
          && !currentDrafts[candidateId]?.conflict) terminalEditors.delete(candidateId);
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
    if (disposed || busy || saving.size || candidate?.operation?.status !== 'PENDING') return;
    const generation = invalidationGeneration;
    saving.add(candidateId); emit();
    try {
      await client.retryPending(candidateScope(candidateId));
      assertCurrent(generation);
      await client.refreshBatch({ job_id: jobId, selected_review_batch_id: record.selected_review_batch_id });
      assertCurrent(generation);
      await loadBatch(generation);
      state = 'SAVED'; message = 'The original decision is confirmed. Newer draft text has not been submitted.';
      if (!getState().draftsByCandidateId[candidateId]?.dirty) terminalEditors.delete(candidateId);
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        try { await loadBatch(invalidationGeneration); } catch { /* Keep retained text when browser storage cannot be read. */ }
        state = 'REFRESH_REQUIRED';
        message = candidateAcknowledged(candidateId)
          ? 'Decision saved. The latest group could not be loaded. Refresh to continue.'
          : 'The original decision could not be confirmed. Its saved request is retained.';
      }
    } finally { saving.delete(candidateId); emit(); }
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
  async function beginNewSelection() {
    if (disposed || busy || saving.size || draftQueues.size || terminalEditors.size || !record || state !== 'SAVED'
      || Object.values(getState().draftsByCandidateId).some(draft => draft.pending || draft.conflict || draft.dirty)) return;
    const generation = invalidationGeneration;
    const expectedBatchId = record.selected_review_batch_id;
    busy = true; emit();
    try {
      await client.beginNewSelection({ job_id: jobId,
        expected_selected_review_batch_id: expectedBatchId });
      assertCurrent(generation);
      const nextCreate = await client.readCreate({ job_id: jobId });
      assertCurrent(generation);
      if (nextCreate?.status !== 'READY_FOR_NEW_SELECTION') {
        throw controllerError('REVIEW_CREATE_BINDING_CHANGED');
      }
      createRecord = nextCreate;
      unsubscribeBatch?.(); unsubscribeBatch = null; subscribedBatchId = null;
      record = null; overrides.clear(); draftRevisions.clear(); selected.clear(); state = 'UNSAVED';
      message = 'Choose another group. Previous review decisions remain saved.';
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'REFRESH_REQUIRED'; message = 'The saved group changed. Refresh before starting another group.';
      }
    } finally { busy = false; emit(); }
  }
  async function beginNewIntent(candidateId) {
    const candidate = record?.candidates.find(row => row.candidate_id === candidateId);
    const item = record?.server_view.items.find(row => row.candidate_id === candidateId);
    const terminal = ['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item?.current_review_state);
    if (disposed || busy || saving.size || state !== 'SAVED' || !candidate
      || (item?.current_review_state !== 'PROPOSED' && !terminal)
      || candidate.operation?.status === 'PENDING'
      || !(overrides.get(candidateId)?.conflict || candidate.operation?.status === 'REBASE_REQUIRED')) return;
    const generation = invalidationGeneration;
    busy = true; emit();
    try {
      await Promise.all([...draftQueues.values()]);
      assertCurrent(generation);
      if (candidate.operation?.status === 'REBASE_REQUIRED') {
        await client.beginNewIntent({ ...candidateScope(candidateId),
          expected_decision_request_id: candidate.operation.decision_request_id });
        assertCurrent(generation);
      }
      // Only this explicit action can replace the latest saved draft with this tab's retained text.
      draftRevisions.set(candidateId, candidate.draft_revision);
      if (await updateDraft(candidateId, {}) && state === 'SAVED') {
        assertCurrent(generation);
        await loadBatch(generation);
        if (terminal) terminalEditors.add(candidateId);
        state = 'SAVED'; message = 'Your draft is ready for a new decision. Nothing has been submitted.';
      }
    } catch (error) {
      if (error.code !== 'REVIEW_EXTERNALLY_CHANGED') {
        state = 'REFRESH_REQUIRED'; message = 'The draft changed again. Refresh before starting a new decision.';
      }
    } finally { busy = false; emit(); }
  }
  return { getState, initialise, setMode, toggle, create: () => create(false), retryCreate: () => create(true),
    updateDraft, beginTerminalEdit, closeTerminalEdit, decide, refresh, beginNewIntent, retryPending,
    beginNewCreateIntent, beginNewSelection,
    dispose() { disposed = true; unsubscribeCreate?.(); unsubscribeBatch?.();
      unsubscribeCreate = null; unsubscribeBatch = null; } };
}

module.exports = { createOrdinarySelectedReviewController };
