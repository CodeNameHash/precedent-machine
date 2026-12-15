// WP-V5-015 — release-replay drift (II.8), both directions.
//
// The defect scripts/publish/verify-releases.js caught: selector predicates on
// MUTABLE columns were pushed into the PostgREST fetch, so PostgREST filtered
// LIVE state and applyWatermark never saw the rows it was meant to rewind.
// Two observed directions, both pinned here:
//   (a) a row corrected away since a release VANISHED from that release's own
//       published answer (r2 published 7 flagship rows, answered 5);
//   (b) a row that only matches live LEAKED INTO a historical answer (r1
//       answered 3 at publish time, drifted to 5).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { compileSelector, isImmutableColumn } = require('../../lib/query-exec/rest');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID, WATERMARK } = require('./fixtures');

/** A position row in the shape the resolver writes. */
function position(over) {
  return {
    id: over.id,
    deal_id: over.deal_id || 'D-EX',
    mention_id: 'M-X',
    occurrence_id: null,
    action_id: over.action_id || 'A-EX-RESP',
    counterparty_actor_id: 'ACT-1',
    term_key: over.term_key ?? 'exclusivity',
    proposed_label: null,
    stance: over.stance ?? null,
    value_text: 'exclusivity terms',
    value_numeric: null,
    value_unit: null,
    value_struct: null,
    proposed_by_actor_id: 'ACT-2',
    directed_at_actor_id: 'ACT-1',
    channel: 'letter',
    proposal_group_id: 'PG-9',
    stated_on: '2022-04-12',
    date_kind: 'stated',
    is_final: false,
    _resolver_version: 'v3',
    superseded_at: over.superseded_at ?? null,
    lineage_key: `lk:${over.id}`,
    row_version: over.row_version ?? 1,
  };
}

function revision(id, row, version) {
  return { id, table_name: 'positions', row_id: row.id, row_version: version, cause: 'resolver', row };
}

/**
 * Watermark is 100. Rows below are the two drift directions plus controls.
 */
function driftCorpus() {
  const t = build();

  // (a) published under the release, CORRECTED AWAY since.
  const aAsOf = position({ id: 'P-DRIFT-A', stance: 'countered', row_version: 1 });
  const aLive = position({ id: 'P-DRIFT-A', stance: 'recital', row_version: 2 });
  // (b) NULL at the watermark, matches only LIVE.
  const bAsOf = position({ id: 'P-DRIFT-B', stance: null, row_version: 1 });
  const bLive = position({ id: 'P-DRIFT-B', stance: 'countered', row_version: 2 });
  // control: matched then, matches now.
  const stable = position({ id: 'P-STABLE', stance: 'countered', row_version: 1 });
  // control: superseded AFTER the release — still live when it was published.
  const supAfterAsOf = position({ id: 'P-SUP-AFTER', stance: 'countered', row_version: 1 });
  const supAfterLive = position({ id: 'P-SUP-AFTER', stance: 'countered', row_version: 2, superseded_at: '2026-07-22T00:00:00Z' });
  // control: superseded BEFORE the release — already gone at publish time.
  const supBefore = position({ id: 'P-SUP-BEFORE', stance: 'countered', row_version: 2, superseded_at: '2026-07-02T00:00:00Z' });

  t.positions.push(aLive, bLive, stable, supAfterLive, supBefore);
  t.l2_revisions.push(
    revision(60, aAsOf, 1),
    revision(160, aLive, 2),
    revision(70, bAsOf, 1),
    revision(170, bLive, 2),
    revision(80, stable, 1),
    revision(85, supAfterAsOf, 1),
    revision(185, supAfterLive, 2),
    revision(40, position({ id: 'P-SUP-BEFORE', stance: 'countered', row_version: 1 }), 1),
    revision(90, supBefore, 2)
  );
  return t;
}

const STANCE_QUERY = {
  kind: 'FILTER_LIST',
  level: 'deal',
  select: {
    union: [
      {
        source: 'positions',
        where: [
          { field: 'term_key', op: 'eq', value: 'exclusivity' },
          { field: 'stance', op: 'in', value: ['rejected', 'countered'] },
        ],
      },
    ],
  },
  limit_contract: { page_size: 50 },
};

const idsOf = (res) => res.rows.map((r) => r.id).sort();

/* ------------------------------ direction (a) ----------------------------- */

test('(a) a row corrected away since the release still answers under that release', async () => {
  const res = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  assert.ok(
    idsOf(res).includes('P-DRIFT-A'),
    'the row published under this release must not vanish from its own answer'
  );
});

test('(a) the same row does NOT answer at live head, where it was corrected', async () => {
  const res = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()) });
  assert.ok(!idsOf(res).includes('P-DRIFT-A'), 'live head reflects the correction');
});

/* ------------------------------ direction (b) ----------------------------- */

test('(b) a row that was null at the watermark stays OUT of the historical answer', async () => {
  const res = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  assert.ok(!idsOf(res).includes('P-DRIFT-B'), 'a later value must not leak backwards into a release');
});

test('(b) the same row DOES answer at live head', async () => {
  const res = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()) });
  assert.ok(idsOf(res).includes('P-DRIFT-B'));
});

test('both directions together: the release answer and the live answer differ correctly', async () => {
  const asOf = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  const live = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()) });
  assert.deepEqual(idsOf(asOf), ['P-DRIFT-A', 'P-STABLE', 'P-SUP-AFTER']);
  assert.deepEqual(idsOf(live), ['P-DRIFT-B', 'P-STABLE']);
});

test('the as-of answer is stable across repeated replays', async () => {
  const a = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  const b = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  assert.deepEqual(idsOf(a), idsOf(b));
});

/* ------------------------------ supersession ------------------------------ */

test('a row superseded AFTER the release was live when it published, and still answers', async () => {
  const res = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  assert.ok(idsOf(res).includes('P-SUP-AFTER'));
});

test('a row superseded BEFORE the release does not answer under it', async () => {
  const res = await execute(STANCE_QUERY, { client: new FakeRest(driftCorpus()), release_id: RELEASE_ID });
  assert.ok(!idsOf(res).includes('P-SUP-BEFORE'));
  assert.ok(res.coverage.exclusions.some((e) => e.reason === 'superseded_at_watermark'));
});

/* --------------------------- the predicate split -------------------------- */

test('mutable predicates are NOT pushed into the as-of fetch', async () => {
  const c = new FakeRest(driftCorpus());
  await execute(STANCE_QUERY, { client: c, release_id: RELEASE_ID });
  const fetch = c.calls.find((call) => call.table === 'positions');
  assert.ok(!/stance=/.test(fetch.query), 'stance is mutable — filtering live state is the bug');
  assert.ok(!/term_key=/.test(fetch.query), 'term_key is mutable (5 rows changed it in the live corpus)');
  assert.ok(!/superseded_at=is\.null/.test(fetch.query), 'supersession is revisable and evaluated as-of');
});

test('immutable predicates ARE still pushed, so the fetch stays index-bounded', async () => {
  const c = new FakeRest(driftCorpus());
  const ir = {
    kind: 'FILTER_LIST',
    select: {
      union: [
        {
          source: 'actions',
          where: [
            { field: 'filing_version_id', op: 'eq', value: 'fv-D-EX' },
            { field: 'char_start', op: 'gte', value: 100 },
            { field: 'valence', op: 'eq', value: 'reject' },
          ],
        },
      ],
    },
    limit_contract: { page_size: 50 },
  };
  await execute(ir, { client: c, release_id: RELEASE_ID });
  const fetch = c.calls.find((call) => call.table === 'actions');
  assert.match(fetch.query, /filing_version_id=eq\.fv-D-EX/, 'provenance columns are immutable at rest');
  assert.match(fetch.query, /char_start=gte\.100/, 'span offsets are the lineage key — immutable');
  assert.ok(!/valence=/.test(fetch.query), 'valence is a revisable attribute');
  assert.match(fetch.query, /deal_id=in\.\(/, 'the fetch is bounded by the release deal set');
});

test('action_type is mutable: a promotion cannot leak into a historical answer', async () => {
  const t = build();
  // Promoted from open_world AFTER the release (II.2 "promotion relabels the
  // stored evidence"); 110 rows in the live corpus have been relabelled.
  const asOfRow = { ...t.actions.find((a) => a.id === 'A-EX-DECL'), action_type: 'open_world', row_version: 1 };
  const liveRow = t.actions.find((a) => a.id === 'A-EX-DECL');
  liveRow.row_version = 2;
  t.l2_revisions.push(
    { id: 65, table_name: 'actions', row_id: 'A-EX-DECL', row_version: 1, cause: 'resolver', row: asOfRow },
    { id: 165, table_name: 'actions', row_id: 'A-EX-DECL', row_version: 2, cause: 'promotion', row: { ...liveRow } }
  );
  const ir = {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] }] },
    limit_contract: { page_size: 50 },
  };
  const asOf = await execute(ir, { client: new FakeRest(t), release_id: RELEASE_ID });
  const live = await execute(ir, { client: new FakeRest(t) });
  assert.ok(!idsOf(asOf).includes('A-EX-DECL'), 'it was open_world at the watermark');
  assert.ok(idsOf(live).includes('A-EX-DECL'), 'it is exclusivity_declined now');
});

test('the immutability contract is declared per table, not guessed per query', () => {
  assert.equal(isImmutableColumn('actions', 'filing_version_id'), true);
  assert.equal(isImmutableColumn('actions', 'char_start'), true);
  assert.equal(isImmutableColumn('actions', 'deal_id'), true);
  assert.equal(isImmutableColumn('actions', 'action_type'), false);
  assert.equal(isImmutableColumn('actions', 'valence'), false);
  assert.equal(isImmutableColumn('positions', 'stance'), false);
  assert.equal(isImmutableColumn('positions', 'term_key'), false);
  assert.equal(isImmutableColumn('positions', 'deal_id'), true);
});

test('attrs->> predicates are never pushed as-of (per-type registry data is revisable)', () => {
  const compiled = compileSelector(
    { source: 'actions', where: [{ field: 'attrs.context', op: 'eq', value: 'topping' }] },
    { asOf: true }
  );
  assert.ok(!/attrs/.test(compiled.query.split('select=')[1].split('&').slice(1).join('&') || ''));
  assert.deepEqual(compiled.deferred.map((d) => d.predicate.field), ['attrs.context']);
});

/* ------------------------------ hop predicates ---------------------------- */

test('a mutable HOP predicate is rewound too, not evaluated against live embed rows', async () => {
  const t = driftCorpus();
  const ir = {
    kind: 'FILTER_LIST',
    select: {
      union: [
        {
          source: 'actions',
          where: [
            { field: 'action_type', op: 'eq', value: 'proposal_response_given' },
            { field: 'positions.stance', op: 'eq', value: 'countered' },
          ],
        },
      ],
    },
    limit_contract: { page_size: 50 },
  };
  // A-EX-RESP owns P-DRIFT-A (countered at the watermark, recital live) and
  // P-DRIFT-B (null then, countered now).
  const asOf = await execute(ir, { client: new FakeRest(t), release_id: RELEASE_ID });
  assert.ok(idsOf(asOf).includes('A-EX-RESP'), 'EXISTS is satisfied by the as-of stance');
  const c = new FakeRest(t);
  await execute(ir, { client: c, release_id: RELEASE_ID });
  assert.ok(c.calls.some((call) => call.table === 'l2_revisions' && /table_name=eq\.positions/.test(call.query)),
    'the hop table is rewound in its own batched pass');
});

/* --------------------------------- budget --------------------------------- */

test('live head issues no revision reads at all (zero-overhead unchanged path)', async () => {
  const c = new FakeRest(driftCorpus());
  await execute(STANCE_QUERY, { client: c });
  assert.equal(c.calls.filter((call) => call.table === 'l2_revisions').length, 0);
  const fetch = c.calls.find((call) => call.table === 'positions');
  assert.match(fetch.query, /stance=in\./, 'live head still pushes everything down');
  assert.match(fetch.query, /superseded_at=is\.null/);
});

test('as-of adds one batched revision read per source, never one per row', async () => {
  const c = new FakeRest(driftCorpus());
  await execute(STANCE_QUERY, { client: c, release_id: RELEASE_ID });
  const revCalls = c.calls.filter((call) => call.table === 'l2_revisions');
  assert.equal(revCalls.length, 1, 'one batched revision fetch, not N+1');
  assert.match(revCalls[0].query, /row_id=in\.\(/);
});

test('the watermark bound is the release revision id, applied per deal', async () => {
  // P-DRIFT-A's revisions straddle the watermark (60 <= 100 < 160).
  const t = driftCorpus();
  assert.ok(t.l2_revisions.some((r) => r.row_id === 'P-DRIFT-A' && r.id <= WATERMARK));
  assert.ok(t.l2_revisions.some((r) => r.row_id === 'P-DRIFT-A' && r.id > WATERMARK));
  const res = await execute(STANCE_QUERY, { client: new FakeRest(t), release_id: RELEASE_ID });
  const row = res.rows.find((r) => r.id === 'P-DRIFT-A');
  assert.equal(row.record.stance, 'countered', 'the served value is the as-of value');
});
