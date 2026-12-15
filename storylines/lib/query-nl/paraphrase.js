// WP-V5-016 (step 14) — the compiled-query echo, as STRUCTURED FIELDS.
//
// III.0 requires the interpretation be shown back ("Searched: actions of type X
// where Y — edit"). The packet requires it be structured, not free prose: the
// UI renders these fields, and an editable query surface needs the parts
// addressable. Nothing here is generated text — every value is a registry key,
// an operator, or a number lifted straight off the IR.

'use strict';

const { ACTION_TYPES, CONCEPTS, STATS, DIMENSIONS } = require('./registry');

const SOURCE_LABEL = {
  actions: 'actions',
  positions: 'term positions',
  postures: 'negotiating postures',
  track_phases: 'track phases',
  deal_phases: 'deal phases',
};

/** Human label for a registry value, or null when the value is not a registry key. */
function labelForValue(field, value) {
  if (field === 'action_type' && ACTION_TYPES.has(value)) return ACTION_TYPES.get(value).display_label || null;
  return null;
}

function describePredicate(p) {
  const out = { field: p.field, op: p.op };
  if ('value' in p) {
    out.value = p.value;
    if (Array.isArray(p.value)) {
      const labels = p.value.map((v) => labelForValue(p.field, v)).filter(Boolean);
      if (labels.length === p.value.length) out.value_labels = labels;
    } else {
      const l = labelForValue(p.field, p.value);
      if (l) out.value_label = l;
    }
  }
  if (p.field.startsWith('attrs.')) {
    const dim = p.field.slice('attrs.'.length);
    if (DIMENSIONS.has(dim)) out.attribute_dimension = dim;
  }
  return out;
}

function describeSelector(sel) {
  const out = {
    source: sel.source,
    source_label: SOURCE_LABEL[sel.source] || sel.source,
    conditions: (sel.where || []).map(describePredicate),
  };
  if (!out.conditions.length) out.conditions_note = 'any row of this source (the precondition is what defines the match)';
  if (sel.requires_prior) {
    out.requires_prior = {
      link_type: sel.requires_prior.link_type,
      closure: sel.requires_prior.closure || (sel.requires_prior.link_type === 'triggered_by' ? 'direct' : 'thread'),
      prior: describeSelector(sel.requires_prior.selector),
    };
  }
  if (sel.anchor) out.anchor = sel.anchor;
  return out;
}

/**
 * Structured paraphrase of what will be searched.
 * @param {object} ir a validated Query IR
 * @param {{concept?: object}} [opts]
 */
function paraphrase(ir, opts = {}) {
  const out = {
    kind: ir.kind,
    level: ir.level || 'deal',
    level_is_default: !ir.level,
  };

  if (ir.concept_ref) {
    const c = CONCEPTS.get(ir.concept_ref);
    out.concept_ref = {
      key: ir.concept_ref,
      label: c ? c.label : null,
      expansion: 'server-side, at the pinned concept version',
    };
  }
  if (opts.concept) {
    out.concept = {
      key: opts.concept.key,
      label: opts.concept.label,
      version: opts.concept.version,
      status: opts.concept.status,
      definition: opts.concept.definition,
    };
  }
  if (ir.select) {
    out.searching = ir.select.union.map(describeSelector);
    out.union_semantics = out.searching.length > 1 ? 'OR across branches' : 'single branch';
  }
  if (ir.sequence) {
    out.steps = ir.sequence.steps.map((s, i) => ({ index: i, ...describeSelector(s) }));
    out.gaps = (ir.sequence.gaps || []).map((g) => ({
      between: g.between,
      min_days: 'min_days' in g ? g.min_days : null,
      max_days: 'max_days' in g ? g.max_days : null,
    }));
    out.ordering = 'steps must occur in the listed order under every consistent date assignment (III.0 three-valued interval algorithm)';
  }
  if (ir.deal_filters) {
    out.deal_filters = ir.deal_filters.map(describePredicate);
  }
  if (ir.aggregate) {
    const s = STATS.get(ir.aggregate.stat_key);
    out.stat = {
      stat_key: ir.aggregate.stat_key,
      display_label: s ? s.display_label : null,
      stat_family: s ? s.stat_family : null,
      denominator_semantics: s ? s.denominator_semantics : null,
      measure: s ? s.measure : null,
    };
    if (ir.aggregate.cohort) out.cohort = ir.aggregate.cohort.map(describePredicate);
  }
  if (ir.text) out.text = ir.text;
  if (ir.limit_contract) out.limits = { ...ir.limit_contract };
  return out;
}

module.exports = { paraphrase, describeSelector, describePredicate, SOURCE_LABEL };
