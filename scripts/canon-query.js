#!/usr/bin/env node
// WP8 drafting-canon CLI. Spec: docs/spec/wp/WP8-drafting-canon.md
//
//   node scripts/canon-query.js --q "two-tier termination fee window shop"
//   node scripts/canon-query.js --q "..." --cohort sector=biopharma,era=2022+
//   node scripts/canon-query.js --q "..." --mode provision      # PM provisions
//   node scripts/canon-query.js --q "..." --no-llm              # deterministic only
//   node scripts/canon-query.js --q "..." --json
//
// Public-EDGAR corpus only. Live-matter go-live is gated by
// docs/spec/wp/ENTERPRISE-CLAUDE.md §12.

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { getPmClient } = require('../lib/pm');
const { loadNarrativeCorpus, loadProvisionCorpus } = require('../lib/canon/load');
const { answerQuestion } = require('../lib/canon/pipeline');
const { createLlmBackend } = require('../lib/extract/llm');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true;
}

function parseCohort(spec) {
  const cohort = {};
  if (!spec || spec === true) return cohort;
  for (const part of String(spec).split(',')) {
    const [k, v] = part.split('=');
    if (k === 'sector' && v) cohort.sector = v;
    if (k === 'era' && v) cohort.era_min = Number(String(v).replace(/\+$/, ''));
  }
  return cohort;
}

function printResult(question, result) {
  console.log(`\nQuestion: "${question}"`);
  console.log(`Corpus searched: ${result.corpus_n} spans (mode: ${result.mode}); parser: ${result.request.parser}`);
  if (result.synthesis) {
    console.log(`\nCanonical pattern:\n  ${result.synthesis.canonical_pattern}`);
  }
  if (result.status === 'insufficient_corpus') {
    console.log(`\nNO CANON: insufficient_corpus — ${result.miss_reason}`);
  }
  if (result.exemplars.length) {
    console.log(`\nCorpus examples (${result.exemplars.length}):`);
    result.exemplars.forEach((e, i) => {
      const head = e.acquirer ? `${e.target} / ${e.acquirer}` : e.target;
      const type = e.event_type || `${e.provision_type || ''} ${e.provision_category || ''}`.trim();
      console.log(`\n  ${i + 1}. [${head}${e.announce_date ? ` (${String(e.announce_date).slice(0, 4)})` : ''}] ${type}`);
      console.log(`     "${String(e.verbatim_span).replace(/\s+/g, ' ').slice(0, 320)}"`);
      const c = e.citation;
      console.log(
        c.filing_version_id
          ? `     cite: fv ${c.filing_version_id} @ ${c.char_start}-${c.char_end}`
          : `     cite: PM provision ${c.pm_provision_id} (deal ${c.pm_deal_id}) — no char span exposed by PM instance`
      );
    });
  }
  if (result.synthesis) {
    if (result.synthesis.drafting_notes.length) {
      console.log('\nDrafting notes:');
      for (const n of result.synthesis.drafting_notes) console.log(`  - ${n}`);
    }
    console.log(`\nConfidence: ${result.synthesis.confidence} (${result.synthesis.confidence_reason})`);
  } else if (result.synthesis_error) {
    console.log(`\n(synthesis failed: ${result.synthesis_error})`);
  }
}

async function main() {
  const question = arg('--q');
  if (!question || question === true) {
    console.error('usage: node scripts/canon-query.js --q "how do we phrase ..." [--cohort sector=X,era=2022+] [--mode narrative|provision] [--no-llm] [--json]');
    process.exit(2);
  }
  const mode = arg('--mode') || 'narrative';
  const cohort = parseCohort(arg('--cohort'));
  const useLlm = !process.argv.includes('--no-llm');

  const { docs } =
    mode === 'provision' ? await loadProvisionCorpus(getPmClient()) : await loadNarrativeCorpus(getLocalClient());

  const llm = useLlm ? createLlmBackend() : null;
  if (llm) console.error(`llm backend: ${llm.name} (${llm.model})`);

  const result = await answerQuestion(docs, question, { llm, cohort });
  result.mode = mode;

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printResult(question, result);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
