// WP5 cohort stratification (docs/spec/wp/WP5-mining.md "Cohort definitions").
// Dimensions: deal_structure, target_industry, size_tercile, era, is_contested.
//
// Known corpus limitations, surfaced honestly rather than papered over:
// - deal_structure is inferred from filing types + price terms (PM does not
//   yet sync a structure field). PE take-private / going-private (13E-3)
//   cannot be detected without embedding acquirer names, which PLAN.md
//   forbids — such deals classify as one_step until PM syncs structure.
// - size_tercile needs the target's equity value, which no table carries.
//   We estimate it only when a termination-fee row discloses both amount_usd
//   and amount_pct_of_equity (equity ~= usd / pct); otherwise 'unknown'.

const { tercileCuts, assignTercile, median } = require('./stats');

const DIMENSIONS = ['deal_structure', 'target_industry', 'size_tercile', 'era', 'is_contested'];

// ~15 industry buckets normalizing PM's free-text `sector`.
// Order matters: earlier buckets win ("Financial Technology" must hit
// financial_services before the generic technology needle).
const INDUSTRY_BUCKETS = {
  healthcare: ['healthcare', 'health care', 'medical'],
  biopharma: ['biopharma', 'biotech', 'pharma', 'pharmaceutical', 'life sciences'],
  financial_services: ['financial', 'fintech', 'bank', 'insurance', 'asset management'],
  technology: ['technology', 'software', 'semiconductor', 'hardware', 'internet'],
  real_estate: ['real estate', 'reit'],
  consumer: ['consumer', 'food', 'beverage', 'retail', 'apparel', 'restaurant'],
  industrials: ['industrial', 'automotive', 'building', 'machinery', 'aerospace', 'defense', 'construction'],
  energy: ['energy', 'oil', 'gas', 'renewable'],
  materials: ['materials', 'chemical', 'mining', 'metals', 'paper'],
  telecom: ['telecom', 'communications'],
  media: ['media', 'entertainment', 'gaming', 'publishing'],
  utilities: ['utility', 'utilities', 'power'],
  transportation: ['transport', 'airline', 'rail', 'logistics', 'shipping'],
  business_services: ['business services', 'professional services', 'staffing', 'outsourcing'],
};

function industryBucket(pmSector) {
  const s = String(pmSector || '').toLowerCase();
  if (!s) return 'other';
  for (const [bucket, needles] of Object.entries(INDUSTRY_BUCKETS)) {
    if (needles.some((n) => s.includes(n))) return bucket;
  }
  return 'other';
}

// 3-year windows per spec.
function eraBucket(announceDate) {
  if (!announceDate) return 'unknown';
  const y = Number(String(announceDate).slice(0, 4));
  if (!Number.isFinite(y)) return 'unknown';
  if (y < 2013) return 'pre-2013';
  if (y <= 2015) return '2013-2015';
  if (y <= 2018) return '2016-2018';
  if (y <= 2021) return '2019-2021';
  if (y <= 2024) return '2022-2024';
  return '2025-present';
}

const CONTESTED_EVENT_TYPES = new Set([
  'activist_opposition_filed',
  'counter_proxy_filed',
  'litigation_filed',
]);
const CONTESTED_FORM_TYPES = new Set(['PREC14A', 'DFAN14A']);

function isContested(ctx) {
  const eventHit = (ctx.events || []).some(
    (e) => e.hallucination_check_passed && CONTESTED_EVENT_TYPES.has(e.event_type)
  );
  const filingHit = (ctx.filings || []).some(
    (f) => CONTESTED_FORM_TYPES.has(f.form_type) || f.filing_scope === 'opposition'
  );
  return eventHit || filingHit;
}

function inferStructure(ctx) {
  const filings = ctx.filings || [];
  const forms = new Set(filings.map((f) => f.form_type));
  if ([...forms].some((f) => /13E-?3/i.test(f))) return 'going_private_13e3';
  if (forms.has('DEFM14C')) return 'consent_solicitation';
  if (forms.has('SC 14D9')) return 'two_step_tender';
  const s4 = [...forms].some((f) => /^S-4/.test(f));
  const price = (ctx.price_terms || [])[0];
  const stockOnly = price && price.per_share_stock_ratio != null && price.per_share_cash == null;
  if (s4 || stockOnly) return 'stock_for_stock';
  return 'one_step';
}

/** Equity value estimate from termination-fee rows carrying both USD and %. */
function equityValueEstimate(fees) {
  const estimates = (fees || [])
    .filter((f) => f.amount_usd != null && f.amount_pct_of_equity != null && Number(f.amount_pct_of_equity) > 0)
    .map((f) => Number(f.amount_usd) / (Number(f.amount_pct_of_equity) / 100));
  return estimates.length ? median(estimates) : null;
}

/**
 * Assign cohorts for a whole corpus. size_tercile is corpus-relative, so
 * this runs over all deals at once.
 * @param {Array} ctxs — loadCorpus() deal contexts.
 * @returns Map<deal_id, {deal_structure, target_industry, size_tercile, era, is_contested}>
 */
function assignCohorts(ctxs) {
  const equity = new Map(
    ctxs.map((ctx) => [ctx.deal.deal_id, equityValueEstimate(ctx.termination_fees)])
  );
  const known = [...equity.values()].filter((v) => v != null);
  const cuts = tercileCuts(known);

  const out = new Map();
  for (const ctx of ctxs) {
    out.set(ctx.deal.deal_id, {
      deal_structure: inferStructure(ctx),
      target_industry: industryBucket(ctx.deal.sector),
      size_tercile: assignTercile(equity.get(ctx.deal.deal_id), cuts),
      era: eraBucket(ctx.deal.announce_date),
      is_contested: String(isContested(ctx)),
    });
  }
  return out;
}

module.exports = {
  DIMENSIONS,
  industryBucket,
  eraBucket,
  isContested,
  inferStructure,
  equityValueEstimate,
  assignCohorts,
};
