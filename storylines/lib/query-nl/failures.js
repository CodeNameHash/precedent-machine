// WP-V5-016 (step 14) — typed failures (outcome (c)).
//
// A refusal is a RESULT, not an error: it names the reason, the nearest things
// the index can actually answer, and the TEXT_SEARCH lane (III.0: "not
// answerable from the typed index" + TEXT_SEARCH offer). It never throws, and
// it never degrades into a wrong-but-adjacent predicate.

'use strict';

const { nearestConcepts, nearestActionTypes } = require('./registry');
const { textSearch, finalizeIr } = require('./ir');

const REASONS = {
  EMPTY_QUESTION: 'empty_question',
  NOT_A_STRING: 'not_a_string',
  NO_LEXICAL_CONTENT: 'no_lexical_content',
  UNTYPED_DIMENSION: 'untyped_dimension',
  NO_PATTERN_MATCH: 'no_pattern_match',
  LLM_DECLINED: 'llm_declined',
  LLM_PROPOSAL_INVALID: 'llm_proposal_invalid',
};

/**
 * @param {object} args
 * @param {string} args.reason one of REASONS
 * @param {string} args.message human-readable, no vocabulary invented
 * @param {string} [args.question] the raw question (for the TEXT_SEARCH offer)
 * @param {string[]} [args.tokens] content tokens, for nearest-concept ranking
 * @param {object} [args.detail] reason-specific structured detail
 */
function typedFailure({ reason, message, question, normalized, tokens = [], detail = null, compilerPath = 'failed' }) {
  const concepts = tokens.length ? nearestConcepts(tokens, 3) : [];
  const actionTypes = concepts.length ? [] : (tokens.length ? nearestActionTypes(tokens, 3) : []);

  let offer = null;
  if (typeof question === 'string' && question.trim()) {
    // The offer is a VALIDATED TEXT_SEARCH IR, so the caller can run it
    // straight away — the fallback lane is a query, not a suggestion string.
    offer = finalizeIr(textSearch(question.trim())).ir;
  }

  return Object.freeze({
    ok: false,
    compiler_path: compilerPath,
    question: question ?? null,
    normalized_question: normalized ?? null,
    failure: Object.freeze({
      reason,
      message,
      detail,
      nearest_concepts: concepts,
      nearest_action_types: actionTypes,
      text_search_offer: offer,
      text_search_note: offer
        ? 'text search, not typed answer — spans are matched literally and results carry no typed predicate'
        : null,
    }),
  });
}

module.exports = { REASONS, typedFailure };
