#!/usr/bin/env node
// MVP gate 8 (PLAN.md): run WP9 on the redacted-to-public sample chronology;
// PASS iff every factual sentence in the draft carries a chronology-line
// citation that survives the deterministic citation guard, AND the gap
// report is non-empty. Also asserts the WP9 spec "Verify" items that are
// checkable end-to-end: privileged line lands in flagged-for-review (not the
// draft), and the excluded advisor-clearance event surfaces as a gap.
//
// Usage: node scripts/wp9-gate8.js [--sample tests/fixtures/draft/sample-chronology.txt] [--out <md>]

const fs = require('fs');
const path = require('path');
const { loadEnvLocal } = require('../lib/env');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

async function main() {
  loadEnvLocal();
  const { draftBackground } = require('../lib/draft/pipeline');

  const samplePath = arg('sample', path.join('tests', 'fixtures', 'draft', 'sample-chronology.txt'));
  const manifest = JSON.parse(fs.readFileSync(samplePath.replace(/\.txt$/, '.json'), 'utf8'));
  const chronologyText = fs.readFileSync(samplePath, 'utf8');

  console.error(`gate 8: drafting from ${samplePath} (${manifest.dealFacts.target} / ${manifest.dealFacts.bidder})`);
  const result = await draftBackground({
    chronologyText,
    dealFacts: manifest.dealFacts,
    log: (m) => console.error(`  ${m}`),
  });

  const out = arg('out');
  if (out) {
    fs.writeFileSync(out, result.markdown);
    console.error(`  wrote ${out}`);
  }

  const { guard, gapReport, flaggedLines, omissions } = result.zones;
  const failures = [];

  // Gate condition 1: every factual sentence carries a surviving citation.
  if (guard.sentencesFlagged > 0) {
    failures.push(`${guard.sentencesFlagged} sentence(s) failed the citation guard:`);
    for (const f of guard.footnotes.filter((x) => !x.guard_passed)) {
      failures.push(`  [${f.n}] "${f.sentence.slice(0, 90)}" — ${f.guard_reasons.join('; ')}`);
    }
  }
  // Gate condition 2: non-empty gap report.
  if (!gapReport.gaps.length) failures.push('gap report is empty');

  // Spec verify: privileged synthetic line flagged, never drafted.
  if (!flaggedLines.length) failures.push('privilege scanner flagged nothing (synthetic privileged line missed)');
  const draftText = result.zones.draft.paragraphs.map((p) => p.sentences.map((s) => s.text).join(' ')).join(' ');
  if (/counsel advised|work product/i.test(draftText)) failures.push('privileged content leaked into the draft');

  // Spec verify: excluded advisor-clearance event surfaces as a gap.
  const gapTypes = new Set(gapReport.gaps.map((g) => g.event_type));
  for (const et of manifest.events_excluded || []) {
    if (!gapTypes.has(et)) failures.push(`excluded event_type ${et} not surfaced in gap report`);
  }

  console.log('\n=== GATE 8 REPORT ===');
  console.log(`sentences checked : ${guard.sentencesChecked}`);
  console.log(`sentences cited   : ${guard.sentencesCited}`);
  console.log(`sentences flagged : ${guard.sentencesFlagged}`);
  console.log(`gap report        : ${gapReport.gaps.length} gaps (cohort ${gapReport.cohort_key}, n=${gapReport.cohort_n})`);
  for (const g of gapReport.gaps) console.log(`  - ${g.missing_element} (${g.corpus_frequency})`);
  console.log(`privilege flagged : ${flaggedLines.length} line(s)`);
  console.log(`omissions log     : ${omissions.length} entries`);
  console.log(failures.length ? `\nGATE 8: FAIL\n${failures.join('\n')}` : '\nGATE 8: PASS');
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
