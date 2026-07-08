#!/usr/bin/env node
// Poll EDGAR for new filings under CIKs of interest (spec: WP2 fetch pipeline
// step 1; run from cron every 15m). CIKs of interest = distinct CIKs already
// present in `filings` plus any --cik args. New filings of covered form types
// are ingested; unchanged content hashes are no-ops.

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { getSubmissions, listFilings } = require('../lib/edgar');
const { ingestFiling } = require('../lib/ingest');

// Coverage matrix (WP2-ingest.md) — do not narrow.
const COVERED_FORMS = [
  'DEFM14A', 'PREM14A', 'DEFR14A', 'SC 14D9', 'SC 14D9/A', 'DEFM14C',
  'S-4', 'S-4/A', 'DEFA14A', 'DFAN14A', 'PREC14A', 'DEFC14A',
];

function parseArgs(argv) {
  const ciks = [];
  let since = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--cik') ciks.push(argv[++i]);
    else if (argv[i] === '--since') since = argv[++i];
  }
  return { ciks, since };
}

async function main() {
  const { ciks: extraCiks, since } = parseArgs(process.argv.slice(2));
  const client = getLocalClient();

  const { data: rows, error } = await client.from('filings').select('cik, accession_number, deal_id');
  if (error) throw new Error(`filings read failed: ${error.message}`);
  const known = new Set((rows || []).map((r) => r.accession_number));
  const dealByCik = new Map();
  for (const r of rows || []) {
    if (r.deal_id && !dealByCik.has(r.cik)) dealByCik.set(r.cik, r.deal_id);
  }
  const ciks = [...new Set([...(rows || []).map((r) => r.cik), ...extraCiks])];

  if (ciks.length === 0) {
    console.log('No CIKs to watch (filings table empty; pass --cik).');
    return;
  }

  const results = [];
  for (const cik of ciks) {
    let submissions;
    try {
      submissions = await getSubmissions(cik);
    } catch (err) {
      results.push({ cik, error: String(err.message || err) });
      continue;
    }
    const fresh = listFilings(submissions, { formTypes: COVERED_FORMS }).filter(
      (f) => !known.has(f.accessionNumber) && (!since || f.filingDate >= since)
    );
    for (const f of fresh) {
      try {
        const r = await ingestFiling({
          client,
          cik,
          formType: f.formType,
          accessionNumber: f.accessionNumber,
          dealId: dealByCik.get(cik) || null,
        });
        results.push({ cik, accession: f.accessionNumber, form: f.formType, status: r.status });
      } catch (err) {
        results.push({ cik, accession: f.accessionNumber, form: f.formType, error: String(err.message || err) });
      }
    }
  }
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
