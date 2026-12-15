// WP-V5-012 — R8 link resolver units: conservative inference (high-confidence
// only; absence over guessing), the supersession chain, expires pairing, and
// the SQL-emission mirror of lib/mapping's emitPlanSql pattern.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { planLinks, emitLinksPlanSql } = require('../../lib/resolve/links');
const { loadPhaseTransitions, planTracks, emitTracksPlanSql } = require('../../lib/resolve/tracks');

const table = loadPhaseTransitions();

const B = [
  { party_id: 'p-b', role: 'actor', side: 'bidder', cardinality: 1 },
  { party_id: 'p-t', role: 'counterparty', side: 'target', cardinality: 1 },
];
const T = [
  { party_id: 'p-t', role: 'actor', side: 'target', cardinality: 1 },
  { party_id: 'p-b', role: 'counterparty', side: 'bidder', cardinality: 1 },
];

function act(id, type, date, attrs = {}, participants = B) {
  return { id, action_type: type, attrs, date_kind: 'stated', occurred_on: date, participants };
}

test('supersedes: revised IOIs chain to the same party’s latest prior proposal', () => {
  const plan = planLinks('d', [
    act('i1', 'ioi_submitted', '2025-01-01', { revision: 'initial' }),
    act('i2', 'ioi_submitted', '2025-02-01', { revision: 'revised' }),
    act('i3', 'ioi_submitted', '2025-03-01', { revision: 'revised' }),
  ]);
  assert.deepStrictEqual(
    plan.links.map((l) => `${l.from_action_id}>${l.link_type}>${l.to_action_id}`),
    ['i2>supersedes>i1', 'i3>supersedes>i2']
  );
});

test('conservative: no prior candidate means NO link, never a guess', () => {
  const plan = planLinks('d', [
    act('lone-response', 'proposal_response_given', '2024-12-31', {}, T), // predates every proposal
    act('lone-revised', 'ioi_submitted', '2025-01-01', { revision: 'revised' }),
    act('lone-lapse', 'deadline_lapsed', '2025-01-03'),
    act('lone-match', 'match_right_exercised', '2025-01-04'),
  ]);
  // lone-match: no notice, no topping bid, but it DOES have a prior own-side
  // proposal (lone-revised) -> exactly one supersedes; everything else absent.
  assert.deepStrictEqual(
    plan.links.map((l) => `${l.from_action_id}>${l.link_type}>${l.to_action_id}`),
    ['lone-match>supersedes>lone-revised']
  );
  assert.ok(plan.notes.length >= 3, 'omissions are noted, not silent');
});

test('responds_to: a response answers the OTHER side’s latest proposal, not its own', () => {
  const plan = planLinks('d', [
    act('i1', 'ioi_submitted', '2025-01-01', { revision: 'initial' }),
    act('c1', 'counterproposal_made', '2025-01-10', {}, T),
    act('r1', 'proposal_response_given', '2025-01-20', {}),
  ]);
  const got = plan.links.map((l) => `${l.from_action_id}>${l.link_type}>${l.to_action_id}`);
  assert.ok(got.includes('c1>responds_to>i1'));
  assert.ok(got.includes('r1>responds_to>c1'), 'bidder response answers the target counter');
});

test('expires: deadline_lapsed pairs with the nearest prior deadline_imposed', () => {
  const plan = planLinks('d', [
    act('d1', 'deadline_imposed', '2025-01-01'),
    act('d2', 'deadline_imposed', '2025-02-01'),
    act('x1', 'deadline_lapsed', '2025-02-02'),
  ]);
  assert.deepStrictEqual(
    plan.links.map((l) => `${l.from_action_id}>${l.link_type}>${l.to_action_id}`),
    ['x1>expires>d2']
  );
});

test('conditioned_on: explicit reference only; dangling references are noted and omitted', () => {
  const ok = planLinks('d', [
    act('p1', 'public_statement_issued', '2025-01-02', {}, T),
    act('i1', 'ioi_submitted', '2025-01-01', { revision: 'initial', conditioned_on_action_id: 'p1' }),
  ]);
  assert.deepStrictEqual(
    ok.links.map((l) => `${l.from_action_id}>${l.link_type}>${l.to_action_id}`),
    ['i1>conditioned_on>p1']
  );
  const dangling = planLinks('d', [
    act('i1', 'ioi_submitted', '2025-01-01', { revision: 'initial', conditioned_on_action_id: 'missing' }),
  ]);
  assert.strictEqual(dangling.links.length, 0);
  assert.ok(dangling.notes.some((n) => n.includes('missing')));
});

test('retells: passthrough with endpoint checks; duplicates deduped by lineage', () => {
  const actions = [act('a1', 'board_met', '2025-01-05', {}, T), act('a0', 'ioi_submitted', '2025-01-01', {})];
  const plan = planLinks('d', actions, {
    retells: [
      { from: 'a1', to: 'a0', confidence: 1 },
      { from: 'a1', to: 'a0', confidence: 0.8 },
      { from: 'a1', to: 'gone', confidence: 1 },
    ],
  });
  assert.deepStrictEqual(
    plan.links.map((l) => `${l.from_action_id}>${l.link_type}>${l.to_action_id}`),
    ['a1>retells>a0']
  );
  assert.ok(plan.notes.some((n) => n.includes('gone')));
});

test('emitLinksPlanSql mirrors the mapping SQL pattern (idempotent, revision-guarded)', () => {
  const plan = planLinks('deal-x', [
    act('11111111-1111-4111-8111-111111111111', 'ioi_submitted', '2025-01-01', { revision: 'initial' }),
    act('22222222-2222-4222-8222-222222222222', 'ioi_submitted', '2025-02-01', { revision: 'revised' }),
  ]);
  const sql = emitLinksPlanSql(plan, { runId: '33333333-3333-4333-8333-333333333333' });
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^commit;$/m);
  assert.match(sql, /insert into pipeline_runs/);
  assert.match(sql, /'resolve'/);
  assert.match(sql, /insert into action_links/);
  assert.match(sql, /where not exists \(select 1 from action_links/);
  assert.match(sql, /on conflict on constraint v5_l2_revisions_version_uq do nothing/);
  // deterministic: same plan + run id -> same SQL (safe to re-apply)
  assert.strictEqual(sql, emitLinksPlanSql(plan, { runId: '33333333-3333-4333-8333-333333333333' }));
});

test('emitTracksPlanSql: derived tables rebuild; tracks upsert on the lineage partial index', () => {
  const plan = planTracks('deal-x', [
    act('a1', 'approach_made', '2025-01-01'),
    act('a2', 'ioi_submitted', '2025-02-01'),
  ], table, { runMeta: { runId: '44444444-4444-4444-8444-444444444444' } });
  const sql = emitTracksPlanSql(plan);
  assert.match(sql, /insert into tracks/);
  assert.match(sql, /on conflict \(lineage_key\) where superseded_by_id is null and superseded_at is null/);
  assert.match(sql, /delete from track_phases where track_id in/);
  assert.match(sql, /delete from deal_phases where deal_id = 'deal-x'/);
  assert.match(sql, /insert into track_phases/);
  assert.match(sql, /insert into deal_phases/);
  assert.match(sql, /row_version = tracks\.row_version \+ 1/);
  assert.match(sql, /insert into l2_revisions \(table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id\)\n\s*select 'tracks'/);
  assert.strictEqual(sql, emitTracksPlanSql(plan), 'deterministic emission');
});
