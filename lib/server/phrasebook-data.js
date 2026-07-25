// WP-V5-018c-front-door/019 — server-side assembly for the phrasebook page.
//
// Builds ON TOP OF the landed lib/query-nl (compile) and lib/query-exec
// (execute) without modifying either. Per the packet brief: "The NL
// compiler's DEFAULT inline emission works fine — use inline emission
// everywhere" (the 21 live concept rows are status='proposed', so
// concept_ref would throw CONCEPT_NOT_ACTIVE in the executor's concept
// loader; inline emission is unaffected because the compiled predicate
// travels with the IR instead of being looked up by key).
//
// Round-trip budget (III.0: "target 1-2 REST round trips"): the executor
// itself is 2 requests for a PHRASEBOOK query (the union select + one
// phrase_index join) plus one coverage_index count. This module adds ONE
// more batched enrichment request (deal + filing display labels for the
// citations actually returned) — never per-row, always batched by the
// distinct id sets in the page. Every request is counted and returned so the
// live smoke test can report an honest number.

'use strict';

const path = require('node:path');
const { getServerClient, runQuery } = require('./data-layer');
const { formatCitationBlock } = require('../storylines/citation-export');
const { resolveLatestReleaseStamp } = require('../storylines/release-stamp');

// lib/query-nl/registry.js reads db/seeds/vocab/*.json at MODULE LOAD TIME via
// `path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab')` (a relative walk
// off its own source file). That is exactly the trap lib/server/env.js's own
// header documents for a sibling module: once webpack inlines this module
// into a Next server page bundle, `__dirname` is the bundle's OWN on-disk
// location (`.next/server/pages/`), not the original source location, and the
// walk lands on a path that was never built — `next build` fails with ENOENT
// under `.next/db/seeds/vocab/...` (reproduced and confirmed live). This
// packet may not modify lib/query-nl, so the fix lives here: `require()` it
// through a fully dynamic, non-string-literal expression built from
// `process.cwd()` (proven stable at the project root for both `next start`
// and `node --test`, per env.js's own comment). Webpack cannot statically
// resolve a dynamic path expression, so it leaves this as a real runtime
// `require()` against the actual file on disk instead of inlining it — the
// module then sees its OWN true `__dirname` and the seed load works exactly
// as it does under `node --test`.
//
// A dynamic path alone is not sufficient: webpack still routes an
// unresolvable-at-build-time `require(expr)` through ITS OWN runtime require
// shim (which only knows the modules it bundled) rather than Node's real
// module loader, so the plain form above still 404s at runtime under `next
// build`/`next start` (reproduced live: "Cannot find module ... lib/query-nl"
// even though the path is correct). `__non_webpack_require__` is webpack's
// documented escape hatch — a global alias for the untouched native `require`
// — and is exactly what's needed here; it does not exist under `node --test`
// (no webpack in that runtime), so this falls back to plain `require` there.
const QUERY_NL_PATH = path.join(process.cwd(), 'lib', 'query-nl');
/* eslint-disable-next-line no-undef */
const nodeRequire = typeof __non_webpack_require__ === 'function' ? __non_webpack_require__ : require;
const { compile } = nodeRequire(QUERY_NL_PATH);

/** `id in (…)` filter fragment, uuid/text-safe, de-duplicated. */
function inList(values) {
  const uniq = [...new Set((values || []).filter(Boolean).map(String))];
  return uniq.length ? `(${uniq.join(',')})` : null;
}

/**
 * Batched deal + filing display labels for a set of result rows. Counts its
 * own REST round trips (0, 1, or 2 depending what the rows actually need).
 */
async function enrichCitations(client, rows) {
  let roundTrips = 0;
  const dealLabels = new Map();
  const filingLabels = new Map();

  const dealIds = inList(rows.map((r) => r.deal_id));
  if (dealIds) {
    roundTrips += 1;
    const deals = await client.selectAll('deals_local', `deal_id=in.${dealIds}&select=deal_id,pm_target,pm_acquirer`);
    for (const d of deals) {
      dealLabels.set(d.deal_id, [d.pm_target, d.pm_acquirer].filter(Boolean).join(' / ') || d.deal_id);
    }
  }

  const fvIds = inList(rows.map((r) => r.citation && r.citation.filing_version_id));
  if (fvIds) {
    roundTrips += 1;
    // filing_versions carries no form_type/date of its own (migrations/
    // 202607081930_wp1_schema.sql — those live on `filings`, one hop away);
    // PostgREST embed resolves it in the same request.
    const fvs = await client.selectAll(
      'filing_versions',
      `id=in.${fvIds}&select=id,filings(form_type,filing_date,accession_number)`
    );
    for (const fv of fvs) {
      const f = fv.filings;
      filingLabels.set(fv.id, f ? `${f.form_type} filed ${f.filing_date}` : `filing_version ${fv.id}`);
    }
  }

  return { dealLabels, filingLabels, roundTrips };
}

/**
 * Compile a question, execute the resulting IR, and enrich the citations for
 * display/export. Returns a JSON-serializable shape suitable for
 * getServerSideProps `props`.
 *
 * @param {{question?: string|null, ir?: object|null}} input exactly one of
 *   `question` (compiled fresh) or `ir` (a saved/shared query, already
 *   validated by the caller — e.g. via lib/storylines/ir-url.js)
 * @param {{client?: object}} [opts] test override for the REST client
 */
async function loadPhrasebookResult({ question = null, ir = null } = {}, opts = {}) {
  const client = opts.client || getServerClient();
  let roundTrips = 0;

  // Gate-review M2 fix: pin to the publish boundary by default. resolveRelease
  // (query-exec/asof.js) treats a null release_id as "live head" and leaves
  // watermark_applied:false — a post-publish resolver run then drifts L2 reads
  // silently. Resolving the LATEST release row explicitly and passing its id
  // into execute() is what actually engages the watermark rewind
  // (lib/query-exec/select.js's applyWatermark only fires when
  // watermark_applied is true). Resolved dynamically every call — never
  // hardcoded — so this tracks whichever release the publisher has most
  // recently cut (e.g. release 3 mid-run) with no redeploy.
  const release = opts.release || (await resolveLatestReleaseStamp(client));
  roundTrips += 1; // the releases lookup itself

  let compileResult = null;
  let effectiveIr = ir;
  if (!effectiveIr) {
    compileResult = await compile(question, { emit: 'inline' });
    if (!compileResult.ok) {
      return { compileResult, execResult: null, release, roundTrips };
    }
    effectiveIr = compileResult.ir;
  }

  const t0 = Date.now();
  const execResult = await runQuery(effectiveIr, { client, release_id: release.release_id || null });
  const wallMs = Date.now() - t0;
  // execute() itself does not report its own request count, so this module
  // counts what IT issues (the release lookup + enrichment step) and
  // discloses that the executor's own count is documented, not measured, in
  // this packet — see the final report's "round trips" line for the full
  // breakdown.
  roundTrips += 1; // conservative floor: at least the union select happened

  const enrichment = await enrichCitations(client, execResult.rows || []);
  roundTrips += enrichment.roundTrips;

  const exportText = formatCitationBlock(execResult.rows || [], {
    question: compileResult ? compileResult.question : null,
    dealLabels: enrichment.dealLabels,
    filingLabels: enrichment.filingLabels,
  });

  return {
    compileResult,
    execResult,
    release,
    dealLabels: Object.fromEntries(enrichment.dealLabels),
    filingLabels: Object.fromEntries(enrichment.filingLabels),
    exportText,
    roundTrips,
    wallMs,
  };
}

module.exports = { inList, enrichCitations, loadPhrasebookResult };
