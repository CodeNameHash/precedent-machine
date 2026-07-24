// WP-V5-011 — lineage-key computation (REBUILD-ROADMAP II.2, binding).
// Pure functions, no DB. The lineage key is the stable-identity match hash:
//   (filing_version_id, char_start, char_end, participant-set hash, emission
//    ordinal within span)
// A matched row KEEPS its id across replays; the key is stored on the row
// (actions.lineage_key) for audit. Same contract for positions, postures and
// action_links (their keys derive from the owning action's key so ownership
// re-derivations stay stable).

'use strict';

const crypto = require('node:crypto');

function sha256Hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

/**
 * Participant-set hash: order-irrelevant by construction (sorted pairs).
 * @param {Array<{party_id: string, role: string}>} participants
 */
function participantSetHash(participants) {
  const pairs = (participants || [])
    .map((p) => `${p.party_id}:${p.role}`)
    .sort();
  return sha256Hex(pairs.join('|'));
}

/**
 * II.2 lineage key for an action row.
 * @param {object} a - {filing_version_id, char_start, char_end}
 * @param {Array} participants - [{party_id, role}]
 * @param {number} ordinal - emission ordinal within the exact span (fan-out
 *   from one narration: "both Pfizer and Party 2 sent proposals" -> ordinals
 *   0..n over a deterministic sort; single emission -> 0).
 */
function actionLineageKey(a, participants, ordinal) {
  return sha256Hex(
    [
      a.filing_version_id,
      a.char_start,
      a.char_end,
      participantSetHash(participants),
      ordinal | 0,
    ].join('|')
  );
}

/** Child-row lineage keys hang off the owning action's key. */
function childLineageKey(actionLineage, kind, discriminator) {
  return sha256Hex([actionLineage, kind, discriminator].join('|'));
}

/** Link lineage: from-action lineage x link type x target identity. */
function linkLineageKey(fromLineage, linkType, targetIdentity) {
  return sha256Hex([fromLineage, linkType, targetIdentity].join('|'));
}

/**
 * Deterministic UUID from an arbitrary string (uuid-v5 style over sha256):
 * same input -> same uuid. Used by --sql-out mode so re-applying the emitted
 * SQL never re-mints ids (idempotency), and by the mapper so a planned row's
 * id is stable before any DB round-trip.
 */
function deterministicUuid(input) {
  const h = crypto.createHash('sha256').update(`v5-mapping:${input}`).digest();
  const b = Buffer.from(h.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50; // version nibble 5 (name-based)
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Control chars (C0/C1 minus \t\n\r which fold to whitespace below) and
// zero-width/BOM code points. Written as escapes so the source file itself
// stays printable.
const CONTROL_OR_ZERO_WIDTH_RE = new RegExp(
  '[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F' +
    '\\u200B-\\u200D\\u2060\\uFEFF]',
  'g'
);

/**
 * Write-time quote sanitization (step-6 gate: "write-time quote sanitization
 * applied"). Verbatim CONTENT is preserved — only control/zero-width
 * characters are stripped and whitespace runs (incl. newlines from HTML
 * normalization) are collapsed to single spaces; leading/trailing space
 * trimmed. Never rewrites letters, digits, punctuation or curly quotes.
 */
function sanitizeQuote(s) {
  if (s === null || s === undefined) return s;
  return String(s)
    .replace(CONTROL_OR_ZERO_WIDTH_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

module.exports = {
  sha256Hex,
  participantSetHash,
  actionLineageKey,
  childLineageKey,
  linkLineageKey,
  deterministicUuid,
  sanitizeQuote,
};
