'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewController } = require('../lib/client/ordinary-selected-review-controller');
const { commitDraftAssemblyForReview } = require('../lib/client/ordinary-progressive-draft');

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
  assert.deepEqual(f.calls, ['readCreate', 'readCreate', 'readBatch', 'readCreate',
    'refreshBatch', 'readCreate', 'readBatch', 'readCreate']);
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

test('a verified cumulative draft page extends selection without recreating review state', async () => {
  const f = fixture({ existing: false });
  f.scopeView.diagnostics.items = [f.scopeView.diagnostics.items[0]];
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  controller.toggle(ids[0]);
  controller.extendVerifiedScope({ ...f.scopeView, diagnostics: {
    ...f.scopeView.diagnostics, items: fixture({ existing: false }).scopeView.diagnostics.items } });
  assert.deepEqual(controller.getState().selectedCandidateIds, [ids[0]]);
  controller.toggle(ids[1]);
  assert.deepEqual(controller.getState().selectedCandidateIds, ids);
});

test('a cumulative draft extension refuses changed prior diagnostic bindings', async () => {
  const f = fixture({ existing: false });
  f.scopeView.diagnostics.items = [f.scopeView.diagnostics.items[0]];
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.throws(() => controller.extendVerifiedScope({ ...f.scopeView, diagnostics: {
    ...f.scopeView.diagnostics, items: [{ ...f.scopeView.diagnostics.items[0],
      selected_value_id: `ordinary-draft-value:${'f'.repeat(64)}` }] } }), /REVIEW_SCOPE_MISMATCH/);
});

test('a cumulative draft extension preserves aligned automation assessment bytes', async () => {
  const f = fixture({ existing: false });
  f.scopeView.proposals = [{ candidate_id: ids[0], evidence_span_ids: [] }];
  f.scopeView.diagnostics.items = [f.scopeView.diagnostics.items[0]];
  f.scopeView.diagnostics.automation = { profile_id: 'test',
    assessments: [{ candidate_id: ids[0], eligibility: 'NOT_ELIGIBLE' }] };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const changed = structuredClone(f.scopeView);
  changed.diagnostics.automation.assessments[0].eligibility = 'ELIGIBLE';
  assert.throws(() => controller.extendVerifiedScope(changed), /REVIEW_SCOPE_MISMATCH/);
});

test('an off-page saved group is usable only after a fresh server refresh', async () => {
  const f = fixture();
  f.scopeView.diagnostics.items = [f.scopeView.diagnostics.items[0]];
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(controller.getState().batch.items.length, 2);
  assert(f.calls.indexOf('refreshBatch') < f.calls.lastIndexOf('readBatch'));
  await controller.updateDraft(ids[1], { reason: 'Off-page note.' });
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(controller.getState().draftsByCandidateId[ids[1]].reason, 'Off-page note.');
  await controller.decide({ candidateId: ids[1], decision: 'DEFER' });
  assert.equal(controller.getState().state, 'SAVED');
});

test('an off-page local group stays unavailable when fresh server refresh fails', async () => {
  const f = fixture();
  f.scopeView.diagnostics.items = [f.scopeView.diagnostics.items[0]];
  f.client.refreshBatch = async () => { f.calls.push('refreshBatch'); throw new Error('offline'); };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.equal(controller.getState().batch, null);
  assert.equal(f.calls.includes('refreshBatch'), true);
});

test('adding a verified page preserves typed and pending review work', async () => {
  const f = fixture();
  const fullItems = structuredClone(f.scopeView.diagnostics.items);
  const fullProposals = ids.map(candidate_id => ({ candidate_id, evidence_span_ids: [] }));
  const fullAssessments = ids.map(candidate_id => ({ candidate_id, eligibility: 'NOT_ELIGIBLE' }));
  f.scopeView.proposals = [fullProposals[0]];
  f.scopeView.diagnostics.items = [fullItems[0]];
  f.scopeView.diagnostics.automation = { profile_id: 'test', assessments: [fullAssessments[0]] };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.updateDraft(ids[0], { reason: 'Keep this note.' });
  let settle;
  f.decisionWait = new Promise(resolve => { settle = resolve; });
  const deciding = controller.decide({ candidateId: ids[0], decision: 'DEFER' });
  await new Promise(resolve => setImmediate(resolve));
  const before = controller.getState().draftsByCandidateId[ids[0]];
  controller.extendVerifiedScope({ ...structuredClone(f.scopeView), proposals: fullProposals,
    diagnostics: { ...structuredClone(f.scopeView.diagnostics), items: fullItems,
      automation: { profile_id: 'test', assessments: fullAssessments } } });
  const after = controller.getState().draftsByCandidateId[ids[0]];
  assert.equal(before.saving, true);
  assert.equal(after.saving, true);
  assert.equal(after.reason, 'Keep this note.');
  settle();
  await deciding;
});

test('a newly loaded page must match a fresh off-page server binding', async () => {
  const f = fixture();
  const fullItems = structuredClone(f.scopeView.diagnostics.items);
  f.scopeView.proposals = [{ candidate_id: ids[0], evidence_span_ids: [] }];
  f.scopeView.diagnostics.items = [fullItems[0]];
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.updateDraft(ids[1], { reason: 'Keep this off-page note.' });
  const currentAssembly = { loaded: 1, state: { next_cursor: 'cursor:one' },
    result: structuredClone(f.scopeView) };
  let committedAssembly = currentAssembly;
  const changed = structuredClone(fullItems[1]);
  changed.selected_value_id = `ordinary-draft-value:${'f'.repeat(64)}`;
  const conflictingScope = { ...structuredClone(f.scopeView),
    proposals: [...f.scopeView.proposals, { candidate_id: ids[1], evidence_span_ids: [] }],
    diagnostics: { ...structuredClone(f.scopeView.diagnostics),
      items: [fullItems[0], changed] } };
  const conflictingAssembly = { loaded: 2, state: { next_cursor: 'cursor:two' },
    result: conflictingScope };
  assert.throws(() => commitDraftAssemblyForReview({ current: committedAssembly,
    next: conflictingAssembly, reviewScopeAuthority: { state: 'ACTIVE',
      extendVerifiedScope: controller.extendVerifiedScope },
    commit(value) { committedAssembly = value; } }), /REVIEW_SCOPE_MISMATCH/);
  assert.equal(committedAssembly, currentAssembly);
  assert.equal(committedAssembly.state.next_cursor, 'cursor:one');
  assert.equal(controller.getState().state, 'SAVED');
  assert.equal(controller.getState().draftsByCandidateId[ids[1]].reason,
    'Keep this off-page note.');
  const validScope = { ...structuredClone(f.scopeView),
    proposals: [...f.scopeView.proposals, { candidate_id: ids[1], evidence_span_ids: [] }],
    diagnostics: { ...structuredClone(f.scopeView.diagnostics), items: fullItems } };
  const validAssembly = { loaded: 2, state: { next_cursor: 'cursor:two' }, result: validScope };
  committedAssembly = commitDraftAssemblyForReview({ current: committedAssembly,
    next: validAssembly, reviewScopeAuthority: { state: 'ACTIVE',
      extendVerifiedScope: controller.extendVerifiedScope },
    commit(value) { committedAssembly = value; } });
  assert.equal(committedAssembly, validAssembly);
  assert.equal(controller.getState().draftsByCandidateId[ids[1]].reason,
    'Keep this off-page note.');
});

test('verified pages remain readable when optional review is unavailable', () => {
  const current = { loaded: 1, state: { next_cursor: 'cursor:one' }, result: { page: 'one' } };
  const next = { loaded: 2, state: { next_cursor: 'cursor:two' }, result: { page: 'two' } };
  let committed = current;
  commitDraftAssemblyForReview({ current, next, reviewScopeAuthority: { state: 'UNAVAILABLE' },
    commit(value) { committed = value; } });
  assert.equal(committed, next);
  assert.throws(() => commitDraftAssemblyForReview({ current, next,
    reviewScopeAuthority: { state: 'PENDING' }, commit() {} }), /REVIEW_SCOPE_UNAVAILABLE/);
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

test('previous groups open without moving the active pointer and keep candidate state scoped', async () => {
  const f = fixture();
  const previousBatchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const previous = structuredClone(f.record);
  previous.selected_review_batch_id = previousBatchId;
  previous.server_view.selected_review_batch_id = previousBatchId;
  previous.server_view.mode = 'EXCEPTION';
  previous.server_view.items[0].current_review_state = 'REJECTED';
  previous.server_view.items[0].current_displayed_revision_id = `reviewed-revision:${'7'.repeat(64)}`;
  previous.candidates[0].draft_revision = 1;
  previous.candidates[0].draft = { decision: 'REJECT', reason: 'Previous group note.',
    edited_value: null };
  previous.candidates[0].operation = { status: 'ACKNOWLEDGED', captured_draft_revision: 1,
    decision_request_id: '77777777-7777-4777-8777-777777777777', acknowledgement: {
      overlay: { review_state: 'REJECTED', reason: 'Previous group note.' }
    } };
  previous.candidates[1].draft_revision = 1;
  previous.candidates[1].draft = { decision: 'DEFER', reason: 'Pending previous request.',
    edited_value: null };
  previous.candidates[1].operation = { status: 'PENDING', captured_draft_revision: 1,
    decision_request_id: '66666666-6666-4666-8666-666666666666', acknowledgement: null,
    request_json: JSON.stringify({ decision: 'DEFER', reason: 'Pending previous request.' }) };
  f.record.server_view.items[0].current_review_state = 'DEFERRED';
  f.record.server_view.items[0].current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  f.record.candidates[0].draft = { decision: 'DEFER', reason: 'Current group note.', edited_value: null };
  const create = { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId,
    request_json: JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids }), history: [{
    status: 'ACKNOWLEDGED', selected_review_batch_id: previousBatchId,
    request_json: JSON.stringify({ mode: 'EXCEPTION', selected_candidate_ids: [ids[0]] })
  }] };
  f.create = create;
  const records = new Map([[batchId, f.record], [previousBatchId, previous]]);
  const replayRequestId = '55555555-5555-4555-8555-555555555555';
  const replayByBatch = new Map([[batchId, { operation: { status: 'PENDING',
    replay_request_id: replayRequestId, request_json: '{}', acknowledgement: null }, history: [] }],
  [previousBatchId, null]]);
  f.client.readReplay = async input => structuredClone(
    replayByBatch.get(input.target_selected_review_batch_id));
  f.client.readBatch = async input => {
    f.calls.push({ readGroup: input.selected_review_batch_id });
    return structuredClone(records.get(input.selected_review_batch_id));
  };
  f.client.refreshBatch = async input => {
    f.calls.push({ refreshGroup: input.selected_review_batch_id });
    return structuredClone(records.get(input.selected_review_batch_id));
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().correctionReuse.state, 'PENDING');
  controller.beginTerminalEdit(ids[0]);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);
  const pointerBefore = structuredClone(create);

  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  let state = controller.getState();
  assert.equal(state.activeSelectedReviewBatchId, batchId);
  assert.equal(state.displayedSelectedReviewBatchId, previousBatchId);
  assert.deepEqual(state.reviewGroups.map(group => ({ id: group.selected_review_batch_id,
    current: group.isCurrent, displayed: group.isDisplayed, mode: group.mode,
    count: group.selectedCandidateCount })), [
    { id: batchId, current: true, displayed: false, mode: 'CALIBRATION', count: 2 },
    { id: previousBatchId, current: false, displayed: true, mode: 'EXCEPTION', count: 1 }
  ]);
  assert.equal(state.draftsByCandidateId[ids[0]].reason, 'Previous group note.');
  assert.equal(state.draftsByCandidateId[ids[0]].editingTerminal, false);
  assert.equal(state.draftsByCandidateId[ids[1]].pending, true);
  assert.equal(state.draftsByCandidateId[ids[1]].pendingDraft.reason, 'Pending previous request.');
  assert.equal(state.correctionReuse.state, 'IDLE');
  controller.beginTerminalEdit(ids[0]);
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);

  await controller.showCurrentReview();
  state = controller.getState();
  assert.equal(state.displayedSelectedReviewBatchId, batchId);
  assert.equal(state.draftsByCandidateId[ids[0]].reason, 'Current group note.');
  assert.equal(state.draftsByCandidateId[ids[0]].editingTerminal, true);
  assert.equal(state.draftsByCandidateId[ids[1]].pending, false);
  assert.equal(state.correctionReuse.state, 'PENDING');
  assert.equal(state.correctionReuse.operation.replay_request_id, replayRequestId);
  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].editingTerminal, true);
  assert.equal(controller.getState().draftsByCandidateId[ids[1]].pending, true);
  assert.deepEqual(create, pointerBefore);
  assert.equal(f.calls.filter(call => call.refreshGroup === previousBatchId).length, 2);
});

test('explicit retain and start archives only a fully persisted terminal draft', async () => {
  const f = fixture();
  const item = f.record.server_view.items[0];
  item.current_review_state = 'DEFERRED';
  item.current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  f.record.server_view.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
  f.record.candidates[0].draft_revision = 1;
  f.record.candidates[0].draft = { decision: 'DEFER', reason: 'Saved decision.', edited_value: null };
  f.record.candidates[0].operation = { status: 'ACKNOWLEDGED', captured_draft_revision: 1,
    decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: {
      overlay: { review_state: 'DEFERRED', reason: 'Saved decision.' }
    } };
  const createRequest = JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids });
  f.create = { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId,
    request_json: createRequest, history: [] };
  f.client.beginNewSelection = async input => {
    f.calls.push({ newGroup: structuredClone(input) });
    f.create = { status: 'READY_FOR_NEW_SELECTION', selected_review_batch_id: batchId,
      request_json: createRequest, history: [{ status: 'ACKNOWLEDGED',
        selected_review_batch_id: batchId, request_json: createRequest }] };
  };
  const emitted = [];
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client, onChange: value => emitted.push(value) });
  await controller.initialise();
  await controller.updateDraft(ids[0], { decision: 'EDIT', reason: 'Retain this later draft.',
    edited_value: { subject: 'Retained edit' } });
  assert.equal(controller.getState().canRetainTerminalDrafts, true);
  assert.equal(emitted.at(-1).canRetainTerminalDrafts, true);
  await controller.beginNewSelection({ preserveTerminalDrafts: true });
  assert.deepEqual(f.calls.find(call => call.newGroup).newGroup, { job_id: jobId,
    expected_selected_review_batch_id: batchId, preserve_terminal_drafts: true });
  assert.equal(controller.getState().state, 'UNSAVED');
  assert.equal(controller.getState().batch, null);
  assert.equal(controller.getState().reviewGroups.length, 1);

  await controller.openReviewGroup({ selected_review_batch_id: batchId });
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason,
    'Retain this later draft.');
  assert.deepEqual(controller.getState().draftsByCandidateId[ids[0]].edited_value,
    { subject: 'Retained edit' });
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].dirty, true);
});

test('retain and start refuses proposed, pending, conflicted and failed-save drafts', async () => {
  for (const kind of ['PROPOSED', 'PENDING', 'REBASE_REQUIRED']) {
    const f = fixture();
    const item = f.record.server_view.items[0];
    item.current_review_state = kind === 'PROPOSED' ? 'PROPOSED' : 'DEFERRED';
    if (item.current_review_state === 'DEFERRED') {
      item.current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
    }
    f.record.candidates[0].draft_revision = 2;
    f.record.candidates[0].draft = { decision: 'DEFER', reason: `${kind} draft.`, edited_value: null };
    f.record.candidates[0].operation = { status: kind === 'PROPOSED' ? 'ACKNOWLEDGED' : kind,
      captured_draft_revision: 1, decision_request_id: '11111111-1111-4111-8111-111111111111',
      acknowledgement: kind === 'PROPOSED' ? { overlay: { review_state: 'DEFERRED' } } : null };
    f.client.beginNewSelection = async input => { f.calls.push({ newGroup: input }); };
    const controller = createOrdinarySelectedReviewController({ job_id: jobId,
      scopeView: f.scopeView, client: f.client });
    await controller.initialise();
    assert.equal(controller.getState().canRetainTerminalDrafts, false);
    await controller.beginNewSelection({ preserveTerminalDrafts: true });
    assert.equal(f.calls.some(call => call.newGroup), false);
  }

  const failed = fixture();
  failed.record.server_view.items[0].current_review_state = 'DEFERRED';
  failed.record.server_view.items[0].current_displayed_revision_id = `reviewed-revision:${'8'.repeat(64)}`;
  failed.record.candidates[0].operation = { status: 'ACKNOWLEDGED', captured_draft_revision: 0,
    decision_request_id: '11111111-1111-4111-8111-111111111111', acknowledgement: {
      overlay: { review_state: 'DEFERRED' }
    } };
  failed.client.updateDraft = async () => { throw new Error('storage failed'); };
  failed.client.beginNewSelection = async input => { failed.calls.push({ newGroup: input }); };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: failed.scopeView, client: failed.client });
  await controller.initialise();
  await controller.updateDraft(ids[0], { reason: 'Not stored.' });
  assert.equal(controller.getState().canRetainTerminalDrafts, false);
  await controller.beginNewSelection({ preserveTerminalDrafts: true });
  assert.equal(failed.calls.some(call => call.newGroup), false);
});

test('historical membership lost during a read keeps the displayed group and sends no request', async () => {
  const f = fixture();
  const previousBatchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const previous = structuredClone(f.record);
  previous.selected_review_batch_id = previousBatchId;
  previous.server_view.selected_review_batch_id = previousBatchId;
  const currentRequest = JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids });
  const previousRequest = JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids });
  let create = { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId,
    request_json: currentRequest, history: [{ status: 'ACKNOWLEDGED',
      selected_review_batch_id: previousBatchId, request_json: previousRequest }] };
  f.create = create;
  const readBatch = f.client.readBatch;
  f.client.readBatch = async input => {
    if (input.selected_review_batch_id !== previousBatchId) return readBatch(input);
    f.calls.push({ historicalRead: previousBatchId });
    create = { ...create, history: [] };
    f.create = create;
    return structuredClone(previous);
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const displayedBefore = controller.getState().displayedSelectedReviewBatchId;
  const refreshesBefore = f.calls.filter(call => call === 'refreshBatch').length;
  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.equal(controller.getState().displayedSelectedReviewBatchId, displayedBefore);
  assert.equal(f.calls.filter(call => call === 'refreshBatch').length, refreshesBefore);
  assert.equal(f.calls.some(call => call.decision || call.create || call.newGroup), false);
});

test('opening history does not change a pending new selection mode or candidates', async () => {
  const f = fixture();
  const previousBatchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const previous = structuredClone(f.record);
  previous.selected_review_batch_id = previousBatchId;
  previous.server_view.selected_review_batch_id = previousBatchId;
  previous.server_view.mode = 'EXCEPTION';
  const request = JSON.stringify({ mode: 'EXCEPTION', selected_candidate_ids: [ids[0]] });
  f.create = { status: 'READY_FOR_NEW_SELECTION', selected_review_batch_id: previousBatchId,
    request_json: request, history: [{ status: 'ACKNOWLEDGED',
      selected_review_batch_id: previousBatchId, request_json: request }] };
  f.client.readBatch = async () => structuredClone(previous);
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  controller.toggle(ids[1]);
  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  await controller.showCurrentReview();
  assert.equal(controller.getState().mode, 'CALIBRATION');
  assert.deepEqual(controller.getState().selectedCandidateIds, [ids[1]]);
});

test('returning to new selection cannot overtake a draft save started during its pointer read', async () => {
  const f = fixture();
  const previousBatchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const previous = structuredClone(f.record);
  previous.selected_review_batch_id = previousBatchId;
  previous.server_view.selected_review_batch_id = previousBatchId;
  const request = JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids });
  const ready = { status: 'READY_FOR_NEW_SELECTION', selected_review_batch_id: previousBatchId,
    request_json: request, history: [{ status: 'ACKNOWLEDGED',
      selected_review_batch_id: previousBatchId, request_json: request }] };
  f.create = ready;
  f.client.readBatch = async () => structuredClone(previous);
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  let finishPointerRead;
  let pointerReads = 0;
  const readCreate = f.client.readCreate;
  f.client.readCreate = async () => {
    pointerReads++;
    return new Promise(resolve => { finishPointerRead = resolve; });
  };
  const updateDraft = f.client.updateDraft;
  let finishDraftSave;
  f.client.updateDraft = async input => {
    await new Promise(resolve => { finishDraftSave = resolve; });
    return updateDraft(input);
  };
  const returning = controller.showCurrentReview();
  while (!finishPointerRead) await new Promise(resolve => setImmediate(resolve));
  await controller.showCurrentReview();
  assert.equal(pointerReads, 1);
  const saving = controller.updateDraft(ids[0], { reason: 'Save started during pointer read.' });
  while (!finishDraftSave) await new Promise(resolve => setImmediate(resolve));
  finishPointerRead(structuredClone(ready));
  await returning;
  assert.equal(controller.getState().displayedSelectedReviewBatchId, previousBatchId);
  f.client.readCreate = readCreate;
  finishDraftSave();
  await saving;
  assert.equal(controller.getState().draftsByCandidateId[ids[0]].reason,
    'Save started during pointer read.');
});

test('returning to new selection cannot erase a draft failure settled during its pointer read', async () => {
  const f = fixture();
  const previousBatchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const previous = structuredClone(f.record);
  previous.selected_review_batch_id = previousBatchId;
  previous.server_view.selected_review_batch_id = previousBatchId;
  const request = JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids });
  const ready = { status: 'READY_FOR_NEW_SELECTION', selected_review_batch_id: previousBatchId,
    request_json: request, history: [{ status: 'ACKNOWLEDGED',
      selected_review_batch_id: previousBatchId, request_json: request }] };
  f.create = ready;
  f.client.readBatch = async () => structuredClone(previous);
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  await controller.openReviewGroup({ selected_review_batch_id: previousBatchId });
  let finishPointerRead;
  f.client.readCreate = async () => new Promise(resolve => { finishPointerRead = resolve; });
  f.client.updateDraft = async () => { throw new Error('storage failed'); };
  const returning = controller.showCurrentReview();
  while (!finishPointerRead) await new Promise(resolve => setImmediate(resolve));
  assert.equal(await controller.updateDraft(ids[0], {
    reason: 'Failed note retained during pointer read.',
  }), false);
  await new Promise(resolve => setImmediate(resolve));
  finishPointerRead(structuredClone(ready));
  await returning;
  const state = controller.getState();
  assert.equal(state.displayedSelectedReviewBatchId, previousBatchId);
  assert.equal(state.state, 'REFRESH_REQUIRED');
  assert.equal(state.draftsByCandidateId[ids[0]].reason,
    'Failed note retained during pointer read.');
});

test('a late older create event cannot replace the newest active group index', async () => {
  const f = fixture();
  let onCreateChange;
  f.client.subscribeCreate = (_scope, listener) => {
    onCreateChange = listener;
    return () => {};
  };
  const originalRequest = JSON.stringify({ mode: 'CALIBRATION', selected_candidate_ids: ids });
  const original = { status: 'ACKNOWLEDGED', selected_review_batch_id: batchId,
    request_json: originalRequest, history: [] };
  f.create = original;
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const nextBatchId = `ordinary-selected-review-batch:${'6'.repeat(64)}`;
  const nextRequest = JSON.stringify({ mode: 'EXCEPTION', selected_candidate_ids: [ids[0]] });
  const newest = { status: 'ACKNOWLEDGED', selected_review_batch_id: nextBatchId,
    request_json: nextRequest, history: [{ status: 'ACKNOWLEDGED',
      selected_review_batch_id: batchId, request_json: originalRequest }] };
  let finishOldRead;
  let eventReads = 0;
  f.client.readCreate = async () => {
    if (++eventReads === 1) return new Promise(resolve => { finishOldRead = resolve; });
    return structuredClone(newest);
  };
  onCreateChange();
  while (!finishOldRead) await new Promise(resolve => setImmediate(resolve));
  onCreateChange();
  await new Promise(resolve => setImmediate(resolve));
  finishOldRead(structuredClone(original));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controller.getState().activeSelectedReviewBatchId, nextBatchId);
  assert.equal(controller.getState().displayedSelectedReviewBatchId, batchId);
  assert.equal(controller.getState().state, 'SAVED');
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

test('publication is available only for a clean saved review and opens from one acknowledgement', async () => {
  const f = fixture();
  f.scopeView.diagnostics.items = [f.scopeView.diagnostics.items[0]];
  f.record.server_view.items[0].current_review_state = 'ACCEPTED';
  f.record.server_view.items[1].current_review_state = 'DEFERRED';
  const releaseId = `storyline-release:${'7'.repeat(64)}`;
  const summary = { status: 'READY', publication_confirmation_id:
    `selected-publication-confirmation:${'8'.repeat(64)}`,
  expected_store_version: 3, expected_overlay_head_id: null, expected_active_release_id: null,
  blockers: [], included_accepted_facts: [], selected_exclusions: [], unselected_candidate_count: 0,
  relationship_outcomes: [], source_scope: null, source_gaps: [], failed_source_unit_ids: [],
  prior_version: null };
  f.client.readPublication = async () => null;
  f.client.loadPublicationSummary = async () => ({ analysis_snapshot_id: snapshotId, summary });
  f.client.preparePublication = async input => {
    f.calls.push({ publication: structuredClone(input) });
    return { storyline_release_id: releaseId };
  };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().publication.state, 'READY');
  assert.equal(controller.getState().publication.canPublish, true);
  controller.beginTerminalEdit(ids[0]);
  assert.equal(controller.getState().publication.canPublish, false);
  controller.closeTerminalEdit(ids[0]);
  assert.equal(controller.getState().publication.canPublish, true);
  controller.setAuthoredWorkBlocked(true);
  assert.equal(controller.getState().publication.canPublish, false);
  assert.equal(controller.getState().reviewGroupNavigationBlocked, true);
  controller.setAuthoredWorkBlocked(false);
  assert.equal(controller.getState().publication.canPublish, true);
  assert.equal(controller.getState().reviewGroupNavigationBlocked, false);
  await controller.publishReviewedVersion();
  assert.equal(controller.getState().publication.state, 'PUBLISHED');
  assert.equal(controller.getState().publication.acknowledgement.storyline_release_id, releaseId);
  assert.deepEqual(f.calls.filter(call => call.publication), [{ publication: {
    job_id: jobId, selected_review_batch_id: batchId,
    publication_summary: { analysis_snapshot_id: snapshotId, summary }
  } }]);
});

test('an unavailable publication summary does not hide or change the saved review', async () => {
  const f = fixture();
  f.client.readPublication = async () => null;
  f.client.loadPublicationSummary = async () => { throw new Error('offline'); };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  const state = controller.getState();
  assert.equal(state.state, 'SAVED');
  assert.equal(state.batch.selected_review_batch_id, batchId);
  assert.equal(state.publication.state, 'UNAVAILABLE');
  assert.match(state.publication.message, /saved review remains open/i);
  assert.equal(f.calls.some(call => call.decision || call.create), false);
});

test('a saved analysis link picker uses the source head and cold-retries one exact replay operation', async () => {
  const f = fixture();
  const sourceJobId = `ordinary-analysis-job:${'9'.repeat(64)}`;
  const sourceSnapshotId = `analysis-snapshot:${'8'.repeat(64)}`;
  const sourceBatchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const correctionOverlayId = `review-overlay:${'6'.repeat(64)}`;
  const sourceHeadId = `review-overlay:${'5'.repeat(64)}`;
  const group = { selected_review_batch_id: sourceBatchId, mode: 'CALIBRATION',
    created_at: '2026-09-08T14:30:00.000Z', request_id: '44444444-4444-4444-8444-444444444444',
    selected_candidate_ids: [ids[0]],
    counts: { selected: 1, proposed: 0, accepted: 1, rejected: 0, deferred: 0 } };
  const correction = { ...f.record.server_view.items[0], concept_id: 'process.material_event',
    current_value: { subject: 'Corrected earlier value' }, current_review_state: 'ACCEPTED',
    current_decision: { review_overlay_id: correctionOverlayId, decision: 'EDIT',
      reason: 'Earlier saved correction.', reviewed_at: '2026-09-08T14:31:00.000Z' } };
  let operation = null;
  let prepared;
  f.client.readReplay = async () => operation === null ? null : {
    operation: structuredClone(operation), history: [] };
  f.client.listReviewGroups = async input => {
    assert.equal(input.job_id, sourceJobId);
    return { analysis_snapshot_id: sourceSnapshotId, total_group_count: 1,
      groups: [group], next_cursor: null };
  };
  f.client.loadReviewGroup = async input => {
    assert.equal(input.job_id, sourceJobId);
    return { analysis_snapshot_id: sourceSnapshotId,
      server_view: { selected_review_batch_id: sourceBatchId, mode: 'CALIBRATION',
        assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE', store_version: 4,
        overlay_head_id: sourceHeadId, replay_issues: [], items: [correction] } };
  };
  f.client.prepareReplay = async input => {
    prepared = structuredClone(input);
    operation = { status: 'PENDING', replay_request_id: '11111111-1111-4111-8111-111111111111',
      request_json: JSON.stringify(input), acknowledgement: null };
    throw new Error('uncertain');
  };
  f.client.retryReplay = async input => {
    assert.deepEqual(input, { target_job_id: jobId, target_selected_review_batch_id: batchId });
    const result = { disposition: 'review_queue', reason: 'NO_EXACT_MATCH', match_count: 0 };
    operation = { ...operation, status: 'ACKNOWLEDGED', acknowledgement: result };
    f.record.server_view.store_version++;
    f.record.server_view.replay_issues = [{ replay_issue_id: `correction-replay-issue:${'4'.repeat(64)}`,
      reason: 'NO_EXACT_MATCH', match_count: 0 }];
    return result;
  };
  f.client.beginNewReplayIntent = async input => {
    assert.equal(input.expected_replay_request_id, operation.replay_request_id);
    if (operation.status === 'PENDING') throw new Error('pending cannot be abandoned');
    operation = null;
  };
  const first = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await first.initialise();
  await first.loadCorrectionSource(`/storylines/admin/storyline-analysis?job_id=${sourceJobId}`);
  assert.equal(first.getState().correctionReuse.state, 'GROUPS_READY');
  await first.openCorrectionSourceGroup(group);
  assert.equal(first.getState().correctionReuse.corrections[0].current_value.subject,
    'Corrected earlier value');
  await first.reuseCorrection(correction);
  assert.equal(first.getState().correctionReuse.state, 'PENDING');
  assert.equal(prepared.source_review_overlay_id, correctionOverlayId);
  assert.equal(prepared.expected_source_overlay_head_id, sourceHeadId);
  assert.notEqual(prepared.source_review_overlay_id, prepared.expected_source_overlay_head_id);

  const cold = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await cold.initialise();
  assert.equal(cold.getState().correctionReuse.state, 'PENDING');
  await cold.retryCorrectionReuse();
  const state = cold.getState();
  assert.equal(state.correctionReuse.state, 'ACKNOWLEDGED');
  assert.equal(state.batch.replay_issues[0].reason, 'NO_EXACT_MATCH');
  assert.equal(f.calls.filter(call => call === 'refreshBatch').length >= 3, true);
  await cold.beginNewCorrectionReuse();
  assert.equal(cold.getState().correctionReuse.state, 'IDLE');
});

test('a replay acknowledgement with a lost target refresh requires refresh before new intent', async () => {
  const f = fixture();
  const replayRequestId = '55555555-5555-4555-8555-555555555555';
  let operation = { status: 'PENDING', replay_request_id: replayRequestId,
    request_json: '{}', acknowledgement: null };
  let failRefresh = false;
  let retryCount = 0;
  let newIntentCount = 0;
  const refreshBatch = f.client.refreshBatch;
  f.client.readReplay = async () => ({ operation: structuredClone(operation), history: [] });
  f.client.retryReplay = async () => {
    retryCount++;
    operation = { ...operation, status: 'ACKNOWLEDGED',
      acknowledgement: { disposition: 'review_queue', reason: 'NO_EXACT_MATCH', match_count: 0 } };
    return structuredClone(operation.acknowledgement);
  };
  f.client.refreshBatch = async input => {
    if (failRefresh) throw new Error('lost target refresh');
    return refreshBatch(input);
  };
  f.client.beginNewReplayIntent = async () => { newIntentCount++; };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  assert.equal(controller.getState().correctionReuse.state, 'PENDING');
  failRefresh = true;
  await controller.retryCorrectionReuse();
  assert.equal(retryCount, 1);
  assert.equal(controller.getState().state, 'REFRESH_REQUIRED');
  assert.equal(controller.getState().correctionReuse.state, 'ACKNOWLEDGED');
  assert.match(controller.getState().correctionReuse.message, /Refresh the saved review/);
  await controller.beginNewCorrectionReuse();
  assert.equal(newIntentCount, 0);
  assert.equal(retryCount, 1);
});

test('an uncertain correction blocks publication and a new group without hiding its exact retry', async () => {
  const f = fixture();
  const replayRequestId = '55555555-5555-4555-8555-555555555555';
  const operation = { status: 'PENDING', replay_request_id: replayRequestId,
    request_json: '{"exact":"saved"}', acknowledgement: null };
  const summary = { status: 'READY', publication_confirmation_id:
    `selected-publication-confirmation:${'8'.repeat(64)}`,
  expected_store_version: 1, expected_overlay_head_id: null, expected_active_release_id: null,
  blockers: [], included_accepted_facts: [], selected_exclusions: [], unselected_candidate_count: 2,
  relationship_outcomes: [], source_scope: null, source_gaps: [], failed_source_unit_ids: [],
  prior_version: null };
  let newGroupCount = 0;
  let publicationCount = 0;
  f.client.readReplay = async () => ({ operation: structuredClone(operation), history: [] });
  f.client.readPublication = async () => null;
  f.client.loadPublicationSummary = async () => ({ analysis_snapshot_id: snapshotId, summary });
  f.client.beginNewSelection = async () => { newGroupCount++; };
  f.client.preparePublication = async () => { publicationCount++; };
  const controller = createOrdinarySelectedReviewController({ job_id: jobId,
    scopeView: f.scopeView, client: f.client });
  await controller.initialise();
  let state = controller.getState();
  assert.equal(state.correctionReuse.state, 'PENDING');
  assert.equal(state.correctionReuseTransitionBlocked, true);
  assert.equal(state.publication.state, 'READY');
  assert.equal(state.publication.canPublish, false);
  await controller.publishReviewedVersion();
  await controller.beginNewSelection();
  assert.equal(publicationCount, 0);
  assert.equal(newGroupCount, 0);
  await controller.refresh();
  state = controller.getState();
  assert.equal(state.correctionReuse.state, 'PENDING');
  assert.equal(state.correctionReuse.operation.replay_request_id, replayRequestId);
  assert.equal(state.correctionReuse.operation.request_json, '{"exact":"saved"}');
});
