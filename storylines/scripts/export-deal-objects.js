#!/usr/bin/env node
// Export Halcyon-shaped deal objects for the Precedent IQ (base44) app.
//
//   node scripts/export-deal-objects.js --all [--no-enrich]
//   node scripts/export-deal-objects.js --deal <deal_id | target-name substring>
//
// Writes, idempotently:
//   public/deal-objects/{deal_id}.json   one object per deal
//   public/deal-objects/index.json       summary rows
//   exports/deal-objects.json            {generated_at, deals:[...]} — the file
//                                        pullStorylineDeals repoints to on main
//
// Enrichment (default on) is one LLM call per deal over the stored Background
// section only, concurrency ≤ 4, guarded by verbatim contains-checks
// (lib/export/enrich.js). --no-enrich produces the deterministic layer only.

const fs = require('fs');
const path = require('path');
const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { getDealBundle } = require('../lib/ui/data');
const { getDealL2 } = require('../lib/export/l2');
const { loadPositions } = require('../lib/export/positions-source');
const { buildDealObject } = require('../lib/export/deal-object');
const { finalizeBases } = require('../lib/export/basis');
const { enrichDealObject } = require('../lib/export/enrich');
const { fetchTickerTable, resolveTickers } = require('../lib/export/sec-tickers');
const { createLlmBackend, makeLimiter } = require('../lib/extract/llm');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public', 'deal-objects');
const EXPORTS_FILE = path.join(ROOT, 'exports', 'deal-objects.json');
const ENRICH_CONCURRENCY = Math.min(4, Number(process.env.DS_CLI_CONCURRENCY || 4));

function parseArgs(argv) {
  const args = { all: false, deal: null, enrich: true };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--all') args.all = true;
    else if (argv[i] === '--deal') args.deal = argv[++i];
    else if (argv[i] === '--no-enrich') args.enrich = false;
  }
  if (!args.all && !args.deal) {
    console.error('Usage: export-deal-objects.js --all | --deal <id-or-name> [--no-enrich]');
    process.exit(1);
  }
  return args;
}

function summaryRow(d) {
  return {
    deal_id: d.deal_id,
    target: d.target,
    targetTicker: d.targetTicker,
    acquirer: d.acquirer,
    sector: d.sector,
    announcementDate: d.announcementDate,
    signingDate: d.signingDate,
    perSharePrice: d.perSharePrice,
    enterpriseValue: d.enterpriseValue,
    premium: d.premium,
    status: d.status,
    eventCount: d.events.length,
    cvrs: d.cvrs && d.cvrs.present ? d.cvrs : null,
    pmDealUrl: d.pmDealUrl,
    storylinesDealUrl: d.storylinesDealUrl,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const c = getLocalClient();

  let query = c.from('deals_local').select('deal_id, pm_target').order('pm_announce_date');
  const { data: allDeals, error } = await query;
  if (error) throw new Error(`deals_local: ${error.message}`);

  let selected = allDeals;
  if (args.deal) {
    selected = allDeals.filter(
      (d) => d.deal_id === args.deal || d.pm_target.toLowerCase().includes(args.deal.toLowerCase())
    );
    if (!selected.length) throw new Error(`No deal matches "${args.deal}"`);
  }

  let tickerTable = [];
  try {
    tickerTable = await fetchTickerTable();
    console.log(`SEC ticker table: ${tickerTable.length} rows`);
  } catch (err) {
    console.error(`SEC ticker fetch failed (tickers will be null): ${err.message}`);
  }

  const backend = args.enrich ? createLlmBackend() : null;
  if (backend) console.log(`Enrichment backend: ${backend.name} (${backend.model}), concurrency ${ENRICH_CONCURRENCY}`);
  const limit = makeLimiter(ENRICH_CONCURRENCY);

  const results = [];
  await Promise.all(
    selected.map((row) =>
      limit(async () => {
        const t0 = Date.now();
        const bundle = await getDealBundle(row.deal_id);
        if (!bundle) {
          console.error(`  ${row.pm_target}: no bundle, skipped`);
          return;
        }
        // v2: attach the resolved L2 graph + positions-ledger data (falls
        // back to the price_terms/termination_fees projection when the
        // ledger has not landed).
        bundle.l2 = await getDealL2(row.deal_id);
        if (!bundle.l2) console.error(`  ${row.pm_target}: no L2 occurrences — v1 raw-mention projection`);
        bundle.positionsData = await loadPositions(row.deal_id);
        const tickers = tickerTable.length ? resolveTickers(tickerTable, bundle) : { target: null, acquirer: null };
        const { dealObject, documents, gaps } = buildDealObject(bundle, { tickers });
        if (!dealObject.targetTicker) dealObject._provenance.targetTicker = { nullReason: 'not in SEC company_tickers_exchange.json (likely delisted)' };
        if (!dealObject.acquirerTicker) dealObject._provenance.acquirerTicker = { nullReason: 'no CIK on file and no unambiguous SEC name match (private, foreign, or delisted)' };

        let enrich = { applied: [], rejected: [], skipped: args.enrich ? null : 'enrichment disabled (--no-enrich)' };
        if (args.enrich) {
          try {
            enrich = await enrichDealObject({ bundle, dealObject, documents, backend });
          } catch (err) {
            enrich = { applied: [], rejected: [], skipped: `enrichment failed: ${err.message}` };
          }
        }
        // §4.3/§5.5: computed premium + enriched-scalar bases, stated-vs-
        // computed disagreement surfaced. Must run AFTER enrichment.
        finalizeBases({ dealObject });
        results.push({ dealObject, gaps, enrich, ms: Date.now() - t0 });
        /** @type {Record<string, number>} */
        const dk = (dealObject.resolved && dealObject.resolved.dateKinds) || {};
        console.log(
          `  ${row.pm_target}: events=${dealObject.events.length} bids=${dealObject.bidHistory.length} ` +
            `parties=${dealObject.parties.length} conflicts=${dealObject.conflicts.length} docs=${dealObject.documents.length} ` +
            `chains=${dealObject.agreements ? dealObject.agreements.length : 0} ` +
            `dates[s/c/i/u]=${dk.stated || 0}/${dk.contained || 0}/${dk.interval || 0}/${dk.unresolved || 0} ` +
            `retold=${dealObject.resolved ? dealObject.resolved.retellings : 0} terms=${dealObject.termsSource} ` +
            `enrich+${enrich.applied.length}/-${enrich.rejected.length}${enrich.skipped ? ` (${enrich.skipped})` : ''} ${Date.now() - t0}ms`
        );
      })
    )
  );

  results.sort((a, b) => (a.dealObject.announcementDate || '').localeCompare(b.dealObject.announcementDate || ''));

  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(EXPORTS_FILE), { recursive: true });

  for (const r of results) {
    fs.writeFileSync(path.join(PUBLIC_DIR, `${r.dealObject.deal_id}.json`), JSON.stringify(r.dealObject, null, 1));
  }

  // index + combined file are always rebuilt from every on-disk per-deal file,
  // so --deal runs refresh one deal without dropping the others.
  const onDisk = fs
    .readdirSync(PUBLIC_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .map((f) => JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, f), 'utf8')))
    .sort((a, b) => (a.announcementDate || '').localeCompare(b.announcementDate || ''));

  fs.writeFileSync(path.join(PUBLIC_DIR, 'index.json'), JSON.stringify({ generated_at: new Date().toISOString(), deals: onDisk.map(summaryRow) }, null, 1));
  fs.writeFileSync(EXPORTS_FILE, JSON.stringify({ generated_at: new Date().toISOString(), deals: onDisk }, null, 1));

  const combinedBytes = fs.statSync(EXPORTS_FILE).size;
  console.log(`\nWrote ${results.length} deal(s); combined exports/deal-objects.json = ${(combinedBytes / 1024 / 1024).toFixed(2)} MB`);
  if (combinedBytes > 2 * 1024 * 1024) {
    console.warn('WARNING: combined file exceeds 2 MB — consider splitting per-deal for the GitHub contents API.');
  }

  // Null-field report
  console.log('\nNull fields / enrichment misses:');
  for (const r of results) {
    const nulls = Object.entries(r.dealObject._provenance)
      .filter(([, v]) => v && v.nullReason)
      .map(([k, v]) => `${k} (${v.nullReason})`);
    const rej = r.enrich.rejected.map((x) => `${x.field} [rejected: ${x.reason}]`);
    if (nulls.length || rej.length) {
      console.log(`  ${r.dealObject.target}:`);
      for (const n of [...nulls, ...rej]) console.log(`    - ${n}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
