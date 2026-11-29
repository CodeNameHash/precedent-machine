// WP-V5-015 — PHRASEBOOK executor contract.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

const CONCEPT_QUERY = {
  kind: 'PHRASEBOOK',
  level: 'deal',
  concept_ref: 'exclusivity_declined',
  limit_contract: { page_size: 25, per_deal_cap: 3 },
};

test('concept_ref expands to the owner-approved compiled predicate and stamps the version', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.kind, 'PHRASEBOOK');
  assert.equal(res.concept.key, 'exclusivity_declined');
  assert.equal(res.concept.version, 3);
  assert.equal(res.concept.status, 'active');
  assert.deepEqual(res.compiled_query, CONCEPT_QUERY, 'the compiled query is echoed verbatim');
});

test('the two-substrate union answers from actions AND positions', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  const ids = res.rows.map((r) => r.id).sort();
  assert.deepEqual(ids, ['A-EX-DECL', 'A-EX-GUARD', 'P-EX-1']);
  const sources = new Set(res.rows.map((r) => r.source));
  assert.deepEqual([...sources].sort(), ['actions', 'positions']);
});

test('requires_prior excludes the response with no request on record, and discloses it', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  assert.ok(!res.rows.some((r) => r.id === 'P-EX-ORPHAN'));
  const unmet = res.coverage.exclusions.find((e) => e.reason === 'requires_prior_unmet');
  assert.ok(unmet, 'the exclusion is disclosed, not silent');
  assert.equal(unmet.count.value, 1);
  assert.equal(unmet.count.unit, 'count');
});

test('every row carries a resolvable citation with span offsets and a context window', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  for (const row of res.rows) {
    assert.ok(row.citation.filing_version_id, `${row.id} has a filing_version_id`);
    assert.equal(typeof row.citation.char_start, 'number');
    assert.ok(row.citation.char_end > row.citation.char_start);
    assert.equal(typeof row.citation.context_start, 'number');
    assert.equal(typeof row.citation.context_end, 'number');
    assert.ok(row.citation.verbatim_span.length > 0);
  }
});

test('a position row borrows its citation from its owning action and says so', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  const pos = res.rows.find((r) => r.id === 'P-EX-1');
  assert.equal(pos.citation.borrowed_from, 'positions.action');
  assert.equal(pos.citation.citation_action_id, 'A-EX-RESP');
});

test('a guard-failed row is served flagged, never silently dropped', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  const guard = res.rows.find((r) => r.id === 'A-EX-GUARD');
  assert.equal(guard.citation.guard_passed, false);
  assert.equal(guard.citation.unverified_reason, 'span_not_relocated');
  assert.ok(res.coverage.exclusions.some((e) => e.reason === 'served_rows_guard_flagged'));
  assert.equal(res.coverage.served_rows_guard_flagged.value, 1);
});

test('phrase_index supplies cluster identity; unindexed rows are labelled, not dropped', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  const decl = res.rows.find((r) => r.id === 'A-EX-DECL');
  assert.equal(decl.cluster.phrase_cluster_id, 'cluster-decline-a');
  assert.equal(decl.cluster.clustered, true);
  const guard = res.rows.find((r) => r.id === 'A-EX-GUARD');
  assert.equal(guard.cluster.clustered, false);
  assert.match(guard.cluster.phrase_cluster_id, /^unclustered:/);
  assert.equal(guard.cluster.quality_score.value, null);
  assert.equal(guard.cluster.quality_score.reason, 'not_indexed');
});

test('a span_hash mismatch flags the deal for republish instead of serving silently', async () => {
  const res = await execute(CONCEPT_QUERY, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.republish_flags.length, 1);
  assert.deepEqual(res.republish_flags[0], {
    deal_id: 'D-EX',
    action_id: 'A-EX-RESP',
    reason: 'span_hash_mismatch',
  });
  assert.equal(res.rows.find((r) => r.id === 'P-EX-1').stale_span, true);
});

test('the per-deal cap bites and is disclosed as per_deal_caps_applied', async () => {
  const res = await execute(
    { ...CONCEPT_QUERY, limit_contract: { page_size: 25, per_deal_cap: 1 } },
    { client: client(), release_id: RELEASE_ID }
  );
  assert.equal(res.rows.length, 1);
  assert.equal(res.coverage.per_deal_caps_applied.value, 1);
  assert.equal(res.page.per_deal_cap, 1);
});

test('a literal select (no concept) runs and reports that no coverage signature was used', async () => {
  const ir = {
    kind: 'PHRASEBOOK',
    select: { union: [{ source: 'postures', where: [{ field: 'posture_type', op: 'eq', value: 'best_and_final' }] }] },
    limit_contract: { page_size: 10 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].label.key, 'best_and_final');
  assert.equal(res.concept, null);
  assert.equal(res.coverage.text_signature_used_for_coverage_only, null);
});

test('an unapproved concept cannot answer a query', async () => {
  await assert.rejects(
    execute({ kind: 'PHRASEBOOK', concept_ref: 'draft_concept' }, { client: client(), release_id: RELEASE_ID }),
    /CONCEPT_NOT_ACTIVE|is proposed/
  );
});

test('un-validated IR is rejected before any request is issued', async () => {
  const c = client();
  await assert.rejects(
    execute({ kind: 'PHRASEBOOK' }, { client: c, release_id: RELEASE_ID }),
    (e) => e.code === 'IR_INVALID'
  );
  assert.equal(c.calls.length, 0, 'no REST call was made for invalid IR');
});

test('a single-branch phrasebook at live head is two data round trips (III.0 budget)', async () => {
  const c = client();
  const ir = {
    kind: 'PHRASEBOOK',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] }] },
    limit_contract: { page_size: 10 },
  };
  await execute(ir, { client: c });
  const dataCalls = c.calls.filter((call) => call.table !== 'releases');
  assert.deepEqual(dataCalls.map((d) => d.table), ['actions', 'phrase_index']);
});

test('the full two-substrate concept query stays inside a bounded round-trip budget', async () => {
  const c = client();
  await execute(CONCEPT_QUERY, { client: c, release_id: RELEASE_ID });
  const dataCalls = c.calls.filter((call) => !['releases', 'concepts'].includes(call.table));
  // 2 union branches + as-of rewind per branch + requires_prior (inner
  // selector, its rewind, and one link-graph request) + phrase_index +
  // coverage_index. Bounded by the IR's shape, never by corpus size.
  assert.ok(dataCalls.length <= 10, `expected <=10 data round trips, got ${dataCalls.length}: ${dataCalls.map((d) => d.table)}`);
  assert.ok(c.calls.every((call) => call.query.includes('select=')), 'every request projects columns');
  assert.ok(
    c.calls.filter((call) => call.table === 'actions').every((call) => /(deal_id|action_type|id)=/.test(call.query)),
    'no unfiltered table scan'
  );
});
