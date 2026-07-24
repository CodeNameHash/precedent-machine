// WP-V5-017 (step 15) — the app shell's server-side data layer.
//
// Wraps lib/query-exec's execute(ir, {client}) with a ReadOnlySupabaseRest
// client built from server-parsed env (lib/server/env.js). This is the ONLY
// place pages under the new shell may reach the database: getServerSideProps
// calls runQuery()/runDealView(); nothing client-side fetches data (no SWR,
// no react-query, no client Supabase client — speed is a feature).
//
// The ANON key in the browser is NOT allowed in this packet (per WP-V5-017
// scope): the service key never leaves the server, and this module throws if
// it is ever evaluated in a browser bundle.

'use strict';

function assertServerSide() {
  if (typeof window !== 'undefined') {
    throw new Error('lib/server/data-layer: server-only module, must not run in a browser bundle');
  }
}

let cachedClient = null;

/**
 * Lazily build (and cache) the server-side REST client. Lazy so importing
 * this module never touches the filesystem/env at module-load time (keeps
 * it safe to import from places that only need the pure helpers below, and
 * keeps a single credential parse per process).
 */
function getServerClient() {
  assertServerSide();
  if (cachedClient) return cachedClient;
  // Required late (not at module top) so env.js's server-side assertion and
  // file read only happen when a client is actually requested.
  const { loadServerEnv } = require('./env');
  const { ReadOnlySupabaseRest } = require('./rest-client');
  const { url, serviceKey } = loadServerEnv();
  cachedClient = new ReadOnlySupabaseRest(url, serviceKey);
  return cachedClient;
}

/** Test/dev escape hatch: force a fresh client next call (e.g. after mocking env). */
function resetServerClient() {
  cachedClient = null;
}

/**
 * Execute a validated Query IR through lib/query-exec, injecting the
 * server-side client. Mirrors execute()'s own signature; callers pass
 * everything execute() accepts except `client`.
 *
 * @param {object} ir Query IR (validated inside lib/query-exec/index.js)
 * @param {object} [opts] passthrough opts (release_id, deal_ids, recall_ledger, ...)
 * @param {object} [opts.client] override client (tests only) — otherwise the
 *   shared server client is used
 * @returns {Promise<object>} the query-exec result envelope
 */
async function runQuery(ir, opts = {}) {
  assertServerSide();
  const { execute } = require('../query-exec');
  const client = opts.client || getServerClient();
  return execute(ir, { ...opts, client });
}

module.exports = { getServerClient, resetServerClient, runQuery };
