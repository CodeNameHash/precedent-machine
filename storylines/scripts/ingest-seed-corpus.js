#!/usr/bin/env node
// Ingest the PLAN.md seed corpus (docs/spec/PLAN.md "Corpus reality check").
// Seed rows reference PLAN.md deals by target name / CIK / accession as DATA,
// per the WP rules (no firm/company names in library code). deal_ids are
// resolved via Precedent Machine — never minted here.
// Usage: node scripts/ingest-seed-corpus.js [--only <target-substring>] [--skip-pm]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { getPmClient } = require('../lib/pm');
const { createResolver } = require('../lib/resolve-deal');
const { ingestFiling } = require('../lib/ingest');

// PLAN.md seed table, verified against EDGAR submissions 2026-07-08.
const SEED_FILINGS = [
  { target: 'TopBuild',    announce: '2026-04-18', cik: '1633931', form: 'DEFM14A', accession: '0001104659-26-068303', scope: 'target' },
  { target: 'Envestnet',   announce: '2024-07-11', cik: '1337619', form: 'DEFM14A', accession: '0001193125-24-206267', scope: 'target' },
  { target: 'Cooper Tire', announce: '2021-02-22', cik: '24491',   form: 'DEFM14A', accession: '0001193125-21-104935', scope: 'target' },
  { target: 'Redfin',      announce: '2025-03-09', cik: '1382821', form: 'DEFM14A', accession: '0001104659-25-044603', scope: 'target' },
  { target: 'Prometheus',  announce: '2023-04-15', cik: '1718852', form: 'DEFM14A', accession: '0001193125-23-146068', scope: 'target' },
  { target: 'Forest City', announce: '2018-07-30', cik: '1647509', form: 'DEFM14A', accession: '0001193125-18-298438', scope: 'target' },
  { target: 'Covance',     announce: '2014-11-02', cik: '1023131', form: 'DEFM14A', accession: '0001193125-15-013241', scope: 'target' },
  { target: 'Kraft',       announce: '2015-03-24', cik: '1545158', form: 'DEFM14A', accession: '0001193125-15-210645', scope: 'target' },
  { target: 'Dyax',        announce: '2015-11-02', cik: '907562',  form: 'DEFM14A', accession: '0001193125-15-402574', scope: 'target' },
  { target: 'SecureWorks', announce: '2024-10-21', cik: '1468666', form: 'DEFM14C', accession: '0001104659-24-121884', scope: 'target' },
  // Stock-for-stock: Background lives in the acquirer's S-4/A (IonQ CIK).
  { target: 'SkyWater',    announce: '2026-01-25', cik: '1824920', form: 'S-4/A',   accession: '0001193125-26-129336', scope: 'acquirer' },
];

function parseArgs(argv) {
  const args = { skipPm: false, only: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--only') args.only = argv[++i];
    else if (argv[i] === '--skip-pm') args.skipPm = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = getLocalClient();
  let resolver = null;
  if (!args.skipPm) {
    resolver = createResolver({ pmClient: getPmClient(), localClient: client });
  }

  const report = [];
  for (const seed of SEED_FILINGS) {
    if (args.only && !seed.target.toLowerCase().includes(args.only.toLowerCase())) continue;
    const row = { target: seed.target, form: seed.form, accession: seed.accession };
    try {
      let dealId = null;
      if (resolver) {
        const resolved = await resolver.resolveDeal({ target: seed.target, announceDate: seed.announce });
        if (!resolved) {
          row.pm = 'MISS (logged to pm_resolution_misses)';
        } else {
          dealId = resolved.deal_id;
          row.pm = dealId;
        }
      }
      const result = await ingestFiling({
        client,
        cik: seed.cik,
        formType: seed.form,
        accessionNumber: seed.accession,
        dealId,
        filingScope: seed.scope,
      });
      row.status = result.status;
      row.filing_version_id = result.filing_version_id;
      row.char_count = result.char_count;
      const map = result.section_map || {};
      row.background = Array.isArray(map.background)
        ? { start: map.background[0], end: map.background[1], chars: map.background[1] - map.background[0] }
        : null;
      row.sections = Object.keys(map).filter((k) => !k.startsWith('_'));
      row.paragraphs = result.paragraph_counts;
    } catch (err) {
      row.status = 'error';
      row.error = String(err.message || err);
    }
    report.push(row);
    console.log(JSON.stringify(row));
  }

  const located = report.filter((r) => r.background).length;
  console.log(`\n${located}/${report.length} seed filings produced a background span.`);
  const failures = report.filter((r) => !r.background);
  if (failures.length) {
    console.log('Missing background:', failures.map((r) => r.target).join(', '));
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
