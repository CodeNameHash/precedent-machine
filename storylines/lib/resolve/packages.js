// WP-V5-013 (step 9) — deterministic consideration-package builder.
// REBUILD-ROADMAP II.3 (binding):
//   - Substrate: `positions` rows are the ONLY place economics are written.
//   - `consideration_packages` is a PROJECTION materialized by this builder
//     from position rows, never written independently, never overlayable.
//   - Component shape: {form: cash|stock|cvr|earnout|special_dividend|
//     preferred, amount|range, unit: usd|usd_per_share|ratio|pct_ownership|
//     pct_premium, per_share_or_aggregate, payer, contingency, deadline,
//     reference_price}.
//   - Headline values are ALWAYS derived with _basis (formula + cited inputs
//     = position row ids, never bare numbers — II.7 envelope), never naked.
//   - Authority order for any economic fact: agreements lineage > action/
//     position substrate > package projection — read the highest available
//     authority and ONLY one (exported here for the query compiler + UI).
//
// Split mirrors lib/mapping/map-corpus.js: buildPackages is PURE (position
// rows in, plan out — unit-testable, no DB); emitPlanSql renders the plan as
// idempotent SQL for application through the Supabase MCP.
//
// Golden gate (VII.3 step 9, pre-registered in tests/gold/economics/):
//   Metsera — 62.20 as special-dividend component (payer=target), CVR
//   milestone schedule, no double-count (headline 62.20 derived, never
//   86.20/86.68/90.68); Dyax — cvr present=true, headline 37.30; Kraft —
//   non-per-share represented, headline null WITH typed reason.

'use strict';

const { sha256Hex, deterministicUuid } = require('../mapping/lineage');

const PACKAGE_BUILDER_VERSION = 'packages-v1.0.0';

// II.3 closed vocabularies (guarded at build time — a component outside these
// sets is a builder bug, not data).
const COMPONENT_FORMS = ['cash', 'stock', 'cvr', 'earnout', 'special_dividend', 'preferred'];
const COMPONENT_UNITS = ['usd', 'usd_per_share', 'ratio', 'pct_ownership', 'pct_premium'];
const VALUE_BASES = ['nominal', 'npv', 'implied_at_reference'];

// Term keys this builder consumes as consideration (value_struct shapes per
// db/seeds/vocab/term-value-schemas.json). Every other term_key in the
// proposal group is carried as a package-level condition ref, never dropped
// and never a component (fees are not consideration, even when used as
// sweeteners inside a bid — corpus-mapping economics verdict).
const CONSIDERATION_TERM_KEYS = new Set([
  'price_per_share',
  'aggregate_value',
  'consideration_mix',
  'cvr',
  'collar',
]);

// II.9 / II.3: contingent forms never enter the headline sum.
const CONTINGENT_FORMS = new Set(['cvr', 'earnout']);

/* --------------------------- lineage identity ---------------------------- */

/**
 * DETERMINISM RULE (migration 202607241005 F5 comment): lineage_key is the
 * hash of (deal_id, proposal_group_id, as_of_action_id) — derived from the
 * builder's inputs alone, so a rebuild over unchanged substrate reproduces
 * the same key and supersedes rather than duplicates.
 */
function packageLineageKey(dealId, proposalGroupId, asOfActionId) {
  return sha256Hex(['pkg', dealId, proposalGroupId || '', asOfActionId || ''].join('|'));
}

/* ---------------------------- struct readers ----------------------------- */

function structOf(position) {
  // Positions store typed sub-values against their term's value_schema
  // (term-value-schemas.json §H contract). Accept both `value_struct` (v5)
  // and legacy `attrs`/inline shapes defensively; verbatim stays on
  // value_text either way.
  return position.value_struct || position.attrs || {};
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/* --------------------------- component mapping --------------------------- */

function baseComponent(form, position, over) {
  const c = {
    form,
    unit: null,
    per_share_or_aggregate: 'per_share',
    payer: 'acquirer',
    contingency: null,
    deadline: null,
    reference_price: null,
    _from_position_ids: [position.id],
    // the extraction this leg came from — two firm legs of the same form from
    // ONE mention are share classes, not additive legs (deriveHeadline 0a)
    _from_mention_ids: [position.mention_id || null],
    ...over,
  };
  if (!COMPONENT_FORMS.includes(c.form)) throw new Error(`packages: unknown component form ${c.form}`);
  if (c.unit && !COMPONENT_UNITS.includes(c.unit)) throw new Error(`packages: unknown unit ${c.unit}`);
  return c;
}

/* --------------------------- package restatements ------------------------- */

/**
 * A price_per_share row carrying ONLY `amount_high` is not a component — it
 * is the filing restating the package as a whole. Two very different things
 * wear that shape, and confusing them reproduces two different bugs:
 *
 *   STATED_PACKAGE_TOTAL — "$505 per TopBuild share" alongside legs of
 *     $227.25 cash and 11.110 QXO shares. This is the AUTHORITATIVE headline:
 *     the legs are its decomposition. Dropping it (the defect this fixes)
 *     published $227.25 — the cash leg alone — as the headline, with an empty
 *     excluded[] claiming the sum was complete.
 *
 *   CONTINGENT_CEILING — "up to $86.20 per share", which is upfront plus the
 *     maximum CVR payout. Promoting THIS to a headline is the original
 *     86.20/86.68/90.68 double-count. It is recorded as a ceiling and never
 *     summed, never published as the headline.
 *
 * The discriminator is deliberately conservative — a restatement is a ceiling
 * if ANY of these hold, and only a total if none do:
 *   (a) the text says "up to";
 *   (b) the package itself carries a contingent component;
 *   (c) the DEAL states contingent consideration on the same date — the
 *       decisive case, because a CVR and the ceiling that includes it are
 *       often filed as two different proposal groups (Metsera's $86.20
 *       ceiling and its $24.00 CVR are one proposal, two groups).
 */
const CEILING_TEXT_RE = /\bup to\b/i;
const RESTATEMENT_KINDS = ['stated_package_total', 'contingent_ceiling'];

function isRestatement(position) {
  const s = structOf(position);
  return position.term_key === 'price_per_share' && !isNum(s.amount) && isNum(s.amount_high);
}

function restatementKind(position, { hasContingentComponent, contingentDatesInDeal }) {
  if (CEILING_TEXT_RE.test(position.value_text || '')) return 'contingent_ceiling';
  if (hasContingentComponent) return 'contingent_ceiling';
  if (position.stated_on && contingentDatesInDeal.has(position.stated_on)) return 'contingent_ceiling';
  return 'stated_package_total';
}

/** price_per_share → cash component (range via amount_high). */
function fromPricePerShare(position) {
  const s = structOf(position);
  const out = [];
  if (!isNum(s.amount)) return out; // restatement — handled by deriveHeadline, not as a component
  const over = {
    unit: 'usd_per_share',
    reference_price: isNum(s.reference_price) ? s.reference_price : null,
    value_basis: VALUE_BASES.includes(s.value_basis) ? s.value_basis : 'nominal',
  };
  if (isNum(s.amount_high)) out.push(baseComponent('cash', position, { ...over, range: { low: s.amount, high: s.amount_high } }));
  else out.push(baseComponent('cash', position, { ...over, amount: s.amount }));
  return out;
}

/** aggregate_value → aggregate cash component. */
function fromAggregateValue(position) {
  const s = structOf(position);
  if (!isNum(s.amount)) return [];
  const over = { unit: 'usd', per_share_or_aggregate: 'aggregate', value_basis: 'nominal' };
  if (isNum(s.amount_high)) return [baseComponent('cash', position, { ...over, range: { low: s.amount, high: s.amount_high } })];
  return [baseComponent('cash', position, { ...over, amount: s.amount })];
}

/** consideration_mix → one component per populated sub-value. */
function fromConsiderationMix(position) {
  const s = structOf(position);
  const out = [];
  if (isNum(s.cash_per_share)) {
    out.push(baseComponent('cash', position, { unit: 'usd_per_share', amount: s.cash_per_share, value_basis: 'nominal' }));
  }
  if (isNum(s.exchange_ratio)) {
    out.push(baseComponent('stock', position, { unit: 'ratio', amount: s.exchange_ratio }));
  }
  if (isNum(s.stock_per_share)) {
    // implied per-share value of the stock leg — implied, never nominal (II.3)
    out.push(baseComponent('stock', position, { unit: 'usd_per_share', amount: s.stock_per_share, value_basis: 'implied_at_reference' }));
  }
  if (isNum(s.special_dividend_per_share)) {
    out.push(baseComponent('special_dividend', position, {
      unit: 'usd_per_share',
      amount: s.special_dividend_per_share,
      payer: s.special_dividend_payer || null, // F13: target|acquirer|sponsor — never defaulted to acquirer
      value_basis: 'nominal',
    }));
  }
  if (isNum(s.pro_forma_ownership_pct)) {
    out.push(baseComponent('stock', position, {
      unit: 'pct_ownership',
      amount: s.pro_forma_ownership_pct,
      per_share_or_aggregate: 'aggregate',
    }));
  }
  return out;
}

/** cvr → contingent component: range {0, cap|Σmilestones}, milestone schedule. */
function fromCvr(position) {
  const s = structOf(position);
  const milestones = Array.isArray(s.milestones) ? s.milestones : [];
  const perShare = milestones.every((m) => !m.unit || m.unit === 'usd_per_share');
  const summed = milestones.reduce((acc, m) => (isNum(m.amount) ? acc + m.amount : acc), 0);
  const high = isNum(s.cap) ? s.cap : summed || null;
  if (high === null) return [];
  const deadlines = milestones.map((m) => m.deadline).filter(Boolean).sort();
  return [
    baseComponent('cvr', position, {
      unit: perShare ? 'usd_per_share' : 'usd',
      per_share_or_aggregate: perShare ? 'per_share' : 'aggregate',
      range: { low: 0, high },
      contingency: {
        kind: 'milestone_schedule',
        milestones: milestones.map((m) => ({
          trigger: m.trigger,
          amount: m.amount,
          unit: m.unit || 'usd_per_share',
          deadline: m.deadline || null,
        })),
      },
      deadline: deadlines.length ? deadlines[deadlines.length - 1] : null,
    }),
  ];
}

const COMPONENT_MAPPERS = {
  price_per_share: fromPricePerShare,
  aggregate_value: fromAggregateValue,
  consideration_mix: fromConsiderationMix,
  cvr: fromCvr,
};

/** collar attaches to the group's stock component as contingency, or (no
 *  stock component) lands as a package condition — never silently dropped. */
function attachCollar(components, position) {
  const s = structOf(position);
  const collar = { kind: 'collar', ...s };
  const stock = components.find((c) => c.form === 'stock' && c.unit !== 'pct_ownership');
  if (stock) {
    stock.contingency = collar;
    stock._from_position_ids.push(position.id);
    return true;
  }
  return false;
}

/* --------------------------- headline derivation ------------------------- */

/**
 * Headline rules (deterministic, documented order — the golden fixtures pin
 * each branch):
 *   1. Firm per-share candidates = non-contingent components with unit
 *      usd_per_share (cash, special_dividend, valued stock legs). CVR/earnout
 *      are NEVER candidates (contingent_component_excluded_from_headline —
 *      the Metsera 86.68/90.68 double-count guard).
 *   2. Any unvalued stock component (unit ratio or pct_ownership) in the
 *      package ⇒ headline null, reason 'unvalued_stock_component' — a partial
 *      sum (e.g. Kraft's 12.50 sponsor dividend alone) would misstate the
 *      package.
 *   3. No candidates: reason 'aggregate_only' if an aggregate component
 *      exists, else 'no_per_share_value_components'.
 *   4. Any candidate stated as a range ⇒ headline null, reason
 *      'range_component' (a point headline from a range is invention).
 *   5. Candidates mixing value_basis ⇒ headline null, reason
 *      'mixed_value_basis' (II.9: a stat/value never mixes nominal|npv|
 *      implied).
 *   6. Else headline = Σ candidates, value_basis = the shared basis,
 *      headline_basis = {formula, inputs: position row ids, excluded:
 *      [{position_id, reason}]}. Never naked: a non-null headline always
 *      carries resolvable inputs; a null headline always carries null_reason.
 *
 * TWO RULES RUN BEFORE ALL OF THAT (added after the live run published
 * partial sums as headlines):
 *   0a. TIERED / ALTERNATIVE PRICES ARE NEVER SUMMED. Two firm per-share
 *       components of the same form extracted from ONE mention are share
 *       CLASSES, not legs: "$7.50 per share for all shares owned by Dell and
 *       $9.00 per share for all other shares" is a two-tier structure whose
 *       blended price is neither $7.50, $9.00, nor $16.50. Typed null.
 *   0b. A STATED PACKAGE TOTAL OUTRANKS THE COMPONENT SUM. When the filing
 *       states the package per-share value itself, that is the headline and
 *       the components are its decomposition. If the two disagree, the
 *       discrepancy is DISCLOSED in headline_basis — the package may never
 *       publish a sum with an empty excluded[] while a larger stated total
 *       sits unused in its own inputs.
 *       A restatement equal to one of the legs is a duplicate filing of that
 *       leg, not a total, and is ignored (Covance filed "$75.76 in cash"
 *       twice; the package is $75.76 PLUS 0.2686 of a LabCorp share).
 */
function deriveHeadline(components, restatements = []) {
  const excluded = [];
  const candidates = [];
  let unvalued = false;
  let hasAggregate = false;

  for (const c of components) {
    const ids = c._from_position_ids;
    if (CONTINGENT_FORMS.has(c.form)) {
      excluded.push(...ids.map((id) => ({ position_id: id, reason: 'contingent_component_excluded_from_headline' })));
      continue;
    }
    if (c.unit === 'ratio') {
      unvalued = true;
      excluded.push(...ids.map((id) => ({ position_id: id, reason: 'exchange_ratio_without_reference_price' })));
      continue;
    }
    if (c.unit === 'pct_ownership') {
      unvalued = true;
      excluded.push(...ids.map((id) => ({ position_id: id, reason: 'ownership_split_is_aggregate_not_per_share' })));
      continue;
    }
    if (c.per_share_or_aggregate === 'aggregate' || c.unit === 'usd') {
      hasAggregate = true;
      excluded.push(...ids.map((id) => ({ position_id: id, reason: 'aggregate_component_not_per_share' })));
      continue;
    }
    candidates.push(c);
  }

  const nullHeadline = (reason) => ({
    headline_per_share: null,
    value_basis: null,
    headline_basis: {
      formula: null,
      null_reason: reason,
      inputs: [],
      excluded: excluded.concat(
        candidates.flatMap((c) => c._from_position_ids.map((id) => ({ position_id: id, reason: 'partial_sum_would_misstate_package' })))
      ),
    },
  });

  /* ---- 0b. a stated package total outranks any sum of its own legs ------- */
  const ceilings = restatements.filter((r) => r.kind === 'contingent_ceiling');
  const firmSum = candidates.reduce((acc, c) => acc + (isNum(c.amount) ? c.amount : 0), 0);
  const totals = restatements
    .filter((r) => r.kind === 'stated_package_total')
    // a restatement that equals a leg is that leg filed twice, not a total
    .filter((r) => !candidates.some((c) => isNum(c.amount) && Math.abs(c.amount - r.amount) < 1e-6));

  if (totals.length) {
    // Deterministic when a group restates itself more than once: the largest
    // stated total is the package; the others are cited alongside it.
    const top = totals.slice().sort((a, b) => b.amount - a.amount || (a.position_id < b.position_id ? -1 : 1))[0];
    const legBases = [...new Set(candidates.map((c) => c.value_basis || 'nominal'))];
    const unaccounted = candidates.length ? Math.abs(firmSum - top.amount) > 1e-6 : false;
    // A total that covers a leg we could not value in dollars — an exchange
    // ratio, an ownership split, or a gap between the legs and the total —
    // depends on a market price, so it is an implied value and says so. Only
    // a total whose legs are fully valued in one basis inherits that basis.
    const basis = (unvalued || unaccounted || legBases.length > 1)
      ? 'implied_at_reference'
      : legBases.length === 1 ? legBases[0] : 'nominal';
    const legExclusions = candidates.flatMap((c) =>
      c._from_position_ids.map((id) => ({ position_id: id, reason: 'component_of_stated_total' })));
    const basisOut = {
      formula: 'stated_package_total',
      inputs: totals.map((r) => r.position_id),
      excluded: excluded.concat(legExclusions),
    };
    if (ceilings.length) basisOut.contingent_ceiling = ceilings.map((r) => ({ position_id: r.position_id, amount: r.amount }));
    if (candidates.length && Math.abs(firmSum - top.amount) > 1e-6) {
      // Never silent: the stated total and the legs we could value disagree,
      // usually because a leg is an unvalued exchange ratio.
      basisOut.discrepancy = {
        stated_total: top.amount,
        valued_component_sum: Math.round(firmSum * 10000) / 10000,
        unaccounted: Math.round((top.amount - firmSum) * 10000) / 10000,
        note: 'headline is the filing\'s own stated package total; the valued legs do not sum to it',
      };
    }
    return {
      headline_per_share: Math.round(top.amount * 10000) / 10000,
      value_basis: basis,
      headline_basis: basisOut,
    };
  }

  // A contingent ceiling never becomes a headline, but it is never dropped
  // either — it rides along on every branch below.
  const withCeiling = (out) => {
    if (ceilings.length) {
      out.headline_basis.contingent_ceiling = ceilings.map((r) => ({ position_id: r.position_id, amount: r.amount }));
      out.headline_basis.excluded = out.headline_basis.excluded.concat(
        ceilings.map((r) => ({ position_id: r.position_id, reason: 'package_ceiling_includes_contingent_consideration' }))
      );
    }
    return out;
  };

  if (unvalued) return withCeiling(nullHeadline('unvalued_stock_component'));
  if (!candidates.length) return withCeiling(nullHeadline(hasAggregate ? 'aggregate_only' : 'no_per_share_value_components'));
  if (candidates.some((c) => c.range)) return withCeiling(nullHeadline('range_component'));

  /* ---- 0a. tiered / alternative prices are classes, not legs ------------- */
  const byMentionForm = new Map();
  for (const c of candidates) {
    for (const m of c._from_mention_ids || []) {
      if (!m) continue;
      const k = `${m}|${c.form}`;
      byMentionForm.set(k, (byMentionForm.get(k) || 0) + 1);
    }
  }
  if ([...byMentionForm.values()].some((n) => n > 1)) {
    return withCeiling(nullHeadline('tiered_or_alternative_consideration'));
  }

  const bases = [...new Set(candidates.map((c) => c.value_basis || 'nominal'))];
  if (bases.length > 1) return withCeiling(nullHeadline('mixed_value_basis'));

  const sum = firmSum;
  return withCeiling({
    headline_per_share: Math.round(sum * 10000) / 10000,
    value_basis: bases[0],
    headline_basis: {
      formula: 'sum(firm_per_share_components)',
      inputs: candidates.flatMap((c) => c._from_position_ids),
      excluded,
    },
  });
}

/* ------------------------------ the builder ------------------------------ */

/**
 * PURE deterministic builder: current position rows in → package plan out.
 * @param {Array} positions - substrate rows: {id, deal_id, term_key,
 *   value_text, value_struct, proposal_group_id, action_id?, stated_on?,
 *   superseded_at?}. Superseded rows are ignored (projection reads current
 *   substrate only).
 * @param {object} opts - {dealId, asOfActionIds?: {proposal_group_id →
 *   action_id}} — as_of_action_id defaults to the owning action of the
 *   group's latest-stated position.
 * @returns {{dealId, builderVersion, packages: Array}}
 */
function buildPackages(positions, { dealId, asOfActionIds = {} } = {}) {
  const current = (positions || []).filter(
    (p) => !p.superseded_at && (!dealId || p.deal_id === dealId)
  );
  const groups = new Map();
  for (const p of current) {
    const g = p.proposal_group_id || `ungrouped:${p.id}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  }

  // Deal-scoped contingency dates: a CVR and the ceiling that includes it are
  // routinely filed as two separate proposal groups on the same day, so
  // "is this restatement a ceiling?" cannot be answered from inside one group.
  const contingentDatesInDeal = new Set(
    current.filter((p) => p.term_key === 'cvr' && p.stated_on).map((p) => p.stated_on)
  );

  const packages = [];
  // deterministic group order: by earliest stated_on then group id
  const ordered = [...groups.entries()].sort((a, b) => {
    const da = a[1].map((p) => p.stated_on || '').sort()[0] || '';
    const db = b[1].map((p) => p.stated_on || '').sort()[0] || '';
    return da < db ? -1 : da > db ? 1 : a[0] < b[0] ? -1 : 1;
  });

  for (const [groupId, rows] of ordered) {
    const considered = rows.filter((p) => CONSIDERATION_TERM_KEYS.has(p.term_key));
    if (!considered.length) continue; // group carries no consideration — no package

    // deterministic row order inside the group: term_key then id
    considered.sort((a, b) => (a.term_key === b.term_key ? (a.id < b.id ? -1 : 1) : a.term_key < b.term_key ? -1 : 1));

    const components = [];
    const conditions = [];
    const restatementRows = [];
    let validUntil = null;
    const collarRows = [];

    for (const p of considered) {
      if (p.term_key === 'collar') {
        collarRows.push(p);
        continue;
      }
      if (isRestatement(p)) {
        restatementRows.push(p);
        continue; // a restatement of the package is not a leg of it
      }
      components.push(...COMPONENT_MAPPERS[p.term_key](p));
      const s = structOf(p);
      if (s.valid_until && (!validUntil || s.valid_until < validUntil)) validUntil = s.valid_until;
    }
    for (const p of collarRows) {
      if (!attachCollar(components, p)) {
        conditions.push({ kind: 'collar_without_stock_component', position_id: p.id, term_key: 'collar' });
      }
    }
    // non-consideration terms stated as part of the same proposal → conditions
    for (const p of rows) {
      if (!CONSIDERATION_TERM_KEYS.has(p.term_key)) {
        conditions.push({ kind: 'stated_with_proposal', position_id: p.id, term_key: p.term_key });
      }
    }

    // A group may consist of nothing but the filing's own statement of the
    // package ("$390 per share", "an all-stock transaction"). That is a real
    // package with a real headline and no decomposed legs — dropping it lost
    // TopBuild's opening offer entirely.
    const hasContingentComponent = components.some((c) => CONTINGENT_FORMS.has(c.form));
    const restatements = restatementRows.map((p) => ({
      position_id: p.id,
      amount: structOf(p).amount_high,
      kind: restatementKind(p, { hasContingentComponent, contingentDatesInDeal }),
    }));
    if (!components.length && !restatements.length) continue;

    const headline = deriveHeadline(components, restatements);
    const latest = [...considered].sort((a, b) =>
      (a.stated_on || '') < (b.stated_on || '') ? -1 : (a.stated_on || '') > (b.stated_on || '') ? 1 : 0
    );
    const asOf = asOfActionIds[groupId] || latest[latest.length - 1].action_id || null;
    const proposalGroupId = groupId.startsWith('ungrouped:') ? null : groupId;
    const lineageKey = packageLineageKey(dealId, proposalGroupId, asOf);

    // publish shape: components without the private accumulation field
    const publicComponents = components.map(({ _from_position_ids, _from_mention_ids, ...c }) => ({
      ...c,
      _basis: { inputs: _from_position_ids }, // II.7: inputs are row ids, never bare numbers
    }));

    packages.push({
      id: deterministicUuid(`package:${lineageKey}`),
      deal_id: dealId,
      proposal_group_id: proposalGroupId,
      as_of_action_id: asOf,
      components: publicComponents,
      headline_per_share: headline.headline_per_share,
      headline_basis: headline.headline_basis,
      value_basis: headline.value_basis,
      valid_until: validUntil,
      conditions,
      _basis: {
        builder: PACKAGE_BUILDER_VERSION,
        formula: headline.headline_basis.formula,
        inputs: considered.map((p) => p.id),
      },
      lineage_key: lineageKey,
      cvr_present: components.some((c) => c.form === 'cvr'),
    });
  }

  return { dealId, builderVersion: PACKAGE_BUILDER_VERSION, packages };
}

/* ---------------------------- authority order ---------------------------- */

// II.3: agreements lineage > action/position substrate > package projection.
// Executors and the UI import THIS — one read path, highest available
// authority, and only one.
const AUTHORITY_ORDER = ['agreements', 'substrate', 'projection'];

/**
 * @param {object} sources - {agreements?, substrate?, projection?} — each a
 *   value (any non-undefined/non-null) or null when that authority has no
 *   answer for the fact.
 * @returns {{value, authority}|{value: null, authority: null}} the single
 *   highest-authority answer; lower authorities are never merged in.
 */
function readEconomicFact(sources = {}) {
  for (const authority of AUTHORITY_ORDER) {
    const v = sources[authority];
    if (v !== null && v !== undefined) return { value: v, authority };
  }
  return { value: null, authority: null };
}

/* ------------------------------ SQL emission ----------------------------- */

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const qn = (v) => (v === null || v === undefined ? 'null' : String(v));
const qj = (v) => (v === null || v === undefined ? 'null' : `${q(JSON.stringify(v))}::jsonb`);
const CURRENT = 'superseded_by_id is null and superseded_at is null';

/**
 * Idempotent SQL for one deal's package plan (mirrors lib/mapping/map-corpus
 * emitPlanSql). Upserts key on v5_consideration_packages_lineage_current_uq;
 * re-running unchanged content is a no-op. NOTE: consideration_packages is an
 * L3-style PROJECTION (derived, disposable, rebuildable from positions) — it
 * is not on the l2_revisions enumerated list, so no revision rows are
 * emitted; lineage supersede semantics carry its history.
 */
function emitPlanSql(plan, { runId } = {}) {
  const run = runId || deterministicUuid(`run:packages:${plan.dealId}:${plan.builderVersion}`);
  const out = [];
  out.push(`-- consideration packages for deal ${plan.dealId} (${plan.builderVersion})`);
  out.push(`-- GENERATED by lib/resolve/packages.js emitPlanSql — idempotent; safe to re-run.`);
  out.push(`-- DERIVED PROJECTION (II.3): never hand-edit; fix the substrate position row and rebuild.`);
  out.push('begin;');
  out.push('');
  out.push(
    `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, finished_at, status, output_counts, notes)\n` +
      `values (${q(run)}, 'resolve', ${q(plan.dealId)}, ${qj({ builder: plan.builderVersion })}, ${q(plan.builderVersion)}, now(), 'ok', ${qj({ packages: plan.packages.length })}, 'package-builder (sql-out)')\n` +
      `on conflict (run_id) do nothing;`
  );
  out.push('');
  for (const p of plan.packages) {
    const { cvr_present, ...row } = p; // cvr_present is a plan-level flag, not a column
    out.push(
      `insert into consideration_packages\n` +
        `  (id, deal_id, proposal_group_id, as_of_action_id, components, headline_per_share,\n` +
        `   headline_basis, value_basis, valid_until, conditions, _basis, lineage_key, produced_by_run_id)\n` +
        `values (${q(row.id)}, ${q(row.deal_id)}, ${q(row.proposal_group_id)}, ${q(row.as_of_action_id)}, ${qj(row.components)}, ${qn(row.headline_per_share)},\n` +
        `        ${qj(row.headline_basis)}, ${q(row.value_basis)}, ${q(row.valid_until)}, ${qj(row.conditions)}, ${qj(row._basis)}, ${q(row.lineage_key)}, ${q(run)})\n` +
        `on conflict (lineage_key) where ${CURRENT}\n` +
        `do update set components = excluded.components, headline_per_share = excluded.headline_per_share,\n` +
        `  headline_basis = excluded.headline_basis, value_basis = excluded.value_basis,\n` +
        `  valid_until = excluded.valid_until, conditions = excluded.conditions, _basis = excluded._basis,\n` +
        `  produced_by_run_id = excluded.produced_by_run_id\n` +
        `where (consideration_packages.components, consideration_packages.headline_per_share, consideration_packages.headline_basis)\n` +
        `  is distinct from (excluded.components, excluded.headline_per_share, excluded.headline_basis);`
    );
    out.push('');
  }
  out.push('commit;');
  out.push('');
  return out.join('\n');
}

module.exports = {
  PACKAGE_BUILDER_VERSION,
  COMPONENT_FORMS,
  COMPONENT_UNITS,
  VALUE_BASES,
  CONSIDERATION_TERM_KEYS,
  AUTHORITY_ORDER,
  buildPackages,
  isRestatement,
  restatementKind,
  RESTATEMENT_KINDS,
  readEconomicFact,
  packageLineageKey,
  emitPlanSql,
  // exported for tests
  deriveHeadline,
};
