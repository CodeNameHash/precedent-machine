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
const QUERY_NL_PATH = path.join(require('../root').storylinesRoot(), 'lib', 'query-nl');
/* eslint-disable-next-line no-undef */
const nodeRequire = typeof __non_webpack_require__ === 'function' ? __non_webpack_require__ : require;
const { compile } = nodeRequire(QUERY_NL_PATH);

/* ------------------------- the presentation layer -------------------------
 * Ben, 2026-07-26: the phrasebook must show "NO raw registry keys/underscores
 * anywhere user-facing", the compilation disclosure must collapse to "one
 * unobtrusive 'Interpreted as: …' line in plain language", and typed refusals
 * and suggestions must be in plain language too.
 *
 * Every label is resolved HERE, server-side, and shipped as finished strings.
 * lib/storylines/registry-labels.js reads the three seed registries (~150 KB
 * of JSON); building the labels on the server keeps all of that out of the
 * browser bundle, and it means the components have nothing left to decide.
 * ------------------------------------------------------------------------ */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "2025-10-17" -> "17 Oct 2025". Done here rather than in the card so the
 * browser bundle carries no date library for three words a page, and so the
 * rendering is deterministic regardless of the reader's timezone (a date-only
 * string parsed locally can shift a day; PM pins the same thing to UTC).
 */
function citationDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return iso || null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

function buildPresentation({ compileResult, execResult, dealLabels, filingLabels, filingMeta, dealCount }) {
  const labels = require('../storylines/registry-labels');

  const rows = (execResult && execResult.rows) || [];
  const cards = rows.map((row) => {
    const cite = row.citation || {};
    const date = row.date && (row.date.lo || row.date.hi) ? row.date.lo || row.date.hi : null;
    const meta = (filingMeta && filingMeta.get(cite.filing_version_id)) || null;
    return {
      id: row.id,
      quote: cite.verbatim_span || null,
      deal: dealLabels.get(row.deal_id) || null,
      filing: meta ? { form: meta.form, filed: citationDate(meta.filed) } : null,
      filingLabel: filingLabels.get(cite.filing_version_id) || null,
      date: citationDate(date),
      // The action type is a registry key on the wire; a reader sees its label.
      typeLabel: row.record && row.record.action_type ? labels.actionTypeLabel(row.record.action_type) : null,
      chips: labels.recordChips(row.record),
      clusterId: row.cluster ? row.cluster.phrase_cluster_id : null,
      clustered: Boolean(row.cluster && row.cluster.clustered),
      // Quality/guard detail is real and stays reachable, but only inside the
      // quiet disclosure — never as a bare "0.976 quality_score" on the card.
      quality: row.cluster && typeof row.cluster.quality_score === 'number' ? row.cluster.quality_score : null,
      guardFailed: cite.guard_passed === false,
      guardReason: cite.guard_passed === false ? labels.humanizeKey(cite.unverified_reason) : null,
      staleSpan: Boolean(row.stale_span),
    };
  });

  let reading = null;
  if (compileResult && compileResult.ok && compileResult.compilation) {
    const c = compileResult.compilation;
    const concept = c.matched && c.matched.concepts && c.matched.concepts[0];
    const conceptKey = concept ? concept.key : null;
    reading = {
      sentence: conceptKey
        ? labels.conceptReading(conceptKey)
        : (c.matched && c.matched.action_types && c.matched.action_types.length
            ? `entries recorded as ${c.matched.action_types.map((t) => labels.actionTypeLabel(t).toLowerCase()).join(' or ')}`
            : null),
      title: conceptKey ? labels.conceptLabel(conceptKey) : null,
      definition: conceptKey ? labels.conceptDefinition(conceptKey) : null,
      matchedTerms: conceptKey ? labels.conceptSignature(conceptKey) : [],
      // "showing results for 'exclusivity'" — corrections are never silent.
      corrections: (c.normalizations || [])
        .filter((n) => n && n.kind === 'spelling' && n.from && n.to)
        .map((n) => ({ from: n.from, to: n.to })),
      unaccounted: (c.unmatched_fragments || []).map((f) => ({
        fragment: f.fragment,
        reason: labels.fragmentSentence(f.reason),
      })),
      alsoLookedFor: [
        ...(c.matched && c.matched.action_types ? c.matched.action_types.map((t) => labels.actionTypeLabel(t)) : []),
        ...(c.matched && c.matched.attributes
          ? c.matched.attributes.map((a) => `${labels.dimensionLabel(a.dimension)}: ${labels.attrValueLabel(a.dimension, a.value)}`)
          : []),
      ],
      confidence: c.confidence,
      // 'lexicon' / 'concept_hit' are internal path names; a reader gets the
      // one thing they mean — whether this was a known pattern or a fallback.
      matchedAKnownPattern: Boolean(conceptKey),
    };
  }

  let failure = null;
  if (compileResult && !compileResult.ok && compileResult.failure) {
    const f = compileResult.failure;
    failure = {
      sentence: labels.failureSentence(f.reason),
      // Shown as the questions they are, not as scored concept keys
      // ("exclusivity_declined (score 0.71)"). `question` is the text that
      // will actually be re-run; validateSuggestions() below drops any that
      // would land the reader on a second refusal.
      suggestions: (f.nearest_concepts || []).map((nc) => {
        const label = labels.conceptLabel(nc.key);
        return {
          question: nc.suggested_question || `How do people phrase ${String(label).toLowerCase()}?`,
          fallbackQuestion: label,
          label,
          reading: labels.conceptReading(nc.key),
        };
      }),
      nearestTypes: (f.nearest_action_types || []).map((t) => labels.actionTypeLabel(t.key || t)),
      textSearchOffered: Boolean(f.text_search_offer),
    };
  }

  // Ben's own wording for the recall caveat, as one plain sentence: the old
  // banner read "coverage: low — extraction recall for exclusivity,
  // exclusivity_declined, exclusivity_requested, proposal_response_given not
  // yet certified".
  const coverage = (execResult && execResult.coverage) || null;
  const uncertified =
    execResult && execResult.banner && Array.isArray(execResult.banner.uncertified)
      ? execResult.banner.uncertified.map((k) => labels.actionTypeLabel(k) || labels.conceptLabel(k))
      : [];

  return { cards, reading, failure, dealCount, coverage, uncertified };
}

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
  // Same two fields, unjoined, so the citation line can render "Deal · Filing ·
  // Date" without re-parsing the export string (which must stay stable).
  const filingMeta = new Map();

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
      if (f) filingMeta.set(fv.id, { form: f.form_type, filed: f.filing_date });
    }
  }

  return { dealLabels, filingLabels, filingMeta, roundTrips };
}

/**
 * A suggested rewrite that does not itself compile is worse than no
 * suggestion: it hands the reader a second refusal. Each candidate is
 * compiled (in-process, registry cached at module load — no I/O, microseconds)
 * and kept only if it lands on a real reading. Three of the 21 seeded concepts
 * do not currently match on their own label, so this genuinely fires.
 */
async function validateSuggestions(presentation) {
  if (!presentation || !presentation.failure || !presentation.failure.suggestions.length) return presentation;
  const kept = [];
  for (const s of presentation.failure.suggestions) {
    /* eslint-disable no-await-in-loop */
    let usable = null;
    for (const candidate of [s.question, s.fallbackQuestion]) {
      if (!candidate) continue;
      try {
        const r = await compile(candidate, { emit: 'inline' });
        if (r.ok) {
          usable = candidate;
          break;
        }
      } catch (_) {
        /* a candidate that throws is simply not offered */
      }
    }
    /* eslint-enable no-await-in-loop */
    if (usable) kept.push({ question: usable, label: s.label, reading: s.reading });
  }
  presentation.failure.suggestions = kept;
  return presentation;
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
      return {
        compileResult,
        execResult: null,
        release,
        roundTrips,
        presentation: await validateSuggestions(buildPresentation({
          compileResult,
          execResult: null,
          dealLabels: new Map(),
          filingLabels: new Map(),
          filingMeta: new Map(),
          dealCount: null,
        })),
      };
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

  // The corpus size for the banner's plain-English recall sentence.
  // NOT client.count(): that helper hardcodes `select=id`, and deals_local's
  // key column is `deal_id`, so it 400s and the count silently came back null.
  // The table is 12 rows for the life of this corpus — selecting the key
  // column is one small request.
  let dealCount = null;
  try {
    const rows = await client.selectAll('deals_local', 'select=deal_id');
    dealCount = rows.length;
    roundTrips += 1;
  } catch (_) {
    dealCount = null;
  }

  return {
    compileResult,
    execResult,
    release,
    dealLabels: Object.fromEntries(enrichment.dealLabels),
    filingLabels: Object.fromEntries(enrichment.filingLabels),
    exportText,
    roundTrips,
    wallMs,
    dealCount,
    presentation: buildPresentation({
      compileResult,
      execResult,
      dealLabels: enrichment.dealLabels,
      filingLabels: enrichment.filingLabels,
      filingMeta: enrichment.filingMeta,
      dealCount,
    }),
  };
}

module.exports = { inList, enrichCitations, loadPhrasebookResult, buildPresentation, validateSuggestions, citationDate };
