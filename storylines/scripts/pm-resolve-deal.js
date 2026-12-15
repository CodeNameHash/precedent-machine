#!/usr/bin/env node
const { loadEnvLocal } = require('../lib/env');

loadEnvLocal();

const { getPmClient } = require('../lib/pm');
const { getLocalClient } = require('../lib/db');
const { createResolver } = require('../lib/resolve-deal');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--target') args.target = argv[++i];
    else if (argv[i] === '--cik') args.cik = argv[++i];
    else if (argv[i] === '--announce') args.announceDate = argv[++i];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.target && !args.cik) {
    console.error('Usage: pm-resolve-deal.js --target "Redfin" [--cik 0001382821] --announce 2025-03-09');
    process.exit(1);
  }
  const resolver = createResolver({ pmClient: getPmClient(), localClient: getLocalClient() });
  const result = await resolver.resolveDeal(args);
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
