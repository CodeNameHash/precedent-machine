// WP-V5-015 (step 13, hardened at the M1 adversarial gate) — the low-recall
// banner.
//
// REBUILD-ROADMAP III.0 (binding): "Query kinds whose underlying action types
// have unmeasured or below-bar recall (per the eval ledger …) render a
// 'coverage: low — extraction recall for X not yet certified' banner. The
// banner is data-driven from the eval ledger, not hardcoded."
//
// M1 GATE FIX (binding, supersedes the first cut): UNCERTIFIED IS THE DEFAULT.
// The first implementation raised the banner only when an injected ledger
// entry said recall_class != 'measured'. No eval ledger exists yet and no
// serving path injects one, so the banner could never fire — and an
// absence-shaped answer ("0 deals where the board rejected the first offer",
// when board rejections are typed as proposal_response_given) shipped with no
// warning at all. Silence about uncertified recall reads as certainty, which
// is exactly what the spec's banner exists to prevent.
//
// So: every result carries the banner UNLESS a ledger entry certifies every
// subject the compiled predicate depends on. At M1 no entries exist, so every
// answer carries it. SUPPRESSION is the path that needs data, not the raise —
// that is the safe direction for the default to fall.
//
// Subjects come from the COMPILED PREDICATE, not from the returned rows: a
// zero-row answer has no row labels, and that is exactly the case that most
// needs naming what was searched for.

'use strict';

const CERTIFIED = 'measured';
const CODE_LOW_RECALL = 'coverage_low';
const CODE_TEXT_SEARCH = 'text_search_not_typed';
const LEVEL = 'warning';

// Registry-key fields whose predicate values name what the query searched for.
const SUBJECT_FIELDS = new Set(['action_type', 'posture_type', 'term_key', 'phase']);

const TEMPLATE_SUBJECTS = 'coverage: low — extraction recall for {subjects} not yet certified';
const TEMPLATE_NO_SUBJECTS = 'coverage: low — extraction recall not yet certified';
const ABSENCE_CLAUSE = 'zero results mean nothing typed in the ledger, not that it did not happen';
const TEXT_SEARCH_TEMPLATE = 'text search, not typed answer';

/** Collect registry keys named by a predicate list. */
function subjectsFromPredicates(where, out) {
  for (const p of where || []) {
    const field = p.field.includes('.') ? p.field.slice(p.field.indexOf('.') + 1) : p.field;
    if (!SUBJECT_FIELDS.has(field)) continue;
    if (p.op === 'eq' && p.value !== undefined) out.add(String(p.value));
    else if (p.op === 'in' && Array.isArray(p.value)) for (const v of p.value) out.add(String(v));
  }
}

function subjectsFromSelector(selector, out) {
  if (!selector) return;
  subjectsFromPredicates(selector.where, out);
  if (selector.requires_prior && selector.requires_prior.selector) {
    subjectsFromPredicates(selector.requires_prior.selector.where, out);
  }
}

/**
 * Everything the compiled predicate depends on, by registry key. Works for a
 * zero-row answer, which is the whole point.
 *
 * @param {object} ir the query IR
 * @param {{select?: object|null, concept?: object|null, extra?: string[]}} [ctx]
 *   `select` is the EFFECTIVE select (concept-expanded); `concept` the concept
 *   row when the query arrived by concept_ref.
 * @returns {string[]} sorted, deduped
 */
function subjectsFromIr(ir, ctx = {}) {
  const out = new Set();
  const select = ctx.select || ir.select || null;
  if (select && Array.isArray(select.union)) for (const s of select.union) subjectsFromSelector(s, out);
  if (ir.sequence && Array.isArray(ir.sequence.steps)) for (const s of ir.sequence.steps) subjectsFromSelector(s, out);
  if (ir.aggregate && ir.aggregate.stat_key) out.add(ir.aggregate.stat_key);
  if (ctx.concept && ctx.concept.key) out.add(ctx.concept.key);
  else if (ir.concept_ref) out.add(ir.concept_ref);
  for (const e of ctx.extra || []) if (e) out.add(String(e));
  return [...out].sort();
}

function renderMessage(subjects, absenceShaped) {
  const head = subjects.length
    ? TEMPLATE_SUBJECTS.replace('{subjects}', subjects.join(', '))
    : TEMPLATE_NO_SUBJECTS;
  return absenceShaped ? `${head} — ${ABSENCE_CLAUSE}` : head;
}

/**
 * Build the banner for a result envelope.
 *
 * @param {object} p
 * @param {object|function|null} p.ledger eval-ledger map (key -> {recall_class,
 *   note}) or an async loader (keys) => map. Absent/silent ledger ⇒ uncertified.
 * @param {string[]} p.subjects registry keys the answer depends on
 * @param {number} p.rowCount rows in the served page (0 ⇒ absence-shaped)
 * @returns {Promise<object|null>} null ONLY when every subject is certified
 */
async function lowRecallBanner({ ledger = null, subjects = [], rowCount = 0 } = {}) {
  const keys = [...new Set((subjects || []).filter(Boolean).map(String))].sort();
  const map = (typeof ledger === 'function' ? await ledger(keys) : ledger) || {};

  const graded = keys.map((key) => {
    const entry = map[key] || null;
    return {
      key,
      recall_class: entry ? entry.recall_class ?? null : null,
      note: entry ? entry.note ?? null : null,
      certified: Boolean(entry && entry.recall_class === CERTIFIED),
    };
  });

  // Suppression requires POSITIVE evidence for every subject. No subjects and
  // no ledger cannot certify anything, so the banner stands.
  const allCertified = graded.length > 0 && graded.every((g) => g.certified);
  if (allCertified) return null;

  const uncertified = graded.filter((g) => !g.certified);
  const absenceShaped = rowCount === 0;
  return {
    code: CODE_LOW_RECALL,
    level: LEVEL,
    // Deterministic template output over typed fields (IV.5 rule 2b) — a
    // rendered string, never LLM prose.
    message: renderMessage(uncertified.map((g) => g.key), absenceShaped),
    template: keys.length ? TEMPLATE_SUBJECTS : TEMPLATE_NO_SUBJECTS,
    subjects: uncertified,
    certified_subjects: graded.filter((g) => g.certified),
    absence_shaped: absenceShaped,
    certified: false,
    // Says WHY the banner is here: a ledger silence, not a ledger verdict.
    source: Object.keys(map).length ? 'eval_ledger' : 'eval_ledger_absent_default_uncertified',
  };
}

/**
 * TEXT_SEARCH's banner: the explicit fallback lane (III.0 "labeled 'text
 * search, not typed answer'"), carrying the same fields so the UI renders one
 * banner contract for every kind.
 */
function textSearchBanner({ rowCount = 0 } = {}) {
  const absenceShaped = rowCount === 0;
  return {
    code: CODE_TEXT_SEARCH,
    level: LEVEL,
    message: absenceShaped ? `${TEXT_SEARCH_TEMPLATE} — ${ABSENCE_CLAUSE}` : TEXT_SEARCH_TEMPLATE,
    template: TEXT_SEARCH_TEMPLATE,
    subjects: [],
    certified_subjects: [],
    absence_shaped: absenceShaped,
    certified: false,
    typed_answer: false,
    source: 'query_kind',
  };
}

module.exports = {
  CERTIFIED,
  CODE_LOW_RECALL,
  CODE_TEXT_SEARCH,
  LEVEL,
  SUBJECT_FIELDS,
  TEMPLATE_SUBJECTS,
  TEMPLATE_NO_SUBJECTS,
  ABSENCE_CLAUSE,
  subjectsFromIr,
  lowRecallBanner,
  textSearchBanner,
};
