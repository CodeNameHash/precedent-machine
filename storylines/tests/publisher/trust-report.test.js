// WP-V5-014 — the trust report (II.8): shape, orphan detection, and the
// revision law.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');


const { buildTrustReport, mergedLength, pct, UNJUDGEABLE_QUOTE_CHARS } = require('../../lib/trust/report');
const { makeTables, ACTIONS, REVISIONS, RUNS, PublisherFakeRest } = require('./fixtures');

test('mergedLength merges overlapping spans and never double-counts', () => {
  assert.equal(mergedLength([[0, 10], [5, 20]]), 20);
  assert.equal(mergedLength([[0, 10], [20, 30]]), 20);
  assert.equal(mergedLength([]), 0);
});

test('pct never divides by an empty denominator', () => {
  assert.equal(pct(1, 0), null);
  assert.equal(pct(1, 4), 0.25);
});

test('the report has the II.8 shape: headline, receipts, revisions, orphans, guard, release, per-deal', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  for (const k of ['headline', 'receipts', 'revisions', 'orphans', 'guard_census', 'release', 'per_deal', 'failing_quotes', 'chain_exceptions', 'filing_versions', 'untyped_remainder']) {
    assert.ok(k in r, `report carries ${k}`);
  }
  assert.equal(r.headline.deals, 2);
  assert.equal(r.headline.actions, ACTIONS.length);
  assert.equal(r.per_deal.length, 2);
  assert.equal(JSON.parse(JSON.stringify(r)).report_version, r.report_version, 'the report is JSON-serializable');
});

test('quote verification is reported with an honest denominator', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  const judgeable = ACTIONS.filter((a) => a.verbatim_span.length >= UNJUDGEABLE_QUOTE_CHARS).length;
  const verified = ACTIONS.filter((a) => a.guard_passed && a.verbatim_span.length >= UNJUDGEABLE_QUOTE_CHARS).length;
  assert.equal(r.headline.quotes_verified_pct, pct(verified, judgeable));
  assert.equal(r.guard_census.guard_failed, ACTIONS.filter((a) => a.guard_passed === false).length);
});

test('failing quotes are triaged stale-source vs unlocatable, never merged', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  assert.equal(r.failing_quotes.length, 1);
  assert.equal(r.failing_quotes[0].action_id, 'a6');
  assert.equal(r.failing_quotes[0].triage, 'stale_source_candidate');
  assert.ok(r.failing_quotes[0].unverified_reason);
});

test('an action whose offsets fall outside the stored text is graded unlocatable', async () => {
  const tables = makeTables();
  tables.actions = ACTIONS.map((a) => (a.id === 'a6' ? { ...a, char_end: 999999999 } : a));
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.failing_quotes[0].triage, 'unlocatable_offsets');
});

test('a clean ledger reports an intact chain and zero orphans', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  assert.equal(r.headline.chain_intact, true);
  for (const [k, n] of Object.entries(r.orphans.counts)) assert.equal(n, 0, `${k} is clean`);
});

test('ORPHAN DETECTION: an action with no produced_by_run_id is caught', async () => {
  const tables = makeTables();
  tables.actions = ACTIONS.map((a) => (a.id === 'a1' ? { ...a, produced_by_run_id: null } : a));
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.orphans.counts.actions_without_run, 1);
  assert.equal(r.headline.chain_intact, false);
  assert.deepEqual(r.orphans.samples.actions_without_run, ['a1']);
});

test('ORPHAN DETECTION: an action pointing at a run that does not exist is caught', async () => {
  const tables = makeTables();
  tables.actions = ACTIONS.map((a) => (a.id === 'a1' ? { ...a, produced_by_run_id: 'run-ghost' } : a));
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.orphans.counts.actions_with_dangling_run, 1);
  assert.equal(r.headline.chain_intact, false);
});

test('ORPHAN DETECTION: an action produced by an unfinished run is caught', async () => {
  const tables = makeTables();
  tables.pipeline_runs = [{ ...RUNS[0], status: 'partial' }];
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.orphans.counts.actions_with_unfinished_run, ACTIONS.length);
  assert.equal(r.headline.open_receipts, 1);
});

test('ORPHAN DETECTION: an action anchored to an unknown filing_version is caught', async () => {
  const tables = makeTables();
  tables.actions = ACTIONS.map((a) => (a.id === 'a1' ? { ...a, filing_version_id: 'fv-ghost' } : a));
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.orphans.counts.actions_with_unknown_filing_version, 1);
});

test('the revision law holds when every row_version bump has exactly one revision', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  assert.equal(r.headline.revision_law_ok, true);
  assert.equal(r.revisions.law.mismatch_count, 0);
  assert.equal(r.revisions.law.checked, ACTIONS.length);
  assert.equal(r.revisions.total, REVISIONS.length);
});

test('the revision law FAILS when a bump has no explaining revision', async () => {
  const tables = makeTables();
  tables.l2_revisions = REVISIONS.filter((x) => x.id !== 5); // a4 bumped to v2 with no v2 revision
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.headline.revision_law_ok, false);
  assert.equal(r.revisions.law.mismatch_count, 1);
  assert.equal(r.revisions.law.mismatches[0].row_id, 'a4');
});

test('the revision law FAILS on a duplicated row_version', async () => {
  const tables = makeTables();
  tables.l2_revisions = [...REVISIONS, { id: 10, table_name: 'actions', row_id: 'a1', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-ONE' }];
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.headline.revision_law_ok, false);
  assert.equal(r.revisions.law.duplicate_versions.length, 1);
});

test('chain exceptions are surfaced, never buried', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  assert.equal(r.headline.chain_exceptions, 1);
  assert.equal(r.chain_exceptions.by_grade['pre-ledger'], 1);
});

test('with no release, watermark reporting says so rather than inventing one', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  assert.equal(r.release.active, null);
  assert.deepEqual(r.release.deals_missing_watermark.sort(), ['D-ONE', 'D-TWO']);
});

test('watermark drift is visible once a release exists', async () => {
  const tables = makeTables({
    releases: [
      { release_id: 'r1', created_at: '2026-02-01T00:00:00Z', publish_run_ids: ['run-publish'], vocab_version_id: null, extractor_versions: ['v1.0-actions'], deal_watermarks: { 'D-ONE': 5, 'D-TWO': 8 } },
    ],
  });
  const r = await buildTrustReport(new PublisherFakeRest(tables));
  assert.equal(r.release.active.release_id, 'r1');
  assert.equal(r.release.active.deals_watermarked, 2);
  const one = r.release.watermarks.find((w) => w.deal_id === 'D-ONE');
  assert.equal(one.revisions_above_watermark, true, 'the resolver moved past the watermark — visible, not fatal');
  const two = r.release.watermarks.find((w) => w.deal_id === 'D-TWO');
  assert.equal(two.revisions_above_watermark, false);
});

test('per-deal coverage reports both denominators and declares the paragraph one unavailable', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()));
  for (const d of r.per_deal) {
    assert.ok(d.coverage.examined_pct === null || (d.coverage.examined_pct >= 0 && d.coverage.examined_pct <= 1));
    assert.ok(d.coverage.raw_pct === null || d.coverage.raw_pct >= 0);
    assert.equal(d.coverage.paragraph_denominator.available, false);
    assert.ok(d.coverage.paragraph_denominator.reason);
  }
});

test('the report can be scoped to one deal', async () => {
  const r = await buildTrustReport(new PublisherFakeRest(makeTables()), { deal_id: 'D-ONE' });
  assert.equal(r.scope.deal_id, 'D-ONE');
  assert.equal(r.per_deal.length, 1);
  assert.equal(r.per_deal[0].deal_id, 'D-ONE');
});
