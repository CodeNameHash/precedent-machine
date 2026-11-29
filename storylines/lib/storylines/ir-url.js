// WP-V5-018c-front-door/019 — saved queries + shareable links (Part III.0:
// "Compiled query always displayed and shareable; saved queries store the
// compiled form, never the prose.").
//
// The URL carries the VALIDATED Query IR itself, base64url-encoded in `?q=`,
// plus the original question text in `&nl=` for display only (never
// re-compiled — `nl` is not trusted input, `q` is the source of truth once
// present). Round-trip is exact: encode -> decode -> validate === identical
// object, byte-for-byte through JSON (key order is not guaranteed stable by
// JSON.stringify across engines in general, but V8 preserves insertion order
// for string keys, and this module is only ever fed IR objects that came out
// of JSON itself — from lib/query-nl or from a previous decode of this same
// module — so round-trip identity holds in practice; the test suite asserts
// deep-equality, not byte identity, which is what actually matters here).
//
// No dependency on lib/query-nl or lib/query-exec internals beyond the public
// validator (a read-only import — this module writes nothing to those dirs).

'use strict';

const { validate } = require('../query-ir/validate');

/** base64url (no padding) — safe in a URL query string with no re-encoding. */
function toBase64Url(str) {
  return Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

/**
 * Encode a validated Query IR for the `?q=` URL parameter.
 * @param {object} ir a Query IR object — MUST already be validator-clean;
 *   this function does not compile or normalize, only serializes.
 * @returns {string} base64url text, safe to place directly in a URL
 * @throws if `ir` does not pass lib/query-ir/validate.js
 */
function encodeIrForUrl(ir) {
  const result = validate(ir);
  if (!result.ok) {
    const err = new Error(`ir-url: refusing to encode invalid IR: ${JSON.stringify(result.errors)}`);
    err.code = 'IR_INVALID';
    err.errors = result.errors;
    throw err;
  }
  return toBase64Url(JSON.stringify(ir));
}

/**
 * Decode + validate the `?q=` URL parameter.
 * @param {string} q the raw query-string value (already URL-decoded by the
 *   framework, e.g. Next's `query.q`)
 * @returns {{ok: true, ir: object} | {ok: false, reason: string, errors?: object[]}}
 *   never throws — a malformed link is a typed failure, not a crash.
 */
function decodeIrFromUrl(q) {
  if (typeof q !== 'string' || !q.trim()) {
    return { ok: false, reason: 'empty' };
  }
  let json;
  try {
    json = fromBase64Url(q);
  } catch (err) {
    return { ok: false, reason: 'not_base64url' };
  }
  let ir;
  try {
    ir = JSON.parse(json);
  } catch (err) {
    return { ok: false, reason: 'not_json' };
  }
  const result = validate(ir);
  if (!result.ok) {
    return { ok: false, reason: 'ir_invalid', errors: result.errors };
  }
  return { ok: true, ir };
}

/** Build the shareable path for a phrasebook query: /storylines?q=...&nl=... */
function buildShareUrl({ ir, nl = null, basePath = '/storylines' }) {
  const q = encodeIrForUrl(ir);
  const params = new URLSearchParams({ q });
  if (nl) params.set('nl', nl);
  return `${basePath}?${params.toString()}`;
}

module.exports = { toBase64Url, fromBase64Url, encodeIrForUrl, decodeIrFromUrl, buildShareUrl };
