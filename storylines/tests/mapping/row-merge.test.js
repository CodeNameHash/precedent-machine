// WP-V5-011 — row-merge (fan-in) + mapping plan behavior. Pure planner, no DB.
// Fixture mirrors the corpus-mapping-report Metsera finding: a decomposed term
// sheet stored as 5 mention rows (one per term) that are POSITIONS of one
// action — they must collapse into 1 action owning the 5 positions.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { loadCrosswalk } = require('../../lib/mapping/crosswalk');
const { planDealMapping, MAPPER_VERSION } = require('../../lib/mapping/map-corpus');

const { crosswalk } = loadCrosswalk();

const FV = 'aaaaaaaa-0000-0000-0000-00000000f001';
const ACTORS = [
  { actor_id: 'aaaaaaaa-0000-0000-0000-0000000000a1', role: 'bidder', direction: 'initiator' },
  { actor_id: 'aaaaaaaa-0000-0000-0000-0000000000a2', role: 'target', direction: 'recipient' },
];

function mention(id, start, end, span, extra = {}) {
  return {
    id,
    filing_version_id: FV,
    char_start: start,
    char_end: end,
    verbatim_span: span,
    agreement_type: null,
    channel: 'letter',
    hallucination_check_passed: true,
    unverified_reason: null,
    _extractor_version: 'extractor-v0.4.0',
    _confidence: 0.9,
    actors: ACTORS,
    ...extra,
  };
}

function occurrence(id, eventType, mentionId, date = '2025-09-20') {
  return {
    id,
    deal_id: 'metsera',
    event_type: eventType,
    date_kind: 'stated',
    date_start: date,
    date_end: date,
    channel: null,
    primary_mention_id: mentionId,
    date_method: 'stated_in_span',
  };
}

const PG = 'aaaaaaaa-0000-0000-0000-0000000000f9'; // shared proposal_group_id

function termSheetCorpus() {
  const terms = ['price_per_share', 'cvr', 'exclusivity', 'termination_fee', 'consideration_mix'];
  const occurrences = [];
  const mentions = [];
  const positions = [];
  terms.forEach((term, i) => {
    const mId = `aaaaaaaa-0000-0000-0000-0000000000m${i}`;
    const oId = `aaaaaaaa-0000-0000-0000-0000000000e${i}`;
    // 5 sibling rows over the same term-sheet narration (overlapping spans)
    mentions.push(mention(mId, 1000 + i * 10, 1400 - i * 5, `Pfizer submitted a term sheet proposing ${term}`));
    occurrences.push(occurrence(oId, 'indication_received', mId));
    positions.push({
      id: `aaaaaaaa-0000-0000-0000-0000000000p${i}`,
      occurrence_id: oId,
      mention_id: mId,
      proposal_group_id: PG,
      term_key: term,
      action_id: null,
      lineage_key: null,
    });
  });
  return {
    dealId: 'metsera',
    occurrences,
    references: [],
    mentions,
    positions,
    postures: [],
  };
}

test('fan-in: 5 decomposed term-sheet mention rows -> 1 action owning 5 positions', () => {
  const plan = planDealMapping(termSheetCorpus(), crosswalk);
  assert.equal(plan.counts.occurrences_in, 5);
  assert.equal(plan.actions.length, 1);
  const action = plan.actions[0];
  assert.equal(action.action_type, 'ioi_submitted');
  assert.equal(action.merged_from, 5);
  assert.equal(action.source_mention_ids.length, 5);
  assert.equal(action.position_ids.length, 5);
  assert.equal(plan.positions.length, 5);
  for (const p of plan.positions) assert.equal(p.action_lineage_key, action.lineage_key);
  // covering span
  assert.equal(action.char_start, 1000);
  assert.equal(action.char_end, 1400);
  assert.equal(plan.counts.merged_away, 4);
  assert.equal(plan.counts.fan_in_groups, 1);
  assert.equal(plan.counts.positions_attached, 5);
  // participants deduped across the 5 sibling rows
  assert.equal(action.participants.length, 2);
});

test('merge is keyed on proposal_group: a different group does not collapse in', () => {
  const corpus = termSheetCorpus();
  // a sixth ioi mention elsewhere in the filing with its own proposal group
  corpus.mentions.push(mention('aaaaaaaa-0000-0000-0000-0000000000m9', 9000, 9100, 'Party 2 submitted a proposal'));
  corpus.occurrences.push(occurrence('aaaaaaaa-0000-0000-0000-0000000000e9', 'indication_received', 'aaaaaaaa-0000-0000-0000-0000000000m9'));
  corpus.positions.push({
    id: 'aaaaaaaa-0000-0000-0000-0000000000p9',
    occurrence_id: 'aaaaaaaa-0000-0000-0000-0000000000e9',
    mention_id: 'aaaaaaaa-0000-0000-0000-0000000000m9',
    proposal_group_id: 'aaaaaaaa-0000-0000-0000-0000000000f8',
    term_key: 'price_per_share',
    action_id: null,
    lineage_key: null,
  });
  const plan = planDealMapping(corpus, crosswalk);
  assert.equal(plan.actions.length, 2);
});

test('plan is deterministic: same corpus -> identical lineage keys and ids', () => {
  const p1 = planDealMapping(termSheetCorpus(), crosswalk);
  const p2 = planDealMapping(termSheetCorpus(), crosswalk);
  assert.deepEqual(
    p1.actions.map((a) => [a.lineage_key, a.id, a.emission_ordinal]),
    p2.actions.map((a) => [a.lineage_key, a.id, a.emission_ordinal])
  );
  assert.equal(p1.mapperVersion, MAPPER_VERSION);
});

test('clean crosswalk row passes through 1:1 with routed attrs and columns', () => {
  const corpus = {
    dealId: 'metsera',
    occurrences: [occurrence('aaaaaaaa-0000-0000-0000-0000000000e7', 'board_meeting', 'aaaaaaaa-0000-0000-0000-0000000000m7')],
    references: [],
    mentions: [mention('aaaaaaaa-0000-0000-0000-0000000000m7', 50, 90, 'the Metsera board of directors met', { channel: 'meeting' })],
    positions: [],
    postures: [],
  };
  const plan = planDealMapping(corpus, crosswalk);
  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].action_type, 'board_met');
  assert.equal(plan.actions[0].channel, 'meeting');
  assert.equal(plan.actions[0].guard_passed, true);
});

test('BR-6 override: executed exclusivity document becomes exclusivity_granted', () => {
  const corpus = {
    dealId: 'metsera',
    occurrences: [occurrence('aaaaaaaa-0000-0000-0000-0000000000e8', 'document_agreed', 'aaaaaaaa-0000-0000-0000-0000000000m8')],
    references: [],
    mentions: [mention('aaaaaaaa-0000-0000-0000-0000000000m8', 300, 380, 'the parties executed an exclusivity agreement', { agreement_type: 'exclusivity' })],
    positions: [],
    postures: [],
  };
  const plan = planDealMapping(corpus, crosswalk);
  assert.equal(plan.actions[0].action_type, 'exclusivity_granted');
  assert.equal(plan.actions[0].agreement_type, 'exclusivity');
});

test('legacy channel value "filing" is renamed to sec_filing (amendments item 15)', () => {
  const corpus = {
    dealId: 'metsera',
    occurrences: [occurrence('aaaaaaaa-0000-0000-0000-0000000000e6', 'litigation_filed', 'aaaaaaaa-0000-0000-0000-0000000000m6')],
    references: [],
    mentions: [mention('aaaaaaaa-0000-0000-0000-0000000000m6', 500, 560, 'a complaint was filed', { channel: 'filing' })],
    positions: [],
    postures: [],
  };
  const plan = planDealMapping(corpus, crosswalk);
  assert.equal(plan.actions[0].channel, 'sec_filing');
});

test('adjudication rows are written pending with the pre-label, and listed for step 7', () => {
  const corpus = {
    dealId: 'covance',
    occurrences: [occurrence('aaaaaaaa-0000-0000-0000-0000000000e5', 'process_paused', 'aaaaaaaa-0000-0000-0000-0000000000m5', '2014-06-01')],
    references: [],
    mentions: [mention('aaaaaaaa-0000-0000-0000-0000000000m5', 700, 790, 'the parties terminated negotiations due to an inability to agree on price')],
    positions: [],
    postures: [],
  };
  const plan = planDealMapping(corpus, crosswalk);
  const a = plan.actions[0];
  assert.equal(a.action_type, 'discussions_terminated');
  assert.equal(a.pending_adjudication, true);
  assert.equal(a.guard_passed, false);
  assert.match(a.unverified_reason, /^pending_adjudication:BR-3/);
  assert.equal(plan.adjudication.length, 1);
  assert.equal(plan.adjudication[0].confidence, 'high');
  // a step-7 override applies deterministically and clears the pending flag
  const plan2 = planDealMapping(corpus, crosswalk, {
    overrides: {
      'aaaaaaaa-0000-0000-0000-0000000000e5': { action_type: 'discussions_terminated', attrs: { cause: 'price_disagreement' }, rule_ref: 'BR-3' },
    },
  });
  assert.equal(plan2.actions[0].guard_passed, true);
  assert.equal(plan2.actions[0].cause, 'price_disagreement');
  assert.equal(plan2.adjudication.length, 0);
});

test('drop-disposition rows land as open_world with candidates; retells links preserved', () => {
  const corpus = {
    dealId: 'forest-city',
    occurrences: [
      occurrence('aaaaaaaa-0000-0000-0000-0000000000e1', 'activist_opposition_filed', 'aaaaaaaa-0000-0000-0000-0000000000m1'),
      occurrence('aaaaaaaa-0000-0000-0000-0000000000e2', 'board_meeting', 'aaaaaaaa-0000-0000-0000-0000000000m2', '2018-03-05'),
      occurrence('aaaaaaaa-0000-0000-0000-0000000000e3', 'negotiation_meeting', 'aaaaaaaa-0000-0000-0000-0000000000m3', '2018-02-01'),
    ],
    references: [
      // the board meeting retells the earlier negotiation
      {
        mention_id: 'aaaaaaaa-0000-0000-0000-0000000000m4',
        occurrence_id: 'aaaaaaaa-0000-0000-0000-0000000000e3',
        reference_kind: 'recap',
        matched_by: 'deterministic',
        recapped_in_occurrence_id: 'aaaaaaaa-0000-0000-0000-0000000000e2',
      },
    ],
    mentions: [
      mention('aaaaaaaa-0000-0000-0000-0000000000m1', 10, 60, 'an opposition statement was filed'),
      mention('aaaaaaaa-0000-0000-0000-0000000000m2', 100, 160, 'the board met'),
      mention('aaaaaaaa-0000-0000-0000-0000000000m3', 200, 260, 'representatives negotiated'),
      mention('aaaaaaaa-0000-0000-0000-0000000000m4', 120, 150, 'management recapped the negotiations'),
    ],
    positions: [
      // unattached by design: null occurrence_id -> named exception, not an orphan failure
      { id: 'aaaaaaaa-0000-0000-0000-0000000000pa', occurrence_id: null, mention_id: 'aaaaaaaa-0000-0000-0000-0000000000m3', proposal_group_id: null, term_key: 'price_per_share', action_id: null, lineage_key: null },
    ],
    postures: [],
  };
  const plan = planDealMapping(corpus, crosswalk);
  const ow = plan.actions.find((a) => a.action_type === 'open_world');
  assert.ok(ow);
  assert.equal(ow.open_world.proposed_label, 'activist_opposition_filed');
  assert.equal(ow.open_world.proposed_family, 'F16');
  assert.equal(plan.counts.open_world, 1);
  // retells: board_met action -> negotiation_session_held action
  assert.equal(plan.links.length, 1);
  assert.equal(plan.links[0].link_type, 'retells');
  assert.equal(plan.links[0].confidence, 1);
  // recap mention folded into the target action's source_mention_ids (dedup preserved)
  const target = plan.actions.find((a) => a.action_type === 'negotiation_session_held');
  assert.ok(target.source_mention_ids.includes('aaaaaaaa-0000-0000-0000-0000000000m4'));
  // exception list carries the by-design unattached position with a reason
  const exc = plan.exceptions.find((e) => e.kind === 'position_unattached');
  assert.ok(exc);
  assert.match(exc.reason, /by design/);
  assert.equal(plan.counts.positions_attached, 0);
});

test('two actions on the same exact span get distinct emission ordinals and keys', () => {
  const m = mention('aaaaaaaa-0000-0000-0000-0000000000mA', 400, 480, 'the board met and the fairness opinion was delivered');
  const corpus = {
    dealId: 'dyax',
    occurrences: [
      occurrence('aaaaaaaa-0000-0000-0000-0000000000eA', 'board_meeting', 'aaaaaaaa-0000-0000-0000-0000000000mA'),
      occurrence('aaaaaaaa-0000-0000-0000-0000000000eB', 'fairness_opinion_delivered', 'aaaaaaaa-0000-0000-0000-0000000000mA'),
    ],
    references: [],
    mentions: [m],
    positions: [],
    postures: [],
  };
  const plan = planDealMapping(corpus, crosswalk);
  assert.equal(plan.actions.length, 2);
  const [a, b] = plan.actions;
  assert.notEqual(a.lineage_key, b.lineage_key);
  assert.deepEqual([a.emission_ordinal, b.emission_ordinal].sort(), [0, 1]);
});
