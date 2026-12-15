// WP-V5-016 (step 14) — the registry substrate for the NL compiler.
//
// Principle 7 is enforced HERE, structurally: the compiler can only emit an
// action type, attribute value, term key, posture, concept or stat that this
// module found in `db/seeds/vocab/`. There is no literal vocabulary anywhere
// else in lib/query-nl/ — every rule in lexicon.js names a registry key and
// this module refuses to hand back one that does not exist.
//
// Loaded ONCE at require time, deep-frozen, held in memory. III.0 speed
// contract: the lexicon path performs no I/O at compile time.

'use strict';

const path = require('path');
const fs = require('fs');

const SEED_DIR = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab');

function readSeed(name) {
  return JSON.parse(fs.readFileSync(path.join(SEED_DIR, name), 'utf8'));
}

function deepFreeze(o) {
  if (o === null || typeof o !== 'object' || Object.isFrozen(o)) return o;
  Object.freeze(o);
  for (const v of Object.values(o)) deepFreeze(v);
  return o;
}

/* ------------------------------- tokenizing ------------------------------- */

// Lightweight, dependency-free lexical normalization. Registry keys are
// snake_case; question text is prose. Both collapse to the same token space.
const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'did', 'do', 'does',
  'for', 'from', 'had', 'has', 'have', 'how', 'i', 'in', 'into', 'is', 'it', 'its',
  'me', 'of', 'on', 'or', 'show', 'that', 'the', 'their', 'them', 'there', 'these',
  'they', 'this', 'to', 'was', 'were', 'what', 'when', 'where', 'which', 'who',
  'will', 'with', 'you',
]);

/**
 * Deliberately small suffix stemmer. Its whole job is to make prose and
 * snake_case registry keys land in one token space: "granted"/"grant",
 * "signing"/"signed"/"sign", "phrasings"/"phrase", "processes"/"process".
 * Not linguistically principled — measurable against the golden suite, which
 * is the bar that matters.
 */
function stem(tok) {
  let t = tok;
  if (t.length > 4 && t.endsWith('sses')) t = t.slice(0, -2);
  else if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith('ed')) t = t.slice(0, -2);
  if (t.length > 4 && t.endsWith('e')) t = t.slice(0, -1);
  return t;
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(stem);
}

function contentTokens(text) {
  return tokenize(text).filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/* ------------------------------- the load --------------------------------- */

const actionTypesSeed = readSeed('action_types.json');
const attributesSeed = readSeed('attributes.json');
const conceptsSeed = readSeed('concepts.json');
const statsSeed = readSeed('stat-registry.json');
const linkTypesSeed = readSeed('link_types.json');

const ACTION_TYPES = new Map();
for (const t of actionTypesSeed.action_types) ACTION_TYPES.set(t.key, t);

const DIMENSIONS = new Map();
const DIMENSION_VALUES = new Map(); // dimension -> Map(valueKey -> value row)
for (const d of attributesSeed.dimensions) {
  DIMENSIONS.set(d.dimension, d);
  const vals = new Map();
  for (const v of d.values || []) vals.set(v.key, v);
  DIMENSION_VALUES.set(d.dimension, vals);
}

const CONCEPTS = new Map();
for (const c of conceptsSeed.concepts) CONCEPTS.set(c.key, c);

const STATS = new Map();
for (const s of statsSeed.stats) STATS.set(s.stat_key, s);

const LINK_TYPES = new Set(
  (linkTypesSeed.link_types || linkTypesSeed.links || []).map((l) => l.key || l.link_type)
);

// Executor-visible columns are NOT registry vocabulary; per-type attributes
// live in actions.attrs. This is the set of dimension names that must be
// addressed as `attrs.<dimension>` in IR (see normalizeIrFields in ir.js).
const ATTR_DIMENSIONS = new Set(DIMENSIONS.keys());

/* ------------------------------ lexical index ----------------------------- */

/**
 * A registry entry's lexical bag: the words that legitimately point at it.
 * Sourced ONLY from the registry itself (key, display_label, definition,
 * value keys, concept text_signature) — never from invented synonyms.
 */
function bagFor(parts) {
  const bag = new Map();
  for (const [text, weight] of parts) {
    for (const tok of contentTokens(text)) {
      bag.set(tok, Math.max(bag.get(tok) || 0, weight));
    }
  }
  return bag;
}

const CONCEPT_BAGS = new Map();
for (const [key, c] of CONCEPTS) {
  CONCEPT_BAGS.set(
    key,
    bagFor([
      [key.replace(/_/g, ' '), 1],
      [c.label || '', 1],
      [(c.text_signature || []).join(' '), 0.6],
      [c.definition || '', 0.35],
    ])
  );
}

const ACTION_TYPE_BAGS = new Map();
for (const [key, t] of ACTION_TYPES) {
  ACTION_TYPE_BAGS.set(
    key,
    bagFor([
      [key.replace(/_/g, ' '), 1],
      [t.display_label || '', 1],
      [t.definition || '', 0.3],
    ])
  );
}

const STAT_BAGS = new Map();
for (const [key, s] of STATS) {
  STAT_BAGS.set(
    key,
    bagFor([
      [key.replace(/_/g, ' '), 1],
      [s.display_label || '', 1],
      [s.stat_family ? s.stat_family.replace(/_/g, ' ') : '', 0.4],
      [s.measure || '', 0.25],
    ])
  );
}

/** Rank registry stats against a token bag (AGGREGATE target resolution). */
function rankStats(tokens, limit = 3) {
  const uniq = [...new Set(tokens)];
  const scored = [];
  for (const [key, bag] of STAT_BAGS) {
    if (STATS.get(key).status !== 'active') continue;
    let score = 0;
    let hits = 0;
    for (const t of uniq) {
      const w = bag.get(t);
      if (w) { score += w; hits += 1; }
    }
    if (!hits) continue;
    scored.push({ key, score: Number(score.toFixed(4)), hits, display_label: STATS.get(key).display_label });
  }
  scored.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  return scored.slice(0, limit);
}

/* --------------------------- guarded accessors ---------------------------- */

class VocabularyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VocabularyError';
    this.code = 'VOCAB_NOT_IN_REGISTRY';
  }
}

/** Assert an action type exists (Principle 7 gate). */
function actionType(key) {
  if (!ACTION_TYPES.has(key)) throw new VocabularyError(`action type "${key}" is not in db/seeds/vocab/action_types.json`);
  return key;
}

/** Assert an attribute dimension value exists. */
function attrValue(dimension, value) {
  const vals = DIMENSION_VALUES.get(dimension);
  if (!vals) throw new VocabularyError(`attribute dimension "${dimension}" is not in db/seeds/vocab/attributes.json`);
  if (vals.size && !vals.has(String(value))) {
    throw new VocabularyError(`value "${value}" is not in attribute dimension "${dimension}"`);
  }
  return value;
}

function conceptFor(key) {
  const c = CONCEPTS.get(key);
  if (!c) throw new VocabularyError(`concept "${key}" is not in db/seeds/vocab/concepts.json`);
  return c;
}

function statKey(key) {
  if (!STATS.has(key)) throw new VocabularyError(`stat "${key}" is not in db/seeds/vocab/stat-registry.json`);
  return key;
}

/**
 * Registry summary handed to the LLM fallback hook. Keys only — the hook is
 * constrained to the same vocabulary the lexicon path is (III.0: "LLM tool-call
 * compile constrained to concepts + literal registry keys").
 */
function registrySummary() {
  return deepFreeze({
    vocab_version: conceptsSeed.vocab_version,
    concepts: [...CONCEPTS.values()].map((c) => ({
      key: c.key,
      label: c.label,
      status: c.status,
      kind: c.compiled_predicate ? c.compiled_predicate.kind : null,
    })),
    action_types: [...ACTION_TYPES.keys()],
    attribute_dimensions: [...DIMENSIONS.entries()].map(([d, row]) => ({
      dimension: d,
      values: (row.values || []).map((v) => v.key),
    })),
    stats: [...STATS.keys()],
    link_types: [...LINK_TYPES],
    sources: ['actions', 'positions', 'postures', 'track_phases', 'deal_phases'],
    kinds: ['PHRASEBOOK', 'SEQUENCE', 'FILTER_LIST', 'AGGREGATE', 'DEAL_VIEW', 'TEXT_SEARCH'],
  });
}

/**
 * Score a token bag against every concept: the "nearest concepts" ranking used
 * by typed failures so a refusal still tells the user what the index CAN do.
 */
function nearestConcepts(tokens, limit = 3) {
  const uniq = [...new Set(tokens)];
  const scored = [];
  for (const [key, bag] of CONCEPT_BAGS) {
    let score = 0;
    for (const t of uniq) score += bag.get(t) || 0;
    if (score <= 0) continue;
    const c = CONCEPTS.get(key);
    scored.push({
      key,
      label: c.label,
      kind: c.compiled_predicate ? c.compiled_predicate.kind : null,
      status: c.status,
      score: Number((score / Math.max(uniq.length, 1)).toFixed(4)),
    });
  }
  scored.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  return scored.slice(0, limit);
}

/** Same ranking over action types — used when nothing conceptual is close. */
function nearestActionTypes(tokens, limit = 3) {
  const uniq = [...new Set(tokens)];
  const scored = [];
  for (const [key, bag] of ACTION_TYPE_BAGS) {
    let score = 0;
    for (const t of uniq) score += bag.get(t) || 0;
    if (score <= 0) continue;
    scored.push({ key, label: ACTION_TYPES.get(key).display_label, score: Number((score / Math.max(uniq.length, 1)).toFixed(4)) });
  }
  scored.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  return scored.slice(0, limit);
}

deepFreeze(actionTypesSeed);
deepFreeze(attributesSeed);
deepFreeze(conceptsSeed);
deepFreeze(statsSeed);

module.exports = {
  VocabularyError,
  VOCAB_VERSION: conceptsSeed.vocab_version,
  ACTION_TYPES,
  DIMENSIONS,
  DIMENSION_VALUES,
  ATTR_DIMENSIONS,
  CONCEPTS,
  STATS,
  LINK_TYPES,
  actionType,
  attrValue,
  conceptFor,
  statKey,
  registrySummary,
  nearestConcepts,
  nearestActionTypes,
  rankStats,
  tokenize,
  contentTokens,
  stem,
  STOPWORDS,
};
