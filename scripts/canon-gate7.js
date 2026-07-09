#!/usr/bin/env node
// WP8 — MVP gate 7 harness (PLAN.md success criterion 7):
// "canon returns >= 3 cited exemplar phrasings for each of 10 seed phrasing
// questions, each carrying filing_version_id + char_span."
//
// Runs the 10 seed questions (lib/canon/seeds.js) through the deterministic
// pipeline (pinned expansion terms, no LLM) so the gate is reproducible.
// Questions the corpus genuinely cannot answer with 3 exemplars are labeled
// insufficient_corpus — the no-fabrication outcome, reported honestly.
//
//   node scripts/canon-gate7.js [--json] [--full] [--llm]
//   --full prints spans; --llm layers the LLM re-rank (spec step 3) on top
//   of the pinned-term retrieval, dropping lexically-similar but off-stance
//   candidates. Deterministic mode measures the retrieval layer alone.

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { loadNarrativeCorpus } = require('../lib/canon/load');
const { retrieveExemplars, toExemplar } = require('../lib/canon/pipeline');
const { rerankWithLlm, MIN_EXEMPLARS } = require('../lib/canon/synthesize');
const { SEED_QUESTIONS } = require('../lib/canon/seeds');

async function main() {
  const useLlm = process.argv.includes('--llm');
  const llm = useLlm ? require('../lib/extract/llm').createLlmBackend() : null;
  if (llm) console.error(`llm rerank backend: ${llm.name} (${llm.model})`);

  const { docs } = await loadNarrativeCorpus(getLocalClient());
  const rows = [];

  const results = await Promise.all(
    SEED_QUESTIONS.map(async (seed) => {
      const result = retrieveExemplars(docs, {
        intent: 'narrative',
        terms: seed.terms,
        require: seed.require || [],
        event_types: seed.event_types,
        cohort: {},
        parser: 'seed',
      });
      if (llm && result.ranked.length) {
        const kept = await rerankWithLlm(llm, seed.question, result.ranked);
        result.exemplars = kept.map(toExemplar);
        result.status = result.exemplars.length >= MIN_EXEMPLARS ? 'ok' : 'insufficient_corpus';
      }
      return { seed, result };
    })
  );

  for (const { seed, result } of results) {
    const exemplars = result.exemplars;
    const allCited = exemplars.every(
      (e) => e.citation.filing_version_id && e.citation.char_start != null && e.citation.char_end > e.citation.char_start
    );
    rows.push({
      id: seed.id,
      question: seed.question,
      exemplar_count: exemplars.length,
      status: result.status,
      all_cited: allCited,
      pass: result.status === 'ok' && allCited,
      exemplars,
    });
  }

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }

  console.log('WP8 gate 7 — 10 seed phrasing questions, >=3 cited exemplars each\n');
  const wide = Math.max(...rows.map((r) => r.id.length));
  for (const r of rows) {
    const flag = r.pass ? 'PASS' : r.status === 'insufficient_corpus' ? 'MISS (insufficient_corpus)' : 'FAIL (citation gap)';
    console.log(`${r.id.padEnd(wide)}  ${String(r.exemplar_count).padStart(2)} exemplars  ${flag}`);
  }
  const passed = rows.filter((r) => r.pass).length;
  const missed = rows.filter((r) => !r.pass && r.status === 'insufficient_corpus').length;
  console.log(`\n${passed}/10 pass; ${missed} honest miss(es) labeled insufficient_corpus.`);

  if (process.argv.includes('--full')) {
    for (const r of rows) {
      console.log(`\n=== ${r.question} [${r.status}] ===`);
      r.exemplars.forEach((e, i) => {
        console.log(
          `  ${i + 1}. [${e.target} / ${e.acquirer} ${String(e.announce_date || '').slice(0, 4)}] ${e.event_type} (ppl ${e.perplexity ?? '—'})`
        );
        console.log(`     "${String(e.verbatim_span).replace(/\s+/g, ' ').slice(0, 260)}"`);
        console.log(`     cite: fv ${e.citation.filing_version_id} @ ${e.citation.char_start}-${e.citation.char_end}`);
      });
    }
  }

  // Exit non-zero only on citation gaps (a real defect); honest misses are a
  // reported outcome, not a harness failure.
  if (rows.some((r) => !r.all_cited)) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
