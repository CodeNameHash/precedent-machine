'use strict';

const { createHash } = require('node:crypto');
const { rankSemanticMatches } = require('./combined-semantic-retrieval');

function evaluateSemanticRetrieval({ index, semanticPackage, cases, queryVectors, limit = 10 }) {
  const sourceHash = createHash('sha256').update(JSON.stringify(index.background_passages
    .map(({ source_index, source_unit_id, text_sha256 }) => ({ source_index, source_unit_id, text_sha256 })))).digest('hex');
  if (cases?.schema !== 'combined-meaning-retrieval-cases/1' || cases.index_id !== index.index_id
    || cases.source_units_sha256 !== sourceHash || !Array.isArray(cases.cases)
    || !Array.isArray(queryVectors) || queryVectors.length !== cases.cases.length
    || new Set(cases.cases.map(row => row.id)).size !== cases.cases.length) {
    throw Error('COMBINED_SEMANTIC_EVALUATION_SCOPE_INVALID');
  }
  const rows = cases.cases.map((expected, i) => {
    if (queryVectors[i]?.text !== expected.question) throw Error('COMBINED_SEMANTIC_EVALUATION_QUERY_INVALID');
    const rank = kind => rankSemanticMatches({ index, semanticPackage,
      queryVector: queryVectors[i], kind, limit });
    const facts = rank('SAVED_FACT'), passages = rank('BACKGROUND_PASSAGE');
    const factSources = new Set(facts.results.flatMap(row => row.source_indices));
    const passageSources = new Set(passages.results.flatMap(row => row.source_indices));
    const measure = required => {
      if (!Array.isArray(required) || required.some(n => !Number.isSafeInteger(n)
        || n < 0 || n >= index.background_passages.length) || new Set(required).size !== required.length) {
        throw Error('COMBINED_SEMANTIC_EVALUATION_CASE_INVALID');
      }
      const found = required.filter(n => passageSources.has(n));
      return { required, found, missing: required.filter(n => !found.includes(n)),
        fact_hits: required.filter(n => factSources.has(n)),
        passage_hits: required.filter(n => passageSources.has(n)),
        passage_recall: required.length ? found.length / required.length : null,
        all_required_passages_found: required.length ? found.length === required.length : null };
    };
    return { case_id: expected.id, question: expected.question,
      required_evidence: measure(expected.required_source_indices),
      related_evidence: measure(expected.required_related_source_indices || []),
      optional_context: measure(expected.context_source_indices || []),
      fact_result_ids: facts.results.map(row => row.id),
      passage_result_indices: passages.results.flatMap(row => row.source_indices),
      answer_correctness: 'NOT_EVALUATED', absence_established: false };
  });
  return { schema: 'combined-semantic-evaluation/1', index_id: index.index_id,
    package_id: semanticPackage.package_id, limit_per_result_kind: limit, cases: rows,
    complete_source_examination: false, answer_correctness: 'NOT_EVALUATED',
    limitation: 'Passage recall measures retrieval only. Fact citation hits are separate and do not count as full passage retrieval. Neither establishes that a fact answers the question, proves absence, or measures precision.' };
}

module.exports = { evaluateSemanticRetrieval };
