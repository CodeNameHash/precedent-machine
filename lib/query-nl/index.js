// WP-V5-016 (step 14) — the natural-language front door.
//
//   compile(question, opts) -> exactly one of
//     (a) concept hit         : ok, compiler_path 'lexicon'|'llm', outcome 'concept_hit'
//     (b) literal typed query : ok, ...,                            outcome 'literal_typed_query'
//     (c) typed failure       : ok:false, compiler_path 'failed', {reason, nearest_concepts[]}
//
// ARCHITECTURE (III.0, binding): NO RAG at query time. The primary path is a
// deterministic, registry-grounded lexicon held in memory — no corpus scan, no
// embedding lookup, no model call. The LLM lane is an INJECTED HOOK
// (`llmPropose`) that runs only when the lexicon declines, and whose output is
// gated by exactly the same validator and the same Principle-7 vocabulary
// check the lexicon path passes. In this packet the hook is STUBBED: the
// default returns null, no live model is called, and the compiler reports which
// path produced the answer.
//
// TYPO TOLERANCE (v1.1): an unknown token is matched against the matcher's own
// vocabulary by bounded Damerau-Levenshtein before any rule runs (see fuzzy.js).
// A correction is never silent — it lands in compilation.normalizations as
// {kind: 'spelling', from, to}, costs the candidate confidence, and a tie
// between two corrections is compiled both ways and returned ranked.
//
// Every returned IR has been through lib/query-ir/validate.js. Every returned
// answer carries a `compilation` block: what matched, how confident, the
// structured paraphrase of what will be searched, and the fragments of the
// question that were NOT accounted for. Ambiguity is returned ranked
// (primary + alternates[]), never flattened to one guess.

'use strict';

const { normalizeQuestion } = require('./normalize');
const { untypedDimension } = require('./untyped');
const { RULES } = require('./lexicon');
const { normalizeSpelling } = require('./fuzzy');
const { finalizeIr, IrConstructionError } = require('./ir');
const { paraphrase } = require('./paraphrase');
const { typedFailure, REASONS } = require('./failures');
const {
  VOCAB_VERSION,
  CONCEPTS,
  ACTION_TYPES,
  STATS,
  DIMENSIONS,
  registrySummary,
  contentTokens,
} = require('./registry');
const { validate } = require('../query-ir/validate');

const COMPILER_VERSION = 'query-nl-v1.1.0';

// Question-form vocabulary: words that carry the SHAPE of a question, not its
// subject. Excluded from unmatched-fragment reporting because "how do people
// phrase" is not an unanswered part of the question.
const QUESTION_FORM = new Set([
  'how', 'do', 'doe', 'did', 'ar', 'is', 'wa', 'were', 'what', 'which', 'who', 'when',
  'where', 'why', 'show', 'find', 'give', 'list', 'tell', 'exampl', 'peopl', 'party',
  'parti', 'one', 'someon', 'anyon', 'deal', 'case', 'instanc', 'way', 'record',
  'phras', 'phrasebook', 'word', 'language', 'say', 'said', 'me', 'my', 'us', 'we',
  'thei', 'them', 'it', 'on', 'the', 'a', 'an', 'some', 'ani', 'there', 'here',
  'right', 'anyway', 'also', 'other', 'another', 'more', 'most', 'been', 'be',
  'during', 'over', 'after', 'befor', 'then', 'and', 'or', 'but', 'for', 'from',
  'with', 'to', 'of', 'in', 'at', 'by', 'that', 'thi', 'those', 'these', 'got',
  'get', 'go', 'com', 'take', 'put', 'made', 'make', 'seen', 'see', 'look',
  'wher', 'dur', 'while', 'again', 'still', 'ever', 'often', 'being', 'becom',
  // enclitic remnants of "they're", "don't", "wouldn't" after tokenization
  're', 've', 'll', 'don', 'doesn', 'didn', 'wouldn', 'isn', 'wasn', 'aren', 'nt',
  // the universal nouns of this corpus — every query is about a process
  'process', 'transaction', 'situation',
]);

// Actor nouns. III.0 has NO actor-identity predicate: selectors range over
// actions/positions/postures/phases, and `who` is carried by
// action_participants, which is not a selector source. So when a question
// names an actor, the compiled query does NOT filter on it — and saying so is
// the point. These are reported as unmatched with their own reason rather than
// swallowed as noise.
const ACTOR_WORDS = new Set([
  'bidder', 'buyer', 'seller', 'target', 'acquirer', 'acquiror', 'purchaser',
  'company', 'management', 'ceo', 'cfo', 'chairman', 'founder', 'sponsor',
  'advisor', 'adviser', 'banker', 'lawyer', 'counsel', 'shareholder',
  'stockholder', 'investor', 'bank', 'firm',
]);

/* --------------------------- unmatched fragments -------------------------- */

/**
 * Tokens the compile did not account for — neither consumed by a rule trigger
 * nor present in the target's own registry text. Coverage honesty: the user is
 * told which part of their question the typed index did not read.
 */
function unmatchedFragments(ctx, candidate) {
  const consumed = new Set();
  for (const span of candidate.spans || []) {
    for (const t of contentTokens(span.text)) consumed.add(t);
  }
  // Anything the chosen target legitimately covers by its own registry text.
  for (const t of targetTokens(candidate)) consumed.add(t);

  const out = [];
  const seen = new Set();
  for (const tok of candidate.tokens || ctx.tokens) {
    if (consumed.has(tok) || QUESTION_FORM.has(tok) || seen.has(tok)) continue;
    seen.add(tok);
    if (ACTOR_WORDS.has(tok)) {
      out.push({
        fragment: tok,
        reason: 'no_actor_identity_predicate',
        note: 'III.0 selectors range over actions/positions/postures/phases; participant identity lives in action_participants, which is not a selector source. The compiled query does not restrict to this actor.',
      });
      continue;
    }
    out.push({ fragment: tok, reason: 'not_matched_to_registry_vocabulary' });
  }
  for (const gap of candidate.known_gaps || []) {
    out.push({ fragment: gap.fragment_kind, reason: 'not_expressible_in_v1_vocabulary', note: gap.note });
  }
  return out;
}

/** The registry text the chosen target is entitled to explain. */
function targetTokens(candidate) {
  const toks = new Set();
  const add = (text) => { for (const t of contentTokens(text || '')) toks.add(t); };
  if (candidate.concept_key) {
    const c = CONCEPTS.get(candidate.concept_key);
    add(c.key.replace(/_/g, ' '));
    add(c.label);
    add(c.definition);
    for (const s of c.text_signature || []) add(s);
  }
  const m = candidate.matched || {};
  for (const key of m.action_types || []) {
    const t = ACTION_TYPES.get(key);
    if (t) { add(key.replace(/_/g, ' ')); add(t.display_label); }
  }
  for (const s of m.stats || []) {
    const st = STATS.get(s.stat_key);
    if (st) { add(s.stat_key.replace(/_/g, ' ')); add(st.display_label); add(st.measure); }
  }
  for (const a of m.attributes || []) { add(a.dimension); add(String(a.value).replace(/_/g, ' ')); }
  for (const c of m.concepts || []) {
    const cc = CONCEPTS.get(c.key);
    if (cc) { add(cc.key.replace(/_/g, ' ')); add(cc.label); }
  }
  for (const f of m.deal_filters || []) add(f.field.replace(/_/g, ' '));
  return toks;
}

/* ----------------------------- candidate → answer ------------------------- */

/**
 * Emission mode.
 *   'inline'      (default) — the concept's compiled_predicate travels in the
 *                 IR. Self-contained: executable anywhere, and it pins exactly
 *                 what the user was shown.
 *   'concept_ref' — the III.0 production shape: `{concept_ref}` expanded
 *                 server-side at the pinned concept version. Only available
 *                 when the concept's predicate is select-bearing; a SEQUENCE
 *                 concept has no select to expand, so it always emits inline
 *                 (disclosed via compilation.emit).
 */
function emissionFor(candidate, emit) {
  if (emit !== 'concept_ref' || !candidate.concept_key) return { ir: candidate.ir, emit: 'inline' };
  const concept = CONCEPTS.get(candidate.concept_key);
  const pred = concept.compiled_predicate;
  if (!pred.select) {
    return { ir: candidate.ir, emit: 'inline', emit_note: `concept ${concept.key} compiles to ${pred.kind}, which has no select clause to expand — concept_ref is not available for it` };
  }
  const ir = { kind: pred.kind, concept_ref: concept.key };
  if (pred.level) ir.level = pred.level;
  if (pred.limit_contract) ir.limit_contract = pred.limit_contract;
  return { ir, emit: 'concept_ref' };
}

function buildAnswer(ctx, candidate, compilerPath, opts = {}) {
  const emission = emissionFor(candidate, opts.emit);
  const { ir, normalizations: fieldNormalizations } = finalizeIr(emission.ir);
  // One disclosure channel for every rewrite the compiler made, spelling and
  // field-path alike. The UI's compilation panel renders this list verbatim.
  const normalizations = [
    ...(candidate.corrections || []),
    ...fieldNormalizations.map((n) => ({ kind: 'field_path', ...n })),
  ];
  const concept = candidate.concept_key ? CONCEPTS.get(candidate.concept_key) : null;

  const compilation = {
    outcome: candidate.outcome,
    compiler_path: compilerPath,
    rule_id: candidate.rule_id,
    emit: emission.emit,
    confidence: Number(candidate.confidence.toFixed(3)),
    vocab_version: VOCAB_VERSION,
    compiler_version: COMPILER_VERSION,
    matched: {
      concepts: (candidate.matched && candidate.matched.concepts) || [],
      action_types: (candidate.matched && candidate.matched.action_types) || [],
      attributes: (candidate.matched && candidate.matched.attributes) || [],
      stats: (candidate.matched && candidate.matched.stats) || [],
      deal_filters: (candidate.matched && candidate.matched.deal_filters) || [],
    },
    paraphrase: paraphrase(ir, {
      concept: concept
        ? {
            key: concept.key,
            label: concept.label,
            version: concept.version,
            status: concept.status,
            definition: concept.definition,
          }
        : null,
    }),
    unmatched_fragments: unmatchedFragments(ctx, candidate),
    normalizations,
  };
  if (emission.emit_note) compilation.emit_note = emission.emit_note;
  if (candidate.demoted) compilation.demoted = candidate.demoted;
  if (concept && concept.status !== 'active') {
    // query-exec's concept loader admits status === 'active' only. Disclosed,
    // not silently worked around: the seed's own live status is
    // 'active_amended'. Reported to the integration owner, not patched here.
    compilation.concept_status_note =
      `concept ${concept.key} is seeded status "${concept.status}"; the executor's concept_ref loader admits "active" only — this IR is emitted INLINE, which is unaffected`;
  }
  return Object.freeze({ ir, compilation: Object.freeze(compilation) });
}

/* --------------------------------- the LLM lane --------------------------- */

/**
 * Default `llmPropose` hook — DESIGNED, STUBBED. No live model is called in
 * this packet.
 *
 * Contract for a real implementation (drop-in, same signature):
 *   llmPropose(question, registrySummary, {tokens, nearest_concepts}) ->
 *     Promise<null | {ir, matched?, confidence?, rationale?}>
 *
 * The hook is handed the registry summary (concept keys, action type keys,
 * attribute dimensions + values, stat keys, sources, kinds) and MUST return IR
 * built only from those keys. The compiler re-checks both, so a hallucinated
 * key or a malformed IR becomes a typed failure, never an answer:
 *   - lib/query-ir/validate.js (structure)
 *   - assertRegistryGrounded (vocabulary — Principle 7)
 * Returning null means "I decline", which is a refusal, not an error.
 */
async function defaultLlmPropose() {
  return null;
}

/**
 * Principle 7 gate for anything the compiler did not author itself: every
 * action_type / posture_type / term_key / stat_key / concept_ref in a proposed
 * IR must exist in the registries.
 * @returns {string[]} offending values (empty = grounded)
 */
function assertRegistryGrounded(ir) {
  const bad = [];
  const checkPred = (source, p) => {
    if (!p || typeof p.field !== 'string') return;
    const values = Array.isArray(p.value) ? p.value : ('value' in p ? [p.value] : []);
    for (const v of values) {
      if (typeof v !== 'string') continue;
      if (p.field === 'action_type' && !ACTION_TYPES.has(v)) bad.push(`action_type:${v}`);
      if (p.field === 'posture_type' && !hasDimensionValue('posture', v)) bad.push(`posture_type:${v}`);
      if (p.field === 'term_key' && !hasDimensionValue('term_payload', v)) bad.push(`term_key:${v}`);
      if (p.field === 'stance' && !hasDimensionValue('position_stance', v)) bad.push(`stance:${v}`);
      if (p.field === 'valence' && !hasDimensionValue('response_valence', v) && !hasDimensionValue('valence', v)) bad.push(`valence:${v}`);
      if (p.field.startsWith('attrs.')) {
        const dim = p.field.slice('attrs.'.length);
        if (!DIMENSIONS.has(dim)) bad.push(`attrs_dimension:${dim}`);
        else if (!hasDimensionValue(dim, v)) bad.push(`${dim}:${v}`);
      }
    }
  };
  const walkSelector = (s) => {
    if (!s || typeof s !== 'object') return;
    for (const p of s.where || []) checkPred(s.source, p);
    if (s.requires_prior) walkSelector(s.requires_prior.selector);
  };
  if (ir.concept_ref && !CONCEPTS.has(ir.concept_ref)) bad.push(`concept_ref:${ir.concept_ref}`);
  for (const s of (ir.select && ir.select.union) || []) walkSelector(s);
  for (const s of (ir.sequence && ir.sequence.steps) || []) walkSelector(s);
  if (ir.aggregate && !STATS.has(ir.aggregate.stat_key)) bad.push(`stat_key:${ir.aggregate.stat_key}`);
  return [...new Set(bad)];
}

function hasDimensionValue(dimension, value) {
  const d = DIMENSIONS.get(dimension);
  if (!d) return false;
  const vals = d.values || [];
  if (!vals.length) return true; // open dimension (no seeded value list)
  return vals.some((v) => v.key === value);
}

/**
 * Two spelling variants can compile to the same query (a tie between
 * corrections that both land inside one concept's trigger). Keep the strongest
 * reading of each distinct IR rather than showing the user the same answer
 * twice.
 */
function dedupeCandidates(candidates) {
  const best = new Map();
  for (const c of candidates) {
    const key = `${c.rule_id}|${JSON.stringify(c.ir)}`;
    const existing = best.get(key);
    if (!existing || c.confidence > existing.confidence) best.set(key, c);
  }
  return [...best.values()];
}

/* ---------------------------------- compile ------------------------------- */

const cache = new Map();
const CACHE_MAX = 500;

/**
 * @param {string} question
 * @param {object} [opts]
 * @param {(q: string, registry: object, ctx: object) => Promise<object|null>} [opts.llmPropose]
 * @param {boolean} [opts.cache=true]
 * @param {number} [opts.minConfidence=0.4]
 * @param {number} [opts.alternateWindow=0.25] alternates within this confidence
 *   distance of the primary are returned; wider gaps are dropped as noise.
 * @returns {Promise<object>} answer or typed failure — never throws for input
 */
async function compile(question, opts = {}) {
  const useCache = opts.cache !== false;
  const norm = normalizeQuestion(question);

  if (!norm.ok) {
    return typedFailure({
      reason: norm.reason,
      message: norm.message,
      question: typeof question === 'string' ? question : null,
      normalized: null,
      tokens: [],
    });
  }

  const cacheKey = norm.cache_key;
  if (useCache && cache.has(cacheKey)) return cache.get(cacheKey);

  const result = await compileUncached(norm, opts);
  if (useCache) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(cacheKey, result);
  }
  return result;
}

// A disclosed correction costs confidence. Small, because a corrected match is
// still a match; non-zero, because the user should see a compile they can
// distrust more than an exactly-spelled one.
const SPELLING_HAIRCUT = 0.03;
const VARIANT_HAIRCUT = 0.02;

async function compileUncached(norm, opts) {
  // 0. Spelling normalization. Typo tolerance runs BEFORE both the untyped
  //    guard and the lexicon, so a misspelled refusal marker still refuses and
  //    a misspelled concept still resolves. Corrections are carried through to
  //    the compilation block; nothing here is silent.
  const spelling = opts.spelling === false
    ? { variants: [{ normalized: norm.normalized, corrections: [] }], corrected: false }
    : normalizeSpelling(norm.normalized);

  const primaryText = spelling.variants[0].normalized;
  const primaryCorrections = spelling.variants[0].corrections;
  // Suggestions and neighbourhood scoring run over the CORRECTED tokens, so a
  // refusal on a typo'd question stops offering 0.07-score noise.
  const tokens = contentTokens(primaryText);

  const ctx = {
    normalized: primaryText,
    tokens,
    quoted: norm.quoted,
    raw: norm.raw,
    corrections: primaryCorrections,
  };

  // 1. Untyped-dimension guard. Runs before the lexicon: the failure mode we
  //    are defending against is exactly the adjacent concept that would
  //    otherwise score well on a question about intent or characterization.
  const untyped = untypedDimension(primaryText);
  if (untyped) {
    return typedFailure({
      reason: REASONS.UNTYPED_DIMENSION,
      message: `not answerable from the typed index: the question asks about ${untyped.dimension}. ${untyped.why}`,
      question: norm.raw,
      normalized: norm.normalized,
      tokens,
      detail: {
        marker_id: untyped.id,
        dimension: untyped.dimension,
        fragment: untyped.fragment,
        spelling_corrections: primaryCorrections,
      },
    });
  }

  // 2. Lexicon (deterministic, in-memory). Each spelling variant is compiled
  //    separately, so a tie between two corrections becomes two ranked
  //    readings rather than a coin flip.
  const candidates = [];
  for (const [vi, variant] of spelling.variants.entries()) {
    const vctx = vi === 0
      ? ctx
      : { ...ctx, normalized: variant.normalized, tokens: contentTokens(variant.normalized), corrections: variant.corrections };
    for (const rule of RULES) {
      let c = null;
      try {
        c = rule.match(vctx);
      } catch (err) {
        /* istanbul ignore next — a rule that throws is a bug; it must not take
           the whole compile down, and it must not answer either. */
        if (!(err instanceof IrConstructionError)) throw err;
        c = null;
      }
      if (!c) continue;
      c.corrections = variant.corrections;
      c.tokens = vctx.tokens;
      c.confidence -= SPELLING_HAIRCUT * variant.corrections.length + (vi === 0 ? 0 : VARIANT_HAIRCUT);
      candidates.push(c);
    }
  }

  const minConfidence = opts.minConfidence ?? 0.4;
  const viable = dedupeCandidates(candidates).filter((c) => c.confidence >= minConfidence);
  viable.sort((a, b) => b.confidence - a.confidence || a.rule_id.localeCompare(b.rule_id));

  if (viable.length) {
    return finish(ctx, norm, viable, 'lexicon', opts);
  }

  // 3. LLM lane — designed, injectable, stubbed. Never reached by the lexicon
  //    goldens; this is the lane that will absorb paraphrase drift.
  const hook = opts.llmPropose || defaultLlmPropose;
  let proposal = null;
  try {
    proposal = await hook(norm.raw, registrySummary(), {
      tokens: norm.tokens,
      normalized: norm.normalized,
    });
  } catch (err) {
    proposal = null;
  }

  if (proposal && proposal.ir) {
    const structural = validate(proposal.ir);
    if (!structural.ok) {
      return typedFailure({
        reason: REASONS.LLM_PROPOSAL_INVALID,
        message: 'the fallback compiler proposed a query that failed Query IR validation',
        question: norm.raw,
        normalized: norm.normalized,
        tokens: norm.tokens,
        detail: { errors: structural.errors },
      });
    }
    const ungrounded = assertRegistryGrounded(proposal.ir);
    if (ungrounded.length) {
      return typedFailure({
        reason: REASONS.LLM_PROPOSAL_INVALID,
        message: 'the fallback compiler proposed vocabulary that is not in the registries (Principle 7)',
        question: norm.raw,
        normalized: norm.normalized,
        tokens: norm.tokens,
        detail: { ungrounded },
      });
    }
    const candidate = {
      rule_id: 'llm_fallback',
      outcome: proposal.ir.concept_ref ? 'concept_hit' : 'literal_typed_query',
      concept_key: proposal.ir.concept_ref || (proposal.matched && proposal.matched.concept_key) || null,
      ir: proposal.ir,
      matched: proposal.matched || {},
      confidence: typeof proposal.confidence === 'number' ? proposal.confidence : 0.5,
      spans: [],
      known_gaps: proposal.known_gaps || [],
    };
    return finish(ctx, norm, [candidate], 'llm', opts);
  }

  // 4. Refusal.
  return typedFailure({
    reason: REASONS.NO_PATTERN_MATCH,
    message:
      'not answerable from the typed index: no registry-grounded pattern matched this question, and the fallback compiler did not propose one',
    question: norm.raw,
    normalized: norm.normalized,
    tokens: norm.tokens,
    detail: {
      llm_path_available: Boolean(opts.llmPropose),
      llm_declined: true,
      spelling_corrections: ctx.corrections,
    },
  });
}

function finish(ctx, norm, viable, compilerPath, opts) {
  const window = opts.alternateWindow ?? 0.25;
  const answers = [];
  for (const c of viable) {
    try {
      answers.push({ candidate: c, answer: buildAnswer(ctx, c, compilerPath, opts) });
    } catch (err) {
      /* A candidate whose IR does not validate is dropped, loudly, rather than
         served. If every candidate drops we fall through to a typed failure. */
      if (!(err instanceof IrConstructionError)) throw err;
    }
  }
  if (!answers.length) {
    return typedFailure({
      reason: REASONS.NO_PATTERN_MATCH,
      message: 'every candidate query failed Query IR validation — nothing was served',
      question: norm.raw,
      normalized: norm.normalized,
      tokens: norm.tokens,
    });
  }

  const primary = answers[0];
  const alternates = answers
    .slice(1)
    .filter((a) => primary.candidate.confidence - a.candidate.confidence <= window)
    .map((a) => a.answer);

  return Object.freeze({
    ok: true,
    compiler_path: compilerPath,
    question: norm.raw,
    normalized_question: norm.normalized,
    cache_key: norm.cache_key,
    truncated: norm.truncated,
    primary: primary.answer,
    alternates: Object.freeze(alternates),
    ambiguous: alternates.length > 0,
    // Convenience mirrors — the UI and the executor both want the IR directly.
    ir: primary.answer.ir,
    compilation: primary.answer.compilation,
  });
}

function clearCache() {
  cache.clear();
}

module.exports = {
  COMPILER_VERSION,
  compile,
  clearCache,
  assertRegistryGrounded,
  defaultLlmPropose,
  registrySummary,
  REASONS,
  QUESTION_FORM,
};
