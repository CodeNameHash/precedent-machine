'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewActionDraftClient }
  = require('../lib/client/ordinary-selected-review-action-draft-client');
const { createOrdinarySelectedReviewActionDraftController }
  = require('../lib/client/ordinary-selected-review-action-draft-controller');

const job = `ordinary-analysis-job:${'1'.repeat(64)}`;
const batch = `ordinary-selected-review-batch:${'2'.repeat(64)}`;
const otherBatch = `ordinary-selected-review-batch:${'3'.repeat(64)}`;
const snapshot = `analysis-snapshot:${'4'.repeat(64)}`;
const evidence = `evidence-span:${'5'.repeat(64)}`;
const candidate = `candidate:${'6'.repeat(64)}`;
const revision = `revision:${'7'.repeat(64)}`;
const valueId = `ordinary-draft-value:${'8'.repeat(64)}`;
const ids = ['11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444'];
const locks = { request: async (_name, work) => work() };
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function draft(overrides = {}) {
  return { effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' },
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: evidence,
      evidence_span_ids: [evidence] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Accept this source-backed fact.',
    ...overrides };
}
function response(text) {
  const request = JSON.parse(text);
  return { job_id: request.job_id, analysis_snapshot_id: request.analysis_snapshot_id,
    selected_review_batch_id: request.selected_review_batch_id,
    authoring_request_id: request.authoring_request_id, effect: request.effect,
    lawyer_fact_id: `lawyer-authored-fact:${'9'.repeat(64)}`,
    authored_revision_id: `lawyer-authored-revision:${'a'.repeat(64)}`,
    prior_lawyer_fact_id: request.previous_lawyer_fact_id, concept_id: request.concept_id,
    value: request.value, primary_evidence_span_id: evidence, evidence_span_ids: [evidence],
    evidence_selection: request.evidence_selection,
    reviewed_at: '2026-09-09T12:00:00.000Z', reason: request.reason, review_state: 'ACCEPTED' };
}
function setup(transport) {
  const local = storage();
  let index = 0;
  const client = createOrdinarySelectedReviewActionDraftClient({ storage: local, locks,
    transport, uuidFactory: () => ids[index++] });
  const changes = [];
  const controller = createOrdinarySelectedReviewActionDraftController({ job_id: job,
    selected_review_batch_id: batch, analysis_snapshot_id: snapshot, client,
    onChange: state => changes.push(state) });
  return { client, controller, local, changes };
}

test('autosave calls no acceptance transport and exposes the approved explicit labels', async () => {
  let calls = 0;
  const f = setup(async text => { calls++; return response(text); });
  await f.controller.initialise();
  const added = await f.controller.createDraft(draft());
  const reclassified = await f.controller.createDraft(draft({ effect: 'RECLASSIFY_FINDING',
    source_candidate_id: candidate, expected_source_revision_id: revision,
    expected_source_value_id: valueId, concept_id: 'meeting.occurrence' }));
  assert.equal(calls, 0);
  assert.deepEqual(f.controller.getState().drafts.map(row => row.label), [
    'Add and accept source-backed fact', 'Reclassify and accept source-backed fact'
  ]);
  await Promise.all([
    f.controller.updateDraft(added, draft({ reason: 'First queued version.' })),
    f.controller.updateDraft(added, draft({ reason: 'Latest queued version.' }))
  ]);
  assert.equal(calls, 0);
  const state = f.controller.getState();
  assert.equal(state.drafts.find(row => row.draft_id === added).draft.reason,
    'Latest queued version.');
  assert.equal(state.drafts.find(row => row.draft_id === reclassified).accepted, false);
});

test('a blank form autosaves locally and cannot start acceptance', async () => {
  let calls = 0;
  const f = setup(async text => { calls++; return response(text); });
  await f.controller.initialise();
  const id = await f.controller.createDraft(draft({ concept_id: '', value: null,
    evidence_selection: null, reason: '' }));
  assert.ok(id);
  assert.equal(calls, 0);
  assert.equal(await f.controller.acceptDraft(id), null);
  assert.equal(calls, 0);
  assert.equal(f.controller.getState().drafts[0].accepted, false);
});

test('closing preserves a complete draft and reopening restores its acceptance action', async () => {
  const f = setup(async text => response(text));
  await f.controller.initialise();
  const id = await f.controller.createDraft(draft());
  assert.equal(await f.controller.setDraftClosed(id, true), true);
  assert.equal(f.controller.getState().drafts[0].closed, true);
  assert.deepEqual(f.controller.getState().drafts[0].draft, draft());
  assert.equal(await f.controller.setDraftClosed(id, false), true);
  assert.equal(f.controller.getState().drafts[0].closed, false);
});

test('explicit acceptance waits for autosave and sends the final saved draft once', async () => {
  const requests = [];
  const f = setup(async text => { requests.push(text); return response(text); });
  await f.controller.initialise();
  const id = await f.controller.createDraft(draft());
  const saving = f.controller.updateDraft(id, draft({ reason: 'Final explicit reason.' }));
  const accepted = f.controller.acceptDraft(id);
  await saving;
  const result = await accepted;
  assert.equal(result.review_state, 'ACCEPTED');
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(requests[0]).reason, 'Final explicit reason.');
  assert.equal(Object.hasOwn(JSON.parse(requests[0]), 'reviewer_id'), false);
  assert.equal(f.controller.getState().drafts[0].accepted, true);
});

test('uncertain acceptance retains exact pending bytes and drafts stay batch scoped', async () => {
  const requests = [];
  let lose = true;
  const f = setup(async text => {
    requests.push(text);
    if (lose) { lose = false; throw new Error('lost'); }
    return response(text);
  });
  await f.controller.initialise();
  const id = await f.controller.createDraft(draft());
  assert.equal(await f.controller.acceptDraft(id), null);
  assert.equal(f.controller.getState().drafts[0].pending, true);
  await f.controller.updateDraft(id, draft({ reason: 'Later unsent text.' }));
  await f.controller.retryPending(id);
  assert.equal(requests[1], requests[0]);
  assert.equal(f.controller.getState().drafts[0].draft.reason, 'Later unsent text.');
  assert.equal(f.controller.getState().drafts[0].accepted, false);
  assert.equal(f.controller.getState().drafts[0].acknowledgement, null);
  assert.equal(f.controller.getState().drafts[0].priorAcknowledgement.reason,
    'Accept this source-backed fact.');

  const other = createOrdinarySelectedReviewActionDraftController({ job_id: job,
    selected_review_batch_id: otherBatch, analysis_snapshot_id: snapshot, client: f.client });
  await other.initialise();
  assert.deepEqual(other.getState().drafts, []);
});

test('a storage failure retains text without claiming another-tab conflict', async () => {
  const f = setup(async text => response(text));
  await f.controller.initialise();
  const id = await f.controller.createDraft(draft());
  f.client.updateDraft = async () => {
    throw Object.assign(new Error('storage'), { code: 'STORAGE_WRITE_FAILED' });
  };
  assert.equal(await f.controller.updateDraft(id, draft({ reason: 'Retained locally.' })), false);
  const state = f.controller.getState();
  assert.equal(state.state, 'READY');
  assert.equal(state.drafts[0].conflict, false);
  assert.equal(state.drafts[0].dirty, true);
  assert.equal(state.drafts[0].draft.reason, 'Retained locally.');
  assert.match(state.message, /could not be saved/i);
  assert.doesNotMatch(state.message, /another tab/i);
});
