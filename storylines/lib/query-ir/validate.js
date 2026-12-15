// WP-V5-009: Query IR validator — the single entry point (III.0).
// Executors reject un-validated IR. Hand-rolled structural validation matching
// lib/query-ir/schema.json semantics; deliberately zero dependencies.
//
// API: validate(query) -> { ok: true, errors: [] }
//                       | { ok: false, errors: [{ path, message }] }
// Paths are JSON-pointer style ("/select/union/0/where/1/op").

'use strict';

const KINDS = ['PHRASEBOOK', 'SEQUENCE', 'FILTER_LIST', 'AGGREGATE', 'DEAL_VIEW', 'TEXT_SEARCH'];
const LEVELS = ['deal', 'track'];
const SOURCES = ['actions', 'positions', 'postures', 'track_phases', 'deal_phases'];
const CLOSURES = ['direct', 'thread'];
// requires_prior link types whose semantics are pinned to the DIRECT link only
// (the matched row's own action_links row of this type), never transitive
// thread closure. Pinned for triggered_by by the fix pass (F10 dependency).
const DIRECT_ONLY_LINK_TYPES = ['triggered_by'];
const OPS = ['eq', 'in', 'gte', 'lte', 'contains', 'exists', 'absent'];
const VALUELESS_OPS = ['exists', 'absent'];
const ANCHORS = ['start', 'end'];

const QUERY_KEYS = ['kind', 'level', 'select', 'concept_ref', 'sequence', 'deal_filters',
  'aggregate', 'deal_id', 'text', 'limit_contract', 'note'];

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function nonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

function isInt(v) {
  return typeof v === 'number' && Number.isInteger(v);
}

function checkKeys(obj, allowed, path, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push({ path: `${path}/${key}`, message: 'unknown property' });
  }
}

function checkNote(obj, path, errors) {
  if ('note' in obj && typeof obj.note !== 'string') {
    errors.push({ path: `${path}/note`, message: 'note must be a string' });
  }
}

function checkPredicate(p, path, errors) {
  if (!isObject(p)) return errors.push({ path, message: 'predicate must be an object' });
  checkKeys(p, ['field', 'op', 'value', 'note'], path, errors);
  checkNote(p, path, errors);
  if (!nonEmptyString(p.field)) errors.push({ path: `${path}/field`, message: 'field is required and must be a non-empty string' });
  if (!OPS.includes(p.op)) {
    errors.push({ path: `${path}/op`, message: `op must be one of ${OPS.join('|')}` });
    return;
  }
  if (VALUELESS_OPS.includes(p.op)) {
    if ('value' in p) errors.push({ path: `${path}/value`, message: `value is forbidden for op "${p.op}"` });
  } else if (!('value' in p)) {
    errors.push({ path: `${path}/value`, message: `value is required for op "${p.op}"` });
  } else if (p.op === 'in' && (!Array.isArray(p.value) || p.value.length === 0)) {
    errors.push({ path: `${path}/value`, message: 'op "in" requires a non-empty array value' });
  }
}

function checkPredicateArray(arr, path, errors) {
  if (!Array.isArray(arr) || arr.length === 0) {
    return errors.push({ path, message: 'must be a non-empty array of predicates' });
  }
  arr.forEach((p, i) => checkPredicate(p, `${path}/${i}`, errors));
}

function checkSelector(s, path, errors, opts) {
  const allowPrior = !opts || opts.allowRequiresPrior !== false;
  const allowAnchor = opts && opts.allowAnchor === true;
  if (!isObject(s)) return errors.push({ path, message: 'selector must be an object' });
  const allowed = ['source', 'where', 'note'];
  if (allowPrior) allowed.push('requires_prior');
  if (allowAnchor) allowed.push('anchor');
  checkKeys(s, allowed, path, errors);
  checkNote(s, path, errors);
  if (!SOURCES.includes(s.source)) {
    errors.push({ path: `${path}/source`, message: `source must be one of ${SOURCES.join('|')}` });
  }
  if ('where' in s) checkPredicateArray(s.where, `${path}/where`, errors);
  if (allowAnchor && 'anchor' in s && !ANCHORS.includes(s.anchor)) {
    errors.push({ path: `${path}/anchor`, message: 'anchor must be "start" or "end"' });
  }
  if (allowPrior && 'requires_prior' in s) {
    const rp = s.requires_prior;
    const rpPath = `${path}/requires_prior`;
    if (!isObject(rp)) return errors.push({ path: rpPath, message: 'requires_prior must be an object' });
    checkKeys(rp, ['link_type', 'selector', 'closure', 'note'], rpPath, errors);
    checkNote(rp, rpPath, errors);
    if (!nonEmptyString(rp.link_type)) errors.push({ path: `${rpPath}/link_type`, message: 'link_type is required and must be a non-empty string' });
    if ('closure' in rp && !CLOSURES.includes(rp.closure)) {
      errors.push({ path: `${rpPath}/closure`, message: 'closure must be "direct" or "thread"' });
    }
    // Pinned semantics (schema.json requiresPrior $comment): triggered_by is a
    // DIRECT link only — transitive thread closure is invalid for it.
    if (DIRECT_ONLY_LINK_TYPES.includes(rp.link_type) && rp.closure === 'thread') {
      errors.push({ path: `${rpPath}/closure`, message: `link_type "${rp.link_type}" is direct-link only — thread closure is not defined for it` });
    }
    if (!('selector' in rp)) errors.push({ path: `${rpPath}/selector`, message: 'selector is required' });
    else checkSelector(rp.selector, `${rpPath}/selector`, errors, { allowRequiresPrior: false });
  }
}

function checkSelect(sel, path, errors) {
  if (!isObject(sel)) return errors.push({ path, message: 'select must be an object' });
  checkKeys(sel, ['union', 'note'], path, errors);
  checkNote(sel, path, errors);
  if (!Array.isArray(sel.union) || sel.union.length === 0) {
    return errors.push({ path: `${path}/union`, message: 'union must be a non-empty array of selectors' });
  }
  sel.union.forEach((s, i) => checkSelector(s, `${path}/union/${i}`, errors));
}

function checkSequence(seq, path, errors) {
  if (!isObject(seq)) return errors.push({ path, message: 'sequence must be an object' });
  checkKeys(seq, ['steps', 'gaps', 'note'], path, errors);
  checkNote(seq, path, errors);
  if (!Array.isArray(seq.steps) || seq.steps.length < 2) {
    errors.push({ path: `${path}/steps`, message: 'steps must be an array of at least 2 selectors' });
  } else {
    seq.steps.forEach((s, i) => checkSelector(s, `${path}/steps/${i}`, errors, { allowAnchor: true }));
  }
  if ('gaps' in seq) {
    if (!Array.isArray(seq.gaps) || seq.gaps.length === 0) {
      return errors.push({ path: `${path}/gaps`, message: 'gaps must be a non-empty array' });
    }
    const n = Array.isArray(seq.steps) ? seq.steps.length : 0;
    seq.gaps.forEach((g, i) => checkGap(g, `${path}/gaps/${i}`, n, errors));
  }
}

function checkGap(g, path, stepCount, errors) {
  if (!isObject(g)) return errors.push({ path, message: 'gap must be an object' });
  checkKeys(g, ['between', 'min_days', 'max_days', 'note'], path, errors);
  checkNote(g, path, errors);
  const b = g.between;
  if (!Array.isArray(b) || b.length !== 2 || !isInt(b[0]) || !isInt(b[1]) || b[0] < 0 || b[1] < 0) {
    errors.push({ path: `${path}/between`, message: 'between must be [i, j] — two non-negative step indexes' });
  } else {
    if (b[0] >= b[1]) errors.push({ path: `${path}/between`, message: `between requires i < j (steps are ordered); got [${b[0]}, ${b[1]}]` });
    if (b[1] >= stepCount) errors.push({ path: `${path}/between/1`, message: `step index ${b[1]} out of range (sequence has ${stepCount} steps)` });
  }
  const hasMin = 'min_days' in g;
  const hasMax = 'max_days' in g;
  if (!hasMin && !hasMax) errors.push({ path, message: 'gap requires min_days and/or max_days' });
  if (hasMin && (!isInt(g.min_days) || g.min_days < 0)) errors.push({ path: `${path}/min_days`, message: 'min_days must be a non-negative integer' });
  if (hasMax && (!isInt(g.max_days) || g.max_days < 0)) errors.push({ path: `${path}/max_days`, message: 'max_days must be a non-negative integer' });
  if (hasMin && hasMax && isInt(g.min_days) && isInt(g.max_days) && g.min_days > g.max_days) {
    errors.push({ path, message: 'min_days must not exceed max_days' });
  }
}

function checkLimitContract(lc, path, errors) {
  if (!isObject(lc)) return errors.push({ path, message: 'limit_contract must be an object' });
  checkKeys(lc, ['page_size', 'per_deal_cap', 'note'], path, errors);
  checkNote(lc, path, errors);
  if (!isInt(lc.page_size) || lc.page_size < 1) errors.push({ path: `${path}/page_size`, message: 'page_size is required and must be an integer >= 1' });
  if ('per_deal_cap' in lc && (!isInt(lc.per_deal_cap) || lc.per_deal_cap < 1)) {
    errors.push({ path: `${path}/per_deal_cap`, message: 'per_deal_cap must be an integer >= 1' });
  }
}

function checkAggregate(agg, path, errors, depth) {
  if (!isObject(agg)) return errors.push({ path, message: 'aggregate must be an object' });
  checkKeys(agg, ['stat_key', 'cohort', 'drill', 'note'], path, errors);
  checkNote(agg, path, errors);
  if (!nonEmptyString(agg.stat_key)) errors.push({ path: `${path}/stat_key`, message: 'stat_key is required and must be a non-empty string' });
  if ('cohort' in agg) checkPredicateArray(agg.cohort, `${path}/cohort`, errors);
  if ('drill' in agg) {
    if (depth >= 1) errors.push({ path: `${path}/drill`, message: 'drill may not nest (one level of drill only)' });
    else checkQuery(agg.drill, `${path}/drill`, errors, depth + 1);
  }
}

function checkQuery(q, path, errors, depth) {
  if (!isObject(q)) return errors.push({ path: path || '', message: 'query must be an object' });
  checkKeys(q, QUERY_KEYS, path, errors);
  checkNote(q, path, errors);
  if (!('kind' in q)) errors.push({ path: `${path}/kind`, message: 'kind is required' });
  else if (!KINDS.includes(q.kind)) errors.push({ path: `${path}/kind`, message: `kind must be one of ${KINDS.join('|')}` });
  if ('level' in q && !LEVELS.includes(q.level)) errors.push({ path: `${path}/level`, message: 'level must be "deal" or "track"' });

  if ('select' in q && 'concept_ref' in q) {
    errors.push({ path: `${path}/concept_ref`, message: 'select and concept_ref are mutually exclusive' });
  }
  if ('select' in q) checkSelect(q.select, `${path}/select`, errors);
  if ('concept_ref' in q && !nonEmptyString(q.concept_ref)) {
    errors.push({ path: `${path}/concept_ref`, message: 'concept_ref must be a non-empty string' });
  }
  if ('deal_filters' in q) checkPredicateArray(q.deal_filters, `${path}/deal_filters`, errors);
  if ('limit_contract' in q) checkLimitContract(q.limit_contract, `${path}/limit_contract`, errors);

  // Kind-conditioned fields.
  const kindOnly = { sequence: 'SEQUENCE', aggregate: 'AGGREGATE', deal_id: 'DEAL_VIEW', text: 'TEXT_SEARCH' };
  for (const [field, kind] of Object.entries(kindOnly)) {
    if (field in q && q.kind !== kind && KINDS.includes(q.kind)) {
      errors.push({ path: `${path}/${field}`, message: `${field} is only allowed when kind is ${kind}` });
    }
  }
  if (q.kind === 'SEQUENCE') {
    if (!('sequence' in q)) errors.push({ path: `${path}/sequence`, message: 'SEQUENCE requires a sequence clause' });
    else checkSequence(q.sequence, `${path}/sequence`, errors);
  }
  if (q.kind === 'AGGREGATE') {
    if (!('aggregate' in q)) errors.push({ path: `${path}/aggregate`, message: 'AGGREGATE requires an aggregate clause' });
    else checkAggregate(q.aggregate, `${path}/aggregate`, errors, depth);
  }
  if (q.kind === 'DEAL_VIEW' && !nonEmptyString(q.deal_id)) {
    errors.push({ path: `${path}/deal_id`, message: 'DEAL_VIEW requires deal_id (non-empty string)' });
  }
  if (q.kind === 'TEXT_SEARCH' && !nonEmptyString(q.text)) {
    errors.push({ path: `${path}/text`, message: 'TEXT_SEARCH requires text (non-empty string)' });
  }
  if (q.kind === 'PHRASEBOOK' && !('select' in q) && !('concept_ref' in q)) {
    errors.push({ path: `${path}/select`, message: 'PHRASEBOOK requires select or concept_ref' });
  }
  if (q.kind === 'FILTER_LIST' && !('select' in q) && !('concept_ref' in q) && !('deal_filters' in q)) {
    errors.push({ path: `${path}/select`, message: 'FILTER_LIST requires select, concept_ref, or deal_filters' });
  }
}

function validate(query) {
  const errors = [];
  checkQuery(query, '', errors, 0);
  return { ok: errors.length === 0, errors };
}

module.exports = { validate, KINDS, LEVELS, SOURCES, OPS, DIRECT_ONLY_LINK_TYPES };
