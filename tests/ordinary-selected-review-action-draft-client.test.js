'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySelectedReviewActionDraftClient }
  = require('../lib/client/ordinary-selected-review-action-draft-client');

const ids = {
  job: `ordinary-analysis-job:${'1'.repeat(64)}`,
  batch: `ordinary-selected-review-batch:${'2'.repeat(64)}`,
  snapshot: `analysis-snapshot:${'3'.repeat(64)}`,
  candidate: `candidate:${'4'.repeat(64)}`,
  revision: `revision:${'5'.repeat(64)}`,
  value: `ordinary-draft-value:${'6'.repeat(64)}`,
  fact: `lawyer-authored-fact:${'7'.repeat(64)}`,
  authored: `lawyer-authored-revision:${'8'.repeat(64)}`,
  overlay: `review-overlay:${'9'.repeat(64)}`,
  evidence: `evidence-span:${'a'.repeat(64)}`,
  unit: `source-unit:${'b'.repeat(64)}`
};
const uuids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '66666666-6666-4666-8666-666666666666'
];
function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    values };
}
const locks = { request: async (_name, work) => work() };
const identity = { job_id: ids.job, selected_review_batch_id: ids.batch };
function base(overrides = {}) {
  return { effect: 'ADD_MISSING_FACT', source_candidate_id: null,
    expected_source_revision_id: null, expected_source_value_id: null,
    previous_lawyer_fact_id: null, expected_authored_revision_id: null,
    expected_authored_value_id: null, concept_id: 'entity.alias',
    value: { entity_name: 'Metsera', alias: 'the Company' },
    evidence_selection: { kind: 'EXISTING_SPANS', primary_evidence_span_id: ids.evidence,
      evidence_span_ids: [ids.evidence] }, expected_overlay_head_id: null,
    expected_lawyer_fact_head_id: null, reason: 'Accept the exact source-backed fact.',
    ...overrides };
}
function reclassify(overrides = {}) {
  return base({ effect: 'RECLASSIFY_FINDING', source_candidate_id: ids.candidate,
    expected_source_revision_id: ids.revision, expected_source_value_id: ids.value,
    concept_id: 'meeting.occurrence', value: { meeting_date: null, meeting_label: 'Board meeting' },
    ...overrides });
}
function revise(overrides = {}) {
  return base({ effect: 'REVISE_AUTHORED_FACT', previous_lawyer_fact_id: ids.fact,
    expected_authored_revision_id: ids.authored, expected_authored_value_id: ids.value,
    expected_lawyer_fact_head_id: ids.fact, concept_id: 'meeting.occurrence',
    value: { meeting_date: '2025-09-04', meeting_label: 'Board meeting' }, ...overrides });
}
function acknowledgement(request, suffix = 'c') {
  return { job_id: request.job_id, analysis_snapshot_id: request.analysis_snapshot_id,
    selected_review_batch_id: request.selected_review_batch_id,
    authoring_request_id: request.authoring_request_id, effect: request.effect,
    lawyer_fact_id: `lawyer-authored-fact:${suffix.repeat(64)}`,
    authored_revision_id: `lawyer-authored-revision:${'d'.repeat(64)}`,
    prior_lawyer_fact_id: request.previous_lawyer_fact_id, concept_id: request.concept_id,
    value: request.value, primary_evidence_span_id: ids.evidence,
    evidence_span_ids: [ids.evidence], reviewed_at: '2026-09-09T12:00:00.000Z',
    evidence_selection: request.evidence_selection,
    reason: request.reason, review_state: 'ACCEPTED' };
}
function fixture({ transport = async text => acknowledgement(JSON.parse(text)) } = {}) {
  const storage = memoryStorage();
  let index = 0;
  const client = createOrdinarySelectedReviewActionDraftClient({ storage, locks, transport,
    uuidFactory: () => uuids[index++] });
  return { client, storage };
}

test('all three action shapes autosave locally and cold reopen without acceptance transport', async () => {
  let calls = 0;
  const f = fixture({ transport: async () => { calls++; throw new Error('not expected'); } });
  for (const draft of [base(), reclassify(), revise()]) {
    await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot, draft });
  }
  assert.equal(calls, 0);
  const cold = createOrdinarySelectedReviewActionDraftClient({ storage: f.storage, locks,
    transport: async () => { calls++; }, uuidFactory: () => uuids[5] });
  const saved = await cold.read(identity);
  assert.deepEqual(saved.drafts.map(row => row.draft.effect),
    ['ADD_MISSING_FACT', 'RECLASSIFY_FINDING', 'REVISE_AUTHORED_FACT']);
  assert.equal(saved.drafts.every(row => row.operation === null), true);
  const key = [...f.storage.values.keys()][0];
  const legacy = JSON.parse(f.storage.getItem(key));
  legacy.drafts.forEach(row => { delete row.closed; });
  f.storage.setItem(key, JSON.stringify(legacy));
  assert.equal((await cold.read(identity)).drafts.every(row => !Object.hasOwn(row, 'closed')), true);
  assert.equal(calls, 0);
});

test('an incomplete form autosaves and cold reopens without consuming an acceptance identity', async () => {
  const requests = [];
  const f = fixture({ transport: async text => { requests.push(text); return acknowledgement(JSON.parse(text)); } });
  const incomplete = base({ concept_id: '', value: null, evidence_selection: null, reason: '' });
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: incomplete });
  const cold = createOrdinarySelectedReviewActionDraftClient({ storage: f.storage, locks,
    transport: async text => { requests.push(text); return acknowledgement(JSON.parse(text)); },
    uuidFactory: (() => { let index = 1; return () => uuids[index++]; })() });
  assert.deepEqual((await cold.read(identity)).drafts[0].draft, incomplete);
  await assert.rejects(cold.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 }), /DRAFT_INCOMPLETE/);
  await cold.updateDraft({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, draft: base() });
  await cold.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 2 });
  assert.equal(JSON.parse(requests[0]).authoring_request_id, uuids[1]);
});

test('a complete draft can be kept closed without deletion but pending work cannot be closed', async () => {
  let lose = false;
  const f = fixture({ transport: async text => {
    if (lose) throw new Error('lost reply');
    return acknowledgement(JSON.parse(text));
  } });
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  await f.client.setDraftClosed({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, closed: true });
  let saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].closed, true);
  assert.deepEqual(saved.drafts[0].draft, base());
  await f.client.setDraftClosed({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, closed: false });
  lose = true;
  await assert.rejects(f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 }), /REQUEST_UNCERTAIN/);
  await assert.rejects(f.client.setDraftClosed({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, closed: true }), /UNSETTLED_ACTION/);
  saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].closed, false);
  assert.equal(saved.drafts[0].operation.status, 'PENDING');
});

test('a stale tab cannot close a newer draft revision', async () => {
  const f = fixture();
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  const staleRevision = created.draft_revision;
  await f.client.updateDraft({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: staleRevision, draft: base({ reason: 'Newer text.' }) });
  await assert.rejects(f.client.setDraftClosed({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: staleRevision, closed: true }), /CROSS_TAB_CONFLICT/);
  const saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].closed, false);
  assert.equal(saved.drafts[0].draft.reason, 'Newer text.');
});

test('a lost reply preserves exact request bytes and later text while retry accepts once', async () => {
  const sent = [];
  let lose = true;
  const f = fixture({ transport: async text => {
    sent.push(text);
    if (lose) { lose = false; throw new Error('lost reply'); }
    return acknowledgement(JSON.parse(text));
  } });
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  await assert.rejects(f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 }), /REQUEST_UNCERTAIN/);
  let saved = await f.client.read(identity);
  const pending = saved.drafts[0].operation;
  assert.equal(pending.status, 'PENDING');
  assert.equal(pending.authoring_request_id, uuids[1]);
  assert.equal(Object.hasOwn(JSON.parse(pending.request_json), 'reviewer_id'), false);
  assert.equal(JSON.parse(pending.request_json).job_id, ids.job);
  assert.equal(JSON.parse(pending.request_json).action, 'append_lawyer_authored_fact');

  const later = base({ reason: 'A later unsent reason remains separate.' });
  await f.client.updateDraft({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, draft: later });
  const result = await f.client.retryPending({ ...identity, draft_id: created.draft_id });
  assert.equal(result.review_state, 'ACCEPTED');
  assert.equal(sent[1], sent[0]);
  saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].draft.reason, later.reason);
  assert.equal(saved.drafts[0].operation.captured_draft_revision, 1);
  assert.equal(saved.drafts[0].draft_revision, 2);
  assert.equal(saved.drafts[0].operation.acknowledgement.reason,
    'Accept the exact source-backed fact.');
});

test('stale target keeps the draft and needs an explicit new intent before a new UUID', async () => {
  const requests = [];
  let stale = true;
  const f = fixture({ transport: async text => {
    requests.push(text);
    if (stale) {
      stale = false;
      throw Object.assign(new Error('stale'), { code: 'LAWYER_FACT_STALE_HEAD' });
    }
    return acknowledgement(JSON.parse(text), 'e');
  } });
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: reclassify() });
  await assert.rejects(f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 }), /REBASE_REQUIRED/);
  let saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].operation.status, 'REBASE_REQUIRED');
  assert.deepEqual(saved.drafts[0].draft, reclassify());
  await assert.rejects(f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 }), /REBASE_REQUIRED/);
  assert.equal(requests.length, 1);
  await f.client.beginNewIntent({ ...identity, draft_id: created.draft_id,
    expected_authoring_request_id: uuids[1] });
  await f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 });
  saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].operation.authoring_request_id, uuids[2]);
  assert.notEqual(saved.drafts[0].operation.request_json, requests[0]);
  assert.equal(saved.drafts[0].operation_history[0].authoring_request_id, uuids[1]);
});

test('cold state binds pending bytes to the exact captured draft', async () => {
  const f = fixture({ transport: async () => { throw new Error('lost'); } });
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  await assert.rejects(f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1 }), /REQUEST_UNCERTAIN/);
  const [[key, text]] = [...f.storage.values.entries()];
  const state = JSON.parse(text);
  const request = JSON.parse(state.drafts[0].operation.request_json);
  request.reason = 'Fabricated captured reason.';
  state.drafts[0].operation.request_json = JSON.stringify(request);
  f.storage.values.set(key, JSON.stringify(state));
  await assert.rejects(f.client.read(identity), /STATE_INVALID/);
});

test('acknowledgement evidence must match existing spans and the exact selected range', async () => {
  const differentEvidence = `evidence-span:${'f'.repeat(64)}`;
  const existing = fixture({ transport: async text => ({ ...acknowledgement(JSON.parse(text)),
    primary_evidence_span_id: differentEvidence, evidence_span_ids: [differentEvidence] }) });
  const first = await existing.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  await assert.rejects(existing.client.prepareAcceptance({ ...identity, draft_id: first.draft_id,
    expected_draft_revision: 1 }), /RESPONSE_INVALID/);
  assert.equal((await existing.client.read(identity)).drafts[0].operation.status, 'PENDING');

  const selectedRange = { kind: 'SOURCE_RANGE', document_id: 'document-1', source_unit_id: ids.unit,
    start_byte: 10, end_byte: 20 };
  const range = fixture({ transport: async text => ({ ...acknowledgement(JSON.parse(text)),
    evidence_selection: { ...selectedRange, end_byte: 21 } }) });
  const second = await range.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base({ evidence_selection: selectedRange }) });
  await assert.rejects(range.client.prepareAcceptance({ ...identity, draft_id: second.draft_id,
    expected_draft_revision: 1 }), /RESPONSE_INVALID/);
  assert.equal((await range.client.read(identity)).drafts[0].operation.status, 'PENDING');
});

test('definite refusal requires a new intent while unknown transport remains exactly pending', async () => {
  const definite = fixture({ transport: async () => {
    throw Object.assign(new Error('invalid evidence'), { code: 'LAWYER_FACT_EVIDENCE_INVALID' });
  } });
  const first = await definite.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  await assert.rejects(definite.client.prepareAcceptance({ ...identity, draft_id: first.draft_id,
    expected_draft_revision: 1 }), /REBASE_REQUIRED/);
  assert.equal((await definite.client.read(identity)).drafts[0].operation.status, 'REBASE_REQUIRED');

  const uncertain = fixture({ transport: async () => {
    throw Object.assign(new Error('unknown'), { code: 'SERVER_UNAVAILABLE' });
  } });
  const second = await uncertain.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base() });
  await assert.rejects(uncertain.client.prepareAcceptance({ ...identity, draft_id: second.draft_id,
    expected_draft_revision: 1 }), /REQUEST_UNCERTAIN/);
  assert.equal((await uncertain.client.read(identity)).drafts[0].operation.status, 'PENDING');
});

test('revision compare-and-swap refuses another tab without erasing either draft', async () => {
  const f = fixture();
  const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: revise() });
  await f.client.updateDraft({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, draft: revise({ reason: 'first' }) });
  await assert.rejects(f.client.updateDraft({ ...identity, draft_id: created.draft_id,
    expected_draft_revision: 1, draft: revise({ reason: 'second' }) }), /CROSS_TAB_CONFLICT/);
  const saved = await f.client.read(identity);
  assert.equal(saved.drafts[0].draft.reason, 'first');
});

test('tagged fields and evidence selection are closed', async () => {
  const f = fixture();
  for (const draft of [base({ source_candidate_id: ids.candidate }),
    reclassify({ previous_lawyer_fact_id: ids.fact }),
    revise({ source_candidate_id: ids.candidate })]) {
    const created = await f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
      draft });
    await assert.rejects(f.client.prepareAcceptance({ ...identity, draft_id: created.draft_id,
      expected_draft_revision: 1 }), /DRAFT_INCOMPLETE/);
  }
  await assert.rejects(f.client.createDraft({ ...identity, analysis_snapshot_id: ids.snapshot,
    draft: base({ evidence_selection: { kind: 'SOURCE_RANGE', document_id: 'doc',
      source_unit_id: ids.unit, start_byte: 20, end_byte: 20 } }) }), /DRAFT_INVALID/);
});
