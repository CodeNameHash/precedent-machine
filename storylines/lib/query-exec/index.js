// WP-V5-015 (step 13) — the Query IR execution engine.
//
// One entry point: execute(ir, {client, release_id, ...}). The IR is
// VALIDATOR-GATED (III.0: "A validator library is the single entry point;
// executors reject un-validated IR") — no executor ever sees an unvalidated
// object, including the nested drill IR.
//
// Data access is INJECTED (a SupabaseRest-like client). Nothing here reads
// process.env: the session environment carries stale Supabase credentials for
// a different project, and a serving library must not mint its own anyway.
//
// Result contract, uniform across all six kinds (III.0 + IV.5):
//   - typed numbers: every number is {value, unit, basis_ref{table,id}}
//   - citations: every evidence row carries filing_version_id + char offsets +
//     context window + the verbatim span; derived rows say why they have none
//   - coverage: open_world / guard_failed / date_fuzzy / per_deal_caps, with
//     typed exclusion reasons — absence is data, never silence
//   - release stamp + compiled-query echo on every payload

'use strict';

const { validate } = require('../query-ir/validate');
const { assertClient } = require('./client');
const { resolveRelease } = require('./asof');
const { executePhrasebook } = require('./kinds/phrasebook');
const { executeSequence } = require('./kinds/sequence');
const { executeFilterList } = require('./kinds/filter-list');
const { executeAggregate } = require('./kinds/aggregate');
const { executeDealView } = require('./kinds/deal-view');
const { executeTextSearch } = require('./kinds/text-search');

const EXEC_VERSION = 'query-exec-v1.0.0';

class QueryValidationError extends Error {
  constructor(errors) {
    super(`query-exec: IR failed validation: ${JSON.stringify(errors)}`);
    this.name = 'QueryValidationError';
    this.code = 'IR_INVALID';
    this.errors = errors;
  }
}

const EXECUTORS = {
  PHRASEBOOK: executePhrasebook,
  SEQUENCE: executeSequence,
  FILTER_LIST: executeFilterList,
  AGGREGATE: executeAggregate,
  DEAL_VIEW: executeDealView,
  TEXT_SEARCH: executeTextSearch,
};

/**
 * Execute a Query IR object.
 *
 * @param {object} ir validated-on-entry Query IR (III.0)
 * @param {object} opts
 * @param {object} opts.client SupabaseRest-like: {selectAll, count, selectPage?}
 * @param {string|null} [opts.release_id] as-of release; default = live head
 * @param {string[]|null} [opts.deal_ids] optional pre-restriction of scope
 * @param {object|function|null} [opts.recall_ledger] eval-ledger source for
 *   the low-recall banner (III.0: data-driven, never hardcoded)
 * @param {number} [opts.coverage_cap] capped coverage count (default 500)
 * @param {string[]} [opts.text_signature] coverage signature for literal
 *   (non-concept) queries; used for COUNTING only, never matching
 * @param {(text: string) => string} [opts.span_hash] span-hash function shared
 *   with the publisher
 * @param {boolean} [opts.actions_span_indexed] whether a GIN index exists over
 *   actions.verbatim_span (TEXT_SEARCH honesty flag)
 * @param {number} [opts.candidate_ceiling] override the as-of candidate
 *   runaway ceiling; exceeding it is disclosed as `candidates_truncated`
 * @returns {Promise<object>} the result envelope
 */
async function execute(ir, opts = {}) {
  const client = assertClient(opts.client);

  const result = validate(ir);
  if (!result.ok) throw new QueryValidationError(result.errors);

  const executor = EXECUTORS[ir.kind];
  /* istanbul ignore next — validate() already closed the kind enum */
  if (!executor) throw new QueryValidationError([{ path: '/kind', message: `no executor for kind ${ir.kind}` }]);

  const release = await resolveRelease(client, opts.release_id || null);

  const options = {
    recallLedger: opts.recall_ledger || null,
    coverageCap: opts.coverage_cap,
    textSignature: opts.text_signature || [],
    spanHash: opts.span_hash || null,
    statFamily: opts.stat_family || null,
    actionsSpanIndexed: Boolean(opts.actions_span_indexed),
    // The drill runs through THIS entry point, so it is validator-gated and
    // release-pinned exactly like a top-level query (II.8).
    executeDrill: (drillIr, drillOpts) =>
      execute(drillIr, { ...opts, release_id: drillOpts.release_id, client }),
  };

  const ctx = {
    client,
    release,
    options,
    dealIds: opts.deal_ids || null,
    // Test/ops override for the as-of runaway ceiling (see select.js). Unset in
    // production, where the default ceiling applies.
    candidateCeiling: opts.candidate_ceiling || null,
    execute: (nestedIr, nestedOpts) => execute(nestedIr, { ...opts, ...nestedOpts, client }),
  };

  const payload = await executor(ir, ctx);
  payload.exec_version = EXEC_VERSION;
  return payload;
}

module.exports = {
  EXEC_VERSION,
  QueryValidationError,
  EXECUTORS,
  execute,
  // re-exports for consumers and the invariant suite
  ...require('./typed'),
  intervals: require('./intervals'),
  rest: require('./rest'),
  asof: require('./asof'),
  concepts: require('./concepts'),
  coverage: require('./coverage'),
  select: require('./select'),
  banner: require('./banner'),
};
