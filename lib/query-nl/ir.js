// WP-V5-016 (step 14) — IR construction helpers.
//
// Everything the compiler emits goes through here, and everything that leaves
// here has been through lib/query-ir/validate.js. The compiler never hands a
// caller an object it has not validated (packet contract: "always either a
// Query IR object that passes validate.js … or a typed failure").

'use strict';

const { validate } = require('../query-ir/validate');
const { ATTR_DIMENSIONS } = require('./registry');

// The executor's queryable column surface per source (lib/query-exec/rest.js
// field catalogs). Mirrored — not imported — because query-exec is a SERVING
// library the compiler must not take a runtime dependency on, and because this
// list is used only to decide "column or per-type attribute?".
const COLUMNS = {
  actions: new Set([
    'id', 'lineage_key', 'deal_id', 'track_id', 'action_type', 'occurred_on', 'date_kind',
    'date_lo', 'date_hi', 'date_method', 'channel', 'valence', 'publicity', 'conditioned_on',
    'cause', 'agreement_type', 'document_stage', 'attrs', 'filing_version_id', 'char_start',
    'char_end', 'context_start', 'context_end', 'verbatim_span', 'confidence', 'guard_passed',
    'unverified_reason', 'extractor_version', 'row_version',
  ]),
  positions: new Set([
    'id', 'deal_id', 'action_id', 'occurrence_id', 'mention_id', 'counterparty_actor_id',
    'term_key', 'proposed_label', 'stance', 'value_text', 'value_numeric', 'value_unit',
    'value_struct', 'proposed_by_actor_id', 'directed_at_actor_id', 'channel',
    'proposal_group_id', 'stated_on', 'date_kind', 'is_final', 'row_version',
  ]),
  postures: new Set([
    'id', 'deal_id', 'action_id', 'occurrence_id', 'mention_id', 'actor_id',
    'directed_at_actor_id', 'posture_type', 'proposed_label', 'description', 'channel',
    'stated_on', 'date_kind', 'row_version',
  ]),
  track_phases: new Set([
    'id', 'track_id', 'phase', 'round', 'start_action_id', 'end_action_id', 'start_lo',
    'start_hi', 'end_lo', 'end_hi', 'certainty',
  ]),
  deal_phases: new Set([
    'id', 'deal_id', 'phase', 'start_action_id', 'end_action_id', 'start_lo', 'start_hi',
    'end_lo', 'end_hi', 'certainty',
  ]),
};

/**
 * Rewrite a bare per-type ATTRIBUTE dimension to its storage path `attrs.<dim>`.
 *
 * SPEC RESOLUTION (disclosed, never silent): the concept seed writes some
 * per-type attributes as bare fields (e.g. `context = topping` on
 * `topping_bid` and `superior_proposal_flow`), but `context` is a registry
 * ATTRIBUTE DIMENSION, not an actions column — per-type attributes live in
 * `actions.attrs` and the same seed addresses `attrs.first_contact` that way
 * on `unsolicited_reopen`. Compiling the bare form would hand the executor a
 * field its allowlist rejects. The rewrite invents nothing: it maps a signed
 * dimension name onto the signed storage path, and every rewrite is reported
 * in `compilation.normalizations` so the user sees exactly what was searched.
 *
 * @returns {{ir: object, normalizations: Array}}
 */
function normalizeIrFields(ir) {
  const normalizations = [];

  function fixPredicate(source, p, path) {
    const cols = COLUMNS[source];
    if (!p || typeof p.field !== 'string') return p;
    if (!cols || cols.has(p.field) || p.field.includes('.')) return p;
    if (source === 'actions' && ATTR_DIMENSIONS.has(p.field)) {
      normalizations.push({
        path,
        from: p.field,
        to: `attrs.${p.field}`,
        reason: 'per_type_attribute_dimension_stored_in_actions.attrs',
      });
      return { ...p, field: `attrs.${p.field}` };
    }
    return p;
  }

  function fixSelector(sel, path) {
    if (!sel || typeof sel !== 'object') return sel;
    const out = { ...sel };
    if (Array.isArray(sel.where)) {
      out.where = sel.where.map((p, i) => fixPredicate(sel.source, p, `${path}/where/${i}`));
    }
    if (sel.requires_prior && sel.requires_prior.selector) {
      out.requires_prior = {
        ...sel.requires_prior,
        selector: fixSelector(sel.requires_prior.selector, `${path}/requires_prior/selector`),
      };
    }
    return out;
  }

  const out = { ...ir };
  if (ir.select && Array.isArray(ir.select.union)) {
    out.select = { ...ir.select, union: ir.select.union.map((s, i) => fixSelector(s, `/select/union/${i}`)) };
  }
  if (ir.sequence && Array.isArray(ir.sequence.steps)) {
    out.sequence = { ...ir.sequence, steps: ir.sequence.steps.map((s, i) => fixSelector(s, `/sequence/steps/${i}`)) };
  }
  return { ir: out, normalizations };
}

class IrConstructionError extends Error {
  constructor(errors, ir) {
    super(`query-nl: constructed IR failed validation: ${JSON.stringify(errors)}`);
    this.name = 'IrConstructionError';
    this.code = 'IR_INVALID';
    this.errors = errors;
    this.ir = ir;
  }
}

/** Validate on the way out. A compiler that emits invalid IR is a bug, not a failure mode. */
function finalizeIr(ir) {
  const { ir: fixed, normalizations } = normalizeIrFields(ir);
  const result = validate(fixed);
  if (!result.ok) throw new IrConstructionError(result.errors, fixed);
  return { ir: deepFreeze(structuredCloneish(fixed)), normalizations };
}

function structuredCloneish(v) {
  return JSON.parse(JSON.stringify(v));
}

function deepFreeze(o) {
  if (o === null || typeof o !== 'object') return o;
  Object.freeze(o);
  for (const v of Object.values(o)) deepFreeze(v);
  return o;
}

/* ------------------------------- builders --------------------------------- */

function phrasebook({ union, level, limit }) {
  const ir = { kind: 'PHRASEBOOK', select: { union } };
  if (level) ir.level = level;
  ir.limit_contract = limit || { page_size: 25, per_deal_cap: 3 };
  return ir;
}

function filterList({ union, dealFilters, level, limit }) {
  const ir = { kind: 'FILTER_LIST' };
  if (level) ir.level = level;
  if (union) ir.select = { union };
  if (dealFilters) ir.deal_filters = dealFilters;
  ir.limit_contract = limit || { page_size: 50 };
  return ir;
}

function sequence({ steps, gaps, level, limit }) {
  const ir = { kind: 'SEQUENCE', sequence: { steps } };
  if (gaps) ir.sequence.gaps = gaps;
  if (level) ir.level = level;
  ir.limit_contract = limit || { page_size: 20, per_deal_cap: 2 };
  return ir;
}

function aggregate({ statKey, cohort, drill, level }) {
  const ir = { kind: 'AGGREGATE', aggregate: { stat_key: statKey } };
  if (cohort) ir.aggregate.cohort = cohort;
  if (drill) ir.aggregate.drill = drill;
  if (level) ir.level = level;
  return ir;
}

function textSearch(text) {
  return { kind: 'TEXT_SEARCH', text, limit_contract: { page_size: 25 } };
}

/** `{concept_ref}` — the production shape (III.0: expanded server-side at the pinned version). */
function conceptRef(kind, key, { level, limit } = {}) {
  const ir = { kind, concept_ref: key };
  if (level) ir.level = level;
  if (limit) ir.limit_contract = limit;
  return ir;
}

module.exports = {
  COLUMNS,
  IrConstructionError,
  normalizeIrFields,
  finalizeIr,
  phrasebook,
  filterList,
  sequence,
  aggregate,
  textSearch,
  conceptRef,
};
