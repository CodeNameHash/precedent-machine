// WP-V5-012 (step 8) — regression proof for the phantom-track defect.
//
// II.4: tracks are one per (deal x counterparty). The original
// trackParticipantsOf() admitted EVERY non-target-side participant, so a
// bidder's officers, its law firm and its bank each spawned their own
// counterparty track. Those tracks never close, so allTracksInactive() never
// fires and the deal-level `paused` derivation dies — which is exactly how
// TopBuild lost one of its two pause/resume cycles.
//
// The fix has three parts, each proved below:
//   1. agents (typology label and/or actor kind) do not spawn tracks;
//   2. their acts are still attributed to the principal they speak for
//      (agent-side attribution) so no phase boundary is lost;
//   3. an unresolved plural placeholder ("certain parties") is not a
//      counterparty and must not hold a track open.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  loadPhaseTransitions, planTracks, trackParticipantsOf, processLabelOf,
  buildOfficerAliasSet, isOfficerAlias,
} = require('../../lib/resolve/tracks');

const table = loadPhaseTransitions();
const DEAL = 'deal-tb';

// Actor index mirroring the live shape (actors.id -> {canonical_name, actor_type}).
const ACTORS = new Map([
  ['qxo', { canonical_name: 'QXO', actor_type: 'company', is_pseudonym: false }],
  ['target', { canonical_name: 'TopBuild', actor_type: 'company', is_pseudonym: false }],
  // two officers of the bidder, plus their unmerged mis-typed long forms
  ['essaid-short', { canonical_name: 'Mr. Essaid', actor_type: 'individual', is_pseudonym: false }],
  ['essaid-long', { canonical_name: 'Ihsan Essaid', actor_type: 'company', is_pseudonym: false }],
  ['jacobs-short', { canonical_name: 'Jacobs', actor_type: 'individual', is_pseudonym: false }],
  ['jacobs-long', { canonical_name: 'Brad Jacobs', actor_type: 'company', is_pseudonym: false }],
  // bidder's counsel and bank
  ['pw', { canonical_name: 'Paul, Weiss, Rifkind, Wharton & Garrison LLP', actor_type: 'law_firm', is_pseudonym: false }],
  ['ms', { canonical_name: 'Morgan Stanley', actor_type: 'financial_advisor', is_pseudonym: false }],
  // unresolved plural placeholder vs. a legitimate pseudonym
  ['certain', { canonical_name: 'certain parties', actor_type: 'company', is_pseudonym: false }],
  ['sponsorA', { canonical_name: 'Sponsor A', actor_type: 'company', is_pseudonym: true }],
]);

const P = (party_id, over = {}) => ({ party_id, role: 'actor', side: 'bidder', cardinality: 1, cohort_note: null, ...over });

function A(id, action_type, occurred_on, participants, over = {}) {
  return { id, deal_id: DEAL, action_type, attrs: {}, date_kind: 'stated', occurred_on, participants, ...over };
}

const OPTS = { actorIndex: ACTORS };
const trackKeys = (plan) => plan.tracks.map((t) => t.key).sort();

/* ------------------- 1. agents do not spawn counterparty tracks ------------- */

test('advisors, counsel and officer aliases do not spawn counterparty tracks', () => {
  const plan = planTracks(DEAL, [
    A('a1', 'approach_made', '2025-05-13', [
      P('qxo'),
      P('essaid-long'),
      P('jacobs-long'),
      P('essaid-short', { cohort_note: 'management' }),
      P('pw', { cohort_note: 'bidder_legal_counsel' }),
      P('ms', { cohort_note: 'bidder_financial_advisor' }),
      P('target', { role: 'counterparty', side: 'target' }),
    ]),
  ], table, OPTS);
  assert.deepStrictEqual(trackKeys(plan), ['party:qxo'], 'exactly one counterparty track');
});

test('typology label alone excludes an agent even without an actor index', () => {
  const parts = [P('qxo'), P('pw', { cohort_note: 'bidder_legal_counsel' }), P('x', { cohort_note: 'management' })];
  const admitted = trackParticipantsOf({ participants: parts }).map((p) => p.party_id);
  assert.deepStrictEqual(admitted, ['qxo'], 'no actor index -> typology signal still applies');
});

test('actor kind excludes individuals, law firms and banks carrying no typology label', () => {
  const parts = [P('qxo'), P('essaid-short'), P('pw'), P('ms')];
  const admitted = trackParticipantsOf({ participants: parts }, { actorIndex: ACTORS, aliasSurnames: new Set() })
    .map((p) => p.party_id);
  assert.deepStrictEqual(admitted, ['qxo']);
});

test('officer-alias recovery is structural, not a name list', () => {
  const surnames = buildOfficerAliasSet(ACTORS);
  assert.ok(surnames.has('essaid') && surnames.has('jacobs'), 'surnames come from individual-typed actors');
  assert.strictEqual(isOfficerAlias(ACTORS.get('essaid-long'), surnames), true);
  assert.strictEqual(isOfficerAlias(ACTORS.get('jacobs-long'), surnames), true);
  // Entities are never aliases, even when a token could collide.
  assert.strictEqual(isOfficerAlias({ canonical_name: 'Jacobs Engineering Group Inc.' }, surnames), false);
  assert.strictEqual(isOfficerAlias(ACTORS.get('qxo'), surnames), false);
  assert.strictEqual(isOfficerAlias(ACTORS.get('sponsorA'), surnames), false);
});

test('`present` and `on_behalf_of` participants never carry track identity', () => {
  const parts = [
    P('qxo', { role: 'present' }),
    P('sponsorA', { role: 'on_behalf_of' }),
    P('target', { role: 'actor', side: 'target' }),
  ];
  assert.deepStrictEqual(trackParticipantsOf({ participants: parts }, OPTS), []);
});

/* ----------------- 2. the principal still gets the act attributed ---------- */

test('agent-side attribution: an officer-only pause still closes the principal track', () => {
  const plan = planTracks(DEAL, [
    A('a1', 'approach_made', '2025-05-13', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })]),
    // the pause names only officers of each side — no principal participant
    A('a2', 'discussions_paused', '2025-06-01', [
      P('essaid-short', { cohort_note: 'management' }),
      P('target-ceo', { role: 'counterparty', side: 'target', cohort_note: 'management' }),
    ]),
  ], table, OPTS);
  assert.deepStrictEqual(trackKeys(plan), ['party:qxo'], 'still one track');
  const phases = plan.trackPhases.filter((p) => p.track_key === 'party:qxo').map((p) => p.phase);
  assert.ok(phases.includes('dormant'), `officer-only pause reached the principal track (got ${phases.join(',')})`);
  assert.deepStrictEqual(plan.dealPhases.map((p) => p.phase), ['quiet_exploration', 'paused'],
    'and the deal-level pause derivation fires');
});

test('agent-side attribution declines when the side has more than one principal track', () => {
  const plan = planTracks(DEAL, [
    A('a1', 'approach_made', '2025-05-13', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })]),
    A('a2', 'approach_made', '2025-05-14', [P('sponsorA'), P('target', { role: 'counterparty', side: 'target' })]),
    A('a3', 'discussions_paused', '2025-06-01', [P('essaid-short', { cohort_note: 'management' })]),
  ], table, OPTS);
  const dormant = plan.trackPhases.filter((p) => p.phase === 'dormant');
  assert.strictEqual(dormant.length, 0, 'ambiguous attribution is declined, not guessed');
  assert.ok(plan.notes.some((n) => n.startsWith('agent-side attribution:')), 'and it is noted, never silent');
});

/* ------------------ 3. unresolved plural placeholders ---------------------- */

test('an unresolved plural placeholder is not a counterparty and cannot hold a track open', () => {
  const plan = planTracks(DEAL, [
    A('a1', 'approach_made', '2025-05-13', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })]),
    A('a2', 'market_check_outreach_made', '2025-05-20', [
      P('target', { side: 'target' }),
      P('certain', { role: 'counterparty', side: 'bidder', cohort_note: 'other' }),
    ]),
    A('a3', 'discussions_paused', '2025-06-01', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })]),
  ], table, OPTS);
  assert.ok(!plan.tracks.some((t) => t.counterparty_party_id === 'certain'), 'no placeholder track');
  assert.ok(plan.notes.some((n) => n.includes('unresolved counterparty placeholder')));
  assert.ok(plan.dealPhases.map((p) => p.phase).includes('paused'),
    'the placeholder no longer blocks the deal-level pause');
});

test('a named pseudonym and a real cohort are NOT placeholders', () => {
  const plan = planTracks(DEAL, [
    A('a1', 'approach_made', '2025-05-13', [P('sponsorA'), P('target', { role: 'counterparty', side: 'target' })]),
    A('a2', 'market_check_outreach_made', '2025-05-20', [
      P('target', { side: 'target' }),
      P('certain', { role: 'counterparty', side: 'bidder', cardinality: 12, cohort_note: '12 parties contacted' }),
    ]),
  ], table, OPTS);
  assert.ok(plan.tracks.some((t) => t.key === 'party:sponsorA'), 'pseudonyms are real counterparties');
  assert.ok(plan.tracks.some((t) => t.is_cohort && t.cardinality === 12), 'cardinality > 1 is a real cohort');
});

/* --------------------- process_scope is the seed key ----------------------- */

test('process label reads the v1.4 seed key process_scope, with process as fallback', () => {
  assert.strictEqual(processLabelOf({ attrs: { process_scope: 'divestiture' } }), 'divestiture');
  assert.strictEqual(processLabelOf({ attrs: { process: 'divestiture' } }), 'divestiture', 'fallback');
  assert.strictEqual(processLabelOf({ attrs: { process_scope: 'divestiture', process: 'divestiture' } }), 'divestiture');
  assert.strictEqual(processLabelOf({ attrs: { process_scope: 'main_deal' } }), null,
    'main_deal is the DEFAULT process — it must not fork a sibling track');
  assert.strictEqual(processLabelOf({ attrs: {} }), null);
});

test('main_deal rows land on the same track as unlabelled rows', () => {
  const plan = planTracks(DEAL, [
    A('a1', 'approach_made', '2025-05-13', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })]),
    A('a2', 'ioi_submitted', '2025-06-01', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })],
      { attrs: { process_scope: 'main_deal' } }),
    A('a3', 'ioi_submitted', '2025-06-02', [P('qxo'), P('target', { role: 'counterparty', side: 'target' })],
      { attrs: { process_scope: 'divestiture' } }),
  ], table, OPTS);
  assert.deepStrictEqual(trackKeys(plan), ['party:qxo', 'party:qxo:divestiture']);
});
