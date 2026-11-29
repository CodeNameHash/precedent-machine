// WP9 orchestration: chronology in -> 4-zone document out.
//
//   1. split + number lines            (deterministic)
//   2. privilege scan                  (deterministic, local-only; flagged
//                                       lines NEVER reach an LLM prompt)
//   3. LLM parse -> items + guard      (LLM, then deterministic re-check)
//   4. load corpus norms, pick cohort  (deterministic; YAML from WP5 corpus)
//   5. LLM draft with sentence cites   (LLM)
//   6. citation guard                  (deterministic — MVP gate 8)
//   7. gap report + omissions log      (deterministic)
//   8. assemble markdown (+ optional docx)
//
// Determinism note (spec "Verify"): steps 1-2 and 4-8 are pure functions of
// their inputs; end-to-end regeneration is deterministic modulo the model's
// sampling in steps 3 and 5 (the claude CLI backend exposes no seed).

const { createLlmBackend } = require('../extract/llm');
const { splitChronology, lineMap } = require('./chronology');
const { scanChronologyLines, scanText } = require('./privilege');
const { parseChronology, guardParsedItems } = require('./parse');
const { loadNorms, selectCohort } = require('./norms');
const { draftBackgroundSection } = require('./drafter');
const { runCitationGuard, citedLineNumbers } = require('./provenance');
const { buildGapReport } = require('./gaps');
const { buildOmissionsLog } = require('./omissions');
const { assembleDocument } = require('./assemble');

async function draftBackground({
  chronologyText,
  dealFacts = {},
  styleHints = null,
  backend = null,
  normsPath = null,
  log = (msg) => void msg,
}) {
  const llm = backend || createLlmBackend();

  // 1-2. Lines + privilege scan (before anything touches the model).
  const lines = splitChronology(chronologyText);
  if (!lines.length) throw new Error('empty chronology');
  const { flagged, clean } = scanChronologyLines(lines);
  const flaggedSet = new Set(flagged.map((f) => f.line_no));
  log(`chronology: ${lines.length} lines (${flagged.length} privilege-flagged, excluded from prompts)`);

  // 3. Parse + deterministic guard.
  const byLine = lineMap(lines);
  const rawItems = await parseChronology({ backend: llm, lines: clean, dealFacts });
  const { items, rejected } = guardParsedItems(rawItems, lineMap(clean));
  if (!items.length) throw new Error('chronology parse produced no usable items');
  log(`parsed: ${items.length} items kept, ${rejected.length} rejected by parse guard`);

  // 4. Corpus norms.
  const norms = loadNorms(normsPath || undefined);
  const cohortInfo = selectCohort(norms, dealFacts);
  log(`norms cohort: ${cohortInfo.key} (n=${cohortInfo.cohort.n})`);

  // 5. Draft.
  const draft = await draftBackgroundSection({ backend: llm, items, dealFacts, cohortInfo, styleHints });

  // 6. Citation guard (gate 8) + post-draft privilege re-scan.
  const guard = runCitationGuard({ draft, byLine, flaggedSet, dealFacts });
  const draftText = draft.paragraphs.map((p) => p.sentences.map((s) => s.text).join(' ')).join('\n');
  const outputPrivilegeHits = scanText(draftText);
  log(`guard: ${guard.sentencesChecked} sentences, ${guard.sentencesCited} cited, ${guard.sentencesFlagged} flagged`);

  // 7. Gaps + omissions.
  const gapReport = buildGapReport({ items, cohortInfo, lines });
  const citedSet = citedLineNumbers(guard.footnotes);
  const omissions = buildOmissionsLog({ items, citedSet, drafterOmissions: draft.omissions, flaggedLines: flagged });
  log(`gap report: ${gapReport.gaps.length} gaps; omissions log: ${omissions.length} entries`);

  // 8. Assemble.
  const meta = {
    generatedAt: new Date().toISOString(),
    model: `${llm.name}/${llm.model}`,
    normsVersion: norms.generated_at || 'unknown',
  };
  const markdown = assembleDocument({
    dealFacts,
    draft,
    guard,
    gapReport,
    omissions,
    flaggedLines: flagged,
    rejectedItems: rejected,
    meta,
  });

  return {
    markdown,
    zones: { draft, guard, gapReport, omissions, flaggedLines: flagged, rejectedItems: rejected },
    outputPrivilegeHits,
    meta,
    stats: {
      lines: lines.length,
      privilegeFlagged: flagged.length,
      itemsParsed: items.length,
      itemsRejected: rejected.length,
      sentencesChecked: guard.sentencesChecked,
      sentencesCited: guard.sentencesCited,
      sentencesFlagged: guard.sentencesFlagged,
      gaps: gapReport.gaps.length,
      omissions: omissions.length,
    },
  };
}

module.exports = { draftBackground };
