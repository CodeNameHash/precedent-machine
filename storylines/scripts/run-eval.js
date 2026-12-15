#!/usr/bin/env node
// WP7 eval gate. Runs the corrections-derived eval set against the current
// (non-superseded, extractor-produced) rows and exits non-zero when the fail
// rate exceeds the threshold — an extractor candidate that fails > 5% of
// accumulated fixtures cannot merge (docs/spec/wp/WP7-feedback.md §Verify).
//
// Usage:
//   node scripts/run-eval.js [--extractor-version <v>] [--max-fail-rate 0.05]
//
// Run AFTER re-extracting under the candidate version
// (node scripts/extract-seed-corpus.js --supersede).

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { runEvalSet } = require('../lib/feedback/evalset');

function parseArgs(argv) {
  const args = { extractorVersion: null, maxFailRate: 0.05 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--extractor-version') args.extractorVersion = argv[++i];
    else if (argv[i] === '--max-fail-rate') args.maxFailRate = Number(argv[++i]);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = await connectPg();
  try {
    const run = await runEvalSet(client, { extractorVersion: args.extractorVersion });
    if (run.fixtures === 0) {
      console.log('Eval set is empty (no corrections captured yet). Gate passes vacuously.');
      return;
    }
    for (const r of run.results) {
      console.log(
        `${r.pass ? 'PASS' : 'FAIL'}  [${r.kind}]  fv=${String(r.filing_version_id).slice(0, 8)} ` +
          `${r.char_start}-${r.char_end}  ${r.detail}`
      );
    }
    const pct = (run.failRate * 100).toFixed(1);
    console.log(`\n${run.fixtures} fixture(s), ${run.failures.length} failure(s) — fail rate ${pct}% (max ${args.maxFailRate * 100}%)`);
    if (run.failRate > args.maxFailRate) {
      console.error('EVAL GATE FAILED: extractor candidate regresses on accumulated corrections. Do not merge.');
      process.exit(1);
    }
    console.log('Eval gate passed.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
