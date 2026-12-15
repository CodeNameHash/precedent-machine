// WP4 rule DSL validator. Spec: docs/spec/wp/WP4-rules.md.
// Rules are data (YAML) — this module defines the accepted grammar and rejects
// anything else at load time, so a malformed rule can never reach the evaluator.
//
// Rule document grammar (v1):
//   name: snake_case string (must match the YAML filename)
//   version: integer >= 1
//   description: string
//   severity: { base: (0,1], boosts?: [{ add: number, when: { binding, min_count?, min_distinct_actors? } }] }
//   match: <clause>
//   fires_storyline: { headline_template, cite?: [binding...], roles?: {binding: trigger|context|aftermath} }
//   tests: { positive: [{fixture, expected_severity_min?}...], negative: [{fixture, note?}...] }
//
// <clause> is one of:
//   { all: [<clause>...] }            every subclause must hold (bindings accumulate in order)
//   { any: [<clause>...] }            at least one subclause holds
//   { none: <select> }                absence; with within_days_of/days it narrows a prior binding
//   { sequence: {...} }               ordered pair of selects with actor/date constraints
//   <select>                          rows exist matching the constraints
//
// <select>:
//   select: events|termination_fees|price_terms|contingent_arrangements|actor_relationships|filings
//   as?: binding name        role?: trigger|context|aftermath
//   where?: { field: <matcher> }      matcher: scalar | {any_of} | {matches_any} | {not_matches_any}
//                                     | {gte|lte|gt|lt} | {is_null} | {eq} (keys AND-ed)
//   min_count?: int (default 1)
//   distinct?: { fields: [f...], min: int }        count distinct field combos
//   actor_role_any_of?: [role...]                  events only, via the event's actors
//   actor_related_party_type_matches_any?: [re...] events only
//   distinct_actors_min?: int                      events only
//   distinct_actors_roles?: [role...]              restrict which roles count for distinct_actors_min
//   per_actor?: { roles_any_of: [role...], without: <select-on-events>,
//                 min_actors: int, none_proceed?: bool }
//   within_days_of?: binding, days?: int           only meaningful inside none:

const SOURCES = [
  'events',
  'termination_fees',
  'price_terms',
  'contingent_arrangements',
  'actor_relationships',
  'filings',
];

const STORYLINE_ROLES = ['trigger', 'context', 'aftermath'];

const MATCHER_KEYS = new Set([
  'any_of',
  'matches_any',
  'not_matches_any',
  'gte',
  'lte',
  'gt',
  'lt',
  'is_null',
  'eq',
]);

class RuleValidationError extends Error {
  constructor(ruleName, message) {
    super(`rule ${ruleName || '<unnamed>'}: ${message}`);
    this.name = 'RuleValidationError';
  }
}

function fail(rule, msg) {
  throw new RuleValidationError(rule && rule.name, msg);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateMatcher(rule, field, matcher) {
  if (matcher === null || matcher === undefined) fail(rule, `where.${field}: null matcher`);
  if (!isPlainObject(matcher)) return; // scalar equality
  const keys = Object.keys(matcher);
  if (keys.length === 0) fail(rule, `where.${field}: empty matcher`);
  for (const k of keys) {
    if (!MATCHER_KEYS.has(k)) fail(rule, `where.${field}: unknown matcher key "${k}"`);
    if ((k === 'any_of' || k === 'matches_any' || k === 'not_matches_any') && !Array.isArray(matcher[k])) {
      fail(rule, `where.${field}.${k}: must be an array`);
    }
    if (k === 'matches_any' || k === 'not_matches_any') {
      for (const re of matcher[k]) {
        try {
          new RegExp(re, 'i');
        } catch (e) {
          fail(rule, `where.${field}.${k}: invalid regex "${re}" (${e.message})`);
        }
      }
    }
  }
}

function validateSelect(rule, sel, { insideNone = false } = {}) {
  if (!isPlainObject(sel)) fail(rule, 'select clause must be an object');
  if (!SOURCES.includes(sel.select)) fail(rule, `unknown source "${sel.select}"`);
  if (sel.as !== undefined && !/^[a-z][a-z0-9_]*$/.test(sel.as)) fail(rule, `bad binding name "${sel.as}"`);
  if (sel.role !== undefined && !STORYLINE_ROLES.includes(sel.role)) fail(rule, `bad role "${sel.role}"`);
  if (sel.where !== undefined) {
    if (!isPlainObject(sel.where)) fail(rule, 'where must be an object');
    for (const [f, m] of Object.entries(sel.where)) validateMatcher(rule, f, m);
  }
  if (sel.min_count !== undefined && (!Number.isInteger(sel.min_count) || sel.min_count < 1)) {
    fail(rule, 'min_count must be a positive integer');
  }
  if (sel.distinct !== undefined) {
    if (!isPlainObject(sel.distinct) || !Array.isArray(sel.distinct.fields) || !Number.isInteger(sel.distinct.min)) {
      fail(rule, 'distinct must be {fields: [...], min: int}');
    }
  }
  const eventsOnly = ['actor_role_any_of', 'actor_related_party_type_matches_any', 'distinct_actors_min', 'distinct_actors_roles', 'per_actor'];
  if (sel.select !== 'events') {
    for (const k of eventsOnly) if (sel[k] !== undefined) fail(rule, `${k} is only valid on select: events`);
  }
  if (sel.actor_role_any_of !== undefined && !Array.isArray(sel.actor_role_any_of)) {
    fail(rule, 'actor_role_any_of must be an array');
  }
  if (sel.distinct_actors_min !== undefined && (!Number.isInteger(sel.distinct_actors_min) || sel.distinct_actors_min < 1)) {
    fail(rule, 'distinct_actors_min must be a positive integer');
  }
  if (sel.per_actor !== undefined) {
    const pa = sel.per_actor;
    if (!isPlainObject(pa) || !Array.isArray(pa.roles_any_of) || !Number.isInteger(pa.min_actors)) {
      fail(rule, 'per_actor must be {roles_any_of: [...], min_actors: int, without?, none_proceed?}');
    }
    if (pa.without !== undefined) {
      if (pa.without.select !== 'events') fail(rule, 'per_actor.without must select events');
      validateSelect(rule, pa.without);
    }
  }
  if (!insideNone && (sel.within_days_of !== undefined || sel.days !== undefined || sel.linked_by !== undefined)) {
    fail(rule, 'within_days_of/days/linked_by are only valid inside a none: clause');
  }
  if (insideNone && sel.within_days_of !== undefined && !Number.isInteger(sel.days)) {
    fail(rule, 'none.within_days_of requires integer days');
  }
  if (insideNone && sel.linked_by !== undefined) {
    if (!isPlainObject(sel.linked_by) || typeof sel.linked_by.field !== 'string' || typeof sel.linked_by.binding !== 'string') {
      fail(rule, 'none.linked_by must be {field, binding}');
    }
  }
}

function validateClause(rule, clause, bindings) {
  if (!isPlainObject(clause)) fail(rule, 'clause must be an object');
  if (Array.isArray(clause.all)) {
    if (Object.keys(clause).length !== 1) fail(rule, 'all: clause must have no sibling keys');
    for (const sub of clause.all) validateClause(rule, sub, bindings);
    return;
  }
  if (Array.isArray(clause.any)) {
    if (Object.keys(clause).length !== 1) fail(rule, 'any: clause must have no sibling keys');
    for (const sub of clause.any) validateClause(rule, sub, bindings);
    return;
  }
  if (clause.none !== undefined) {
    if (Object.keys(clause).length !== 1) fail(rule, 'none: clause must have no sibling keys');
    validateSelect(rule, clause.none, { insideNone: true });
    if (clause.none.within_days_of !== undefined && !bindings.has(clause.none.within_days_of)) {
      fail(rule, `none.within_days_of references unknown binding "${clause.none.within_days_of}"`);
    }
    if (clause.none.linked_by !== undefined && !bindings.has(clause.none.linked_by.binding)) {
      fail(rule, `none.linked_by references unknown binding "${clause.none.linked_by.binding}"`);
    }
    return;
  }
  if (clause.sequence !== undefined) {
    if (Object.keys(clause).length !== 1) fail(rule, 'sequence: clause must have no sibling keys');
    const seq = clause.sequence;
    if (!isPlainObject(seq)) fail(rule, 'sequence must be an object');
    if (!seq.first || !seq.then) fail(rule, 'sequence requires first and then selects');
    validateSelect(rule, seq.first);
    validateSelect(rule, seq.then);
    if (seq.first.select !== 'events' || seq.then.select !== 'events') {
      fail(rule, 'sequence first/then must select events');
    }
    if (seq.same_actor && seq.different_actors) fail(rule, 'sequence cannot require both same_actor and different_actors');
    if (seq.min_days_between !== undefined && !Number.isInteger(seq.min_days_between)) {
      fail(rule, 'sequence.min_days_between must be an integer');
    }
    if (seq.first.as) bindings.add(seq.first.as);
    if (seq.then.as) bindings.add(seq.then.as);
    return;
  }
  if (clause.select !== undefined) {
    validateSelect(rule, clause);
    if (clause.as) bindings.add(clause.as);
    return;
  }
  fail(rule, `unrecognized clause: ${JSON.stringify(Object.keys(clause))}`);
}

/**
 * Validate a parsed rule document. Returns the collected binding names.
 * @param {object} rule parsed YAML document
 * @param {string} [expectedName] filename-derived name the rule must match
 */
function validateRule(rule, expectedName) {
  if (!isPlainObject(rule)) throw new RuleValidationError(null, 'rule document must be a mapping');
  if (typeof rule.name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(rule.name)) fail(rule, 'name must be snake_case');
  if (expectedName && rule.name !== expectedName) fail(rule, `name "${rule.name}" does not match filename "${expectedName}"`);
  if (!Number.isInteger(rule.version) || rule.version < 1) fail(rule, 'version must be an integer >= 1');
  if (typeof rule.description !== 'string' || !rule.description.trim()) fail(rule, 'description required');
  if (!isPlainObject(rule.severity) || typeof rule.severity.base !== 'number' || rule.severity.base <= 0 || rule.severity.base > 1) {
    fail(rule, 'severity.base must be a number in (0, 1]');
  }
  if (rule.severity.boosts !== undefined) {
    if (!Array.isArray(rule.severity.boosts)) fail(rule, 'severity.boosts must be an array');
    for (const b of rule.severity.boosts) {
      if (!isPlainObject(b) || typeof b.add !== 'number' || !isPlainObject(b.when) || typeof b.when.binding !== 'string') {
        fail(rule, 'each boost must be {add: number, when: {binding, ...}}');
      }
    }
  }
  const bindings = new Set();
  if (!isPlainObject(rule.match)) fail(rule, 'match clause required');
  validateClause(rule, rule.match, bindings);
  if (bindings.size === 0) fail(rule, 'match must bind at least one citation source (as:)');

  const fs = rule.fires_storyline;
  if (!isPlainObject(fs) || typeof fs.headline_template !== 'string') {
    fail(rule, 'fires_storyline.headline_template required');
  }
  if (fs.cite !== undefined) {
    if (!Array.isArray(fs.cite) || fs.cite.length === 0) fail(rule, 'fires_storyline.cite must be a non-empty array');
    for (const b of fs.cite) if (!bindings.has(b)) fail(rule, `fires_storyline.cite references unknown binding "${b}"`);
  }
  if (fs.roles !== undefined) {
    for (const [b, r] of Object.entries(fs.roles)) {
      if (!bindings.has(b)) fail(rule, `fires_storyline.roles references unknown binding "${b}"`);
      if (!STORYLINE_ROLES.includes(r)) fail(rule, `fires_storyline.roles.${b}: bad role "${r}"`);
    }
  }

  const tests = rule.tests;
  if (!isPlainObject(tests) || !Array.isArray(tests.positive) || !Array.isArray(tests.negative)) {
    fail(rule, 'tests.positive and tests.negative arrays required');
  }
  if (tests.positive.length < 1) fail(rule, 'at least one positive fixture required');
  if (tests.negative.length < 1) fail(rule, 'at least one negative fixture required');
  for (const t of [...tests.positive, ...tests.negative]) {
    if (!isPlainObject(t) || typeof t.fixture !== 'string') fail(rule, 'each test needs a fixture id');
  }
  if (rule.severity.boosts) {
    for (const b of rule.severity.boosts) {
      if (!bindings.has(b.when.binding)) fail(rule, `boost references unknown binding "${b.when.binding}"`);
    }
  }
  return bindings;
}

module.exports = { validateRule, RuleValidationError, SOURCES, STORYLINE_ROLES };
