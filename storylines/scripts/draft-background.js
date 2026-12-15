#!/usr/bin/env node
// WP9 CLI: chronology file in -> 4-zone Background document out.
//
// Usage:
//   node scripts/draft-background.js --chronology file.txt \
//     [--facts facts.json] [--target "..."] [--bidder "..."] [--structure "..."] \
//     [--announce YYYY-MM-DD] [--style "match Dyax tone"] [--norms rules/background_norms.yaml] \
//     [--out draft.md] [--docx draft.docx]

const fs = require('fs');
const { loadEnvLocal } = require('../lib/env');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  loadEnvLocal();
  const { draftBackground } = require('../lib/draft/pipeline');
  const { markdownToDocx } = require('../lib/draft/docx');

  const chronologyPath = arg('chronology');
  if (!chronologyPath) {
    console.error('required: --chronology <file>');
    process.exit(2);
  }
  const chronologyText = fs.readFileSync(chronologyPath, 'utf8');
  const factsFile = arg('facts');
  const fileFacts = factsFile ? JSON.parse(fs.readFileSync(factsFile, 'utf8')).dealFacts || JSON.parse(fs.readFileSync(factsFile, 'utf8')) : {};
  const dealFacts = {
    ...fileFacts,
    ...(arg('target') ? { target: arg('target') } : {}),
    ...(arg('bidder') ? { bidder: arg('bidder') } : {}),
    ...(arg('structure') ? { structure: arg('structure') } : {}),
    ...(arg('announce') ? { announceDate: arg('announce') } : {}),
  };

  const result = await draftBackground({
    chronologyText,
    dealFacts,
    styleHints: arg('style'),
    normsPath: arg('norms'),
    log: (m) => console.error(`  ${m}`),
  });

  const out = arg('out');
  if (out) fs.writeFileSync(out, result.markdown);
  else process.stdout.write(result.markdown);
  const docxOut = arg('docx');
  if (docxOut) fs.writeFileSync(docxOut, markdownToDocx(result.markdown));

  console.error(`\n  stats: ${JSON.stringify(result.stats)}`);
  if (result.outputPrivilegeHits.length) {
    console.error(`  WARNING: draft text tripped privilege patterns: ${result.outputPrivilegeHits.map((h) => h.label).join('; ')}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
