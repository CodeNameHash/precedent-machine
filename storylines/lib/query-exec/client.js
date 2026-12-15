// WP-V5-015 (step 13) — the injected data-access contract.
//
// Executors take a client object (the same interface as SupabaseRest in
// lib/mapping/apply-rest.js) via DEPENDENCY INJECTION. Nothing under lib/
// reads process.env — the session environment carries stale credentials for a
// different project, and a serving library has no business minting them.
//
// Required (SupabaseRest already provides both):
//   selectAll(table, query) -> Promise<rows>
//   count(table, query)     -> Promise<number>        (exact, no rows fetched)
// Optional (one round trip instead of two when present):
//   selectPage(table, query, {from, to}) -> Promise<{rows, total}>

'use strict';

class ClientContractError extends Error {}

function assertClient(client) {
  if (!client || typeof client.selectAll !== 'function' || typeof client.count !== 'function') {
    throw new ClientContractError(
      'query-exec: client must expose selectAll(table, query) and count(table, query) (SupabaseRest interface)'
    );
  }
  return client;
}

/**
 * Capped page + exact total. One REST round trip when the client implements
 * `selectPage`; two otherwise (count, then a limited select).
 * @returns {Promise<{rows: Array, total: number, capped: boolean}>}
 */
async function selectPage(client, table, query, { cap = 500 } = {}) {
  if (typeof client.selectPage === 'function') {
    const { rows, total } = await client.selectPage(table, query, { from: 0, to: cap - 1 });
    return { rows, total, capped: total > cap };
  }
  const total = await client.count(table, query);
  const rows = total === 0 ? [] : await client.selectAll(table, `${query}&limit=${cap}`);
  return { rows, total, capped: total > cap };
}

module.exports = { ClientContractError, assertClient, selectPage };
