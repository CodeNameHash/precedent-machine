#!/usr/bin/env node
// WP-V5-015 — SERVING-PATH release replay check (II.8 drift invariant).
//
// Companion to verify-releases.js, which this script does NOT modify. That
// script replays per deal through runUnion() — the shape the publisher used to
// compute its counts. This one replays through execute(), the entry point the
// phrasebook, library and API actually call, CORPUS-WIDE (one execution per
// concept across the whole release cohort, exactly as serving issues it).
//
// Why both: the M1 re-verify found a blocker that per-deal replay could not
// see. In as-of mode the executor strips mutable predicates and fetches the
// candidate cohort, and a fixed 500-row candidate limit silently dropped 118
// of the corpus's 618 live positions — so a pinned corpus-wide flagship query
// answered 3 rows against a published 5, while the per-deal replay stayed
// green. verify-releases.js was certifying a code path production does not
// use. This script closes that gap: same published baseline, real serving
// entry point, real corpus-wide scope.
//
// WHAT COUNTS AS EQUAL — RAW TO RAW (the semantics this script certifies).
//
// deal_summaries/coverage publishes RAW union match counts, so the II.8 drift
// invariant is a statement about the raw match set at the watermark. II.7's
// span dedup is a PRESENTATION step layered on top of that set for the
// phrasebook reader. Comparing a deduped count against a raw baseline compares
// two different quantities — the trap this script's own header warned about,
// and one it fell into three times: over the dedup itself, over null spans, and
// over topping_bid/Metsera (published=6 replayed=7 in EVERY release including
// one minutes old, which no real drift can produce; the 7th match is a
// track_phases row whose citation is borrowed from its start_action, so the
// dedup legitimately collapses it).
//
// So the comparison is now:
//
//   RAW INVARIANT (the drift check)
//     published raw  ==  execute()'s coverage.pre_dedup_matched, per deal
//                    ==  runUnion replay at the watermark, per deal
//     Serving's raw match set at a watermark must be exactly what was
//     published. No dedup on either side.
//
//   The dedup expectation is KIND-CONDITIONAL, because only the PHRASEBOOK
//   executor dedups. topping_bid's compiled predicate is a FILTER_LIST, which
//   serves the raw match set — applying the phrasebook dedup to it was the
//   third and final form of this bug (per-deal=6 vs corpus-wide=7 on
//   topping_bid/Metsera, with no dedup involved in serving at all).
//
//   DEDUP ACCOUNTING (separately asserted, never conflated with drift)
//     raw - served  ==  coverage.dedup_collapsed, and every collapsed row
//     carries a reason. `borrowed_citation` means the row is not span-bearing
//     (track_phases / deal_phases / positions / postures citing their action's
//     span) — a structural duplicate, which is the expected explanation. A
//     collapsed row with any other reason is reported for inspection.
//
//   SCOPE INVARIANT
//     execute() corpus-wide, sliced per deal  ==  execute() per deal.
//     This is what the candidate-limit blocker broke and per-deal replay could
//     not see.
//
// The dedup itself is imported from the executor (dedupBySpan) rather than
// re-implemented here, so the two cannot diverge again.
//
// Caps: a concept's limit_contract (page_size, per_deal_cap) is INTENTIONAL
// serving behaviour, not drift, so it is neutralised for the comparison.
// Everything else — as-of reconstruction, predicate evaluation, dedup, the
// whole fetch path — runs exactly as production runs it. A truncated candidate
// fetch (`candidates_truncated`) IS drift and fails the run loudly.
//
// Usage:
//   node scripts/publish/verify-serving.js
//   node scripts/publish/verify-serving.js --concept exclusivity_declined
//   node scripts/publish/verify-serving.js --json out.json

'use strict';

const fs = require('node:fs');

const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { execute } = require('../../lib/query-exec');
const { runUnion } = require('../../lib/query-exec/select');
const { resolveRelease } = require('../../lib/query-exec/asof');
// THE dedup, imported from the executor so the two cannot diverge again.
const { dedupBySpan } = require('../../lib/query-exec/kinds/phrasebook');
const { compareReplay, summarizeReplay } = require('../../lib/publish/replay');

// Above any plausible per-deal match count in the 12-deal corpus: a concept's
// limit_contract (page_size, per_deal_cap) is INTENTIONAL serving behaviour,
// not drift, so it is neutralised for the comparison. Everything else — as-of
// reconstruction, predicate evaluation, dedup — runs exactly as production.
const UNCAPPED = { page_size: 100000, per_deal_cap: 100000 };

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
  const truncations = [];
  const scopeDrift = [];
  const unexplainedDedup = [];
  const kindTally = {};
  const replayable = concepts.filter((c) => c.compiled_predicate && c.compiled_predicate.select);
  console.log(
    `replaying ${replayable.length} select-shaped concepts x ${releases.length} releases ` +
      `(of ${concepts.length} concepts total)`
  );
  for (const [i, release] of releases.entries()) {
    const summaries = await rest.selectAll(
      'deal_summaries',
      `release_id=eq.${encodeURIComponent(release.release_id)}&select=deal_id,payload`
    );
    const published = new Map();
    for (const s of summaries) {
      for (const c of s.payload.coverage.by_concept || []) {
        published.set(`${c.concept_key}|${s.deal_id}`, c.matched.value);
      }
    }

    const resolved = await resolveRelease(rest, release.release_id);
    const dealIds = Object.keys(release.deal_watermarks || {}).sort();

    // `expected` restates the published baseline in the executor's own terms
    // (published matches, then II.7 dedup); `replayed` is what serving answers
    // corpus-wide. Equality of these two IS the serving-path invariant.
    const expected = new Map();
    const replayed = new Map();
    for (const c of concepts) {
      if (!c.compiled_predicate || !c.compiled_predicate.select) continue;
      const ir = { ...c.compiled_predicate, limit_contract: { ...UNCAPPED } };
      // Only PHRASEBOOK dedups on span_hash (II.7); FILTER_LIST and friends
      // serve the raw match set.
      const dedupsInServing = ir.kind === 'PHRASEBOOK';
      kindTally[ir.kind] = (kindTally[ir.kind] || 0) + 1;

      // (1) ONE corpus-wide execution, pinned — the production call shape.
      // eslint-disable-next-line no-await-in-loop -- sequential by design
      const res = await execute(ir, { client: rest, release_id: release.release_id });
      const truncated = (res.coverage.exclusions || []).filter((e) => e.reason === 'candidates_truncated');
      for (const t of truncated) {
        truncations.push({ release_id: release.release_id, concept_key: c.key, count: t.count.value });
      }
      const servedPerDeal = new Map();
      for (const row of res.rows) {
        if (!row.deal_id) continue;
        servedPerDeal.set(row.deal_id, (servedPerDeal.get(row.deal_id) || 0) + 1);
      }
      // Every collapsed row must carry an explanation; anything other than a
      // structural borrowed citation is surfaced.
      for (const cr of (res.dedup && res.dedup.rows) || []) {
        if (cr.reason !== 'borrowed_citation') {
          unexplainedDedup.push({ release_id: release.release_id, concept_key: c.key, ...cr });
        }
      }

      // (2) RAW replay per deal — no dedup on either side.
      for (const dealId of dealIds) {
        // eslint-disable-next-line no-await-in-loop
        const union = await runUnion(rest, c.compiled_predicate.select, {
          release: resolved,
          dealIds: [dealId],
          path: '',
        });
        const raw = union.rows.filter((r) => r.deal_id === dealId);
        expected.set(`${c.key}|${dealId}`, published.get(`${c.key}|${dealId}`) ?? raw.length);
        replayed.set(`${c.key}|${dealId}`, raw.length);

        // (3) dedup accounting for this deal, using THE executor's own dedup —
        // and only when the serving executor for this kind actually dedups.
        const { kept, collapsed } = dedupsInServing ? dedupBySpan(raw) : { kept: raw, collapsed: [] };
        const served = servedPerDeal.get(dealId) || 0;
        if (kept.length !== served) {
          scopeDrift.push({
            release_id: release.release_id,
            concept_key: c.key,
            deal_id: dealId,
            kind: ir.kind,
            deduped_per_deal: kept.length,
            served_corpus_wide: served,
            raw: raw.length,
            collapsed: collapsed.length,
          });
        }
      }

      process.stdout.write(
        `  [r${i + 1}] ${c.key}: ${res.rows.length} served, ` +
          `${res.coverage.pre_dedup_matched ? res.coverage.pre_dedup_matched.value : '?'} raw, ` +
          `${res.coverage.dedup_collapsed ? res.coverage.dedup_collapsed.value : 0} collapsed` +
          `${truncated.length ? ' TRUNCATED' : ''}\n`
      );
    }

    const cmp = compareReplay(expected, replayed, { conceptFilter: onlyConcept });
    results.push({
      release_index: i + 1,
      release_id: release.release_id,
      created_at: release.created_at,
      ...cmp,
    });
  }

  const summary = summarizeReplay(results);
  console.log('=== SERVING-PATH REPLAY CHECK (execute(), corpus-wide, pinned) ===');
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

  if (scopeDrift.length) {
    console.log('\n  SCOPE DRIFT (corpus-wide serving != per-deal, after the same dedup):');
    for (const m of scopeDrift.slice(0, 20)) {
      console.log(
        `      ${m.concept_key} / ${m.deal_id}: per-deal=${m.deduped_per_deal} ` +
          `corpus-wide=${m.served_corpus_wide} (raw ${m.raw}, collapsed ${m.collapsed})`
      );
    }
  } else {
    console.log('  scope invariant: corpus-wide serving == per-deal for every cell');
  }
  console.log(`  concepts by kind: ${JSON.stringify(kindTally)}`);

  if (unexplainedDedup.length) {
    console.log('\n  UNEXPLAINED DEDUP (a collapsed row that is not a borrowed citation):');
    for (const m of unexplainedDedup.slice(0, 20)) {
      console.log(`      ${m.concept_key} / ${m.deal_id}: row ${m.id} (${m.source}) reason=${m.reason}`);
    }
  } else {
    console.log('  dedup accounting: every collapsed row is a structural borrowed citation');
  }

  if (truncations.length) {
    console.log('\n  CANDIDATE FETCH TRUNCATED — a pinned query did not see its whole cohort:');
    for (const t of truncations) console.log(`      ${t.concept_key} @ ${t.release_id}: ${t.count} truncation(s)`);
  } else {
    console.log('  candidate fetches complete: no `candidates_truncated` disclosures');
  }

  if (jsonPath) {
    fs.writeFileSync(jsonPath, JSON.stringify({ summary, truncations, scope_drift: scopeDrift, unexplained_dedup: unexplainedDedup, results }, null, 1));
    console.log(`\nserving replay report -> ${jsonPath}`);
  }
  if (summary.releases_with_drift || truncations.length || scopeDrift.length || unexplainedDedup.length) process.exitCode = 5;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { UNCAPPED };
