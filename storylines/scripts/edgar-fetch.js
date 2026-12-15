#!/usr/bin/env node
// Fetch + ingest one filing. Spec: WP2-ingest.md "Fetch pipeline" step 2-4.
// Usage:
//   node scripts/edgar-fetch.js --cik 1382821 --form DEFM14A \
//     [--accession 0001104659-25-044603] [--deal-id <pm deal id>] [--scope target]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { ingestFiling } = require('../lib/ingest');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--cik') args.cik = argv[++i];
    else if (argv[i] === '--form') args.formType = argv[++i];
    else if (argv[i] === '--accession') args.accessionNumber = argv[++i];
    else if (argv[i] === '--deal-id') args.dealId = argv[++i];
    else if (argv[i] === '--scope') args.filingScope = argv[++i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.cik || (!args.formType && !args.accessionNumber)) {
    console.error('Usage: edgar-fetch.js --cik <cik> --form <FORM> [--accession <acc>] [--deal-id <id>] [--scope target|acquirer|opposition]');
    process.exit(1);
  }
  const result = await ingestFiling({ client: getLocalClient(), ...args });
  const { section_map, ...rest } = result;
  console.log(JSON.stringify({
    ...rest,
    sections: Object.keys(section_map || {}).filter((k) => !k.startsWith('_')),
    misses: section_map && section_map._meta ? section_map._meta.misses : null,
  }, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
