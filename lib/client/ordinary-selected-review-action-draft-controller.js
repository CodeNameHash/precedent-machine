'use strict';

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const LABELS = {
  ADD_MISSING_FACT: 'Add and accept source-backed fact',
  RECLASSIFY_FINDING: 'Reclassify and accept source-backed fact',
  REVISE_AUTHORED_FACT: 'Save and accept correction'
};

function createOrdinarySelectedReviewActionDraftController({ job_id: jobId,
  selected_review_batch_id: batchId, analysis_snapshot_id: snapshotId, client,
  onChange = () => {} } = {}) {
  if (typeof jobId !== 'string' || typeof batchId !== 'string' || typeof snapshotId !== 'string'
    || !client || ['read', 'createDraft', 'updateDraft', 'prepareAcceptance', 'retryPending',
      'beginNewIntent'].some(method => typeof client[method] !== 'function')
    || typeof onChange !== 'function') throw new Error('ACTION_DRAFT_CONTROLLER_INPUT_INVALID');
  let record = null;
  let state = 'LOADING';
  let message = null;
  let disposed = false;
  let localRevision = 0;
  const overrides = new Map();
  const queues = new Map();
  const saving = new Set();
  const identity = { job_id: jobId, selected_review_batch_id: batchId };

  function getState() {
    const drafts = (record?.drafts || []).map(entry => {
      const local = overrides.get(entry.draft_id);
      const operation = entry.operation;
      const displayedDraft = local?.draft || entry.draft;
      const accepted = operation?.status === 'ACKNOWLEDGED'
        && operation.captured_draft_revision === entry.draft_revision && !local?.unsaved;
      return { draft_id: entry.draft_id, draft_revision: entry.draft_revision,
        draft: clone(displayedDraft), label: LABELS[displayedDraft.effect],
        closed: entry.closed === true,
        dirty: Boolean(local?.unsaved), saving: saving.has(entry.draft_id),
        pending: operation?.status === 'PENDING', conflict: Boolean(local?.conflict
          || operation?.status === 'REBASE_REQUIRED'),
        accepted,
        authoring_request_id: operation?.authoring_request_id || null,
        acknowledgement: accepted ? clone(operation.acknowledgement) : null,
        priorAcknowledgement: !accepted && operation?.status === 'ACKNOWLEDGED'
          ? clone(operation.acknowledgement) : null };
    });
    return { state, busy: saving.size > 0 || queues.size > 0, message,
      job_id: jobId, selected_review_batch_id: batchId,
      analysis_snapshot_id: snapshotId, drafts };
  }
  function emit() { if (!disposed) onChange(getState()); }
  async function reload() {
    record = await client.read(identity);
    if (record && record.analysis_snapshot_id !== snapshotId) {
      throw new Error('ACTION_DRAFT_SCOPE_MISMATCH');
    }
    state = 'READY';
  }
  async function initialise() {
    if (disposed) return;
    try { await reload(); message = null; }
    catch { state = 'UNAVAILABLE'; message = 'Saved action drafts could not be opened.'; }
    emit();
  }
  async function create(draft) {
    if (disposed || state !== 'READY') return null;
    try {
      const created = await client.createDraft({ ...identity, analysis_snapshot_id: snapshotId,
        draft: clone(draft) });
      await reload();
      message = 'Draft saved in this browser. No fact has been accepted.';
      emit();
      return created.draft_id;
    } catch {
      message = 'The action draft could not be saved.'; emit(); return null;
    }
  }
  function update(draftId, draft) {
    const saved = record?.drafts.find(row => row.draft_id === draftId);
    if (disposed || state !== 'READY' || !saved) return Promise.resolve(false);
    const version = ++localRevision;
    overrides.set(draftId, { draft: clone(draft), version, unsaved: true, conflict: false });
    emit();
    const task = (queues.get(draftId) || Promise.resolve()).then(async () => {
      saving.add(draftId); emit();
      try {
        const current = record?.drafts.find(row => row.draft_id === draftId);
        const updated = await client.updateDraft({ ...identity, draft_id: draftId,
          expected_draft_revision: current.draft_revision, draft: clone(draft) });
        const index = record.drafts.findIndex(row => row.draft_id === draftId);
        record.drafts[index] = updated;
        if (overrides.get(draftId)?.version === version) overrides.delete(draftId);
        message = 'Draft saved in this browser. No fact has been accepted.';
        return true;
      } catch (error) {
        const local = overrides.get(draftId);
        const conflict = error?.code === 'CROSS_TAB_CONFLICT';
        if (local) local.conflict = conflict;
        state = conflict ? 'REFRESH_REQUIRED' : state;
        message = conflict
          ? 'Another tab changed this action draft. Your unsent draft is retained.'
          : 'This draft could not be saved. Your unsent text is retained.';
        return false;
      } finally { saving.delete(draftId); emit(); }
    });
    queues.set(draftId, task);
    task.finally(() => { if (queues.get(draftId) === task) { queues.delete(draftId); emit(); } });
    return task;
  }
  async function accept(draftId) {
    if (disposed || state !== 'READY') return null;
    await (queues.get(draftId) || Promise.resolve());
    const entry = record?.drafts.find(row => row.draft_id === draftId);
    if (!entry || overrides.get(draftId)?.unsaved) return null;
    saving.add(draftId); emit();
    try {
      const result = await client.prepareAcceptance({ ...identity, draft_id: draftId,
        expected_draft_revision: entry.draft_revision });
      await reload();
      message = `${LABELS[entry.draft.effect]} completed.`;
      return result;
    } catch {
      try { await reload(); } catch { state = 'UNAVAILABLE'; }
      const current = record?.drafts.find(row => row.draft_id === draftId);
      state = current?.operation?.status === 'REBASE_REQUIRED' ? 'REFRESH_REQUIRED' : state;
      message = current?.operation?.status === 'PENDING'
        ? 'The acceptance result is uncertain. Retry the same saved request.'
        : current?.operation?.status === 'REBASE_REQUIRED'
          ? 'The reviewed facts changed. Your draft is retained for a new explicit action.'
          : 'The acceptance could not be confirmed.';
      return null;
    } finally { saving.delete(draftId); emit(); }
  }
  async function retry(draftId) {
    const entry = record?.drafts.find(row => row.draft_id === draftId);
    if (disposed || saving.size || entry?.operation?.status !== 'PENDING') return null;
    saving.add(draftId); emit();
    try {
      const result = await client.retryPending({ ...identity, draft_id: draftId });
      await reload(); message = `${LABELS[entry.draft.effect]} completed.`; return result;
    } catch {
      try { await reload(); } catch { state = 'UNAVAILABLE'; }
      message = 'The saved acceptance request could not be confirmed.'; return null;
    } finally { saving.delete(draftId); emit(); }
  }
  async function beginNew(draftId) {
    const entry = record?.drafts.find(row => row.draft_id === draftId);
    if (disposed || saving.size || entry?.operation?.status !== 'REBASE_REQUIRED') return false;
    try {
      await client.beginNewIntent({ ...identity, draft_id: draftId,
        expected_authoring_request_id: entry.operation.authoring_request_id });
      await reload(); state = 'READY';
      message = 'The retained draft is ready for a new explicit acceptance action.';
      emit(); return true;
    } catch { message = 'A new action could not be opened.'; emit(); return false; }
  }
  async function setClosed(draftId, closed) {
    const entry = record?.drafts.find(row => row.draft_id === draftId);
    if (disposed || state !== 'READY' || !entry || typeof client.setDraftClosed !== 'function'
      || typeof closed !== 'boolean'
      || ['PENDING', 'REBASE_REQUIRED'].includes(entry.operation?.status)) return false;
    try {
      await client.setDraftClosed({ ...identity, draft_id: draftId,
        expected_draft_revision: entry.draft_revision, closed });
      await reload(); message = closed ? 'Draft kept and closed.' : 'Draft reopened.';
      emit(); return true;
    } catch { message = 'The draft state could not be changed.'; emit(); return false; }
  }
  return { getState, initialise, createDraft: create, updateDraft: update,
    acceptDraft: accept, retryPending: retry, beginNewIntent: beginNew,
    setDraftClosed: setClosed,
    dispose() { disposed = true; } };
}

module.exports = { createOrdinarySelectedReviewActionDraftController };
