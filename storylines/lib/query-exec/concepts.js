// WP-V5-015 (step 13) — concept_ref expansion.
//
// REBUILD-ROADMAP II.1 (binding): a concept is an OWNER-APPROVED union of
// typed predicates; `concept_ref` is expanded server-side into its
// compiled_predicate at the pinned concept version, and the concept version is
// stamped into the result. `text_signature` is used ONLY for coverage counting
// against the open-world pool — NEVER for matching. This module is the only
// place text_signature is read, and it hands it to coverage.js alone.

'use strict';

const { validate } = require('../query-ir/validate');

const CONCEPT_COLS = 'key,label,definition,compiled_predicate,text_signature,version,status,approved_by,approved_at';

class ConceptError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'ConceptError';
    this.code = code;
  }
}

/**
 * Load a concept and its compiled predicate.
 * @param {object} client SupabaseRest-like
 * @param {string} key concepts.key
 * @param {{version?: number}} [opts] pin an explicit historical version
 * @returns {Promise<{concept: object, ir: object}>}
 */
async function loadConcept(client, key, opts = {}) {
  if (opts.version) {
    const rows = await client.selectAll(
      'concept_versions',
      `concept_key=eq.${encodeURIComponent(key)}&version=eq.${opts.version}` +
        `&select=concept_key,version,label,definition,compiled_predicate,text_signature,status,approved_by,approved_at`
    );
    if (!rows.length) throw new ConceptError(`concept ${key}@${opts.version} not found`, 'CONCEPT_NOT_FOUND');
    const c = rows[0];
    return finish({ ...c, key: c.concept_key });
  }
  const rows = await client.selectAll('concepts', `key=eq.${encodeURIComponent(key)}&select=${CONCEPT_COLS}`);
  if (!rows.length) throw new ConceptError(`concept ${key} not found`, 'CONCEPT_NOT_FOUND');
  return finish(rows[0]);
}

function finish(c) {
  if (c.status !== 'active' && c.status !== 'active_amended') {
    // Principle 7: agents never answer through unapproved vocabulary.
    throw new ConceptError(`concept ${c.key} is ${c.status}, not active — it cannot answer a query`, 'CONCEPT_NOT_ACTIVE');
  }
  if (!c.compiled_predicate) {
    throw new ConceptError(`concept ${c.key} has no compiled_predicate`, 'CONCEPT_NOT_COMPILED');
  }
  const ir = c.compiled_predicate;
  const result = validate(ir);
  if (!result.ok) {
    throw new ConceptError(
      `concept ${c.key} compiled_predicate fails Query IR validation: ${JSON.stringify(result.errors)}`,
      'CONCEPT_IR_INVALID'
    );
  }
  return {
    concept: {
      key: c.key,
      label: c.label ?? null,
      definition: c.definition ?? null,
      version: c.version ?? null,
      status: c.status,
      approved_by: c.approved_by ?? null,
      approved_at: c.approved_at ?? null,
      // coverage-only; never handed to a matcher
      text_signature: c.text_signature || [],
    },
    ir,
  };
}

/**
 * Resolve a query's effective `select` clause: either its literal select, or
 * the concept's compiled predicate.
 * @returns {Promise<{select: object|null, concept: object|null, conceptIr: object|null}>}
 */
async function resolveSelect(client, ir) {
  if (ir.select) return { select: ir.select, concept: null, conceptIr: null };
  if (!ir.concept_ref) return { select: null, concept: null, conceptIr: null };
  const { concept, ir: conceptIr } = await loadConcept(client, ir.concept_ref);
  if (!conceptIr.select) {
    throw new ConceptError(
      `concept ${concept.key} compiled_predicate has no select clause — it cannot expand a concept_ref`,
      'CONCEPT_NO_SELECT'
    );
  }
  return { select: conceptIr.select, concept, conceptIr };
}

module.exports = { CONCEPT_COLS, ConceptError, loadConcept, resolveSelect };
