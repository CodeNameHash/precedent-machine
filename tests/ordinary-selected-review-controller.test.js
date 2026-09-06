'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewController } = require('../lib/client/ordinary-selected-review-controller');

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'b'.repeat(64)}`;
const batchId = `ordinary-selected-review-batch:${'c'.repeat(64)}`;
const ids = ['d', 'e'].map(letter => `candidate:${letter.repeat(64)}`);
function fixture({ existing = true } = {}) {
  const diagnostics = ids.map((candidate_id, index) => ({ candidate_id,
    selected_revision_id: `revision:${String(index + 1).repeat(64)}`,
    selected_value_id: `ordinary-draft-value:${String(index + 3).repeat(64)}`,
    exception_state: index === 0 ? 'FLAGGED' : 'NONE_RECORDED' }));
  const scopeView = { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: snapshotId,
    diagnostics: { analysis_snapshot_id: snapshotId, items: diagnostics } };
  const record = { job_id: jobId, selected_review_batch_id: batchId, analysis_snapshot_id: snapshotId,
    state_revision: 0, server_view: { selected_review_batch_id: batchId, mode: 'CALIBRATION',
      assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE', store_version: 1,
      overlay_head_id: null, items: diagnostics.map(item => ({ candidate_id: item.candidate_id,
        original_selected_revision_id: item.selected_revision_id,
        original_selected_value_id: item.selected_value_id, current_displayed_revision_id: item.selected_revision_id,
        current_displayed_value_id: item.selected_value_id, current_value: { subject: 'Original proposal' },
        current_evidence_span_ids: [], current_review_state: 'PROPOSED' })) },
    candidates: ids.map(candidate_id => ({ candidate_id, draft_revision: 0,
      draft: { decision: null, reason: '', edited_value: null }, operation: null, operation_history: [] })) };
  let create = existing ? { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId } : null;
  let decisionWait = Promise.resolve();
  const calls = [];
  const client = {
    async readCreate() { calls.push('readCreate'); return structuredClone(create); },
    async readBatch() { calls.push('readBatch'); return structuredClone(record); },
    async refreshBatch() { calls.push('refreshBatch'); return structuredClone(record); },
    async prepareCreate(input) { calls.push({ create: input });
      record.server_view.mode = input.mode;
      record.server_view.items = record.server_view.items.filter(item => input.selected_candidate_ids.includes(item.candidate_id));
      record.candidates = record.candidates.filter(item => input.selected_candidate_ids.includes(item.candidate_id));
      create = { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId }; },
    async retryCreate() { calls.push('retryCreate'); create = { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId }; },
    async updateDraft(input) {
      calls.push({ draft: structuredClone(input) });
      const candidate = record.candidates.find(row => row.candidate_id === input.candidate_id);
      if (candidate.draft_revision !== input.expected_draft_revision) {
        throw new Error('ORDINARY_SELECTED_REVIEW_CLIENT_CROSS_TAB_CONFLICT');
      }
      candidate.draft = structuredClone(input.draft);
      candidate.draft_revision++;
      return structuredClone(candidate);
    },
    async prepareDecision(input) {
      calls.push({ decision: structuredClone(input) });
      const candidate = record.candidates.find(row => row.candidate_id === input.candidate_id);
      candidate.operation = { status: 'PENDING', captured_draft_revision: input.expected_draft_revision,
        decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: null };
      await decisionWait;
      candidate.operation.status = 'ACKNOWLEDGED';
      candidate.operation.acknowledgement = { overlay: { review_state: 'DEFERRED' } };
      return structuredClone(candidate.operation.acknowledgement);
    }
  };
  return { record, scopeView, calls, client,
    set create(value) { create = value; }, set decisionWait(value) { decisionWait = value; } };
}

test('restoring an optional group reads its exact scope without submitting a decision', async () => {
  const f = fixture();
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const state = controller.getState();
  assert.equal(state.state, 'SAVED');
  assert.equal(state.batch.selected_review_batch_id, batchId);
  assert.deepEqual(state.selectedCandidateIds, []);
  assert.deepEqual(f.calls, ['readCreate', 'readBatch', 'readCreate',
    'refreshBatch', 'readBatch', 'readCreate']);
});

test('a saved group for another displayed snapshot or original value stays unavailable', async () => {
  for (const mutate of [
    f => { f.record.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`; },
    f => { f.record.server_view.items[0].original_selected_value_id = `ordinary-draft-value:${'f'.repeat(64)}`; }
  ]) {
    const f = fixture();
    mutate(f);
    const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
    await controller.initialise();
    assert.equal(controller.getState().state, 'UNAVAILABLE');
    assert.equal(controller.getState().batch, null);
    assert.equal(f.calls.includes('refreshBatch'), false);
  }
});

test('review selection is explicit and exception mode permits only flagged findings', async () => {
  const f = fixture({ existing: false });
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.deepEqual(controller.getState().selectedCandidateIds, []);
  controller.toggle(ids[1]);
  controller.setMode('EXCEPTION');
  assert.deepEqual(controller.getState().selectedCandidateIds, []);
  controller.toggle(ids[1]);
  assert.deepEqual(controller.getState().selectedCandidateIds, []);
  controller.toggle(ids[0]);
  await controller.create();
  assert.deepEqual(f.calls.find(call => typeof call === 'object'), { create: {
    job_id: jobId, mode: 'EXCEPTION', selected_candidate_ids: [ids[0]] } });
  assert.equal(controller.getState().batch.items.length, 1);
  assert.equal(controller.getState().state, 'SAVED');
});

test('an uncertain restored create exposes retry without preparing another selection', async () => {
  const f = fixture({ existing: false });
  f.create = { status: 'PENDING', selected_review_batch_id: null };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().createPending, true);
  await controller.retryCreate();
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(f.calls.includes('retryCreate'), true);
  assert.equal(f.calls.some(call => typeof call === 'object'), false);
});

test('rapid comment edits persist in order and one decision click sends the latest saved draft', async () => {
  const f = fixture();
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const first = controller.updateDraft(ids[0], { reason: 'First note' });
  const second = controller.updateDraft(ids[0], { reason: 'Latest note' });
  await Promise.all([first, second]);
  assert.equal(f.record.candidates[0].draft.reason, 'Latest note');
  assert.equal(f.record.candidates[0].draft_revision, 2);
  await controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  assert.equal(f.record.candidates[0].draft.reason, 'Latest note');
  assert.equal(f.record.candidates[0].draft.decision, 'DEFER');
  assert.deepEqual(f.calls.filter(call => call.decision).map(call => call.decision.expected_draft_revision), [3]);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].dirty, false);
});

test('a terminal decision opens locally and only one explicit save submits its replacement', async () => {
  const f = fixture();
  const item = f.record.server_view.items[0];
  item.current_review_state = 'DEFERRED';
  item.current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  f.record.server_view.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
  f.record.candidates[0].operation = { status: 'ACKNOWLEDGED', captured_draft_revision: 1,
    decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: {
      overlay: { review_state: 'DEFERRED', reason: 'Saved terminal note.' }
    } };
  f.record.candidates[0].draft_revision = 1;
  f.record.candidates[0].draft = { decision: 'DEFER', reason: 'Retained unsent note.', edited_value: null };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const before = f.calls.length;
  controller.beginTerminalEdit(ids[0]);
  assert.equal(f.calls.length, before);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'Retained unsent note.');
  controller.closeTerminalEdit(ids[0]);
  assert.equal(f.calls.length, before);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, false);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'Retained unsent note.');
  controller.beginTerminalEdit(ids[0]);
  await controller.decide({ candidateId: ids[0], decision: 'ACCEPT',
    revisionIntent: 'REPLACE_TERMINAL' });
  assert.deepEqual(f.calls.filter(call => call.decision).map(call => call.decision), [{
    job_id: jobId, selected_review_batch_id: batchId, candidate_id: ids[0],
    expected_draft_revision: 2, revision_intent: 'REPLACE_TERMINAL'
  }]);
});

test('a cold terminal conflict exposes only explicit new intent before replacement', async () => {
  const f = fixture();
  const item = f.record.server_view.items[0];
  item.current_review_state = 'REJECTED';
  item.current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  f.record.server_view.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
  f.record.candidates[0].draft_revision = 2;
  f.record.candidates[0].draft = { decision: 'DEFER', reason: 'Retained cold draft.', edited_value: null };
  f.record.candidates[0].operation = { status: 'REBASE_REQUIRED', captured_draft_revision: 2,
    decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: null };
  f.client.beginNewIntent = async input => {
    f.calls.push({ newIntent: input });
    f.record.candidates[0].operation = null;
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, false);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].conflict, true);
  await controller.decide({ candidateId: ids[0], decision: 'DEFER',
    revisionIntent: 'REPLACE_TERMINAL' });
  assert.equal(f.calls.some(call => call.decision), false);
  await controller.beginNewIntent(ids[0]);
  assert.equal(f.calls.filter(call => call.newIntent).length, 1);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'Retained cold draft.');
  assert.equal(f.calls.some(call => call.decision), false);
});

test('closing a clean terminal editor is local and restores new-group availability', async () => {
  const f = fixture();
  const item = f.record.server_view.items[0];
  item.current_review_state = 'DEFERRED';
  item.current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  f.record.server_view.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
  f.record.candidates[0].operation = { status: 'ACKNOWLEDGED', captured_draft_revision: 0,
    decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: {
      overlay: { review_state: 'DEFERRED', reason: 'Saved note.' }
    } };
  f.client.beginNewSelection = async input => {
    f.calls.push({ newGroup: input }); f.create = { status: 'READY_FOR_NEW_SELECTION' };
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  controller.beginTerminalEdit(ids[0]);
  await controller.beginNewSelection();
  assert.equal(f.calls.some(call => call.newGroup), false);
  controller.closeTerminalEdit(ids[0]);
  await controller.beginNewSelection();
  assert.equal(f.calls.filter(call => call.newGroup).length, 1);
  assert.equal(controller.getState().state, 'UNSAVED');
});

test('closing one terminal editor is not blocked by another candidate save', async () => {
  const f = fixture();
  for (const [index, item] of f.record.server_view.items.entries()) {
    item.current_review_state = 'DEFERRED';
    item.current_displayed_revision_id = `reviewed-revision:${String(index + 8).repeat(64)}`;
  }
  f.record.server_view.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
  let finish;
  f.decisionWait = new Promise(resolve => { finish = resolve; });
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  controller.beginTerminalEdit(ids[0]);
  controller.beginTerminalEdit(ids[1]);
  const saving = controller.decide({ candidateId: ids[0], decision: 'ACCEPT',
    revisionIntent: 'REPLACE_TERMINAL' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].saving, true);
  controller.closeTerminalEdit(ids[0]);
  controller.closeTerminalEdit(ids[1]);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);
  assert.equal(controller.getState().draftsByCandidateId[ids[1]].editingTerminal, false);
  finish();
  await saving;
});

test('a terminal replacement conflict needs a new explicit intent after refresh', async () => {
  const f = fixture();
  const item = f.record.server_view.items[0];
  item.current_review_state = 'ACCEPTED';
  item.current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  f.record.server_view.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  controller.beginTerminalEdit(ids[0]);
  f.record.candidates[0].draft_revision++;
  f.record.candidates[0].draft.reason = 'Other tab note';
  await controller.updateDraft(ids[0], { reason: 'My replacement note' });
  await controller.refresh();
  await controller.decide({ candidateId: ids[0], decision: 'DEFER',
    revisionIntent: 'REPLACE_TERMINAL' });
  assert.equal(f.calls.some(call => call.decision), false);
  await controller.beginNewIntent(ids[0]);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].conflict, false);
  await controller.decide({ candidateId: ids[0], decision: 'DEFER',
    revisionIntent: 'REPLACE_TERMINAL' });
  assert.equal(f.calls.filter(call => call.decision).length, 1);
  assert.equal(f.calls.find(call => call.decision).decision.revision_intent, 'REPLACE_TERMINAL');
});

test('later typing survives an earlier decision acknowledgement and remains visibly unsaved', async () => {
  const f = fixture();
  let finish;
  f.decisionWait = new Promise(resolve => { finish = resolve; });
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.updateDraft(ids[0], { reason: 'Sent note' });
  const saving = controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  await new Promise(resolve => setImmediate(resolve));
  await controller.updateDraft(ids[0], { reason: 'Newer note, not submitted' });
  finish();
  await saving;
  const draft = controller.getState().draftsByCandidateId[ids[0]];
  assert.equal(draft.reason, 'Newer note, not submitted');
  assert.equal(draft.dirty, true);
  assert.equal(f.record.candidates[0].draft.reason, 'Newer note, not submitted');
});

test('a stale tab preserves its typed note without replacing a newer persisted draft', async () => {
  const f = fixture();
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  f.record.candidates[0].draft_revision++;
  f.record.candidates[0].draft.reason = 'Other tab note';
  await controller.updateDraft(ids[0], { reason: 'This tab note' });
  assert.equal(f.record.candidates[0].draft.reason, 'Other tab note');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'This tab note');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].conflict, true);
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
});

test('refresh preserves an unsent note and edit, and only explicit new intent resolves a draft conflict', async () => {
  const f = fixture();
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  f.record.candidates[0].draft_revision++;
  f.record.candidates[0].draft.reason = 'Other tab note';
  await controller.updateDraft(ids[0], { reason: 'My note', edited_value: { subject: 'My edit' }, dirty: true });
  await controller.refresh();
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'My note');
  assert.deepEqual(controller.getState().draftsByCandidateId[ids[0]].edited_value, { subject: 'My edit' });
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].conflict, true);
  assert.equal(f.record.candidates[0].draft.reason, 'Other tab note');
  await controller.decide({ candidateId: ids[0], decision: 'EDIT' });
  assert.equal(f.calls.some(call => call.decision), false);
  await controller.beginNewIntent(ids[0]);
  assert.deepEqual(f.record.candidates[0].draft, { decision: 'EDIT', reason: 'My note', edited_value: { subject: 'My edit' } });
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].conflict, false);
  assert.equal(f.calls.some(call => call.decision), false);
});

test('an uncertain decision retries its exact saved operation without submitting later typing', async () => {
  const f = fixture();
  f.client.prepareDecision = async input => {
    f.record.candidates[0].operation = { status: 'PENDING', captured_draft_revision: input.expected_draft_revision,
      decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: null };
    throw new Error('REQUEST_UNCERTAIN');
  };
  f.client.retryPending = async input => {
    f.calls.push({ retry: input });
    f.record.candidates[0].operation.status = 'ACKNOWLEDGED';
    f.record.candidates[0].operation.acknowledgement = { overlay: { review_state: 'DEFERRED' } };
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  await controller.updateDraft(ids[0], { reason: 'Later note' });
  await controller.retryPending(ids[0]);
  assert.equal(f.calls.filter(call => call.retry).length, 1);
  assert.equal(f.record.candidates[0].operation.captured_draft_revision, 1);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'Later note');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].dirty, true);
  assert.equal(controller.getState().state, 'SAVED');
});

test('a refused selection requires an explicit new selection action before another create', async () => {
  const f = fixture({ existing: false });
  f.create = { status: 'REBASE_REQUIRED', request_id: '11111111-1111-4111-8111-111111111111' };
  f.client.beginNewCreateIntent = async input => {
    f.calls.push({ newSelection: input });
    f.create = { status: 'READY_FOR_NEW_SELECTION' };
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().createConflict, true);
  controller.toggle(ids[0]);
  await controller.create();
  assert.equal(f.calls.some(call => call.create), false);
  await controller.beginNewCreateIntent();
  assert.equal(controller.getState().createConflict, false);
  assert.equal(f.calls.some(call => call.create), false);
  controller.toggle(ids[0]);
  await controller.create();
  assert.equal(f.calls.filter(call => call.create).length, 1);
});

test('starting another group is explicit and refuses to hide pending or unsent work', async () => {
  const f = fixture();
  f.client.beginNewSelection = async input => {
    f.calls.push({ newGroup: input }); f.create = { status: 'READY_FOR_NEW_SELECTION' };
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.updateDraft(ids[0], { reason: 'Keep this note' });
  await controller.beginNewSelection();
  assert.equal(controller.getState().batch.selected_review_batch_id, batchId);
  assert.equal(f.calls.some(call => call.newGroup), false);
  await controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  await controller.beginNewSelection();
  assert.equal(controller.getState().batch, null);
  assert.equal(controller.getState().state, 'UNSAVED');
  assert.equal(f.record.candidates[0].draft.reason, 'Keep this note');
  assert.deepEqual(f.calls.find(call => call.newGroup), { newGroup: {
    job_id: jobId, expected_selected_review_batch_id: batchId } });
});

test('external changes require refresh and disposal stops subscriptions and new submissions', async () => {
  const f = fixture();
  const listeners = new Map();
  f.client.subscribeCreate = (scope, fn) => { listeners.set('create', fn); return () => listeners.delete('create'); };
  f.client.subscribe = (scope, fn) => { listeners.set('batch', fn); return () => listeners.delete('batch'); };
  let emissions = 0;
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView,
    client: f.client, onChange: () => { emissions++; } });
  await controller.initialise();
  assert.equal(listeners.size, 2);
  await controller.updateDraft(ids[0], { reason: 'Keep my note' });
  listeners.get('batch')();
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  await controller.decide({ candidateId: ids[0], decision: 'ACCEPT' });
  assert.equal(f.calls.some(call => call.decision), false);
  await controller.refresh();
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'Keep my note');
  controller.dispose();
  assert.equal(listeners.size, 0);
  const previousEmissions = emissions;
  await controller.decide({ candidateId: ids[0], decision: 'ACCEPT' });
  await controller.refresh();
  await controller.updateDraft(ids[0], { reason: 'Wrong scope' });
  assert.equal(emissions, previousEmissions);
  assert.equal(f.calls.some(call => call.decision), false);
  assert.equal(f.record.candidates[0].draft.reason, 'Keep my note');
});

test('leaving a draft before local persistence completes prevents a new decision POST', async () => {
  const f = fixture();
  const update = f.client.updateDraft;
  let finish;
  const wait = new Promise(resolve => { finish = resolve; });
  f.client.updateDraft = async input => { await wait; return update(input); };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const saving = controller.decide({ candidateId: ids[0], decision: 'ACCEPT' });
  controller.dispose();
  finish();
  await saving;
  assert.equal(f.calls.some(call => call.decision), false);
});

test('a confirmed decision and a failed refresh are distinguished without resubmitting', async () => {
  const f = fixture();
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  f.client.refreshBatch = async () => { throw new Error('offline'); };
  await controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.match(controller.getState().message, /^Decision saved\./);
  assert.ok(controller.getState().draftsByCandidateId[ids[0]].acknowledgement);
  await controller.retryPending(ids[0]);
  assert.equal(f.calls.filter(call => call.decision).length, 1);
});

test('the exact pending draft is not described as newer unsent text', async () => {
  const f = fixture();
  f.record.candidates[0].draft_revision = 1;
  f.record.candidates[0].draft.reason = 'Already submitted note';
  f.record.candidates[0].operation = { status: 'PENDING', captured_draft_revision: 1,
    decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: null };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId, scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].pending, true);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].dirty, false);
});

test('an acknowledged create with an unreadable group can recover without another create request', async () => {
  const f = fixture({ existing: false });
  const readBatch = f.client.readBatch;
  let readable = false;
  f.client.readBatch = async input => {
    if (!readable) throw new Error('offline');
    return readBatch(input);
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  controller.toggle(ids[0]);
  await controller.create();
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.equal(controller.getState().batch, null);
  assert.equal(controller.getState().createPending, false);
  assert.match(controller.getState().message, /^Review group saved\./);
  await controller.create();
  assert.equal(f.calls.filter(call => call.create).length, 1);
  readable = true;
  await controller.refresh();
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(controller.getState().batch.selected_review_batch_id, batchId);
  assert.equal(f.calls.filter(call => call.create).length, 1);
});

test('a saved local draft stays saved when only the following group read fails', async () => {
  const f = fixture();
  const readBatch = f.client.readBatch;
  let readable = true;
  f.client.readBatch = async input => {
    if (!readable) throw new Error('offline');
    return readBatch(input);
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  readable = false;
  assert.equal(await controller.updateDraft(ids[0], { reason: 'Saved before read failed' }), true);
  const failedRefresh = controller.getState();
  assert.equal(f.record.candidates[0].draft.reason, 'Saved before read failed');
  assert.equal(f.record.candidates[0].draft_revision, 1);
  assert.equal(failedRefresh.state, 'REFRESH_REQUIRED');
  assert.equal(failedRefresh.draftsByCandidateId[ids[0]].conflict, false);
  assert.match(failedRefresh.message, /^Draft saved\./);
  readable = true;
  await controller.refresh();
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason, 'Saved before read failed');
});

test('an external create change cannot be overwritten by a late old-group refresh', async () => {
  const f = fixture();
  const listeners = new Map();
  let reads = 0;
  let finishRead;
  f.client.subscribeCreate = (_scope, fn) => { listeners.set('create', fn); return () => {}; };
  f.client.subscribe = (_scope, fn) => { listeners.set('batch', fn); return () => {}; };
  f.client.readBatch = async () => {
    reads++;
    if (reads === 3) return new Promise(resolve => { finishRead = resolve; });
    return structuredClone(f.record);
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const refreshing = controller.refresh();
  while (!finishRead) await new Promise(resolve => setImmediate(resolve));
  f.create = { status: 'READY_FOR_NEW_SELECTION' };
  listeners.get('create')();
  finishRead(structuredClone(f.record));
  await refreshing;
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.match(controller.getState().message, /Another tab changed/);
});

test('a changed create binding is detected even if no storage event is delivered', async () => {
  const f = fixture();
  const readBatch = f.client.readBatch;
  let reads = 0;
  f.client.readBatch = async input => {
    const value = await readBatch(input);
    if (++reads === 3) f.create = { status: 'READY_FOR_NEW_SELECTION' };
    return value;
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.refresh();
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.match(controller.getState().message, /saved selection changed/i);
});

test('pending state exposes only the exact captured decision draft, separate from newer text', async () => {
  const f = fixture();
  const decisionRequest = { action: 'append_decision', job_id: jobId,
    selected_review_batch_id: batchId, candidate_id: ids[0],
    decision_request_id: '11111111-1111-4111-8111-111111111111',
    expected_displayed_revision_id: f.scopeView.diagnostics.items[0].selected_revision_id,
    expected_displayed_value_id: f.scopeView.diagnostics.items[0].selected_value_id,
    expected_overlay_head_id: null, decision: 'DEFER', reason: 'Exact pending note' };
  f.record.candidates[0].draft_revision = 2;
  f.record.candidates[0].draft = { decision: 'DEFER', reason: 'Newer local note', edited_value: null };
  f.record.candidates[0].operation = { status: 'PENDING', captured_draft_revision: 1,
    decision_request_id: decisionRequest.decision_request_id,
    request_json: JSON.stringify(decisionRequest), acknowledgement: null };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const draft = controller.getState().draftsByCandidateId[ids[0]];
  assert.deepEqual(draft.pendingDraft, {
    decision: 'DEFER', reason: 'Exact pending note', edited_value: null
  });
  assert.equal(draft.reason, 'Newer local note');
  assert.equal(draft.dirty, true);
});
