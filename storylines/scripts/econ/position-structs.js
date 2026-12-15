// WP-V5-013 / 013c (steps 9–10) — DETERMINISTIC value_struct enrichment for
// economics positions.
//
// WHY THIS EXISTS. The step 9/10 packet assumes `positions.value_struct` is
// populated ("Substrate: positions rows are the ONLY place economics are
// written" — II.3). On the live 12-deal ledger it is NULL on all 616 rows:
// steps 6–7 attached positions with value_text + value_numeric + value_unit
// but never materialized the typed sub-values that the package builder reads.
// That is a DATA gap, not a resolver defect, so it is closed here by an
// enrichment mini-pass over positions ONLY, using the SIGNED v1.4 vocabulary
// (db/seeds/vocab/term-value-schemas.json) and nothing else. No field name,
// enum value or term_key outside that seed is ever written; anything the
// corpus needs that the seed does not carry is reported as PENDING for Ben,
// never minted (Principle 7 / VII.1 rule 8).
//
// The module is PURE (rows in → {value_struct, term_key, notes} out) so the
// legal semantics are unit-testable without a database; scripts/econ/
// enrich-positions.js applies the output over PostgREST with full lineage
// (row_version bump + one l2_revisions row per bump + pipeline_runs receipt).
//
// THE THREE SEMANTICS THIS FILE EXISTS TO PROTECT (II.3, binding):
//   1. A target-paid special dividend is a COMPONENT with payer=target — it
//      is never a price and never folded into a headline price. This was
//      Ben's original bug report (Metsera 62.20 stored as a naked price).
//   2. "up to $N per share" is a CEILING over a package that already carries
//      its parts (upfront + max CVR). It is written as amount_high with NO
//      amount, so the builder never emits a second component that would
//      double-count the parts (the 86.20 / 86.68 / 90.68 bug family).
//   3. A stated DELTA ("increase the price by an additional $3.00") is not a
//      level. It yields no amount at all — inventing a $3.00 package is the
//      same class of error as coercing null to zero.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const POSITION_STRUCTS_VERSION = 'position-structs-v1.0.0';

/* ------------------------- signed-vocabulary guard ------------------------ */

let _schemas = null;
/** The one dialect (term-value-schemas.json §F14). Field names and enum
 *  values written by this module are validated against it — an unknown key
 *  is a bug, never a silent write. */
function schemas() {
  if (_schemas) return _schemas;
  const p = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'term-value-schemas.json');
  const seed = JSON.parse(fs.readFileSync(p, 'utf8'));
  const byTerm = new Map();
  for (const t of seed.term_value_schemas || []) {
    const fields = new Map();
    for (const f of t.fields || []) fields.set(f.name, f);
    byTerm.set(t.term_key, fields);
  }
  _schemas = byTerm;
  return byTerm;
}

/** Validate a struct against the signed schema for its term_key. */
function assertSignedStruct(termKey, struct) {
  const fields = schemas().get(termKey);
  if (!fields) throw new Error(`position-structs: no signed value_schema for term_key '${termKey}'`);
  for (const [k, v] of Object.entries(struct)) {
    const f = fields.get(k);
    if (!f) throw new Error(`position-structs: field '${k}' is not in the signed schema for '${termKey}'`);
    if (f.type === 'enum' && v !== null && !(f.enum_values || []).includes(v)) {
      throw new Error(`position-structs: '${v}' is not a signed enum value for ${termKey}.${k}`);
    }
  }
  return struct;
}

/* ------------------------------ text helpers ------------------------------ */

const MULTIPLIER = { billion: 1e9, bn: 1e9, million: 1e6, mm: 1e6, thousand: 1e3 };

/** Parse "$4.5 billion" / "$62.20" / "62.20" → number. */
function money(text) {
  if (!text) return null;
  const m = /\$?\s*([\d,]+(?:\.\d+)?)\s*(billion|bn|million|mm|thousand)?/i.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return m[2] ? n * MULTIPLIER[m[2].toLowerCase()] : n;
}

/** All "$N[ unit]" occurrences in order. */
function allMoney(text) {
  const out = [];
  const re = /\$\s*([\d,]+(?:\.\d+)?)\s*(billion|bn|million|mm|thousand)?/gi;
  let m;
  while ((m = re.exec(text || '')) !== null) {
    const n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    out.push({ value: m[2] ? n * MULTIPLIER[m[2].toLowerCase()] : n, aggregate: Boolean(m[2]), index: m.index });
  }
  return out;
}

const MONTHS = {
  january: '01', february: '02', march: '03', april: '04', may: '05', june: '06',
  july: '07', august: '08', september: '09', october: '10', november: '11', december: '12',
};

/** "by December 31, 2026" → "2026-12-31". Returns null when absent — a
 *  missing deadline is null, never a guessed one. */
function deadline(text) {
  const m = /\bby\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})/i.exec(text || '');
  if (!m) return null;
  return `${m[3]}-${MONTHS[m[1].toLowerCase()]}-${String(m[2]).padStart(2, '0')}`;
}

// A stated ceiling, not a level ("up to $86.20 per share" restates the whole
// package including its contingent leg).
const CEILING_RE = /\bup to\b/i;
// A stated change to a level, not a level.
const DELTA_RE = /\b(an additional|increase(?:d|s)?\s+(?:the\s+)?[\w\s]{0,40}?\bby\b|by an additional)\b/i;
// Risk-adjusted / NPV valuations are a different value_basis (II.9: a stat
// never mixes nominal|npv|implied).
const NPV_RE = /\b(net present value|risk-adjusted)\b/i;
// A per-share figure that only exists at a reference market price.
const IMPLIED_RE = /\b(implied (?:value|valuation)|based on (?:a |the )?(?:fixed )?exchange ratio|based on the closing price|based on [\w’' ]{0,30}then-current share price)\b/i;
const RANGE_RE = /\$\s*([\d,]+(?:\.\d+)?)\s*(?:to|and|through|–|—|-)\s*\$\s*([\d,]+(?:\.\d+)?)/i;

/* ------------------------- special-dividend detection --------------------- */

// (1) explicit dividend language.
const DIVIDEND_RE = /\b(special (?:cash )?dividend|dividend of \$|pay a dividend|special REIT taxable income distribution)\b/i;
// (2) the Metsera/Novo preferred-funded structure: the acquirer pays the
//     TARGET COMPANY a per-share amount in exchange for preferred stock, and
//     the company pays it out to holders. Money to the company, not to
//     holders ⇒ it is not acquirer merger consideration; it is the funding
//     leg of a target-paid dividend (F13).
const PREFERRED_FUNDED_RE = /pay\s+[A-Z][\w.\- ]{2,40}\s+\$[\d,.]+\s+(?:in cash\s+)?per share[\s\S]{0,200}?in exchange for[\s\S]{0,120}?preferred stock/i;
// Sponsor funding, stated in the row itself.
const SPONSOR_TEXT_RE = /\b(equity contribution from the sponsors?|funded by (?:the )?sponsors?|sponsor-funded)\b/i;
// Sponsor funding, stated by a SIBLING row in the same proposal group (the
// Kraft/Heinz shape: "$12.50 per share ... in the form of a special dividend"
// co-stated with "a $10 billion additional equity investment by 3G Capital
// and Berkshire Hathaway in Heinz"). Group-scoped because a proposal group is
// exactly one action's stated terms — the two halves of one structure.
const SPONSOR_SIBLING_RE = /\bequity (?:investment|contribution)\b[\s\S]{0,80}\bby\b/i;

/**
 * Who funds the dividend. Returns a signed enum value or null — NEVER a
 * default. A null payer is reported as a pending item, because "unknown
 * payer" and "acquirer-paid" are different deals (F13).
 * @param {string} text
 * @param {Array<{term_key, value_text}>} siblings - other rows in the group
 */
function dividendPayer(text, siblings = []) {
  if (SPONSOR_TEXT_RE.test(text)) return { payer: 'sponsor', basis: 'stated_in_row' };
  if (PREFERRED_FUNDED_RE.test(text)) return { payer: 'target', basis: 'preferred_funded_company_paid' };
  if (/\b(the Company|[A-Z][\w.]{2,30})\s+would pay a dividend\b/i.test(text)) {
    return { payer: 'target', basis: 'company_is_the_payer_in_the_row' };
  }
  // NOTE: "a pre-closing special cash dividend of $X per share" names the
  // mechanism but NOT the funder. Kraft's dividend was sponsor-funded (3G /
  // Berkshire equity into Heinz) and Metsera's was company-paid out of Novo's
  // preferred proceeds — the same words, different payers. So this shape
  // falls through to the sibling test and then to null; it is never defaulted
  // to target (F13: a wrong payer erases the structure as surely as a
  // dropped one).
  const sponsorSibling = siblings.find((s) => SPONSOR_SIBLING_RE.test(s.value_text || ''));
  if (sponsorSibling) return { payer: 'sponsor', basis: 'sponsor_equity_investment_in_same_proposal_group' };
  return { payer: null, basis: 'payer_not_stated' };
}

/** Is this row a special dividend stated with a per-share amount? */
function isSpecialDividend(row) {
  const t = row.value_text || '';
  if (!DIVIDEND_RE.test(t) && !PREFERRED_FUNDED_RE.test(t)) return false;
  // "rejected Redfin's proposed adjustment for the planned Rocket dividend"
  // and "an unspecified special dividend" carry no amount — nothing to build.
  return Number.isFinite(perShareAmount(row));
}

/** The per-share amount a row states, from value_numeric or its text. */
function perShareAmount(row) {
  if (row.value_unit === 'usd_per_share' && Number.isFinite(row.value_numeric)) return row.value_numeric;
  const t = row.value_text || '';
  if (!/per share|in cash|in the form of a special dividend/i.test(t)) return null;
  const ms = allMoney(t).filter((m) => !m.aggregate);
  return ms.length ? ms[0].value : null;
}

/* ------------------------------- the parsers ------------------------------ */

// A price row that names itself as one LEG of a package ("$37.30 per share
// in cash", alongside a separate $4.00 CVR row) is a component. A price row
// that does not ("$86.20 per share of Metsera common stock", alongside a
// $24.00 CVR row) is the per-share value of the WHOLE package — writing it as
// a component next to its own CVR is the 86.68/90.68 double-count.
const NAMES_ITSELF_A_LEG_RE = /\b(in cash|cash consideration|upfront|in stock)\b/i;

// Where a price row stops speaking about ITSELF and starts decomposing the
// package: "for $505 per share, composed of $227.25 in cash per share and
// $277.75 per share in QXO common stock". The "in cash" belongs to the LEG,
// not to the $505 — testing the whole string would read the total as a cash
// component and then sum it with the very legs it contains.
const DECOMPOSITION_RE = /\b(composed of|comprised of|consisting of|which (?:consists|consisted) of|,\s*or\b)/i;
function headSegment(text) {
  return String(text || '').split(DECOMPOSITION_RE)[0];
}

const EPS = 1e-6;
const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < EPS;

/** Per-share consideration siblings (aggregate_value is excluded: an
 *  aggregate restatement of the same money is handled by the builder's
 *  aggregate_component_not_per_share exclusion, not here). */
function perShareConsiderationSiblings(siblings) {
  return (siblings || []).filter((s) => {
    const tk = correctedTermKey(s) || s.term_key;
    return tk === 'consideration_mix' || tk === 'cvr';
  });
}

/**
 * price_per_share → {amount?, amount_high?, value_basis?, reference_price?}.
 * Ceiling ("up to $N") ⇒ amount_high ONLY. Delta ⇒ neither. Package
 * restatement (co-stated with other per-share consideration and not
 * self-identified as a leg) ⇒ amount_high ONLY.
 */
function parsePricePerShare(row, siblings = []) {
  const t = row.value_text || '';
  const notes = [];
  const s = {};

  if (DELTA_RE.test(t)) {
    return { struct: null, notes: ['stated_as_delta_not_a_level'] };
  }

  // A price row is also a restatement when a consideration_mix sibling
  // DECOMPOSES the very same money ("$41.75 per share in cash and 0.907 of a
  // Goodyear share" filed as BOTH a price_per_share row and a
  // consideration_mix row). Reading both as components sums one payment
  // twice — the same double-count in a different costume.
  const stated = perShareAmount(row);
  const decomposedBySibling = perShareConsiderationSiblings(siblings).some((sib) => {
    if ((correctedTermKey(sib) || sib.term_key) !== 'consideration_mix') return false;
    const parsed = parseConsiderationMix(sib, []).struct;
    return Boolean(parsed) && Number.isFinite(stated)
      && (near(parsed.cash_per_share, stated) || near(parsed.special_dividend_per_share, stated));
  });

  // A row only restates the PACKAGE if the package figure is the one it
  // leads with. "the per share merger consideration consisting of $75.76 in
  // cash without interest" puts its only number inside the decomposition —
  // that is Covance's cash LEG (the package was $75.76 plus 0.2686 of a
  // LabCorp share), and reading it as the total would understate the deal.
  // "the proposed acquisition of TopBuild for $505 per share, composed of
  // $227.25 in cash..." leads with the total, so the total is what it states.
  const head = headSegment(t);
  const headCarriesTheFigure = head === t || /\$\s*[\d,]/.test(head);

  const restatesPackage =
    perShareConsiderationSiblings(siblings).length > 0
    && headCarriesTheFigure
    && (!NAMES_ITSELF_A_LEG_RE.test(head) || decomposedBySibling);

  const range = RANGE_RE.exec(t);
  if (range) {
    s.amount = Number(range[1].replace(/,/g, ''));
    s.amount_high = Number(range[2].replace(/,/g, ''));
    notes.push('stated_as_range');
  } else if (restatesPackage) {
    const n = perShareAmount(row) ?? money(t);
    if (!Number.isFinite(n)) return { struct: null, notes: ['package_restatement_without_amount'] };
    s.amount_high = n; // the package's per-share value, not a component
    notes.push('package_restatement_no_firm_component');
  } else if (CEILING_RE.test(t)) {
    const n = perShareAmount(row) ?? money(t);
    if (!Number.isFinite(n)) return { struct: null, notes: ['ceiling_without_amount'] };
    s.amount_high = n; // NO amount: a ceiling is not a firm price (II.3)
    notes.push('ceiling_only_no_firm_amount');
  } else {
    const n = perShareAmount(row);
    if (!Number.isFinite(n)) return { struct: null, notes: ['no_parsable_amount'] };
    s.amount = n;
  }

  if (NPV_RE.test(t)) {
    s.value_basis = 'npv';
    notes.push('npv_basis');
  } else if (IMPLIED_RE.test(t) && Object.keys(s).length) {
    // "$12.50 per share of Redfin common stock based on a fixed exchange
    // ratio of Rocket stock" is a stock package priced at a market moment,
    // not a cash offer — calling it nominal would let it be compared with
    // cash prices as if the number were guaranteed.
    s.value_basis = 'implied_at_reference';
    notes.push('implied_at_reference_basis');
  } else if (Object.keys(s).length) {
    s.value_basis = 'nominal';
  }
  return { struct: assertSignedStruct('price_per_share', s), notes };
}

/** aggregate_value → {amount?, amount_high?}. */
function parseAggregateValue(row) {
  const t = row.value_text || '';
  const notes = [];
  const s = {};
  const ms = allMoney(t);
  const range = /\$\s*([\d,.]+)\s*(billion|bn|million|mm)?\s*(?:to|and|–|—|-)\s*\$\s*([\d,.]+)\s*(billion|bn|million|mm)?/i.exec(t);
  if (range && ms.length >= 2) {
    s.amount = ms[0].value;
    s.amount_high = ms[1].value;
    notes.push('stated_as_range');
  } else if (CEILING_RE.test(t) && ms.length) {
    s.amount_high = ms[0].value;
    notes.push('ceiling_only_no_firm_amount');
  } else if (Number.isFinite(row.value_numeric)) {
    s.amount = row.value_numeric;
  } else if (ms.length) {
    s.amount = ms[0].value;
  } else {
    return { struct: null, notes: ['no_parsable_amount'] };
  }
  return { struct: assertSignedStruct('aggregate_value', s), notes };
}

/**
 * consideration_mix → cash_per_share | stock_per_share | exchange_ratio |
 * cash_pct | pro_forma_ownership_pct | special_dividend_per_share (+payer).
 */
function parseConsiderationMix(row, siblings = []) {
  const t = row.value_text || '';
  const notes = [];
  const s = {};

  if (isSpecialDividend(row)) {
    s.special_dividend_per_share = perShareAmount(row);
    const { payer, basis } = dividendPayer(t, siblings);
    if (payer) s.special_dividend_payer = payer;
    notes.push(`special_dividend:${basis}`);
    return { struct: assertSignedStruct('consideration_mix', s), notes };
  }

  // ownership split ("47% ownership interest ... by the current shareholders
  // of Kraft" / "Kraft shareholders would own 49%")
  if (row.value_unit === 'pct' && /\bown(?:ership)?\b/i.test(t) && Number.isFinite(row.value_numeric)) {
    s.pro_forma_ownership_pct = row.value_numeric;
    notes.push('ownership_split');
    return { struct: assertSignedStruct('consideration_mix', s), notes };
  }

  // mix percentages ("approximately 75% cash and 25% LabCorp stock",
  // "approximately 72.5% in cash and 27.5% in stock")
  const cashPct = /(\d+(?:\.\d+)?)\s*%\s*(?:in\s+)?cash/i.exec(t);
  if (cashPct) {
    s.cash_pct = Number(cashPct[1]);
    notes.push('cash_pct');
    return { struct: assertSignedStruct('consideration_mix', s), notes };
  }

  if (row.value_unit === 'ratio' && Number.isFinite(row.value_numeric)) {
    s.exchange_ratio = row.value_numeric;
    notes.push('exchange_ratio');
    return { struct: assertSignedStruct('consideration_mix', s), notes };
  }
  const ratio = /exchange ratio of ([\d.]+)/i.exec(t);
  if (ratio) {
    s.exchange_ratio = Number(ratio[1]);
    notes.push('exchange_ratio');
    return { struct: assertSignedStruct('consideration_mix', s), notes };
  }

  // The upfront leg. A mix row often restates its CVR leg inline ("(i) 56.50
  // in cash plus (ii) one non-tradeable CVR ... up to $34.50 in cash"); the
  // CVR is its own position row in the same group, so everything from the CVR
  // marker onward is cut before the cash leg is read — otherwise the CVR's
  // own "$34.50 in cash" is harvested as the upfront price.
  const upfront = t.split(/\b(?:contingent value right|CVR)\b/i)[0];
  // "increased the amount of cash consideration from $175 per share to $192
  // per share" states a NEW LEVEL (the post-increase figure), not a range and
  // not a delta — the level is the second figure.
  const raisedTo = /\bfrom\s+\$\s*[\d,.]+\s*per share\s+to\s+\$\s*([\d,]+(?:\.\d+)?)\s*per share/i.exec(upfront);
  // "increase the cash component ... to $227.25 per share"
  const cashComponentTo = /\bcash (?:component|consideration)\b[^$]{0,60}?\bto\s+\$\s*([\d,]+(?:\.\d+)?)/i.exec(upfront);
  // "pay $50.00 of the $87.00 per share ... in cash" — the upfront leg of a
  // package whose ceiling is stated alongside it.
  const partOfCeiling = /\$\s*([\d,]+(?:\.\d+)?)\s+of the\s+\$\s*[\d,.]+\s*per share[\s\S]{0,60}?in cash/i.exec(upfront);
  const cashLeg =
    raisedTo || cashComponentTo || partOfCeiling ||
    /\$?\s*([\d,]+(?:\.\d+)?)\s*(?:in cash per share|per share in cash|in cash)/i.exec(upfront);
  const stockLeg = /\$\s*([\d,]+(?:\.\d+)?)\s*(?:per share\s+)?in\s+[\w\s’']{0,25}?stock/i.exec(upfront);
  if (cashLeg) {
    s.cash_per_share = Number(cashLeg[1].replace(/,/g, ''));
    notes.push('cash_leg');
  }
  if (stockLeg) {
    s.stock_per_share = Number(stockLeg[1].replace(/,/g, ''));
    notes.push('stock_leg_implied_value');
  }
  // A share COUNT is an exchange ratio: "0.907 of a share of Goodyear common
  // stock", "11.110 shares of QXO common stock". Without this the stock leg
  // of a cash-and-stock package vanishes and the deal reads as all-cash
  // (TopBuild published consideration_form='cash' on a $227.25-plus-11.110-
  // QXO-shares package).
  if (s.exchange_ratio === undefined) {
    const shareCount = /(\d+(?:\.\d+)?)\s+(?:shares? of|of a share of)\s+[\w\s’'.]{0,30}?stock/i.exec(upfront);
    if (shareCount) {
      s.exchange_ratio = Number(shareCount[1]);
      notes.push('exchange_ratio_from_share_count');
    }
  }
  // "increase the cash component ... to $227.25 per share, or 45% of the
  // total consideration of $505 per share" states a leg AND the package total
  // in ONE row. The signed consideration_mix schema has no field for a
  // package total, so the total is represented the only faithful way the
  // schema allows: as the complementary stock leg (505 − 227.25). Without
  // this the row published $227.25 as the whole deal.
  // REPORTED TO BEN: a `total_consideration_per_share` field would let this
  // row state the $505 directly instead of by subtraction.
  if (s.stock_per_share === undefined && Number.isFinite(s.cash_per_share)) {
    const total = /\btotal (?:consideration|purchase price|merger consideration)\s+of\s+\$\s*([\d,]+(?:\.\d+)?)/i.exec(t);
    if (total) {
      const totalValue = Number(total[1].replace(/,/g, ''));
      if (Number.isFinite(totalValue) && totalValue > s.cash_per_share) {
        s.stock_per_share = Math.round((totalValue - s.cash_per_share) * 10000) / 10000;
        notes.push('stock_leg_derived_from_stated_total');
      }
    }
  }
  if (!Object.keys(s).length) return { struct: null, notes: ['no_parsable_sub_value'] };
  return { struct: assertSignedStruct('consideration_mix', s), notes };
}

/** cvr → {milestones[], cap, transferability}. */
function parseCvr(row) {
  const t = row.value_text || '';
  const notes = [];
  const s = {};

  if (/non-?tradeable|non-?transferable|unregistered/i.test(t)) s.transferability = 'non_transferable';
  else if (/\btradeable|transferable\b/i.test(t)) s.transferability = 'transferable';

  const isAggregate = row.value_unit === 'usd' || /\$[\d.,]+\s*(billion|million)/i.test(t);
  const range = RANGE_RE.exec(t);
  let cap = null;
  if (range) {
    cap = Number(range[2].replace(/,/g, ''));
    notes.push('cap_from_range_high');
  } else if (Number.isFinite(row.value_numeric)) {
    cap = row.value_numeric;
  } else {
    const ms = allMoney(t);
    if (ms.length) cap = ms[0].value;
  }

  if (!Number.isFinite(cap)) {
    // A CVR row with no amount (e.g. "the contingent value rights be
    // non-transferable and unregistered") still carries its terms; it just
    // yields no component. Never a zero.
    if (!Object.keys(s).length) return { struct: null, notes: ['no_parsable_amount'] };
    notes.push('terms_only_no_amount');
    return { struct: assertSignedStruct('cvr', s), notes };
  }

  s.cap = cap;
  const trigger = /\b(?:upon|on the earlier of|for)\b([\s\S]{3,220})$/i.exec(t);
  s.milestones = [{
    trigger: trigger ? trigger[1].replace(/\s+/g, ' ').trim() : 'unspecified milestones',
    amount: cap,
    // unit is the discriminator that keeps a $4 BILLION aggregate CVR from
    // being read as $4.00 per share (the recorded Metsera bug).
    unit: isAggregate ? 'usd' : 'usd_per_share',
    deadline: deadline(t),
  }];
  if (isAggregate) notes.push('aggregate_cvr_not_per_share');
  return { struct: assertSignedStruct('cvr', s), notes };
}

/** collar → {width_pct, structure, reference_metric, reference_window_days,
 *  floor_price, cap_price}. */
function parseCollar(row) {
  const t = row.value_text || '';
  const notes = [];
  const s = {};
  const width = /(\d+(?:\.\d+)?)\s*%\s*(symmetrical|asymmetrical)?\s*collar/i.exec(t);
  if (width) {
    s.width_pct = Number(width[1]);
    if (width[2]) s.structure = width[2].toLowerCase();
  } else if (row.value_unit === 'pct' && Number.isFinite(row.value_numeric)) {
    s.width_pct = row.value_numeric;
  }
  if (!s.structure && /\bsymmetrical\b/i.test(t)) s.structure = 'symmetrical';
  else if (!s.structure && /\basymmetrical\b/i.test(t)) s.structure = 'asymmetrical';

  // "a collar range of $42.50 to $61.15" / "a collar fixed on January 23,
  // 2026 of $37.99 to $60.13"
  const band = /collar[^$]{0,60}\$\s*([\d,.]+)\s*(?:to|and|–|—|-)\s*\$\s*([\d,.]+)/i.exec(t);
  if (band) {
    s.floor_price = Number(band[1].replace(/,/g, ''));
    s.cap_price = Number(band[2].replace(/,/g, ''));
  }
  if (/\bVWAP\b/i.test(t)) s.reference_metric = 'vwap';
  else if (/closing price/i.test(t)) s.reference_metric = 'closing_price';
  const win = /(\d+)[- ]day\s+(?:VWAP|average)/i.exec(t);
  if (win) s.reference_window_days = Number(win[1]);

  if (!Object.keys(s).length) return { struct: null, notes: ['no_parsable_sub_value'] };
  return { struct: assertSignedStruct('collar', s), notes };
}

/* --------------------------- term_key correction -------------------------- */

/**
 * Ben's original bug class: a target- or sponsor-paid SPECIAL DIVIDEND
 * recorded as a price (`price_per_share`) or as `other`. The economics are a
 * consideration_mix sub-value, not a price. The correction moves the row to a
 * term_key that is ALREADY in the signed vocabulary — no minting — and is
 * applied with a row_version bump + l2_revisions row like any other substrate
 * change.
 * @returns {string|null} corrected term_key, or null to keep as-is
 */
function correctedTermKey(row) {
  if (row.term_key === 'consideration_mix') return null;
  if (!['price_per_share', 'other'].includes(row.term_key)) return null;
  if (!isSpecialDividend(row)) return null;
  return 'consideration_mix';
}

/* -------------------------------- entry point ----------------------------- */

/**
 * Canonical JSON (keys sorted at every level). Postgres `jsonb` does not
 * preserve key order, so "did this row change?" must be asked of canonical
 * content — otherwise every replay rewrites every row and idempotency can
 * never be proved.
 */
function canonical(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const PARSERS = {
  price_per_share: parsePricePerShare,
  aggregate_value: parseAggregateValue,
  consideration_mix: parseConsiderationMix,
  cvr: parseCvr,
  collar: parseCollar,
};

const ECONOMICS_TERM_KEYS = Object.keys(PARSERS);

/**
 * Enrich one position row.
 * @param {object} row - live positions row
 * @param {Array} siblings - the other rows in the same proposal_group_id
 * @returns {{term_key, value_struct, notes, changed}} — value_struct null
 *   means "not derivable from this row" (a GAP, reported; never a zero and
 *   never a guess).
 */
function enrichPosition(row, siblings = []) {
  const termKey = correctedTermKey(row) || row.term_key;
  const parser = PARSERS[termKey];
  if (!parser) return { term_key: row.term_key, value_struct: null, notes: ['not_an_economics_term'], changed: false };
  const { struct, notes } = parser(row, siblings);
  const changed =
    termKey !== row.term_key ||
    canonical(struct || null) !== canonical(row.value_struct || null);
  return { term_key: termKey, value_struct: struct, notes, changed };
}

module.exports = {
  POSITION_STRUCTS_VERSION,
  ECONOMICS_TERM_KEYS,
  enrichPosition,
  canonical,
  correctedTermKey,
  isSpecialDividend,
  dividendPayer,
  perShareAmount,
  parsePricePerShare,
  parseAggregateValue,
  parseConsiderationMix,
  parseCvr,
  parseCollar,
  assertSignedStruct,
  money,
  allMoney,
  deadline,
};
