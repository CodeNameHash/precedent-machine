#!/usr/bin/env node
// WP-V5-014 — release replay check (II.8 drift invariant).
//
// II.8 (binding): "Query executors read L2 through the active release's
// watermark, so a post-publish resolver run cannot drift a release-stamped
// result (drift is invariant-tested)." This script IS that invariant test.
//
// Method: every release's deal_summaries payload carries the per-concept
// coverage counts computed FROM LIVE HEAD at that release's publish time. So
// each release ships a signed record of what it answered. Re-executing a
// concept today at that release's watermark must reproduce those counts. A
// mismatch means a release-stamped result moved after publish — which is the
// one thing the release mechanism exists to prevent.
//
// Scope note: a mismatch here does NOT necessarily implicate the publisher.
// The L3 tables are release-keyed snapshots and cannot move. Drift shows up
// when the EXECUTOR's reconstruction of L2 at a watermark stops matching what
// live head said at publish time — see the report this script prints.
//
// Usage:
//   node scripts/publish/verify-releases.js            # every release
//   node scripts/publish/verify-releases.js --concept exclusivity_declined
//   node scripts/publish/verify-releases.js --json out.json

'use strict';

const fs = require('node:fs');

const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { runUnion } = require('../../lib/query-exec/select');
const { resolveRelease } = require('../../lib/query-exec/asof');
const { compareReplay, summarizeReplay } = require('../../lib/publish/replay');

async function main() {
  const argv = process.argv.slice(2);
  const conceptAt = argv.indexOf('--concept');
  const onlyConcept = conceptAt >= 0 ? argv[conceptAt + 1] : null;
  const jsonAt = argv.indexOf('--json');
  const jsonPath = jsonAt >= 0 ? argv[jsonAt + 1] : null;

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);

  const releases = await rest.selectAll(
    'releases',
    'select=release_id,created_at,deal_watermarks&order=created_at.asc'
  );
  const concepts = await rest.selectAll(
    'concepts',
    `select=key,status,compiled_predicate${onlyConcept ? `&key=eq.${encodeURIComponent(onlyConcept)}` : ''}&order=key`
  );

  const results = [];
  for (const [i, release] of releases.entries()) {
    const summaries = await rest.selectAll(
      'deal_summaries',
      `release_id=eq.${encodeURIComponent(release.release_id)}&select=deal_id,payload`
    );
    // What this release RECORDED at publish time, per (concept, deal).
    const published = new Map();
    for (const s of summaries) {
      for (const c of s.payload.coverage.by_concept || []) {
        published.set(`${c.concept_key}|${s.deal_id}`, c.matched.value);
      }
    }

    // What the executor answers TODAY at this release's watermark.
    //
    // MUST mirror how the publisher computed the counts, or the comparison
    // measures the method instead of the data. The publisher counts matches
    // with runUnion — the raw selector result, UNCAPPED. Going through
    // execute() instead would apply the concept's limit_contract
    // (per_deal_cap 3), and every deal with more than 3 matches would report
    // as "drift" from a cap that was never part of the published number.
    //
    // Scoped PER DEAL, again matching the publisher — and necessarily so: a
    // corpus-wide `requires_prior` selector puts every candidate action id into
    // one `in.()` filter, and PostgREST echoes the whole query back in its
    // Content-Location header, overflowing Node's 16 KB header limit.
    const resolved = await resolveRelease(rest, release.release_id);
    const dealIds = Object.keys(release.deal_watermarks || {}).sort();
    const replayed = new Map();
    for (const c of concepts) {
      if (!c.compiled_predicate || !c.compiled_predicate.select) continue;
      for (const dealId of dealIds) {
        const union = await runUnion(rest, c.compiled_predicate.select, {
          release: resolved,
          dealIds: [dealId],
          path: '',
        });
        replayed.set(`${c.key}|${dealId}`, union.rows.filter((r) => r.deal_id === dealId).length);
      }
    }

    const cmp = compareReplay(published, replayed, { conceptFilter: onlyConcept });
    results.push({
      release_index: i + 1,
      release_id: release.release_id,
      created_at: release.created_at,
      ...cmp,
    });
  }

  const summary = summarizeReplay(results);
  console.log('=== RELEASE REPLAY CHECK (II.8 drift invariant) ===');
  for (const r of results) {
    console.log(
      `  release ${r.release_index} ${r.release_id}  checked=${r.checked} stable=${r.stable} drifted=${r.drifted.length}` +
        `  ${r.drifted.length ? 'DRIFT' : 'OK'}`
    );
    for (const d of r.drifted.slice(0, 20)) {
      console.log(`      ${d.concept_key} / ${d.deal_id}: published=${d.published} replayed=${d.replayed}`);
    }
  }
  console.log(`\n  releases checked: ${summary.releases}; drifting: ${summary.releases_with_drift}; cells drifted: ${summary.cells_drifted}`);
  if (summary.releases_with_drift) {
    console.log(
      '\n  A release-stamped result moved after publish (II.8 violation).\n' +
        '  The L3 tables are release-keyed snapshots and cannot move, so the drift is in the\n' +
        '  executor reconstruction of L2 at the watermark — most commonly a selector predicate\n' +
        '  on a MUTABLE column, which PostgREST evaluates against live state BEFORE\n' +
        '  applyWatermark can rewind the row. Rows whose live value no longer matches are\n' +
        '  never fetched, so the rewind never sees them.'
    );
  }

  if (jsonPath) {
    fs.writeFileSync(jsonPath, JSON.stringify({ summary, results }, null, 1));
    console.log(`\nreplay report -> ${jsonPath}`);
  }
  if (summary.releases_with_drift) process.exitCode = 5;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
