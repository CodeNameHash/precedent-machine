// WP-V5-015 — the coverage contract: every result discloses its exclusions,
// and concepts.text_signature is used for COUNTING only, never for matching.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client(mutate) {
  const tables = build();
  if (mutate) mutate(tables);
  return new FakeRest(tables);
}

const KINDS = [
  ['PHRASEBOOK', { kind: 'PHRASEBOOK', concept_ref: 'exclusivity_declined', limit_contract: { page_size: 25, per_deal_cap: 3 } }],
  ['SEQUENCE', {
    kind: 'SEQUENCE',
    sequence: {
      steps: [
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_paused' }] },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 1], min_days: 60 }],
    },
  }],
  ['FILTER_LIST', { kind: 'FILTER_LIST', deal_filters: [{ field: 'structure', op: 'eq', value: 'tender_offer' }] }],
  ['AGGREGATE', { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: [{ field: 'structure', op: 'eq', value: 'one_step_merger' }] } }],
  ['DEAL_VIEW', { kind: 'DEAL_VIEW', deal_id: 'D-EX' }],
  ['TEXT_SEARCH', { kind: 'TEXT_SEARCH', text: 'declined exclusivity' }],
];

for (const [name, ir] of KINDS) {
  test(`${name}: the coverage block is present, complete and typed`, async () => {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    const c = res.coverage;
    for (const key of ['matched', 'open_world_hits', 'guard_failed_hits', 'date_fuzzy', 'per_deal_caps_applied']) {
      assert.ok(c[key], `${name}.coverage.${key} exists`);
      assert.equal(c[key].unit, 'count');
      assert.equal(typeof c[key].value, 'number');
      assert.ok(c[key].basis_ref.table, 'the count names its basis table');
    }
    assert.ok(Array.isArray(c.exclusions));
    for (const e of c.exclusions) {
      assert.equal(typeof e.reason, 'string');
      assert.equal(e.count.unit, 'count');
    }
  });

  test(`${name}: the compiled query and release stamp travel on the payload`, async () => {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    assert.deepEqual(res.compiled_query, ir);
    assert.equal(res.release.release_id, RELEASE_ID);
    assert.ok('vocab_version' in res.release);
    assert.ok(Array.isArray(res.release.extractor_versions));
    assert.ok(res.exec_version);
  });
}

test('text_signature counts open-world and guard-failed hits against coverage_index', async () => {
  const res = await execute(KINDS[0][1], { client: client(), release_id: RELEASE_ID });
  assert.equal(res.coverage.open_world_hits.value, 2);
  assert.equal(res.coverage.guard_failed_hits.value, 1);
  assert.deepEqual(res.coverage.text_signature_used_for_coverage_only, ['declined exclusivity', 'no exclusivity']);
});

test('text_signature NEVER reaches a matching query — only coverage_index', async () => {
  const c = client();
  await execute(KINDS[0][1], { client: c, release_id: RELEASE_ID });
  const signatureCalls = c.calls.filter((call) => /declined%20exclusivity|no%20exclusivity/.test(call.query));
  assert.ok(signatureCalls.length > 0, 'the signature is used somewhere');
  assert.ok(
    signatureCalls.every((call) => call.table === 'coverage_index'),
    `the signature must only ever hit coverage_index; saw ${signatureCalls.map((s) => s.table)}`
  );
  // and the answer set itself is unaffected by the signature
  const answerCalls = c.calls.filter((call) => ['actions', 'positions', 'postures'].includes(call.table));
  assert.ok(answerCalls.every((call) => !/plfts|ilike/.test(call.query)));
});

test('coverage counts are capped and the cap is disclosed', async () => {
  const c = client((t) => {
    for (let i = 0; i < 40; i += 1) {
      t.coverage_index.push({
        id: `CI-BULK-${i}`,
        deal_id: 'D-EX',
        action_id: `A-BULK-${i}`,
        reason: 'open_world',
        span_text: 'the parties declined exclusivity again',
        release_id: RELEASE_ID,
      });
    }
  });
  const res = await execute(KINDS[0][1], { client: c, release_id: RELEASE_ID, coverage_cap: 5 });
  assert.equal(res.coverage.capped, true);
  assert.equal(res.coverage.cap.value, 5);
});

test('a query with no coverage signature says so rather than reporting a fake zero', async () => {
  const ir = {
    kind: 'PHRASEBOOK',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] }] },
  };
  const c = client();
  const res = await execute(ir, { client: c, release_id: RELEASE_ID });
  assert.equal(res.coverage.text_signature_used_for_coverage_only, null);
  assert.ok(!c.calls.some((call) => call.table === 'coverage_index'), 'no signature, no coverage lookup');
});

/* ---- M1 gate MINOR: the two "guard failed" meanings are named apart ---- */

test('the coverage block names the signature pool and the served rows separately', async () => {
  const res = await execute(KINDS[0][1], { client: client(), release_id: RELEASE_ID });
  // signature_guard_failed_hits: guard-failed spans in the OPEN-WORLD pool the
  // concept's text_signature matched (what the typed answer did NOT reach).
  assert.equal(res.coverage.signature_guard_failed_hits.value, 1);
  assert.equal(res.coverage.signature_guard_failed_hits.unit, 'count');
  // served_rows_guard_flagged: rows IN THIS ANSWER whose guard failed.
  assert.equal(res.coverage.served_rows_guard_flagged.value, 1);
  assert.equal(res.coverage.served_rows_guard_flagged.unit, 'count');
  // They are genuinely different populations: A-GF-1 (pool) vs A-EX-GUARD (served).
  assert.ok(res.rows.some((r) => r.id === 'A-EX-GUARD'));
});

test('the exclusion reason matches the served-rows field name', async () => {
  const res = await execute(KINDS[0][1], { client: client(), release_id: RELEASE_ID });
  const ex = res.coverage.exclusions.find((e) => e.reason === 'served_rows_guard_flagged');
  assert.ok(ex, 'the exclusion reason is the disambiguated name');
  assert.equal(ex.count.value, res.coverage.served_rows_guard_flagged.value);
  assert.ok(!res.coverage.exclusions.some((e) => e.reason === 'guard_failed_row_served_flagged'));
});

for (const [name, ir] of KINDS) {
  test(`${name}: both disambiguated guard fields are present and typed`, async () => {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    for (const key of ['signature_guard_failed_hits', 'served_rows_guard_flagged']) {
      assert.equal(res.coverage[key].unit, 'count');
      assert.equal(typeof res.coverage[key].value, 'number');
    }
  });
}

test('guard_failed_hits is retained as a declared deprecated alias of the signature count', async () => {
  const res = await execute(KINDS[0][1], { client: client(), release_id: RELEASE_ID });
  // Retained so the already-shipped TrustStrip CORE_ROWS keeps rendering; the
  // alias is DECLARED in the envelope so the UI owner can migrate and drop it.
  assert.deepEqual(res.coverage.guard_failed_hits, res.coverage.signature_guard_failed_hits);
  assert.deepEqual(res.coverage.deprecated_aliases, { guard_failed_hits: 'signature_guard_failed_hits' });
});

test('a served guard-failed row does not inflate the signature pool count', async () => {
  const c = client((t) => { t.coverage_index = t.coverage_index.filter((r) => r.reason !== 'guard_failed'); });
  const res = await execute(KINDS[0][1], { client: c, release_id: RELEASE_ID });
  assert.equal(res.coverage.signature_guard_failed_hits.value, 0);
  assert.equal(res.coverage.served_rows_guard_flagged.value, 1, 'the served row is still disclosed');
});
