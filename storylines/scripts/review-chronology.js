#!/usr/bin/env node
// WP10 CLI: review a draft chronology against the corpus.
//
//   node scripts/review-chronology.js --draft <file> [--deal-id <uuid>]
//     [--target "..."] [--acquirer "..."] [--announce YYYY-MM-DD]
//     [--sector "..."] [--posture internal|adversarial|regulator]
//     [--out review.md] [--docx review.docx] [--no-llm]
//
// --draft accepts free text or a structured JSON export. With --deal-id and
// no --draft, the deal's own stored events are reviewed (self-audit).

const fs = require('fs');
require('../lib/env').loadEnvLocal();
const { connectPg } = require('../lib/pg');
const { loadReviewInputs, loadDealAsDraft } = require('../lib/review/load');
const { reviewChronology, renderMarkdown, WATERMARK } = require('../lib/review/review');
const { reviewMarkdownToDocx } = require('../lib/review/docx');
const { createLlmBackend } = require('../lib/extract/llm');

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const draftPath = arg('draft');
  const dealId = arg('deal-id');
  if (!draftPath && !dealId) {
    console.error('usage: review-chronology --draft <file> [--deal-id <uuid>] [options]');
    process.exit(1);
  }

  const client = await connectPg();
  const { corpusCtxs, corpusFires, rules } = await loadReviewInputs(client);

  let draft;
  let dealFacts = {
    deal_id: dealId,
    target: arg('target'),
    acquirer: arg('acquirer'),
    announce_date: arg('announce'),
    sector: arg('sector'),
  };
  if (draftPath) {
    draft = fs.readFileSync(draftPath, 'utf8');
  } else {
    const { deal, items } = await loadDealAsDraft(client, dealId);
    draft = items;
    dealFacts = { ...deal, ...Object.fromEntries(Object.entries(dealFacts).filter(([, v]) => v)) };
  }
  await client.end();

  const backend = process.argv.includes('--no-llm') ? null : createLlmBackend();
  const review = await reviewChronology({
    draft,
    dealFacts,
    posture: arg('posture', 'internal'),
    corpusCtxs,
    rules,
    corpusFires,
    backend,
  });
  const md = renderMarkdown(review);

  const outPath = arg('out');
  if (outPath) {
    fs.writeFileSync(outPath, md);
    console.error(`review written to ${outPath}`);
  } else {
    console.log(md);
  }
  const docxPath = arg('docx');
  if (docxPath) {
    fs.writeFileSync(docxPath, reviewMarkdownToDocx(md, WATERMARK));
    console.error(`docx written to ${docxPath}`);
  }
  const s = review.sections;
  console.error(
    `sections: coverage ${s.coverage.rows.length} rows · sequence ${s.sequence.issues.length} · ` +
      `ambiguity ${s.ambiguity.flags.length} · privilege ${s.privilege.counts.RED}R/${s.privilege.counts.YELLOW}Y · ` +
      `storylines ${s.storylines.fires.length} · comparator types ${s.comparators.byType.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
