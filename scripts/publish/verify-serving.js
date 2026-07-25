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
// WHAT COUNTS AS EQUAL (stated, because a naive comparison measures the method
// instead of the data — the trap verify-releases.js documents):
//
//   published            = raw union matches per deal, the publisher's method.
//   runUnion replay      = the same method today at the release watermark.
//                          Must equal `published` — the II.8 drift invariant.
//   distinct span_hash   = that replay after II.7's binding phrasebook dedup
//                          ("deduped on span_hash"). This is what a PHRASEBOOK
//                          answer is SUPPOSED to contain.
//   execute() per deal   = the serving executor, scoped to one deal.
//                          Must equal the dedup-adjusted expectation.
//   execute() corpus-wide= the serving executor as the phrasebook/library
//                          actually calls it. Its per-deal slice must equal
//                          execute() per deal — this is the invariant the
//                          candidate-limit blocker broke and per-deal replay
//                          could not see.
//
// Measured: deadline_pressure/885edae5 at r3 is 17 raw matches, 11 distinct
// span hashes, 11 rows from execute() both corpus-wide and per-deal. The 6-row
// difference is the dedup doing its job, not drift — reporting it as drift
// would be measuring the method.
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
const crypto = require('node:crypto');

const { execute } = require('../../lib/query-exec');
const { runUnion } = require('../../lib/query-exec/select');
const { resolveRelease } = require('../../lib/query-exec/asof');
const { compareReplay, summarizeReplay } = require('../../lib/publish/replay');

/** II.7 phrasebook dedup key: sha256 of the exact stored span. */
function spanHash(text) {
  return crypto.createHash('sha256').update(text ?? '', 'utf8').digest('hex');
}

/**
 * The count a PHRASEBOOK answer should contain, mirroring the executor's dedup
 * EXACTLY (lib/query-exec/kinds/phrasebook.js): rows are deduped on span_hash,
 * but a row whose span is null has no hash to dedup on and is kept — hashing
 * null would collapse every unresolvable-span row into one bucket and make the
 * expectation wrong rather than the answer. (Observed at release 1, where many
 * positions' owning actions predate the watermark: 33 raw matches carry only 4
 * distinct spans plus 29 null-span rows.)
 */
function dedupedCount(rows) {
  const seen = new Set();
  let kept = 0;
  for (const r of rows) {
    const span = r.citation && r.citation.verbatim_span;
    if (span === null || span === undefined) {
      kept += 1; // no hash to dedup on — the executor keeps it
      continue;
    }
    const h = spanHash(span);
    if (seen.has(h)) continue;
    seen.add(h);
    kept += 1;
  }
  return kept;
}

// Above any plausible per-deal match count in the 12-deal corpus; see the cap
// note above for why the comparison neutralises the contract rather than
// honouring it.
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
  const methodDrift = [];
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

      // (1) ONE corpus-wide execution, pinned — the production call shape.
      // eslint-disable-next-line no-await-in-loop -- sequential by design
      const res = await execute(ir, { client: rest, release_id: release.release_id });
      const truncated = (res.coverage.exclusions || []).filter((e) => e.reason === 'candidates_truncated');
      for (const t of truncated) {
        truncations.push({ release_id: release.release_id, concept_key: c.key, count: t.count.value });
      }
      const perDeal = new Map();
      for (const row of res.rows) {
        if (!row.deal_id) continue;
        perDeal.set(row.deal_id, (perDeal.get(row.deal_id) || 0) + 1);
      }

      // (2) the publisher's own method per deal, then the dedup the executor
      // applies — the like-for-like expectation.
      for (const dealId of dealIds) {
        // eslint-disable-next-line no-await-in-loop
        const union = await runUnion(rest, c.compiled_predicate.select, {
          release: resolved,
          dealIds: [dealId],
          path: '',
        });
        const raw = union.rows.filter((r) => r.deal_id === dealId);
        const publishedRaw = published.get(`${c.key}|${dealId}`);
        if (publishedRaw !== undefined && publishedRaw !== raw.length) {
          // The II.8 invariant itself moved — report it as its own failure.
          methodDrift.push({
            release_id: release.release_id,
            concept_key: c.key,
            deal_id: dealId,
            published: publishedRaw,
            replayed_raw: raw.length,
          });
        }
        expected.set(`${c.key}|${dealId}`, dedupedCount(raw));
        replayed.set(`${c.key}|${dealId}`, perDeal.get(dealId) || 0);
      }

      process.stdout.write(
        `  [r${i + 1}] ${c.key}: ${res.rows.length} rows${truncated.length ? ' TRUNCATED' : ''}\n`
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

  if (methodDrift.length) {
    console.log('\n  PUBLISHED-BASELINE DRIFT (the II.8 invariant, raw match counts):');
    for (const m of methodDrift.slice(0, 20)) {
      console.log(`      ${m.concept_key} / ${m.deal_id}: published=${m.published} replayed_raw=${m.replayed_raw}`);
    }
  }

  if (truncations.length) {
    console.log('\n  CANDIDATE FETCH TRUNCATED — a pinned query did not see its whole cohort:');
    for (const t of truncations) console.log(`      ${t.concept_key} @ ${t.release_id}: ${t.count} truncation(s)`);
  } else {
    console.log('  candidate fetches complete: no `candidates_truncated` disclosures');
  }

  if (jsonPath) {
    fs.writeFileSync(jsonPath, JSON.stringify({ summary, truncations, method_drift: methodDrift, results }, null, 1));
    console.log(`\nserving replay report -> ${jsonPath}`);
  }
  if (summary.releases_with_drift || truncations.length || methodDrift.length) process.exitCode = 5;
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { UNCAPPED };
