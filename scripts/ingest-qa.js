#!/usr/bin/env node
/* ─────────────────────────────────────────────────────────────────────────
   scripts/ingest-qa.js — post-ingest QA gate.
   ───────────────────────────────────────────────────────────────────────────
   Run after ingesting a deal (scripts/ingest-local.js /
   pages/api/ingest/from-url.js) to catch a bad extraction before it pollutes
   the precedent corpus: too few reps/defs/conditions extracted, quote
   hallucinations, unlocated coverage gaps, duplicate provisions, or a low
   canonical-code hit rate all point at a parser/classifier regression on
   that particular filing.

   Per deal, prints a compact scorecard of counts + coverage + trust-layer
   signals, evaluates them against fixed (overridable) gates, and exits 1 if
   ANY deal fails ANY gate — so it composes as a CI/manual check without
   crashing on data that simply doesn't clear the bar yet.

   Usage:
     node scripts/ingest-qa.js --deal Anadarko
     node scripts/ingest-qa.js --all
     node scripts/ingest-qa.js --all --min-coverage 80 --min-def 30

   Gates (defaults; the five --min-* flags override their threshold):
     REP-T count        >= 15   (--min-rep-t)
     REP-B count        >= 5    (--min-rep-b)
     DEF count          >= 40   (--min-def)
     COND count (M+B+S) >= 8    (--min-cond)
     coverage %          >= 95   (--min-coverage)
     unverified quotes  == 0
     duplicate clauses  == 0
     canonical rate     >= 0.70

   IOC, NOSOL, TERMR and TERMF are counted and printed for visibility but are
   not gated — the corpus doesn't yet have a settled expectation for them the
   way it does for reps/defs/conditions/coverage/trust.

   TWO MORE GATE GROUPS run and can each independently fail the overall
   PASS/FAIL, beyond the counts/coverage/trust checks above (see
   evaluateDealMetadataGates in lib/ingest-qa-gates.js, which holds every
   pure gate rule, and evaluateClaimsGates here):
     - deal metadata: buyer_display, value, consideration_type, buyer_profile,
       signing_date must all be populated on the deal row (staging deals are
       exempt — printed but not counted). advisors_found / law_firms_found
       are informational only.
     - claims (additive, SPEC-MECHANICAL-HARDENING-2026-07-23 part B):
       --min-claims-when-coded (default 1) — a deal with ANY coded-taxonomy
       feature must have at least this many `claims` rows, which in practice
       means "provision_cards materialization ran for this deal" (see
       scripts/curation/mint-cards.js / scripts/demo-dryrun.js's KNOWN
       PIPELINE GAP note — production ingest does not mint cards on its own,
       so this check is what actually catches a freshly-ingested deal that
       nobody materialized yet); --min-coded-card-coverage (default 0.95) —
       of coded provisions that DO have a matched card, what fraction have a
       claim. Both skip (never fail) if the claims/provision_cards tables
       are themselves unreachable (pre-claims-schema database).

   Read-only against `deals`/`provisions`. Creds from env / .env.local, same
   pattern as scripts/taxonomy-report.js.
   ───────────────────────────────────────────────────────────────────────── */

const fs = require('fs');
const path = require('path');
const { verifyDealQuotes, computeCoverage } = require('../lib/verification');
const {
  computeCanonicalRate,
  computeCounts,
  computeDuplicateCount,
  evaluateDealMetadataGates,
  evaluateGates,
} = require('../lib/ingest-qa-gates');
const { persistReport, resolveReportDbFlag } = require('../lib/reports/persist-report');
// Additive claims gate (SPEC-MECHANICAL-HARDENING-2026-07-23 part B): reuse
// the SAME card<->provision match ladder rematerialize-claims.js uses, so
// "coded card coverage" here means exactly what the 98.97%-match corpus
// report (reports/TASK3-CORPUS-REPORT-2026-07-13.md) measured, rather than a
// freshly invented heuristic.
const { buildDealPlan, provisionHasCodedFeatures } = require('./reprocess/rematerialize-claims');

const PAGE_SIZE = 1000;

function findDotEnvLocal(start = path.join(__dirname, '..')) {
  let dir = start;
  for (;;) {
    const candidate = path.join(dir, '.env.local');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function loadDotEnvLocal(envPath = findDotEnvLocal()) {
  if (!envPath || !fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf-8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}

/* ── pure computation helpers (exported for tests — no DB) ─────────────── */

// Collapse a per-party type to its family base: COND-M → COND, TERMR-B →
// TERMR, IOC-T → IOC. A bare type (no hyphen) is its own base.
function printDealMetadataScorecard(metaEval, { staging } = {}) {
  console.log('  ── deal metadata (buyer/value/type/profile/signing_date) ──');
  for (const c of metaEval.checks) {
    const status = c.gated ? (c.pass ? 'PASS' : 'FAIL') : (c.pass ? 'info: yes' : 'info: no');
    console.log(`  ${c.label.padEnd(20)} ${String(c.value).slice(0, 40).padStart(20)}   ${status}`);
  }
  if (staging) {
    console.log('  (staging deal — metadata gates printed but not counted toward overall PASS/FAIL)');
  } else {
    console.log(`  METADATA GATE RESULT: ${metaEval.ok ? 'PASS' : 'FAIL'}`);
  }
}

/* ── formatting ──────────────────────────────────────────────────────────── */

function fmtNum(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function printScorecard(label, metrics, evalResult) {
  console.log(`\n═══ ${label} ═══`);
  console.log(`  total provisions: ${metrics.counts.total}`);
  for (const c of evalResult.checks) {
    const status = c.pass ? 'PASS' : 'FAIL';
    console.log(`  ${c.label.padEnd(20)} ${String(fmtNum(c.value)).padStart(8)}  ${c.op}${fmtNum(c.threshold)}   ${status}`);
  }
  console.log('  ── informational (not gated) ──');
  console.log(`  raw coverage %       ${String(fmtNum(metrics.rawCoveragePct)).padStart(8)}   (vs total document incl. cover/TOC/signatures/exhibits)`);
  console.log(`  excluded chars       ${String(fmtNum(metrics.excludedChars)).padStart(8)}   (${(metrics.excludedRegions || []).map((r) => r.label).join(', ') || 'none'})`);
  console.log(`  IOC (T/B)            ${String(metrics.counts.ioc).padStart(8)}`);
  console.log(`  NOSOL                 ${String(metrics.counts.nosol).padStart(8)}`);
  console.log(`  TERMR (all)          ${String(metrics.counts.termr).padStart(8)}`);
  console.log(`  TERMF                 ${String(metrics.counts.termf).padStart(8)}`);
  const failed = evalResult.checks.filter((c) => !c.pass).length;
  console.log(`  GATE RESULT: ${evalResult.ok ? 'PASS' : `FAIL (${failed}/${evalResult.checks.length} gates failed)`}`);
}

/* ── CLI / DB plumbing ───────────────────────────────────────────────────── */

function parseArgs(argv) {
  const args = { deal: null, all: false, gates: {}, json: null, reportDb: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--deal') args.deal = argv[++i];
    else if (a === '--all') args.all = true;
    else if (a === '--min-rep-t') args.gates.repT = Number(argv[++i]);
    else if (a === '--min-rep-b') args.gates.repB = Number(argv[++i]);
    else if (a === '--min-def') args.gates.def = Number(argv[++i]);
    else if (a === '--min-cond') args.gates.cond = Number(argv[++i]);
    else if (a === '--min-coverage') args.gates.coverage = Number(argv[++i]);
    else if (a === '--min-claims-when-coded') args.gates.minClaimsWhenCoded = Number(argv[++i]);
    else if (a === '--min-coded-card-coverage') args.gates.codedCardCoverage = Number(argv[++i]);
    else if (a === '--json') args.json = argv[++i];
    else if (a === '--report-db') args.reportDb = true;
    else if (a === '--no-report-db') args.reportDb = false;
    else { console.error(`Unknown arg: ${a}`); process.exit(1); }
  }
  if (!args.deal && !args.all) {
    console.error('Provide --deal <substring> or --all');
    process.exit(1);
  }
  return args;
}

// Paginate provisions for one deal in PAGE_SIZE-row pages via .range().
async function fetchAllProvisions(sb, dealId) {
  const out = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await sb
      .from('provisions')
      .select('id, type, category, full_text, ai_metadata')
      .eq('deal_id', dealId)
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Provisions fetch failed: ${error.message}`);
    out.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return out;
}

/* ── additive claims gate (SPEC-MECHANICAL-HARDENING-2026-07-23 part B) ──── */

// Same "table not present yet" degrade test as lib/queries/review-deal.js's
// isMissingTable/isMissingClaims (not exported there — replicated here, same
// regex, so ingest-qa keeps working unmodified against databases that
// predate the claims/provision_cards schemas).
function isMissingTableError(error, tableName) {
  const message = error && (error.message || String(error));
  return new RegExp(`${tableName}|schema cache|does not exist|Could not find`, 'i').test(message || '');
}

// Paginate claims for one deal, same pattern as fetchAllProvisions. Returns
// null (distinct from an empty array) when the `claims` table itself is
// unreachable, so callers can tell "skip this gate" from "genuinely zero
// claims".
async function fetchAllClaims(sb, dealId) {
  const out = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await sb
      .from('claims')
      .select('id, excerpt_id')
      .eq('deal_id', dealId)
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (isMissingTableError(error, 'claims')) return null;
      throw new Error(`Claims fetch failed: ${error.message}`);
    }
    out.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return out;
}

// Paginate provision_cards for one deal, same pattern as fetchAllProvisions.
// Selects exactly the fields buildDealPlan (scripts/reprocess/
// rematerialize-claims.js) needs to pair cards to provisions deterministically.
// Returns null (same convention as fetchAllClaims) if provision_cards itself
// is unreachable.
async function fetchAllCards(sb, dealId) {
  const out = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await sb
      .from('provision_cards')
      .select('id, excerpt_id, provision_instance_id, region_id, provision_type, short_title, region_full_text')
      .eq('deal_id', dealId)
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (isMissingTableError(error, 'provision_cards')) return null;
      throw new Error(`Provision cards fetch failed: ${error.message}`);
    }
    out.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return out;
}

// Pure: pairs cards to provisions via the existing match ladder (buildDealPlan)
// and computes the coverage numbers the gate below grades. `codedCardCoverage`
// is vacuously 1 (nothing to grade, same convention as computeCanonicalRate)
// when no matched card belongs to a coded-feature provision.
function computeClaimsMetrics(dealId, provisions, cards, claims) {
  const { matches } = buildDealPlan(dealId, cards || [], provisions || []);
  const codedMatches = matches.filter((m) => provisionHasCodedFeatures(m.provision));
  const claimedExcerptIds = new Set((claims || []).map((c) => c.excerpt_id));
  const codedCardsWithClaim = codedMatches.filter((m) => claimedExcerptIds.has(m.card.excerpt_id)).length;
  return {
    claimsCount: (claims || []).length,
    codedCardsTotal: codedMatches.length,
    codedCardsWithClaim,
    codedCardCoverage: codedMatches.length > 0 ? codedCardsWithClaim / codedMatches.length : 1,
    anyCodedFeatures: (provisions || []).some(provisionHasCodedFeatures),
  };
}

const DEFAULT_CLAIMS_GATES = {
  minClaimsWhenCoded: 1,
  codedCardCoverage: 0.95,
};

// Two checks, kept in their own group (same pattern as
// evaluateDealMetadataGates, separate from evaluateGates()'s >=/== shape):
//   - "claims present (coded features exist)": a deal with ANY coded-taxonomy
//     feature but fewer than minClaimsWhenCoded claims rows means
//     materialization never ran (or failed silently) for that deal.
//   - "coded card coverage": calibrated to the corpus evidence in
//     reports/TASK3-CORPUS-REPORT-2026-07-13.md (98.97% cards matched); 0.95
//     leaves headroom below that observed rate without inventing a stricter
//     number.
// Both overridable via the same gate-override mechanism as the existing
// gates (--min-claims-when-coded / --min-coded-card-coverage).
function evaluateClaimsGates(claimsMetrics, gateOverrides) {
  const g = { ...DEFAULT_CLAIMS_GATES, ...(gateOverrides || {}) };
  const claimsPresentPass = !claimsMetrics.anyCodedFeatures || claimsMetrics.claimsCount >= g.minClaimsWhenCoded;
  const coveragePass = claimsMetrics.codedCardCoverage >= g.codedCardCoverage;
  const checks = [
    {
      label: 'claims present (coded features exist)',
      value: claimsMetrics.claimsCount,
      threshold: g.minClaimsWhenCoded,
      pass: claimsPresentPass,
    },
    {
      label: 'coded card coverage',
      value: claimsMetrics.codedCardCoverage,
      threshold: g.codedCardCoverage,
      pass: coveragePass,
    },
  ];
  return { checks, ok: checks.every((c) => c.pass) };
}

function printClaimsScorecard(claimsMetrics, evalResult) {
  console.log('  ── claims gate (coded-feature coverage) ──');
  console.log(`  claims rows: ${claimsMetrics.claimsCount}   coded cards: ${claimsMetrics.codedCardsTotal} (with claim: ${claimsMetrics.codedCardsWithClaim})`);
  for (const c of evalResult.checks) {
    console.log(`  ${c.label.padEnd(34)} ${String(fmtNum(c.value)).padStart(8)}   ${c.pass ? 'PASS' : 'FAIL'}`);
  }
  console.log(`  CLAIMS GATE RESULT: ${evalResult.ok ? 'PASS' : 'FAIL'}`);
}

// Structured (JSON-emittable) per-deal result, built from the same metrics/
// evalResult/metaEval qaOneDeal already computes — pure, DB-free, and
// separate from the console printers so the console output they drive stays
// byte-identical. Shape per docs/archive/handoffs/M4-M5-RECONCILED-PLAN-2026-07-18.md
// §7 item 2: {dealId, counts, rawCoveragePct, excludedRegions, checks[], pass}.
// `checks[]` merges the gate checks and the deal-metadata checks, tagged by
// `group`, so the admin UI can render both in one per-deal gate table.
// `claimsEval` (added, SPEC-MECHANICAL-HARDENING-2026-07-23 part B) is
// optional and defaults to absent so every pre-existing caller/test that
// passes only { staging } is completely unaffected: no claims checks are
// merged in and `pass` is unchanged from before this option existed.
function buildDealResult(deal, metrics, evalResult, metaEval, { staging, claimsEval } = {}) {
  const pass = evalResult.ok && (staging || metaEval.ok) && (!claimsEval || claimsEval.ok);
  return {
    dealId: deal.id,
    label: `${deal.acquirer || '?'} / ${deal.target || '?'}`,
    staging: !!staging,
    counts: metrics.counts,
    coveragePct: metrics.coveragePct,
    rawCoveragePct: metrics.rawCoveragePct,
    excludedRegions: metrics.excludedRegions,
    checks: [
      ...evalResult.checks.map((c) => ({ ...c, group: 'gate' })),
      ...metaEval.checks.map((c) => ({ ...c, group: 'metadata' })),
      ...(claimsEval ? claimsEval.checks.map((c) => ({ ...c, group: 'claims' })) : []),
    ],
    pass,
  };
}

async function qaOneDeal(sb, deal, gateOverrides) {
  const provisions = await fetchAllProvisions(sb, deal.id);
  const meta = deal.metadata && typeof deal.metadata === 'object' ? deal.metadata : {};
  const src = meta.full_text || '';

  const counts = computeCounts(provisions);
  const coverage = computeCoverage(provisions, src);
  const verification = verifyDealQuotes(provisions, src);
  const duplicates = computeDuplicateCount(provisions);
  const canonicalRate = computeCanonicalRate(provisions);

  const metrics = {
    counts,
    coveragePct: coverage.pct,
    rawCoveragePct: coverage.rawPct,
    excludedChars: coverage.excludedChars,
    excludedRegions: coverage.excludedRegions,
    unverified: verification.unverified,
    duplicates,
    canonicalRate,
  };
  const evalResult = evaluateGates(metrics, gateOverrides);
  const label = `${deal.acquirer || '?'} / ${deal.target || '?'}`;
  printScorecard(label, metrics, evalResult);

  const staging = meta.ingest_status === 'staging';
  const metaEval = evaluateDealMetadataGates(deal);
  printDealMetadataScorecard(metaEval, { staging });

  // Additive claims gate (SPEC-MECHANICAL-HARDENING-2026-07-23 part B).
  // Degrades to "skipped" (never fails the run) when claims/provision_cards
  // is unreachable — same convention as lib/queries/review-deal.js's
  // fetchDealClaims — so ingest-qa keeps working against databases
  // predating the claims schema.
  const [claims, cards] = await Promise.all([fetchAllClaims(sb, deal.id), fetchAllCards(sb, deal.id)]);
  let claimsEval = null;
  if (claims === null || cards === null) {
    console.log('  ── claims gate ──');
    console.log('  claims gate skipped (claims/provision_cards table unreachable — pre-claims-schema database).');
  } else {
    const claimsMetrics = computeClaimsMetrics(deal.id, provisions, cards, claims);
    claimsEval = evaluateClaimsGates(claimsMetrics, gateOverrides);
    printClaimsScorecard(claimsMetrics, claimsEval);
  }

  const result = buildDealResult(deal, metrics, evalResult, metaEval, { staging, claimsEval });
  return { ok: result.pass, result };
}

async function main() {
  loadDotEnvLocal();
  const args = parseArgs(process.argv);

  const { createClient } = require('@supabase/supabase-js');
  const dbUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dbUrl || !key) { console.error('Supabase creds required (env / .env.local).'); process.exit(1); }
  const sb = createClient(dbUrl, key);

  const { data: deals, error } = await sb.from('deals').select('id, acquirer, target, value_usd, announce_date, metadata');
  if (error) { console.error(`Deal fetch failed: ${error.message}`); process.exit(1); }

  const targets = (deals || []).filter((d) => {
    if (!args.deal) return true;
    return `${d.acquirer || ''} ${d.target || ''}`.toLowerCase().includes(args.deal.toLowerCase());
  });

  if (targets.length === 0) {
    console.log(args.deal ? `No deal matches "${args.deal}".` : 'No deals in the corpus.');
    return;
  }

  let allOk = true;
  const dealResults = [];
  for (const deal of targets) {
    try {
      const { ok, result } = await qaOneDeal(sb, deal, args.gates);
      if (!ok) allOk = false;
      dealResults.push(result);
    } catch (err) {
      console.log(`\n═══ ${deal.acquirer || '?'} / ${deal.target || '?'} ═══`);
      console.log(`  ERROR: ${err.message}`);
      allOk = false;
      dealResults.push({ dealId: deal.id, label: `${deal.acquirer || '?'} / ${deal.target || '?'}`, error: err.message, pass: false });
    }
  }

  console.log(`\n${targets.length} deal${targets.length === 1 ? '' : 's'} checked. Overall: ${allOk ? 'PASS' : 'FAIL'}`);
  if (!allOk) process.exitCode = 1;

  // Structured JSON emitter (docs/archive/handoffs/M4-M5-RECONCILED-PLAN-2026-07-18.md
  // §7 item 2) — output plumbing only, built AFTER every console print above
  // so nothing here can perturb the PASS-path console byte-identity.
  const structured = { generatedAt: new Date().toISOString(), deals: dealResults, pass: allOk };

  if (args.json) {
    fs.mkdirSync(path.dirname(args.json), { recursive: true });
    fs.writeFileSync(args.json, JSON.stringify(structured, null, 2));
  }

  if (resolveReportDbFlag(args)) {
    const summary = {
      dealCount: dealResults.length,
      passCount: dealResults.filter((d) => d.pass).length,
      failCount: dealResults.filter((d) => !d.pass).length,
      pass: allOk,
    };
    await persistReport(sb, { kind: 'ingest-qa', generatedAt: structured.generatedAt, summary, payload: structured });
  }
}

// The gate rules themselves are exported by lib/ingest-qa-gates.js.
module.exports = {
  printDealMetadataScorecard,
  fetchAllProvisions,
  findDotEnvLocal,
  loadDotEnvLocal,
  printScorecard,
  buildDealResult,
  qaOneDeal,
  parseArgs,
  // Additive claims gate (SPEC-MECHANICAL-HARDENING-2026-07-23 part B).
  isMissingTableError,
  fetchAllClaims,
  fetchAllCards,
  computeClaimsMetrics,
  evaluateClaimsGates,
  printClaimsScorecard,
  DEFAULT_CLAIMS_GATES,
};

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
