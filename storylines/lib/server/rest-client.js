// WP-V5-017 (step 15) — minimal read-only PostgREST client satisfying the
// lib/query-exec client contract: selectAll(table, query), count(table,
// query), selectPage(table, query, {from, to}) (see lib/query-exec/client.js
// assertClient). GET-only by design: the app shell reads, it never writes —
// writes belong to the pipeline (lib/mapping/apply-rest.js's SupabaseRest),
// which this module deliberately does not import or depend on.
//
// The service key is held here, server-side only, and is never sent to the
// browser (ANON key in the browser is explicitly out of scope for this
// packet — all data access is server-side, per WP-V5-017).

'use strict';

const PAGE = 1000;

class ReadOnlySupabaseRest {
  /** @param {string} url e.g. https://xyz.supabase.co  @param {string} serviceKey */
  constructor(url, serviceKey) {
    if (!url || !serviceKey) throw new Error('ReadOnlySupabaseRest requires explicit url + service key');
    this.base = `${url.replace(/\/$/, '')}/rest/v1`;
    this._key = serviceKey;
  }

  _headers(extra = {}) {
    return {
      apikey: this._key,
      Authorization: `Bearer ${this._key}`,
      ...extra,
    };
  }

  /** @param {{headers?: Record<string,string>}} [opts] */
  async _get(pathq, opts = {}) {
    const headers = opts.headers;
    const res = await fetch(`${this.base}/${pathq}`, { method: 'GET', headers: this._headers(headers) });
    const text = await res.text();
    if (!res.ok) {
      const err = /** @type {Error & {status?: number}} */ (new Error(`GET ${pathq} -> HTTP ${res.status}: ${text.slice(0, 500)}`));
      err.status = res.status;
      throw err;
    }
    return { contentRange: res.headers.get('content-range'), json: text ? JSON.parse(text) : null };
  }

  /** Paginated select of every matching row. */
  async selectAll(table, query) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { json } = await this._get(`${table}?${query}`, { headers: { Range: `${from}-${from + PAGE - 1}` } });
      rows.push(...json);
      if (json.length < PAGE) break;
    }
    return rows;
  }

  /** Exact count, no rows fetched. */
  async count(table, query) {
    const sep = query ? '&' : '';
    const { contentRange } = await this._get(`${table}?select=id${sep}${query || ''}`, {
      headers: { Prefer: 'count=exact', Range: '0-0' },
    });
    if (!contentRange) return 0;
    const m = /\/(\d+|\*)$/.exec(contentRange);
    return m && m[1] !== '*' ? Number(m[1]) : 0;
  }

  /** One round trip: a capped page + exact total via Content-Range. */
  async selectPage(table, query, { from = 0, to = 499 } = {}) {
    const { json, contentRange } = await this._get(`${table}?${query || ''}`, {
      headers: { Prefer: 'count=exact', Range: `${from}-${to}` },
    });
    let total = json.length;
    if (contentRange) {
      const m = /\/(\d+|\*)$/.exec(contentRange);
      if (m && m[1] !== '*') total = Number(m[1]);
    }
    return { rows: json, total };
  }
}

module.exports = { ReadOnlySupabaseRest };
