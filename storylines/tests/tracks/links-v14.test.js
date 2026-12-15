// WP-V5-012 (step 8) — unit proof for the v1.4 link rules added for the live
// run: R-CONTENT implements, requested-vs-given responds_to, and the
// co-emission concurrent_with pairing (docs/spec/research/taxonomy-v1.4-proposal.md
// Themes 1, 2 and 4). Conservative contract: each rule emits ONLY on its
// registered shape and records a note when it declines.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { planLinks, threadKeyOf, spanKeyOf, coEmissionPairAllowed } = require('../../lib/resolve/links');
const { planCoEmissions } = require('../../scripts/resolve/co-emissions');

const FV = '11111111-1111-4111-8111-111111111111';
const FV2 = '22222222-2222-4222-8222-222222222222';
const DEAL = 'deal-1';

function A(id, action_type, occurred_on, over = {}) {
  return {
    id,
    deal_id: DEAL,
    action_type,
    attrs: {},
    date_kind: 'stated',
    occurred_on,
    filing_version_id: FV,
    char_start: null,
    char_end: null,
    participants: [
      { party_id: 'p-target', role: 'actor', side: 'target', cardinality: 1 },
      { party_id: 'p-bidder', role: 'counterparty', side: 'bidder', cardinality: 1 },
    ],
    ...over,
  };
}

const typesOf = (plan, type) => plan.links.filter((l) => l.link_type === type);

/* ------------------------------- R-CONTENT -------------------------------- */

test('R-CONTENT: a conveyance links `implements` to the nearest preceding board authorization', () => {
  const acts = [
    A('auth-1', 'board_authorized_action', '2025-01-01'),
    A('auth-2', 'board_determination_made', '2025-02-01'),
    A('resp-1', 'proposal_response_given', '2025-03-01'),
    A('counter-1', 'counterproposal_made', '2025-03-05'),
  ];
  const plan = planLinks(DEAL, acts, {});
  const impl = typesOf(plan, 'implements');
  assert.strictEqual(impl.length, 2, 'one per conveyance');
  // NEAREST preceding, not the first.
  assert.strictEqual(impl.find((l) => l.from_action_id === 'resp-1').to_action_id, 'auth-2');
  assert.strictEqual(impl.find((l) => l.from_action_id === 'counter-1').to_action_id, 'auth-2');
});

test('R-CONTENT: no authorization before the conveyance -> no link, and a note', () => {
  const plan = planLinks(DEAL, [
    A('resp-1', 'proposal_response_given', '2025-01-01'),
    A('auth-1', 'board_authorized_action', '2025-02-01'),
  ], {});
  assert.strictEqual(typesOf(plan, 'implements').length, 0, 'never links forward in time');
  assert.ok(plan.notes.some((n) => n.startsWith('R-CONTENT:')), 'declining is recorded, not silent');
});

test('R-CONTENT: same deal is not enough — the authorization must share the thread', () => {
  const plan = planLinks(DEAL, [
    A('auth-1', 'board_authorized_action', '2025-01-01', { filing_version_id: FV2 }),
    A('resp-1', 'proposal_response_given', '2025-03-01'),
  ], {});
  assert.strictEqual(typesOf(plan, 'implements').length, 0);
  assert.notStrictEqual(threadKeyOf({ deal_id: DEAL, filing_version_id: FV }), threadKeyOf({ deal_id: DEAL, filing_version_id: FV2 }));
});

/* --------------------------- requested vs given --------------------------- */

test('requested-vs-given: grants and info link `responds_to` the preceding request', () => {
  const plan = planLinks(DEAL, [
    A('req-1', 'diligence_request_issued', '2025-01-01'),
    A('grant-1', 'diligence_access_granted', '2025-01-05'),
    A('info-1', 'diligence_information_provided', '2025-01-09'),
  ], {});
  const r = typesOf(plan, 'responds_to');
  assert.deepStrictEqual(
    r.map((l) => `${l.from_action_id}->${l.to_action_id}`).sort(),
    ['grant-1->req-1', 'info-1->req-1']
  );
});

test('requested-vs-given: a grant to an unrelated party is not an answer', () => {
  const other = {
    participants: [
      { party_id: 'p-target', role: 'actor', side: 'target', cardinality: 1 },
      { party_id: 'p-other', role: 'counterparty', side: 'bidder', cardinality: 1 },
    ],
  };
  const plan = planLinks(DEAL, [
    { ...A('req-1', 'diligence_request_issued', '2025-01-01'), participants: [{ party_id: 'p-bidder', role: 'actor', side: 'bidder', cardinality: 1 }] },
    { ...A('grant-1', 'diligence_access_granted', '2025-01-05'), ...other },
  ], {});
  assert.strictEqual(typesOf(plan, 'responds_to').length, 0);
  assert.ok(plan.notes.some((n) => n.startsWith('requested-vs-given:')));
});

/* ------------------------------ co-emission ------------------------------- */

test('co-emission: one utterance, registered pair -> concurrent_with', () => {
  const span = { filing_version_id: FV, char_start: 100, char_end: 400 };
  const plan = planLinks(DEAL, [
    A('resp-1', 'proposal_response_given', '2025-01-01', span),
    A('dl-1', 'deadline_imposed', '2025-01-01', span),
  ], {});
  const cw = typesOf(plan, 'concurrent_with');
  assert.strictEqual(cw.length, 1);
  assert.strictEqual(cw[0].to_action_id, 'dl-1', 'primary is the earliest (occurred_on, id)');
  assert.strictEqual(cw[0].from_action_id, 'resp-1');
});

test('co-emission: same span but an unregistered pair emits nothing and notes it', () => {
  const span = { filing_version_id: FV, char_start: 100, char_end: 400 };
  const plan = planLinks(DEAL, [
    A('bm-1', 'board_met', '2025-01-01', span),
    A('fo-1', 'fairness_opinion_delivered', '2025-01-01', span),
  ], {});
  assert.strictEqual(typesOf(plan, 'concurrent_with').length, 0);
  assert.ok(plan.notes.some((n) => n.startsWith('co-emission:')));
  assert.strictEqual(coEmissionPairAllowed({ action_type: 'board_met' }, { action_type: 'fairness_opinion_delivered' }), false);
});

test('co-emission: different spans are not one utterance', () => {
  const plan = planLinks(DEAL, [
    A('resp-1', 'proposal_response_given', '2025-01-01', { char_start: 100, char_end: 400 }),
    A('dl-1', 'deadline_imposed', '2025-01-01', { char_start: 401, char_end: 500 }),
  ], {});
  assert.strictEqual(typesOf(plan, 'concurrent_with').length, 0);
  assert.strictEqual(spanKeyOf({ filing_version_id: FV, char_start: 100, char_end: 400 }), `${FV}|100|400`);
  assert.strictEqual(spanKeyOf({ filing_version_id: null, char_start: 1, char_end: 2 }), null, 'spanless rows never co-emit');
});

/* --------------------- pre-registered co-emission rows -------------------- */

const SPEC_STUB = [{
  fixture_id: 'stub',
  source_occurrence_id: 'occ-1',
  deal_id: DEAL,
  source_action_type: 'process_update_given',
  source_span_probe: 'act promptly',
  ben_comment: 'soft deadline',
  emit: {
    action_type: 'deadline_imposed',
    attrs: { deadline_bindingness: 'soft', deadline_subject: 'response' },
    participants_from_source: true,
  },
  link: { link_type: 'concurrent_with', direction: 'emitted_to_source', confidence: 0.9 },
}];

test('co-emission fixtures: provenance is copied verbatim and the ordinal is the next free one', () => {
  const src = A('src-1', 'process_update_given', '2014-10-14', {
    char_start: 10, char_end: 90, verbatim_span: 'it should act promptly or the opportunity closes',
    context_start: 0, context_end: 200, extractor_version: 'x-1', guard_passed: true, confidence: 0.8,
    source_mention_ids: ['m-1'], lineage_key: 'src-lineage',
  });
  const out = planCoEmissions([src], { runId: 'run-1', specs: SPEC_STUB });
  assert.strictEqual(out.actions.length, 1);
  const row = out.actions[0];
  assert.strictEqual(row.action_type, 'deadline_imposed');
  assert.deepStrictEqual(row.attrs, { deadline_bindingness: 'soft', deadline_subject: 'response' });
  for (const f of ['filing_version_id', 'char_start', 'char_end', 'context_start', 'context_end', 'verbatim_span', 'extractor_version', 'occurred_on']) {
    assert.deepStrictEqual(row[f], src[f], `${f} copied from source`);
  }
  assert.strictEqual(row.co_emitted_from_action_id, 'src-1');
  assert.strictEqual(row.co_emission_ordinal, 1, 'source occupies ordinal 0');
  assert.strictEqual(out.links.length, 1);
  assert.strictEqual(out.links[0].link_type, 'concurrent_with');
  assert.strictEqual(out.links[0].to_action_id, 'src-1');

  // Replay stability: same input -> identical id and lineage key.
  const again = planCoEmissions([src], { runId: 'run-2', specs: SPEC_STUB });
  assert.strictEqual(again.actions[0].id, row.id);
  assert.strictEqual(again.actions[0].lineage_key, row.lineage_key);
});

test('co-emission fixtures: a missing source is reported with a typed reason, never invented', () => {
  const out = planCoEmissions([A('other', 'board_met', '2014-10-14')], { runId: 'r', specs: SPEC_STUB });
  assert.strictEqual(out.actions.length, 0);
  assert.strictEqual(out.unresolved.length, 1);
  assert.strictEqual(out.unresolved[0].reason, 'source_span_not_found');
});
