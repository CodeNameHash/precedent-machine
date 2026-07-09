#!/usr/bin/env node
// Run the WP3 extractor over the seed corpus Backgrounds.
// Deal names below are DATA (seed corpus references), not code constants —
// same convention as scripts/ingest-seed-corpus.js.
// Usage: node scripts/extract-seed-corpus.js [--only <target-substring>] [--priority]
//   --priority  extract in MVP-gate order (Redfin, SecureWorks, Dyax, Covance first)

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { createLlmBackend } = require('../lib/extract/llm');
const { extractFilingVersion } = require('../lib/extract/extractor');

// accession -> deal context hints (target/acquirer names help the extractor
// assign target_* vs bidder_* roles; they are corpus data, not embedded logic).
const SEED_CONTEXT = [
  { target: 'Redfin',      acquirer: 'Rocket',           accession: '0001104659-25-044603', priority: 1 },
  { target: 'SecureWorks', acquirer: 'Sophos',           accession: '0001104659-24-121884', priority: 2 },
  { target: 'Dyax',        acquirer: 'Shire',            accession: '0001193125-15-402574', priority: 3 },
  { target: 'Covance',     acquirer: 'LabCorp',          accession: '0001193125-15-013241', priority: 4 },
  { target: 'SkyWater',    acquirer: 'IonQ',             accession: '0001193125-26-129336', priority: 5 },
  { target: 'TopBuild',    acquirer: 'QXO',              accession: '0001104659-26-068303', priority: 6 },
  { target: 'Envestnet',   acquirer: 'BCPE',             accession: '0001193125-24-206267', priority: 7 },
  { target: 'Cooper Tire', acquirer: 'Goodyear',         accession: '0001193125-21-104935', priority: 8 },
  { target: 'Prometheus',  acquirer: 'Merck',            accession: '0001193125-23-146068', priority: 9 },
  { target: 'Forest City', acquirer: 'Brookfield',       accession: '0001193125-18-298438', priority: 10 },
  { target: 'Kraft',       acquirer: 'H.J. Heinz',       accession: '0001193125-15-210645', priority: 11 },
];

function parseArgs(argv) {
  const args = { only: null, priority: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--only') args.only = argv[++i];
    else if (argv[i] === '--priority') args.priority = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = getLocalClient();
  const backend = createLlmBackend();
  console.log(`LLM backend: ${backend.name} (model: ${backend.model})`);

  const seeds = [...SEED_CONTEXT].sort((a, b) => (args.priority ? a.priority - b.priority : 0));
  const report = [];

  for (const seed of seeds) {
    if (args.only && !seed.target.toLowerCase().includes(args.only.toLowerCase())) continue;

    const { data: filing, error: fErr } = await client
      .from('filings')
      .select('id, deal_id, form_type, filing_date')
      .eq('accession_number', seed.accession)
      .single();
    if (fErr || !filing) {
      report.push({ target: seed.target, error: `filing not found: ${fErr && fErr.message}` });
      continue;
    }
    const { data: fv, error: vErr } = await client
      .from('filing_versions')
      .select('id')
      .eq('filing_id', filing.id)
      .order('fetched_at', { ascending: false })
      .limit(1)
      .single();
    if (vErr || !fv) {
      report.push({ target: seed.target, error: `filing_version not found: ${vErr && vErr.message}` });
      continue;
    }
    if (!filing.deal_id) {
      report.push({ target: seed.target, error: 'no deal_id resolved (PM handshake required first)' });
      continue;
    }

    console.log(`\n=== ${seed.target} (${filing.form_type}, fv=${fv.id}) ===`);
    const started = Date.now();
    try {
      const stats = await extractFilingVersion({
        client,
        backend,
        filingVersionId: fv.id,
        ctx: {
          dealId: filing.deal_id,
          formType: filing.form_type,
          filingDate: filing.filing_date,
          targetName: seed.target,
          acquirerName: seed.acquirer,
        },
        onProgress: (msg) => console.log(`  ${seed.target}: ${msg}`),
      });
      const row = { target: seed.target, seconds: Math.round((Date.now() - started) / 1000), ...stats };
      report.push(row);
      console.log(JSON.stringify(row, null, 2));
    } catch (err) {
      report.push({ target: seed.target, error: err.message });
      console.error(`  FAILED: ${err.message}`);
    }
  }

  console.log('\n===== EXTRACTION REPORT =====');
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
