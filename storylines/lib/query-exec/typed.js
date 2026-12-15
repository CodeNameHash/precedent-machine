// WP-V5-015 (step 13) — typed value envelopes, citations, coverage block and
// the result envelope shared by all six query executors.
//
// REBUILD-ROADMAP IV.5 rule 1 (binding): "Serving payloads carry
// {value, unit, basis_ref} — never preformatted strings." Nothing in this
// module formats; `toFixed`/`toLocaleString` never appear in a payload path.
// IV.5 rule 2 (binding): no unlabeled LLM prose on serving surfaces — every
// string an executor emits is either a verbatim span (guard-verified,
// offset-linked), a registry key, or a typed reason code.
//
// III.0 (binding): "Every result payload carries: results page + coverage
// {matched, open_world_hits, guard_failed_hits, date_fuzzy,
// per_deal_caps_applied} + release {release_id, vocab_version,
// extractor_versions[]} + compiled-query echo."

'use strict';

const ENVELOPE_VERSION = 'query-exec-envelope-v1.0.0';

/* ------------------------------ typed numbers ----------------------------- */

// Structural integers that are NOT user-facing measured values and therefore
// travel bare: byte offsets (they ARE the citation, not a quantity), pagination
// controls, and row_version. Everything else must be enveloped. The
// round-trip/typed-number suites assert exactly this list.
const STRUCTURAL_NUMERIC_KEYS = new Set([
  'char_start',
  'char_end',
  'context_start',
  'context_end',
  'row_version',
  'page_size',
  'per_deal_cap',
  'returned',
  'offset',
  'version',
  'round',
  // IR constraint echoes surfaced in results (gap_results): these are the
  // QUERY's numbers, governed by lib/query-ir, not measured serving values.
  'min_days',
  'max_days',
  // IR positional indexes echoed onto rows: which union branch / which
  // sequence step matched. Pointers into the query, not quantities.
  'branch',
  'step',
]);

// Sub-trees that are echoes of the Query IR itself (III.0's dialect), not
// serving values: they are validated by lib/query-ir/validate.js and are
// deliberately exempt from the value envelope.
const IR_ECHO_KEYS = new Set(['compiled_query', 'drill_query', 'between']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Validate a typed basis_ref: {table, id} (II.7/R3 closure — never untyped). */
function assertBasisRef(basisRef, where) {
  if (!isPlainObject(basisRef)) {
    throw new Error(`query-exec: ${where}: basis_ref must be an object {table, id}`);
  }
  if (typeof basisRef.table !== 'string' || !basisRef.table) {
    throw new Error(`query-exec: ${where}: basis_ref.table must be a non-empty string`);
  }
  if (!('id' in basisRef)) {
    throw new Error(`query-exec: ${where}: basis_ref.id must be present (null only when the value is release-scoped)`);
  }
  const id = basisRef.id;
  if (id !== null && typeof id !== 'string') {
    throw new Error(`query-exec: ${where}: basis_ref.id must be a string or null`);
  }
  return { table: basisRef.table, id: id === undefined ? null : id };
}

/**
 * The one numeric envelope. Numbers travel typed; formatting happens at the
 * edge (IV.5 rule 1).
 * @param {number|null} value stored-precision value; null is never coerced to 0
 * @param {string} unit registry/unit token ('count','days','rate','usd', …)
 * @param {{table: string, id: string|null}} basisRef
 * @param {{reason?: string, inputs?: string[]}} [extra] typed reason for a
 *   null value and/or `_basis.inputs` row ids (never bare numbers, II.7)
 */
function typedNumber(value, unit, basisRef, extra) {
  if (typeof value === 'string') {
    throw new Error('query-exec: typedNumber received a string — payloads never carry preformatted numbers (IV.5 rule 1)');
  }
  if (value !== null && (typeof value !== 'number' || Number.isNaN(value))) {
    throw new Error(`query-exec: typedNumber value must be a number or null, got ${typeof value}`);
  }
  if (typeof unit !== 'string' || !unit) {
    throw new Error('query-exec: typedNumber requires a unit token');
  }
  const out = { value, unit, basis_ref: assertBasisRef(basisRef, `typedNumber(${unit})`) };
  if (extra && extra.reason) out.reason = extra.reason;
  if (extra && extra.inputs) {
    if (!Array.isArray(extra.inputs) || extra.inputs.some((i) => typeof i !== 'string')) {
      throw new Error('query-exec: _basis.inputs must be row ids (strings), never bare numbers (II.7)');
    }
    out._basis = { inputs: extra.inputs };
  }
  return out;
}

/** Distinct-row / distinct-deal counts. */
function typedCount(value, basisRef, extra) {
  return typedNumber(value, 'count', basisRef, extra);
}

/** Durations in days (II.9 normalization rule: durations in days). */
function typedDays(value, basisRef, extra) {
  return typedNumber(value, 'days', basisRef, extra);
}

/** Is this object a typed-number envelope? */
function isTypedNumber(v) {
  return isPlainObject(v) && 'value' in v && 'unit' in v && 'basis_ref' in v;
}

/**
 * Walk a payload and throw on any bare numeric outside a typed envelope or the
 * structural allowlist. Exported for the invariant suite (IV.5 rule 1's
 * "fails CI" clause, expressed as a test rather than a lint rule so it runs
 * over real executor output).
 */
function assertTypedNumbers(node, path = '') {
  if (isTypedNumber(node)) {
    assertBasisRef(node.basis_ref, `assertTypedNumbers${path}`);
    if (node.value !== null && typeof node.value !== 'number') {
      throw new Error(`query-exec: ${path}.value is not a number`);
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => assertTypedNumbers(v, `${path}[${i}]`));
    return;
  }
  if (isPlainObject(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (IR_ECHO_KEYS.has(k)) continue;
      if (typeof v === 'number') {
        if (!STRUCTURAL_NUMERIC_KEYS.has(k)) {
          throw new Error(`query-exec: bare numeric at ${path}/${k} = ${v} — every number travels as {value, unit, basis_ref} (IV.5 rule 1)`);
        }
        continue; // structural: an offset or a pagination control, not a value
      }
      assertTypedNumbers(v, `${path}/${k}`);
    }
    return;
  }
  if (typeof node === 'number') {
    throw new Error(`query-exec: bare numeric at ${path} — every number travels as {value, unit, basis_ref} (IV.5 rule 1)`);
  }
}

/* -------------------------------- citations ------------------------------- */

/**
 * The citation quintuple every serving row carries (Principle 1 / IV.5 rule 3).
 * `source_row` names the row the citation was borrowed from when the matched
 * row is not itself span-bearing (positions/postures/phases cite their owning
 * or boundary action) — the walk-back chain must never be implicit.
 */
function citation(actionRow, { borrowedFrom = null, spanHash = null } = {}) {
  if (!isPlainObject(actionRow)) {
    return {
      filing_version_id: null,
      char_start: null,
      char_end: null,
      context_start: null,
      context_end: null,
      verbatim_span: null,
      span_hash: null,
      citation_action_id: null,
      borrowed_from: borrowedFrom,
      unresolved_reason: 'no_span_bearing_row',
    };
  }
  return {
    filing_version_id: actionRow.filing_version_id ?? null,
    char_start: actionRow.char_start ?? null,
    char_end: actionRow.char_end ?? null,
    context_start: actionRow.context_start ?? null,
    context_end: actionRow.context_end ?? null,
    verbatim_span: actionRow.verbatim_span ?? null,
    span_hash: spanHash,
    citation_action_id: actionRow.id ?? null,
    borrowed_from: borrowedFrom,
    guard_passed: actionRow.guard_passed ?? null,
    unverified_reason: actionRow.unverified_reason ?? null,
    extractor_version: actionRow.extractor_version ?? null,
  };
}

/** A citation is resolvable iff it names a filing version and a span. */
function citationResolvable(c) {
  return Boolean(
    c &&
      c.filing_version_id &&
      Number.isInteger(c.char_start) &&
      Number.isInteger(c.char_end) &&
      c.char_end > c.char_start
  );
}

/* -------------------------------- coverage -------------------------------- */

/**
 * The III.0 coverage block. Every count is typed. `exclusions` is the typed,
 * enumerated disclosure — absence is data, never silence (II.9).
 */
function coverageBlock({
  matched = 0,
  openWorldHits = 0,
  guardFailedHits = 0,
  servedRowsGuardFlagged = 0,
  preDedupMatched = null,
  dedupCollapsed = null,
  dateFuzzy = 0,
  perDealCapsApplied = 0,
  capped = false,
  cap = null,
  basisRef,
  exclusions = [],
  signatureUsed = null,
} = {}) {
  const ref = basisRef || { table: 'coverage_index', id: null };
  const block = {
    matched: typedCount(matched, ref),
    open_world_hits: typedCount(openWorldHits, ref),
    // M1 gate MINOR fix: two different "guard failed" meanings used to share
    // one panel. They are now named apart.
    //   signature_guard_failed_hits — guard-failed spans in the OPEN-WORLD
    //     POOL that the concept's text_signature matched (coverage_index; what
    //     the typed answer did NOT reach).
    //   served_rows_guard_flagged   — rows IN THIS ANSWER whose guard failed
    //     (flag-never-drop: served, flagged, never silently dropped).
    signature_guard_failed_hits: typedCount(guardFailedHits, ref),
    served_rows_guard_flagged: typedCount(servedRowsGuardFlagged, ref),
    // DEPRECATED alias of signature_guard_failed_hits, retained so the
    // already-shipped TrustStrip CORE_ROWS keeps rendering. UI owner: switch
    // components/chrome/fidelity/TrustStrip.js to the two names above, then
    // this key can go.
    guard_failed_hits: typedCount(guardFailedHits, ref),
    deprecated_aliases: { guard_failed_hits: 'signature_guard_failed_hits' },
    // The RAW match count before II.7's span dedup. Releases publish raw union
    // counts, so this is the number a drift check compares against; `matched`
    // is what the reader is shown.
    pre_dedup_matched: preDedupMatched === null ? null : typedCount(preDedupMatched, ref),
    dedup_collapsed: dedupCollapsed === null ? null : typedCount(dedupCollapsed, ref),
    date_fuzzy: typedCount(dateFuzzy, ref),
    per_deal_caps_applied: typedCount(perDealCapsApplied, ref),
    capped,
    cap: cap === null ? null : typedCount(cap, ref),
    // concepts.text_signature is used for coverage counting ONLY, never for
    // matching (II.1, binding). Echoing it here makes that auditable.
    text_signature_used_for_coverage_only: signatureUsed,
    exclusions: exclusions.map((e) => ({
      reason: e.reason,
      stage: e.stage || null,
      count: typedCount(e.count, e.basis_ref || ref),
      deal_ids: e.deal_ids || null,
    })),
  };
  return block;
}

/* ----------------------------- result envelope ---------------------------- */

/**
 * The single result envelope for every kind.
 * @param {object} p
 */
function envelope({
  kind,
  level,
  compiledQuery,
  release,
  rows = [],
  coverage,
  page = {},
  banner = null,
  concept = null,
  extra = {},
}) {
  const out = {
    envelope_version: ENVELOPE_VERSION,
    kind,
    level: level || 'deal',
    // Compiled-query echo (III.0): the query is always displayed and shareable;
    // saved queries store the compiled form, never the prose.
    compiled_query: compiledQuery,
    concept,
    release,
    rows,
    page: {
      page_size: page.page_size ?? null,
      per_deal_cap: page.per_deal_cap ?? null,
      returned: rows.length,
      truncated: Boolean(page.truncated),
    },
    coverage,
    // Data-driven low-recall banner (III.0: "driven from the eval ledger, not
    // hardcoded"); null when the injected ledger reports nothing.
    banner,
    ...extra,
  };
  return out;
}

module.exports = {
  ENVELOPE_VERSION,
  STRUCTURAL_NUMERIC_KEYS,
  IR_ECHO_KEYS,
  assertBasisRef,
  typedNumber,
  typedCount,
  typedDays,
  isTypedNumber,
  assertTypedNumbers,
  citation,
  citationResolvable,
  coverageBlock,
  envelope,
};
