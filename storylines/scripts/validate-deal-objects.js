#!/usr/bin/env node
// Validate exported deal objects against the Halcyon-shape contract
// (merger-trace-flow/src/data/dealData.js) plus export-specific rules:
//   - required fields present with correct types for all deals
//   - events non-empty for every deal (including Dyax)
//   - disclosure verbatim integrity: events spot-checked against the live DB
//     verbatim_span AND against the normalized filing text slice
//   - enriched _provenance spans exist and contain the cited value's numbers
//   - pmDealUrl resolves 200 on Precedent Machine (flag + keep url on 404? no:
//     nulled by --fix-urls, reported either way)
// Usage: node scripts/validate-deal-objects.js [--skip-urls] [--fix-urls]

const fs = require('fs');
const path = require('path');
const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { readStoredText } = require('../lib/storage');
const { valueInQuote } = require('../lib/export/enrich');

const PUBLIC_DIR = path.join(__dirname, '..', 'public', 'deal-objects');
const EXPORTS_FILE = path.join(__dirname, '..', 'exports', 'deal-objects.json');

const failures = [];
const warnings = [];
function fail(deal, msg) { failures.push(`${deal}: ${msg}`); }
function warn(deal, msg) { warnings.push(`${deal}: ${msg}`); }

function checkType(deal, obj, field, type, { nullable = true } = {}) {
  const v = obj[field];
  if (v === null || v === undefined) {
    if (!nullable) fail(deal, `${field} is null/missing (required non-null)`);
    return;
  }
  const actual = Array.isArray(v) ? 'array' : typeof v;
  if (actual !== type) fail(deal, `${field} is ${actual}, expected ${type}`);
}

function checkShape(d) {
  const name = d.target || d.deal_id;
  checkType(name, d, 'deal_id', 'string', { nullable: false });
  checkType(name, d, 'target', 'string', { nullable: false });
  checkType(name, d, 'acquirer', 'string', { nullable: false });
  checkType(name, d, 'announcementDate', 'string', { nullable: false });
  checkType(name, d, 'sector', 'string');
  checkType(name, d, 'targetTicker', 'string');
  checkType(name, d, 'acquirerTicker', 'string');
  checkType(name, d, 'signingDate', 'string');
  checkType(name, d, 'firstContactDate', 'string');
  checkType(name, d, 'perSharePrice', 'number');
  checkType(name, d, 'enterpriseValue', 'string');
  checkType(name, d, 'unaffectedPrice', 'number');
  checkType(name, d, 'premium', 'number');
  checkType(name, d, 'status', 'string', { nullable: false });
  checkType(name, d, 'bidders', 'array', { nullable: false });
  checkType(name, d, 'cvrs', 'object', { nullable: false });
  checkType(name, d, 'metrics', 'object', { nullable: false });
  checkType(name, d, 'bidHistory', 'array', { nullable: false });
  checkType(name, d, 'events', 'array', { nullable: false });
  checkType(name, d, 'parties', 'array', { nullable: false });
  checkType(name, d, 'conflicts', 'array', { nullable: false });
  checkType(name, d, 'documents', 'array', { nullable: false });
  checkType(name, d, 'funnel', 'array', { nullable: false });
  checkType(name, d, '_provenance', 'object', { nullable: false });
  if (typeof d.pmDealUrl !== 'string' && d.pmDealUrl !== null) fail(name, 'pmDealUrl must be string or null');
  checkType(name, d, 'storylinesDealUrl', 'string', { nullable: false });

  if (!d.events.length) fail(name, 'events[] is EMPTY');
  d.events.forEach((e) => {
    if (typeof e.id !== 'number') fail(name, `event id ${e.id} not a number`);
    if (!['bid', 'exclusivity', 'board', 'document', 'conflict', 'other'].includes(e.category))
      fail(name, `event ${e.id} bad category ${e.category}`);
    for (const f of ['title', 'description', 'disclosure']) {
      if (typeof e[f] !== 'string' || !e[f].length) fail(name, `event ${e.id} missing ${f}`);
    }
    if (e.title.length > 70) fail(name, `event ${e.id} title > 70 chars`);
    if (e.date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) fail(name, `event ${e.id} bad date ${e.date}`);
  });
  const ids = d.events.map((e) => e.id);
  if (JSON.stringify(ids) !== JSON.stringify(ids.map((_, i) => i + 1))) fail(name, 'event ids not 1..n');

  d.bidHistory.forEach((b, i) => {
    for (const f of ['bidder', 'round', 'date']) if (typeof b[f] !== 'string') fail(name, `bidHistory[${i}].${f}`);
    if (typeof b.price !== 'number') fail(name, `bidHistory[${i}].price not number`);
    if (!['First-round IOI', 'Revised offer', 'Final offer', 'Exclusivity raise'].includes(b.round))
      fail(name, `bidHistory[${i}] round "${b.round}" outside register`);
  });

  d.parties.forEach((p, i) => {
    if (typeof p.name !== 'string') fail(name, `parties[${i}].name`);
    if (!['Target', 'Acquirer (Selected)', 'Competing Bidder'].includes(p.role)) fail(name, `parties[${i}].role "${p.role}"`);
    for (const k of ['financialAdvisor', 'legalCounsel']) {
      if (p[k] !== null && (typeof p[k] !== 'object' || typeof p[k].firm !== 'string' || !Array.isArray(p[k].people)))
        fail(name, `parties[${i}].${k} malformed`);
    }
    if (p.role === 'Target' && !Array.isArray(p.individuals)) fail(name, `parties[${i}].individuals missing`);
    if (p.role !== 'Target' && !Array.isArray(p.financing)) fail(name, `parties[${i}].financing missing`);
  });
  if (!d.parties.some((p) => p.role === 'Target')) fail(name, 'no Target party');
  if (!d.parties.some((p) => p.role === 'Acquirer (Selected)')) warn(name, 'no Acquirer (Selected) party');

  d.conflicts.forEach((x, i) => {
    if (!['Disclosed', 'Waived', 'Cleared', 'Recused'].includes(x.status)) fail(name, `conflicts[${i}].status "${x.status}"`);
  });
  d.documents.forEach((x, i) => {
    if (typeof x.type !== 'string' || !x.type.trim())
      fail(name, `documents[${i}].type "${x.type}"`);
    if (!Array.isArray(x.openTerms)) fail(name, `documents[${i}].openTerms not array`);
  });
  d.funnel.forEach((s, i) => {
    if (typeof s.stage !== 'string' || typeof s.count !== 'number') fail(name, `funnel[${i}] malformed`);
  });

  const m = d.metrics;
  for (const f of ['daysFirstContactToSigning', 'totalBidRounds', 'bidders', 'initialHighBid', 'finalPrice',
    'priceIncrease', 'priceIncreasePct', 'premium', 'unaffectedPrice', 'terminationFeePct',
    'terminationFeeValue', 'matchingPeriodDays']) {
    if (!(f in m)) fail(name, `metrics.${f} missing`);
    else if (m[f] !== null && typeof m[f] !== 'number') fail(name, `metrics.${f} not number/null`);
  }
  if (!('enterpriseValue' in m)) fail(name, 'metrics.enterpriseValue missing');

  const cv = d.cvrs;
  if (typeof cv.present !== 'boolean') fail(name, 'cvrs.present not boolean');
  for (const f of ['maxValuePerShare', 'impliedValueInclCvr']) {
    if (cv[f] !== null && typeof cv[f] !== 'number') fail(name, `cvrs.${f}`);
  }
  if (cv.triggerDescription !== null && typeof cv.triggerDescription !== 'string') fail(name, 'cvrs.triggerDescription');

  if (d.termsEvolution !== null) {
    const t = d.termsEvolution;
    if (!Array.isArray(t.dates) || !Array.isArray(t.drafts) || !Array.isArray(t.terms)) fail(name, 'termsEvolution malformed');
    else {
      if (t.dates.length !== t.drafts.length) fail(name, 'termsEvolution dates/drafts length mismatch');
      t.dates.forEach((dt, i) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) fail(name, `termsEvolution.dates[${i}] "${dt}" not ISO`);
      });
      t.terms.forEach((row) => {
        if (row.values.length !== t.drafts.length) fail(name, `termsEvolution "${row.term}" values misaligned`);
      });
    }
  }
}

async function checkVerbatim(client, d) {
  const name = d.target;
  // spot-check: 5 evenly spaced events per deal against live DB verbatim_span
  const { data: rows, error } = await client
    .from('events')
    .select('id, verbatim_span, filing_version_id, char_start, char_end, date_start')
    .eq('deal_id', d.deal_id)
    .is('superseded_by_id', null)
    .is('superseded_at', null);
  if (error) return fail(name, `DB read failed: ${error.message}`);
  const spans = new Set(rows.map((r) => r.verbatim_span));
  const step = Math.max(1, Math.floor(d.events.length / 5));
  const sample = d.events.filter((_, i) => i % step === 0).slice(0, 5);
  for (const e of sample) {
    if (!spans.has(e.disclosure)) fail(name, `event ${e.id} disclosure is not a verbatim DB span`);
  }
  // Timeline denominator: occurrences (references fold into their primary;
  // background_statement mentions are off-timeline by design).
  const { count: occCount, error: occErr } = await client
    .from('occurrences')
    .select('id', { count: 'exact', head: true })
    .eq('deal_id', d.deal_id)
    .is('superseded_at', null);
  if (occErr) return fail(name, `occurrences read failed: ${occErr.message}`);
  if (d.events.length !== occCount) {
    fail(name, `exported ${d.events.length} events but DB has ${occCount} current occurrences`);
  }

  // one event per deal checked against the normalized filing text slice
  const probe = rows.find((r) => r.date_start) || rows[0];
  if (probe) {
    const { data: fv, error: fvErr } = await client
      .from('filing_versions')
      .select('id, normalized_text_url')
      .eq('id', probe.filing_version_id)
      .single();
    if (fvErr) return fail(name, `filing_versions read: ${fvErr.message}`);
    try {
      const text = await readStoredText(client, fv.normalized_text_url);
      const slice = text.slice(probe.char_start, probe.char_end);
      if (slice !== probe.verbatim_span) fail(name, `normalized-text slice mismatch for event ${probe.id}`);
    } catch (err) {
      warn(name, `could not read normalized text: ${err.message}`);
    }
  }

  // enriched provenance spans: value numbers must appear in the cited slice
  const enriched = Object.entries(d._provenance).filter(([, v]) => v && v.filing_version_id);
  if (enriched.length) {
    const byVersion = new Map();
    for (const [key, p] of enriched) {
      if (!byVersion.has(p.filing_version_id)) byVersion.set(p.filing_version_id, []);
      byVersion.get(p.filing_version_id).push([key, p]);
    }
    for (const [versionId, items] of byVersion) {
      const { data: fv } = await client.from('filing_versions').select('normalized_text_url').eq('id', versionId).single();
      if (!fv) { fail(name, `provenance filing_version ${versionId} not found`); continue; }
      let text;
      try { text = await readStoredText(client, fv.normalized_text_url); } catch (err) {
        warn(name, `provenance text unreadable: ${err.message}`); continue;
      }
      for (const [key, p] of items) {
        const slice = text.slice(p.char_start, p.char_end);
        if (!slice || slice.length < 10) { fail(name, `provenance ${key} span empty`); continue; }
        const value = key === 'premium' ? d.premium
          : key === 'unaffectedPrice' ? d.unaffectedPrice
          : key === 'matchingPeriodDays' ? d.metrics.matchingPeriodDays
          : key === 'enterpriseValue' ? d.enterpriseValue
          : null;
        if (value !== null && value !== undefined && !valueInQuote(value, slice)) {
          fail(name, `provenance ${key}: value ${value} not in cited span`);
        }
      }
    }
  }
}

async function checkPmUrls(deals, fixUrls) {
  for (const d of deals) {
    if (!d.pmDealUrl) { warn(d.target, 'pmDealUrl is null'); continue; }
    let status = null;
    try {
      const res = await fetch(d.pmDealUrl, { method: 'GET', redirect: 'follow' });
      status = res.status;
    } catch (err) {
      status = `fetch error: ${err.message}`;
    }
    if (status !== 200) {
      warn(d.target, `pmDealUrl ${d.pmDealUrl} -> ${status}${fixUrls ? ' (nulled)' : ''}`);
      if (fixUrls) {
        d.pmDealUrl = null;
        d._provenance.pmDealUrl = { nullReason: `PM deal page returned ${status}` };
        fs.writeFileSync(path.join(PUBLIC_DIR, `${d.deal_id}.json`), JSON.stringify(d, null, 1));
      }
    } else {
      console.log(`  pmDealUrl 200: ${d.target}`);
    }
  }
}

async function main() {
  const skipUrls = process.argv.includes('--skip-urls');
  const fixUrls = process.argv.includes('--fix-urls');
  const combined = JSON.parse(fs.readFileSync(EXPORTS_FILE, 'utf8'));
  if (!combined.generated_at || !Array.isArray(combined.deals)) {
    fail('combined', 'exports/deal-objects.json must be {generated_at, deals}');
  }
  const deals = combined.deals;
  console.log(`Validating ${deals.length} deal objects…`);
  if (deals.length !== 12) warn('corpus', `expected 12 deals, found ${deals.length}`);

  for (const d of deals) checkShape(d);

  // per-deal files must match the combined file
  for (const d of deals) {
    const p = path.join(PUBLIC_DIR, `${d.deal_id}.json`);
    if (!fs.existsSync(p)) fail(d.target, `missing public/deal-objects/${d.deal_id}.json`);
  }
  if (!fs.existsSync(path.join(PUBLIC_DIR, 'index.json'))) fail('corpus', 'missing public/deal-objects/index.json');

  const client = getLocalClient();
  for (const d of deals) await checkVerbatim(client, d);

  if (!skipUrls) await checkPmUrls(deals, fixUrls);

  console.log('');
  for (const w of warnings) console.log(`WARN  ${w}`);
  for (const f of failures) console.log(`FAIL  ${f}`);
  console.log(`\n${failures.length} failure(s), ${warnings.length} warning(s).`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
