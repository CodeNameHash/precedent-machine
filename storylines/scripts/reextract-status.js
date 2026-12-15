#!/usr/bin/env node
// WP7: list filing versions due for re-extraction, with reasons
// (new filing_version | extractor version bump | >= 3 corrections since the
// last extraction). Rule-pack bumps need only `node scripts/run-rules.js`.
//
// Usage: node scripts/reextract-status.js [--threshold 3]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { listReextractionCandidates } = require('../lib/feedback/reextract');
const { EXTRACTOR_VERSION } = require('../lib/extract/constants');

async function main() {
  const args = process.argv.slice(2);
  const threshold = args.includes('--threshold') ? Number(args[args.indexOf('--threshold') + 1]) : 3;
  const client = await connectPg();
  try {
    const candidates = await listReextractionCandidates(client, {
      extractorVersion: EXTRACTOR_VERSION,
      correctionsThreshold: threshold,
    });
    if (candidates.length === 0) {
      console.log(`No filing versions due for re-extraction (extractor ${EXTRACTOR_VERSION}).`);
      return;
    }
    console.log(`${candidates.length} filing version(s) due for re-extraction (extractor ${EXTRACTOR_VERSION}):\n`);
    for (const c of candidates) {
      console.log(`  fv=${c.filing_version_id}  deal=${c.deal_id}  ${c.form_type}`);
      for (const r of c.reasons) console.log(`    - ${r}`);
    }
    console.log('\nRe-extract with: node scripts/extract-seed-corpus.js --supersede [--only <target>]');
    console.log('Then: node scripts/run-rules.js && node scripts/run-eval.js');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
