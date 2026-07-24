// WP-V5-012 — II.4 cohort split rule, isolated: "19 of the 44 contacted
// parties executed confidentiality agreements" spawns a child cohort track
// (cardinality 19, parent_track_id set, linked part_of); the parent's
// remainder cardinality is annotated; deal-level counts sum over LEAF tracks.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { loadPhaseTransitions, planTracks } = require('../../lib/resolve/tracks');

const table = loadPhaseTransitions();

const TARGET = { party_id: 'p-t', role: 'actor', side: 'target', cardinality: 1 };
function cohortP(card, note) {
  return { party_id: 'p-cohort', role: 'counterparty', side: 'bidder', cardinality: card, cohort_note: note };
}

const ACTIONS = [
  { id: 'c1', action_type: 'market_check_outreach_made', attrs: {}, date_kind: 'stated', occurred_on: '2017-01-10',
    participants: [TARGET, cohortP(44, '44 potential counterparties contacted')] },
  { id: 'c2', action_type: 'document_executed', attrs: {}, agreement_type: 'nda', date_kind: 'stated', occurred_on: '2017-02-28',
    participants: [TARGET, cohortP(19, 'Nineteen of the 44 executed confidentiality agreements')] },
];

test('cohort root + child split with part_of link and remainder annotation', () => {
  const plan = planTracks('fc', ACTIONS, table);

  assert.strictEqual(plan.tracks.length, 2);
  const root = plan.tracks.find((t) => t.key === 'cohort:p-cohort');
  const child = plan.tracks.find((t) => t.key === 'cohort:p-cohort:19');
  assert.ok(root && child, 'root and child cohort tracks exist');

  assert.strictEqual(root.is_cohort, true);
  assert.strictEqual(root.cardinality, 44);
  assert.strictEqual(root.parent_key, null);
  assert.strictEqual(root.has_children, true);
  assert.strictEqual(root.remainder, 25, 'parent remainder annotated (44 - 19)');
  assert.match(root.label, /remainder 25/);

  assert.strictEqual(child.is_cohort, true);
  assert.strictEqual(child.cardinality, 19);
  assert.strictEqual(child.parent_key, 'cohort:p-cohort');
  assert.strictEqual(child.parent_track_id, root.id, 'child parent_track_id resolves to the root track id');

  // part_of link from the child-spawning action to the parent track
  assert.strictEqual(plan.links.length, 1);
  const link = plan.links[0];
  assert.strictEqual(link.link_type, 'part_of');
  assert.strictEqual(link.target_kind, 'track');
  assert.strictEqual(link.from_action_id, 'c2');
  assert.strictEqual(link.to_track_key, 'cohort:p-cohort');
  assert.ok(link.lineage_key, 'link carries a lineage key');

  // phase claims land on the right tracks
  const rootPhases = plan.trackPhases.filter((p) => p.track_key === root.key);
  const childPhases = plan.trackPhases.filter((p) => p.track_key === child.key);
  assert.deepStrictEqual(rootPhases.map((p) => p.phase), ['contacted']);
  assert.deepStrictEqual(childPhases.map((p) => p.phase), ['nda_diligence']);

  // deal-level counts sum over leaf tracks only: the parent is NOT a leaf
  assert.deepStrictEqual(plan.leafTrackKeys, ['cohort:p-cohort:19']);
});

test('same-cardinality follow-up reuses the same cohort track (no spurious split)', () => {
  const plan = planTracks('d', [
    { id: 'm1', action_type: 'market_check_outreach_made', attrs: {}, date_kind: 'stated', occurred_on: '2026-02-01',
      participants: [TARGET, cohortP(6, 'anonymous market check')] },
    { id: 'm2', action_type: 'interest_declined_at_outreach', attrs: {}, date_kind: 'stated', occurred_on: '2026-02-20',
      participants: [{ ...cohortP(6, 'no interest'), role: 'actor' }, { ...TARGET, role: 'counterparty' }] },
  ], table);
  assert.strictEqual(plan.tracks.length, 1);
  assert.strictEqual(plan.links.length, 0);
  assert.deepStrictEqual(
    plan.trackPhases.map((p) => p.phase),
    ['contacted', 'declined']
  );
});

test('cohort members resolvable later: named-party actions do not disturb cohort identity', () => {
  const plan = planTracks('d', [
    { id: 'n1', action_type: 'market_check_outreach_made', attrs: {}, date_kind: 'stated', occurred_on: '2017-01-10',
      participants: [TARGET, cohortP(44, null)] },
    { id: 'n2', action_type: 'approach_made', attrs: {}, date_kind: 'stated', occurred_on: '2017-06-15',
      participants: [{ party_id: 'p-named', role: 'actor', side: 'bidder', cardinality: 1 }, { ...TARGET, role: 'counterparty' }] },
  ], table);
  const keys = plan.tracks.map((t) => t.key).sort();
  assert.deepStrictEqual(keys, ['cohort:p-cohort', 'party:p-named']);
});
