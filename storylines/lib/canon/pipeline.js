// WP8 — drafting-canon pipeline: parse -> retrieve -> rank -> (rerank) ->
// (synthesize). The deterministic core (no LLM) is what the /canon page and
// the gate-7 harness run; the CLI adds the LLM steps.
//
// GO-LIVE GATE: this pipeline is built and tested against the PUBLIC EDGAR
// corpus only. Running it on live matter data is gated by
// docs/spec/wp/ENTERPRISE-CLAUDE.md §12 (egress firewall, LLMClient
// allowlist, privilege sign-off). Do not point it at privileged inputs
// before those gates are green.

const { buildIndex, search, contentTerms } = require('./retrieve');
const { rankExemplars } = require('./rank');
const { fallbackParse, parseWithLlm } = require('./parse');
const { MIN_EXEMPLARS, rerankWithLlm, synthesizeWithLlm } = require('./synthesize');
const { filterCohort } = require('./load');

/** Serialize one ranked hit into the exemplar shape every surface renders. */
function toExemplar(hit) {
  const d = hit.doc;
  return {
    event_id: d.id,
    deal_id: d.deal_id,
    target: d.target,
    acquirer: d.acquirer,
    sector: d.sector,
    announce_date: d.announce_date,
    event_type: d.event_type,
    provision_type: d.provision_type || null,
    provision_category: d.provision_category || null,
    date_start: d.date_start || null,
    date_expression: d.date_expression || null,
    verbatim_span: d.verbatim_span,
    citation: d.filing_version_id
      ? {
          filing_version_id: d.filing_version_id,
          char_start: d.char_start,
          char_end: d.char_end,
        }
      : { provenance: 'pm_provision', pm_provision_id: d.id, pm_deal_id: d.deal_id },
    perplexity: d.perplexity,
    score: Number(hit.final_score.toFixed(4)),
    matched_terms: hit.matched_terms,
  };
}

/**
 * Deterministic core. docs = pre-loaded corpus docs (narrative or provision).
 * request = output of fallbackParse/parseWithLlm (terms, event_types, cohort).
 * Returns {status, exemplars, candidates, request}.
 * status: 'ok' | 'insufficient_corpus'.
 */
function retrieveExemplars(docs, request, opts = {}) {
  const cohortDocs = filterCohort(docs, { ...request.cohort, ...(opts.cohort || {}) });
  const index = buildIndex(cohortDocs);
  const hits = search(index, request.terms, {
    limit: opts.candidateLimit ?? 50,
    requireGroups: request.require || [],
  });
  const ranked = rankExemplars(hits, {
    eventTypes: request.event_types,
    topN: opts.topN ?? 10,
    maxPerDeal: opts.maxPerDeal ?? 2,
  });
  const exemplars = ranked.map(toExemplar);
  return {
    status: exemplars.length >= MIN_EXEMPLARS ? 'ok' : 'insufficient_corpus',
    exemplars,
    ranked, // raw hits, for the LLM steps
    request,
    corpus_n: cohortDocs.length,
  };
}

/**
 * Full pipeline. opts: {llm?: backend, cohort?, synthesize?: bool}.
 * With an LLM backend: LLM parse, LLM rerank, LLM synthesis (only when >=
 * MIN_EXEMPLARS survive the rerank — no synthesis over thin evidence).
 */
async function answerQuestion(docs, question, opts = {}) {
  const llm = opts.llm || null;
  const request = llm
    ? await parseWithLlm(llm, question).catch((err) => {
        console.error(`canon parse fell back: ${err.message}`);
        return fallbackParse(question);
      })
    : { ...fallbackParse(question), ...(opts.terms ? { terms: [...new Set([...opts.terms, ...contentTerms(question)])] } : {}), ...(opts.event_types ? { event_types: opts.event_types } : {}) };

  const result = retrieveExemplars(docs, request, opts);

  let finalHits = result.ranked;
  if (llm && result.ranked.length > 0) {
    finalHits = await rerankWithLlm(llm, question, result.ranked);
    result.exemplars = finalHits.map(toExemplar);
    result.status = result.exemplars.length >= MIN_EXEMPLARS ? 'ok' : 'insufficient_corpus';
  }

  if (llm && opts.synthesize !== false && result.status === 'ok') {
    try {
      result.synthesis = await synthesizeWithLlm(llm, question, finalHits);
    } catch (err) {
      result.synthesis_error = String(err.message);
    }
  }
  if (result.status === 'insufficient_corpus') {
    result.miss_reason = `only ${result.exemplars.length} exemplar(s) above the relevance floor in a corpus of ${result.corpus_n} spans — no examples invented`;
  }
  delete result.ranked;
  return result;
}

module.exports = { retrieveExemplars, answerQuestion, toExemplar };
