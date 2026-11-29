'use strict';

// The post-ingest QA gate rules: pure, database-free computations over a
// deal's provisions and deal row. scripts/ingest-qa.js runs them as a CLI
// gate; lib/deal-quality-metrics.js and the contained from-url route body
// reuse the same definitions. Moved here from scripts/ingest-qa.js so lib/
// no longer imports a script (docs/governance/PROGRESS.md, round 3).

const { resolveBuyerDisplay, SHELL_NAME_REGEX } = require('./query/types');

function familyBaseOf(type) {
  const t = String(type || '');
  const i = t.indexOf('-');
  return i > 0 ? t.slice(0, i) : t;
}

function countByExactType(provisions, type) {
  return (provisions || []).filter((p) => p && p.type === type).length;
}

function countByFamily(provisions, base) {
  return (provisions || []).filter((p) => p && familyBaseOf(p.type) === base).length;
}

// Per-deal type counts the scorecard reports. REP-T/REP-B/DEF/TERMF are
// exact-type counts (no party-variant fan-out in the taxonomy); COND/IOC/
// NOSOL/TERMR sum every party variant of the family.
function computeCounts(provisions) {
  const provs = provisions || [];
  return {
    total: provs.length,
    repT: countByExactType(provs, 'REP-T'),
    repB: countByExactType(provs, 'REP-B'),
    def: countByExactType(provs, 'DEF'),
    cond: countByFamily(provs, 'COND'),
    ioc: countByFamily(provs, 'IOC'),
    nosol: countByFamily(provs, 'NOSOL'),
    termr: countByFamily(provs, 'TERMR'),
    termf: countByExactType(provs, 'TERMF'),
  };
}

// Strip [[MARKER]] pipeline tags, collapse whitespace, lowercase. Distinct
// from lib/verification's normalizeForMatch (which also strips quotes/
// hyphens for quote-matching purposes) — here we want a conservative
// exact-duplicate signal, not a fuzzy one, so we only remove the pipeline
// artifacts and whitespace noise a re-run can introduce.
function normalizeForDupe(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\[\[\/?[A-Za-z0-9_ -]+\]\]/g, ' ')
    .replace(/\[\[\/?[A-Za-z0-9_ -]*$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Number of REDUNDANT provisions: for every group of provisions sharing the
// same normalized full_text, every copy after the first counts as a
// duplicate. A clean ingest has 0.
function computeDuplicateCount(provisions) {
  const counts = new Map();
  for (const p of provisions || []) {
    const norm = normalizeForDupe(p && p.full_text);
    if (norm.length < 20) continue; // too short to be a meaningful duplicate signal
    // Same-text rows are NOT duplicates when they are deliberate siblings:
    // per-instrument CONSID-EQUITY rows (instrumentType differs) and Strategy-B
    // multi-code decompositions (code differs) legitimately share one span.
    // Key on text + code + instrumentType so only true redundancy counts.
    //
    // instrumentType.code alone is a FAMILY code (e.g. "RSUs" covers Company
    // RSUs, Company 2018 RSUs and Director RSUs; "RESTRICTED_STOCK" covers
    // both regular and Rollover Restricted Stock) — too coarse when a single
    // section decomposes into several same-family sibling rows with distinct
    // per-instrument treatment (CSRA's Section 3.2 RSU/2018-RSU/Director-RSU
    // rows; Covance's Section 2.03 Restricted-Stock/Rollover rows). Those
    // siblings quote a DIFFERENT instrumentType.text (the specific instrument
    // reference) even though the family code matches, so folding it into the
    // key keeps genuine same-instrument duplicates flagged while excluding
    // legitimate per-instrument decompositions.
    const meta = p && p.ai_metadata && typeof p.ai_metadata === 'object' ? p.ai_metadata : {};
    const feats = meta.features && typeof meta.features === 'object' ? meta.features : {};
    const instCode = feats.instrumentType ? (feats.instrumentType.code || feats.instrumentType) : '';
    const instText = (feats.instrumentType && typeof feats.instrumentType === 'object' && feats.instrumentType.text) || '';
    const key = `${norm}::${meta.code || ''}::${instCode}::${instText}`;
    counts.set(key, (counts.get(key) || 0) + 1);
    continue;
  }
  let dups = 0;
  for (const n of counts.values()) {
    if (n > 1) dups += n - 1;
  }
  return dups;
}

function provisionCode(p) {
  const meta = p && p.ai_metadata && typeof p.ai_metadata === 'object' ? p.ai_metadata : {};
  const feats = meta.features && typeof meta.features === 'object' ? meta.features : {};
  return feats.canonicalCode || meta.code || null;
}

// Fraction of non-DEF provisions carrying a canonical (non-'[PROPOSED'-
// prefixed) code. DEF provisions are excluded — definitions are a closed
// enumerable set graded by count/coverage, not canonical-code hit rate.
function computeCanonicalRate(provisions) {
  const eligible = (provisions || []).filter((p) => p && p.type !== 'DEF');
  if (eligible.length === 0) return 1; // nothing to grade — vacuously fine
  const canonical = eligible.filter((p) => {
    const code = provisionCode(p);
    return !!code && !String(code).startsWith('[PROPOSED');
  }).length;
  return canonical / eligible.length;
}

const DEFAULT_GATES = {
  repT: 15,
  repB: 5,
  def: 40,
  cond: 8,
  coverage: 95,
  canonicalRate: 0.7,
};

// Evaluate every gate for one deal's computed metrics. Returns an ordered
// list of { label, value, op, threshold, pass } plus overall `ok`.
function evaluateGates(metrics, gates) {
  const g = { ...DEFAULT_GATES, ...(gates || {}) };
  const checks = [
    { label: 'REP-T', value: metrics.counts.repT, op: '>=', threshold: g.repT },
    { label: 'REP-B', value: metrics.counts.repB, op: '>=', threshold: g.repB },
    { label: 'DEF', value: metrics.counts.def, op: '>=', threshold: g.def },
    { label: 'COND', value: metrics.counts.cond, op: '>=', threshold: g.cond },
    { label: 'coverage %', value: metrics.coveragePct, op: '>=', threshold: g.coverage },
    { label: 'unverified quotes', value: metrics.unverified, op: '==', threshold: 0 },
    { label: 'duplicate clauses', value: metrics.duplicates, op: '==', threshold: 0 },
    { label: 'canonical rate', value: metrics.canonicalRate, op: '>=', threshold: g.canonicalRate },
  ];
  for (const c of checks) {
    c.pass = c.op === '>=' ? c.value >= c.threshold : c.value === c.threshold;
  }
  return { checks, ok: checks.every((c) => c.pass) };
}

/* ── deal-metadata gate group (Ben addendum — persistence enforcement) ──────
   These gate the DEAL ROW's metadata, not the provisions: a clean ingest
   that would ship a blank index cell (buyer name, value, type, profile,
   signing date) must exit 1. advisors_found is informational-only — many
   filings genuinely omit firm names from the notices section, so it is
   printed but never gates. Pure / DB-independent so both the CLI and
   pages/api/ingest/from-url.js's response payload can share one
   definition. ─────────────────────────────────────────────────────────── */

function hasAdvisorsFound(meta) {
  const v2 = meta && meta.advisors_v2;
  if (v2 && ((Array.isArray(v2.buyer_firms) && v2.buyer_firms.length) || (Array.isArray(v2.seller_firms) && v2.seller_firms.length))) return true;
  return Array.isArray(meta && meta.advisors) && meta.advisors.length > 0;
}

// law_firms_found — same family/posture as advisors_found: informational
// only, never gates. metadata.law_firms = { target: [...], acquirer: [...] }
// is populated deterministically at ingest time by
// lib/ingest/deal-metadata-prompt.js's extractLawFirms() from the Notices
// section; many filings' notices text genuinely doesn't parse cleanly
// (irregular formatting, no "if to ... :" headers), so a blank result is a
// real, expected outcome, not a defect worth failing the ingest over.
function hasLawFirmsFound(meta) {
  const lf = meta && meta.law_firms;
  if (!lf || typeof lf !== 'object') return false;
  return (Array.isArray(lf.target) && lf.target.length > 0) || (Array.isArray(lf.acquirer) && lf.acquirer.length > 0);
}

function evaluateDealMetadataGates(deal) {
  const meta = deal && deal.metadata && typeof deal.metadata === 'object' ? deal.metadata : {};

  const buyerDisplay = resolveBuyerDisplay(deal);
  const buyerDisplayPass = !!buyerDisplay && !SHELL_NAME_REGEX.test(String(buyerDisplay));

  const valueUsd = deal && deal.value_usd;
  const valueProvenanceKind = meta.value_provenance && meta.value_provenance.kind;
  const valuePass = (valueUsd !== null && valueUsd !== undefined) || valueProvenanceKind === 'no_stated_value';

  const considerationType = meta.headlineConsiderationType || null;
  const considerationTypePass = !!considerationType;

  const buyerProfile = meta.buyer_profile || null;
  const buyerProfilePass = buyerProfile === 'strategic' || buyerProfile === 'financial';

  const signingDate = (deal && deal.announce_date) || null;
  const signingDatePass = /^\d{4}-\d{2}-\d{2}/.test(String(signingDate || ''));

  const advisorsFound = hasAdvisorsFound(meta);
  const lawFirmsFound = hasLawFirmsFound(meta);

  const checks = [
    { label: 'buyer_display', gated: true, pass: buyerDisplayPass, value: buyerDisplay || '(none)' },
    { label: 'value', gated: true, pass: valuePass, value: valueUsd ?? (valueProvenanceKind || '(none)') },
    { label: 'consideration_type', gated: true, pass: considerationTypePass, value: considerationType || '(none)' },
    { label: 'buyer_profile', gated: true, pass: buyerProfilePass, value: buyerProfile || '(none)' },
    { label: 'signing_date', gated: true, pass: signingDatePass, value: signingDate || '(none)' },
    { label: 'advisors_found', gated: false, pass: advisorsFound, value: advisorsFound ? 'yes' : 'no' },
    { label: 'law_firms_found', gated: false, pass: lawFirmsFound, value: lawFirmsFound ? 'yes' : 'no' },
  ];
  const gated = checks.filter((c) => c.gated);
  return { checks, ok: gated.every((c) => c.pass) };
}

module.exports = {
  DEFAULT_GATES,
  familyBaseOf,
  countByExactType,
  countByFamily,
  computeCounts,
  normalizeForDupe,
  computeDuplicateCount,
  provisionCode,
  computeCanonicalRate,
  evaluateGates,
  hasAdvisorsFound,
  hasLawFirmsFound,
  evaluateDealMetadataGates,
};
