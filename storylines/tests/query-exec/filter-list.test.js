// WP-V5-015 — FILTER_LIST executor contract.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

test('deal_filters over deal_facts return a deal list with its derivation basis', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    level: 'deal',
    deal_filters: [{ field: 'structure', op: 'eq', value: 'tender_offer' }],
    limit_contract: { page_size: 50 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.result_shape, 'deal_rows');
  assert.deepEqual(res.rows.map((r) => r.deal_id).sort(), ['D-EX2', 'D-TOP']);
  const basis = res.rows[0].qualifying_facts[0];
  assert.equal(basis.dim, 'structure');
  assert.deepEqual(basis.basis_ref, { table: 'deal_facts', id: 'D-EX2:structure' });
  assert.ok(basis.basis.source, 'II.9: every dim carries its derivation basis');
});

test('track_count counts leaf tracks only (cohort children yes, split parents no)', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    deal_filters: [{ field: 'track_count', op: 'gte', value: 3 }],
    limit_contract: { page_size: 50 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  // D-EX has 3 leaf tracks. D-EX2 has T-EX2-1 + the cohort CHILD (the parent
  // T-COH-P is not a leaf) = 2, so it must not qualify.
  assert.deepEqual(res.rows.map((r) => r.deal_id), ['D-EX']);
});

test('comparability.complete reads the builder\'s comparable status', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    deal_filters: [
      { field: 'structure', op: 'eq', value: 'one_step_merger' },
      { field: 'comparability.complete', op: 'eq', value: true },
    ],
    limit_contract: { page_size: 50 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.deepEqual(res.rows.map((r) => r.deal_id).sort(), ['D-EX', 'D-META']);
  const excluded = res.coverage.exclusions.find((e) => e.reason === 'deal_filter_unmet');
  assert.ok(excluded.count.value >= 1, 'deals that failed the filter are disclosed');
});

test('a select clause returns evidence rows bounded by the qualifying deals', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    level: 'deal',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] }] },
    deal_filters: [{ field: 'structure', op: 'eq', value: 'one_step_merger' }],
    limit_contract: { page_size: 50 },
  };
  const c = client();
  const res = await execute(ir, { client: c, release_id: RELEASE_ID });
  assert.equal(res.result_shape, 'evidence_rows');
  assert.deepEqual(res.rows.map((r) => r.id).sort(), ['A-EX-DECL', 'A-EX-GUARD']);
  const actionCall = c.calls.find((call) => call.table === 'actions');
  assert.match(actionCall.query, /deal_id=in\./, 'the action query is bounded by the qualifying deal set');
});

test('deal rows carry a citation object that names why it has no span', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    deal_filters: [{ field: 'structure', op: 'eq', value: 'tender_offer' }],
    limit_contract: { page_size: 50 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  for (const row of res.rows) {
    assert.ok('citation' in row);
    assert.equal(row.citation.unresolved_reason, 'deal_level_row_cites_deal_facts_basis');
  }
});

test('a dotted single-hop predicate on an IMMUTABLE column compiles to an !inner embed (EXISTS)', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    select: {
      union: [
        {
          source: 'actions',
          where: [
            { field: 'action_type', op: 'eq', value: 'proposal_response_given' },
            { field: 'positions.term_key', op: 'eq', value: 'exclusivity' },
          ],
        },
      ],
    },
    limit_contract: { page_size: 50 },
  };
  // Live head: everything pushes down, the hop is an !inner embed.
  const c = client();
  const res = await execute(ir, { client: c });
  const call = c.calls.find((x) => x.table === 'actions');
  assert.match(call.query, /positions:positions!inner\(/);
  assert.match(call.query, /positions\.term_key=eq\.exclusivity/);
  assert.deepEqual(res.rows.map((r) => r.id).sort(), ['A-EX-ORPHAN', 'A-EX-RESP']);
});

test('under a pinned release the same hop predicate is deferred and re-evaluated as-of', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    select: {
      union: [
        {
          source: 'actions',
          where: [
            { field: 'action_type', op: 'eq', value: 'proposal_response_given' },
            { field: 'positions.term_key', op: 'eq', value: 'exclusivity' },
          ],
        },
      ],
    },
    limit_contract: { page_size: 50 },
  };
  const c = client();
  const res = await execute(ir, { client: c, release_id: RELEASE_ID });
  const call = c.calls.find((x) => x.table === 'actions');
  // term_key is MUTABLE (5 rows changed it in the live corpus), so it is not
  // pushed; the hop comes back unfiltered so it can be rewound.
  assert.ok(!/positions:positions!inner/.test(call.query), 'the mutable hop is not pushed as !inner');
  assert.match(call.query, /positions:positions\(\*\)/);
  assert.ok(!/positions\.term_key=/.test(call.query));
  // same answer, reached the correct way
  assert.deepEqual(res.rows.map((r) => r.id).sort(), ['A-EX-ORPHAN', 'A-EX-RESP']);
});

test('an unknown field is an error — an executor never invents a column', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'actions', where: [{ field: 'secrecy_level', op: 'eq', value: 'high' }] }] },
    limit_contract: { page_size: 10 },
  };
  await assert.rejects(execute(ir, { client: client(), release_id: RELEASE_ID }), /not queryable on source "actions"/);
});

test('a two-hop dotted path is rejected', async () => {
  const ir = {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'positions', where: [{ field: 'action.positions.term_key', op: 'eq', value: 'x' }] }] },
    limit_contract: { page_size: 10 },
  };
  await assert.rejects(execute(ir, { client: client(), release_id: RELEASE_ID }), /more than one/);
});
