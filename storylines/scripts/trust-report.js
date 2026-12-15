#!/usr/bin/env node
// WP-V5-014 (step 12) — the trust report CLI (II.8).
//
// Usage:
//   node scripts/trust-report.js                       # corpus-wide, JSON
//   node scripts/trust-report.js --deal <deal_id>      # one deal
//   node scripts/trust-report.js --summary             # headline lines only
//   node scripts/trust-report.js --out report.json
//
// The report itself is lib/trust/report.js buildTrustReport() — a function,
// not a server. WP-V5-018c wires the same function to /api/trust/report.

'use strict';

const fs = require('node:fs');

const { loadEnvLocal } = require('./resolve/env');
const { SupabaseRest } = require('../lib/mapping/apply-rest');
const { buildTrustReport } = require('../lib/trust/report');

async function main() {
  const argv = process.argv.slice(2);
  const dealAt = argv.indexOf('--deal');
  const outAt = argv.indexOf('--out');
  const dealId = dealAt >= 0 ? argv[dealAt + 1] : null;
  const outPath = outAt >= 0 ? argv[outAt + 1] : null;
  const summary = argv.includes('--summary');

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const report = await buildTrustReport(rest, { deal_id: dealId });

  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify(report, null, 1));
    process.stderr.write(`trust report -> ${outPath}\n`);
  }

  if (summary) {
    const h = report.headline;
    console.log(`trust report ${report.report_version} — scope=${dealId || 'corpus'}`);
    console.log(`  deals=${h.deals} actions=${h.actions} mentions=${h.mentions}`);
    console.log(`  quotes verified=${h.quotes_verified_pct === null ? 'n/a' : `${(h.quotes_verified_pct * 100).toFixed(2)}%`} unjudgeable=${h.quotes_unjudgeable}`);
    console.log(`  chain intact=${h.chain_intact} chain_exceptions=${h.chain_exceptions} open receipts=${h.open_receipts}`);
    console.log(`  revision law ok=${h.revision_law_ok} (${report.revisions.total} revisions; ${report.revisions.law.mismatch_count} mismatches)`);
    console.log(`  active release=${h.active_release_id || 'none'} watermarked deals=${report.release.active ? report.release.active.deals_watermarked : 0}`);
    console.log(`  guard: pass=${report.guard_census.guard_passed} fail=${report.guard_census.guard_failed} open_world=${report.guard_census.open_world_actions}`);
    for (const d of report.per_deal) {
      console.log(
        `    ${d.deal_id} ${String(d.actions).padStart(4)} actions` +
          ` verified=${d.quotes.verified_pct === null ? 'n/a' : `${(d.quotes.verified_pct * 100).toFixed(1)}%`}` +
          ` examined_cov=${d.coverage.examined_pct === null ? 'n/a' : `${(d.coverage.examined_pct * 100).toFixed(1)}%`}` +
          ` raw_cov=${d.coverage.raw_pct === null ? 'n/a' : `${(d.coverage.raw_pct * 100).toFixed(1)}%`}` +
          ` flags[ow=${d.flags.open_world} gf=${d.flags.guard_failed} ce=${d.flags.chain_exceptions}]` +
          ` comparable=${d.comparability.comparable}/${d.comparability.families}` +
          ` wm=${d.watermark ?? 'none'}`
      );
    }
    return;
  }

  if (!outPath) console.log(JSON.stringify(report, null, 1));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
