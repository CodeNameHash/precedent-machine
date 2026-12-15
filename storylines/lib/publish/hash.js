// WP-V5-014 (step 12) — deterministic hashing primitives for the publisher.
//
// DETERMINISM DISCIPLINE (binding, VII.1): nothing in the publisher may read
// Date.now() or Math.random(). Every "seed" is derived from content, and the
// MinHash permutation seeds are FIXED integers — a stronger form of the same
// rule (a constant is content-independent AND run-independent, so two runs
// over unchanged upstream produce byte-identical clusters).
//
// span_hash is PINNED to the WP-V5-015 executor's convention: sha256 hex of
// the exact stored verbatim span. We do not re-declare it here — we import the
// executor's own function so agreement is structural, not a comment that can
// drift (lib/query-exec/kinds/phrasebook.js SPAN_HASH_ALGO/defaultSpanHash).

'use strict';

const crypto = require('node:crypto');

const { SPAN_HASH_ALGO, defaultSpanHash } = require('../query-exec/kinds/phrasebook');

/** sha256 hex of the exact stored span (II.7 freshness check substrate). */
const spanHash = defaultSpanHash;

/** sha256 hex of an arbitrary string. */
function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/**
 * Canonical JSON: object keys sorted at every depth, so a hash over a record
 * is invariant to key insertion order (the same row read twice from PostgREST
 * must hash identically).
 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

/** sha256 hex of the canonical JSON form of any value. */
function contentHash(value) {
  return sha256(canonicalJson(value));
}

/**
 * FNV-1a 32-bit, seeded. Zero-dep, allocation-free, and deterministic across
 * Node versions (pure integer arithmetic — no hash-table iteration order, no
 * locale, no floating point).
 * @param {string} text
 * @param {number} seed
 * @returns {number} unsigned 32-bit
 */
function fnv1a32(text, seed = 0x811c9dc5) {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    const hi = text.charCodeAt(i) >>> 8;
    if (hi) {
      h ^= hi;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return h >>> 0;
}

module.exports = { SPAN_HASH_ALGO, spanHash, sha256, canonicalJson, contentHash, fnv1a32 };
