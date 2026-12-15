// WP-V5-013c (step 10) — deal_facts builder.
// REBUILD-ROADMAP II.9 (binding): `deal_facts(deal_id, dim, value, basis)` —
// normalized cohort dimensions per deal; EVERY dim carries its derivation
// basis (PM value / derived-with-formula / extracted-with-quote —
// provenance-locked, PM deal-facts envelope: {source, quote or formula,
// method, locked}; locked facts are stripped from any AI patch).
//
// Dims (roadmap II.9 + packet): structure, consideration_form, size_bucket,
// era, sector, contested, filing_path, formal_process.
//
// PURE builder (input snapshot in, fact rows out) + emitPlanSql, mirroring
// lib/mapping/map-corpus.js. A dim that cannot be derived from the inputs is
// NOT emitted with a guessed value — it lands in `gaps` and downstream
// comparability marks the family missing_basis (absence is data, not
// silence).

'use strict';

const { deterministicUuid } = require('../mapping/lineage');
const { isNullish } = require('../stats-semantics');

const DEAL_FACTS_BUILDER_VERSION = 'deal-facts-v1.0.0';

// II.9 dim vocabularies (closed where the roadmap closes them).
const STRUCTURES = ['one_step', 'tender', 'consent', 'stock_for_stock'];
const DIMS = [
  'structure',
  'consideration_form',
  'size_bucket',
  'era',
  'sector',
  'contested',
  'filing_path',
  'formal_process',
];

// Size buckets over equity value (governed buckets, never raw-dollar
// comparisons — II.9 normalization).
const SIZE_BUCKETS = [
  { key: 'lt_1b', max: 1e9 },
  { key: '1b_5b', max: 5e9 },
  { key: '5b_20b', max: 2e10 },
  { key: 'gte_20b', max: Infinity },
];

function sizeBucketOf(equityValueUsd) {
  for (const b of SIZE_BUCKETS) if (equityValueUsd < b.max) return b.key;
  /* istanbul ignore next */ return null;
}

// Era = 5-year band of the signing (fallback: announcement) year. Bands are
// fixed-anchor (…2015-2019, 2020-2024, 2025-2029) so a deal's era never
// shifts as the corpus grows.
function eraOf(isoDate) {
  const y = Number(String(isoDate).slice(0, 4));
  if (!Number.isFinite(y)) return null;
  const lo = Math.floor(y / 5) * 5;
  return `${lo}-${lo + 4}`;
}

/** Consideration form from the SIGNED package's component forms (projection
 *  built by lib/resolve/packages.js — substrate-derived, so this stays a
 *  derivation, not an independent write). */
function considerationFormOf(pkg) {
  if (!pkg || !Array.isArray(pkg.components) || !pkg.components.length) return null;
  const forms = new Set(pkg.components.map((c) => c.form));
  const hasCash = forms.has('cash');
  const hasStock = forms.has('stock');
  const hasCvr = forms.has('cvr') || forms.has('earnout');
  const hasDiv = forms.has('special_dividend');
  if (hasCash && !hasStock && !hasCvr && !hasDiv) return 'cash';
  if (hasStock && !hasCash && !hasCvr && !hasDiv) return 'stock';
  if (hasCash && hasCvr && !hasStock) return 'cash_plus_cvr';
  if (hasStock && hasDiv && !hasCash) return 'stock_plus_special_dividend';
  if (hasDiv && !hasCash && !hasStock && !hasCvr) return 'special_dividend';
  return 'mixed';
}

function fact(dealId, dim, value, basis) {
  return { deal_id: dealId, dim, value, basis };
}

/**
 * Build deal_facts rows for one deal.
 * @param {object} input
 *   deal_id
 *   pm:        cached PM metadata (deals_local.pm_* fallback or the scoped
 *              read-only view): {structure?, sector?, equity_value_usd?} —
 *              PM values are authoritative and emitted locked (II.9
 *              provenance-locked; locked facts stripped from AI patches).
 *   extracted: {structure?: {value, quote, filing_version_id},
 *               sector?: {value, quote, filing_version_id},
 *               filing_path?: {value, quote, filing_version_id}}
 *   signedPackage: the final consideration_packages projection row (or null)
 *   positions: current positions rows (aggregate_value fallback for size)
 *   actions:   current action rows: {id, action_type, family, occurred_on}
 *   signing_date / announcement_date: ISO strings or null
 * @returns {{dealId, builderVersion, facts: Array, gaps: Array<{dim, reason}>}}
 */
function buildDealFacts(input) {
  const {
    deal_id: dealId,
    pm = {},
    extracted = {},
    signedPackage = null,
    positions = [],
    actions = [],
    signing_date: signingDate = null,
    announcement_date: announcementDate = null,
  } = input;

  const facts = [];
  const gaps = [];
  const miss = (dim, reason) => gaps.push({ dim, reason });

  // structure: PM > extracted; never derived by guesswork.
  if (pm.structure && STRUCTURES.includes(pm.structure)) {
    facts.push(fact(dealId, 'structure', pm.structure, {
      method: 'pm', source: 'pm.structure', locked: true,
    }));
  } else if (extracted.structure && STRUCTURES.includes(extracted.structure.value)) {
    facts.push(fact(dealId, 'structure', extracted.structure.value, {
      method: 'extracted',
      quote: extracted.structure.quote,
      source: extracted.structure.filing_version_id,
      locked: false,
    }));
  } else {
    miss('structure', 'no_pm_value_and_no_extraction');
  }

  // consideration_form: derived from the signed package's components.
  const form = considerationFormOf(signedPackage);
  if (form) {
    facts.push(fact(dealId, 'consideration_form', form, {
      method: 'derived',
      formula: 'component forms of the signed consideration package',
      inputs: (signedPackage._basis && signedPackage._basis.inputs) || [],
      source: signedPackage.id || null,
      locked: false,
    }));
  } else {
    miss('consideration_form', 'no_signed_package');
  }

  // size_bucket: PM equity value, else an aggregate_value position.
  const aggPos = positions.find(
    (p) => p.term_key === 'aggregate_value' && !p.superseded_at && !isNullish((p.value_struct || {}).amount)
  );
  if (!isNullish(pm.equity_value_usd)) {
    facts.push(fact(dealId, 'size_bucket', sizeBucketOf(pm.equity_value_usd), {
      method: 'derived', formula: 'bucket(pm.equity_value_usd)', inputs: ['pm.equity_value_usd'], locked: true,
    }));
  } else if (aggPos) {
    facts.push(fact(dealId, 'size_bucket', sizeBucketOf(aggPos.value_struct.amount), {
      method: 'derived', formula: 'bucket(aggregate_value position)', inputs: [aggPos.id], locked: false,
    }));
  } else {
    miss('size_bucket', 'no_equity_value');
  }

  // era: signing date, else announcement date.
  const eraSource = signingDate || announcementDate;
  const era = eraSource ? eraOf(eraSource) : null;
  if (era) {
    facts.push(fact(dealId, 'era', era, {
      method: 'derived',
      formula: 'five_year_band(signing_date || announcement_date)',
      inputs: [signingDate ? 'signing_date' : 'announcement_date'],
      locked: false,
    }));
  } else {
    miss('era', 'no_resolved_signing_or_announcement_date');
  }

  // sector: PM > extracted.
  if (pm.sector) {
    facts.push(fact(dealId, 'sector', pm.sector, { method: 'pm', source: 'pm.sector', locked: true }));
  } else if (extracted.sector) {
    facts.push(fact(dealId, 'sector', extracted.sector.value, {
      method: 'extracted', quote: extracted.sector.quote, source: extracted.sector.filing_version_id, locked: false,
    }));
  } else {
    miss('sector', 'no_pm_value_and_no_extraction');
  }

  // contested: derived bool from F13 topping actions (always derivable from
  // the ledger; zero F13 rows = an honest false, not a gap — the family scan
  // is complete over the deal's actions).
  const f13 = actions.filter((a) => a.family === 'F13' && a.action_type !== 'merger_agreement_amended');
  facts.push(fact(dealId, 'contested', f13.length > 0, {
    method: 'derived',
    formula: 'any F13 superior-proposal/topping action present',
    inputs: f13.map((a) => a.id),
    locked: false,
  }));

  // filing_path: extraction-only (which form narrated the Background).
  if (extracted.filing_path) {
    facts.push(fact(dealId, 'filing_path', extracted.filing_path.value, {
      method: 'extracted',
      quote: extracted.filing_path.quote || null,
      source: extracted.filing_path.filing_version_id,
      locked: false,
    }));
  } else {
    miss('filing_path', 'no_located_filing');
  }

  // formal_process: derived bool from F1 process markers.
  const markers = actions.filter(
    (a) => a.action_type === 'strategic_review_initiated' || a.action_type === 'process_letter_issued'
  );
  facts.push(fact(dealId, 'formal_process', markers.length > 0, {
    method: 'derived',
    formula: 'strategic_review_initiated or process_letter_issued present',
    inputs: markers.map((a) => a.id),
    locked: false,
  }));

  return { dealId, builderVersion: DEAL_FACTS_BUILDER_VERSION, facts, gaps };
}

/* ------------------------------ SQL emission ----------------------------- */

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const qj = (v) => (v === null || v === undefined ? 'null' : `${q(JSON.stringify(v))}::jsonb`);

/** Idempotent upsert on the (deal_id, dim) pk (mirrors lib/mapping emitPlanSql). */
function emitPlanSql(plan, { runId } = {}) {
  const run = runId || deterministicUuid(`run:deal-facts:${plan.dealId}:${plan.builderVersion}`);
  const out = [];
  out.push(`-- deal_facts for deal ${plan.dealId} (${plan.builderVersion})`);
  out.push(`-- GENERATED by lib/resolve/deal-facts.js emitPlanSql — idempotent; safe to re-run.`);
  out.push('begin;');
  out.push('');
  out.push(
    `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, finished_at, status, output_counts, notes)\n` +
      `values (${q(run)}, 'resolve', ${q(plan.dealId)}, ${qj({ builder: plan.builderVersion })}, ${q(plan.builderVersion)}, now(), 'ok', ${qj({ facts: plan.facts.length, gaps: plan.gaps.length })}, 'deal-facts (sql-out)')\n` +
      `on conflict (run_id) do nothing;`
  );
  out.push('');
  for (const f of plan.facts) {
    out.push(
      `insert into deal_facts (deal_id, dim, value, basis, produced_by_run_id)\n` +
        `values (${q(f.deal_id)}, ${q(f.dim)}, ${qj(f.value)}, ${qj(f.basis)}, ${q(run)})\n` +
        `on conflict on constraint v5_deal_facts_pk\n` +
        `do update set value = excluded.value, basis = excluded.basis, produced_by_run_id = excluded.produced_by_run_id\n` +
        `where (deal_facts.value, deal_facts.basis) is distinct from (excluded.value, excluded.basis)\n` +
        `  and coalesce((deal_facts.basis->>'locked')::boolean, false) = false;` // locked facts never overwritten by a rebuild
    );
  }
  out.push('');
  out.push('commit;');
  out.push('');
  return out.join('\n');
}

module.exports = {
  DEAL_FACTS_BUILDER_VERSION,
  DIMS,
  STRUCTURES,
  SIZE_BUCKETS,
  buildDealFacts,
  emitPlanSql,
  // exported for tests
  sizeBucketOf,
  eraOf,
  considerationFormOf,
};
