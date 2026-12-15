// WP-V5-013/013c — regression suite for the economics substrate enricher
// (scripts/econ/position-structs.js).
//
// Every case below is a shape that was actually in the live 12-deal ledger
// and that, parsed naively, reproduces a recorded bug: a special dividend
// stored as a price, a package ceiling stored as a component, a CVR's own
// "in cash" figure harvested as the upfront, or one payment filed twice and
// summed twice. The texts are verbatim from the corpus.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  enrichPosition, correctedTermKey, isSpecialDividend, dividendPayer,
  parsePricePerShare, parseConsiderationMix, parseCvr, parseCollar, parseAggregateValue,
  assertSignedStruct, deadline,
} = require('../../scripts/econ/position-structs');
const { buildPackages } = require('../../lib/resolve/packages');

let seq = 0;
function row(over) {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    deal_id: 'deal',
    term_key: 'price_per_share',
    value_text: '',
    value_numeric: null,
    value_unit: null,
    value_struct: null,
    proposal_group_id: 'group',
    action_id: 'action',
    stated_on: '2025-01-01',
    row_version: 1,
    ...over,
  };
}

/* ------------------ Ben's original bug: dividend ≠ price ------------------ */

test('a target-paid special dividend recorded as `other` becomes a consideration_mix dividend, never a price', () => {
  const r = row({
    term_key: 'other',
    value_text: 'Metsera would pay a dividend of $62.20 in cash per share of Metsera common stock',
    value_numeric: 62.2,
    value_unit: 'usd_per_share',
  });
  assert.equal(correctedTermKey(r), 'consideration_mix');
  const out = enrichPosition(r, []);
  assert.equal(out.term_key, 'consideration_mix');
  assert.deepEqual(out.value_struct, { special_dividend_per_share: 62.2, special_dividend_payer: 'target' });
  assert.equal(out.value_struct.amount, undefined, 'a dividend never becomes a price amount');
});

test('the Novo preferred-funded structure is a target-paid dividend, not acquirer cash', () => {
  const r = row({
    term_key: 'consideration_mix',
    value_text:
      "Novo Nordisk would pay Metsera $62.20 in cash per share of Metsera common stock and certain other amounts in exchange for Metsera issuing non-voting preferred stock to Novo Nordisk that represented 50% of the share capital",
    value_numeric: 62.2,
    value_unit: 'usd_per_share',
  });
  const out = enrichPosition(r, []);
  assert.equal(out.value_struct.special_dividend_per_share, 62.2);
  assert.equal(out.value_struct.special_dividend_payer, 'target');
  assert.equal(out.value_struct.cash_per_share, undefined, 'money paid to the COMPANY is not per-share merger consideration');
});

test('a sponsor-funded dividend is read from its own proposal group, and never defaults to target', () => {
  const price = row({
    value_text: 'a cash payment of $12.50 per share to Kraft’s existing shareholders in the form of a special dividend',
    value_numeric: 12.5,
    value_unit: 'usd_per_share',
  });
  const sponsor = row({
    term_key: 'other',
    value_text: 'a $10 billion additional equity investment by 3G Capital and Berkshire Hathaway in Heinz',
    value_numeric: 1e10,
    value_unit: 'usd',
  });
  const out = enrichPosition(price, [sponsor]);
  assert.equal(out.term_key, 'consideration_mix');
  assert.equal(out.value_struct.special_dividend_payer, 'sponsor');

  // Without the sponsor sibling the payer is UNKNOWN — reported, not guessed.
  const alone = enrichPosition(price, []);
  assert.equal(alone.value_struct.special_dividend_payer, undefined);
  assert.equal(dividendPayer(price.value_text, []).payer, null);
});

test('a pre-closing dividend with no named funder yields no payer (Kraft and Metsera share the words, not the payer)', () => {
  const r = row({
    term_key: 'other',
    value_text: 'receive a pre-closing special cash dividend of $16.50 per share of Kraft common stock',
    value_numeric: 16.5,
    value_unit: 'usd_per_share',
  });
  const out = enrichPosition(r, []);
  assert.equal(out.value_struct.special_dividend_per_share, 16.5);
  assert.equal(out.value_struct.special_dividend_payer, undefined);
});

test('an unquantified dividend is not a dividend component at all', () => {
  const r = row({ term_key: 'other', value_text: 'Party D would offer an unspecified special dividend to the Company’s stockholders' });
  assert.equal(isSpecialDividend(r), false);
  assert.equal(correctedTermKey(r), null);
});

/* -------------------- the 86.20 / 86.68 / 90.68 bug family ---------------- */

test('"up to $N per share" is a ceiling: amount_high only, never a summable component', () => {
  const { struct, notes } = parsePricePerShare(row({
    value_text: 'up to $86.20 per share of Metsera common stock', value_numeric: 86.2, value_unit: 'usd_per_share',
  }), []);
  assert.equal(struct.amount, undefined);
  assert.equal(struct.amount_high, 86.2);
  assert.ok(notes.includes('ceiling_only_no_firm_amount'));
});

test('a price co-stated with a CVR and not self-identified as a leg is the package total, not a component', () => {
  const price = row({ value_text: '$86.20 per share of Metsera common stock', value_numeric: 86.2, value_unit: 'usd_per_share' });
  const cvr = row({ term_key: 'cvr', value_text: 'one non-tradeable CVR representing the right to receive up to $24.00 in cash upon the achievement of certain milestones', value_numeric: 24, value_unit: 'usd_per_share' });
  const { struct } = parsePricePerShare(price, [cvr]);
  assert.equal(struct.amount, undefined);
  assert.equal(struct.amount_high, 86.2);

  const plan = buildPackages([
    { ...price, value_struct: struct },
    { ...cvr, value_struct: parseCvr(cvr).struct },
  ], { dealId: 'deal' });
  assert.equal(plan.packages[0].headline_per_share, null, '86.20 must never be a headline next to its own CVR');
});

test('a price that names itself the cash leg SURVIVES alongside a CVR (Dyax 37.30 + 4.00)', () => {
  const price = row({ value_text: '$37.30 per share in cash', value_numeric: 37.3, value_unit: 'usd_per_share' });
  const cvr = row({ term_key: 'cvr', value_text: '$4.00 per share in cash upon the FDA approval of DX-2930', value_numeric: 4, value_unit: 'usd_per_share' });
  const plan = buildPackages([
    { ...price, value_struct: parsePricePerShare(price, [cvr]).struct },
    { ...cvr, value_struct: parseCvr(cvr).struct },
  ], { dealId: 'deal' });
  const pkg = plan.packages[0];
  assert.equal(pkg.headline_per_share, 37.3);
  assert.equal(pkg.cvr_present, true);
  assert.ok(pkg.headline_basis.excluded.some((e) => e.reason === 'contingent_component_excluded_from_headline'));
});

test('one payment filed twice (price row + mix row) is summed once', () => {
  const price = row({ value_text: '$41.75 per share in cash and 0.907 of a share of Goodyear common stock', value_numeric: 41.75, value_unit: 'usd_per_share' });
  const mix = row({ term_key: 'consideration_mix', value_text: '$41.75 per share in cash and 0.907 of a share of Goodyear common stock', value_numeric: 41.75, value_unit: 'usd_per_share' });
  const { struct } = parsePricePerShare(price, [mix]);
  assert.equal(struct.amount, undefined, 'the price row restates what the mix row decomposes');
  assert.equal(struct.amount_high, 41.75);
});

test('a stated delta is never a level', () => {
  const { struct, notes } = parsePricePerShare(row({
    value_text: 'increase the upfront cash consideration by an additional $3.00 per share in cash',
    value_numeric: 3, value_unit: 'usd_per_share',
  }), []);
  assert.equal(struct, null);
  assert.deepEqual(notes, ['stated_as_delta_not_a_level']);
});

test('a risk-adjusted valuation carries value_basis npv, never nominal', () => {
  const { struct } = parsePricePerShare(row({
    value_text: 'the risk-adjusted net present value of the September 14 Pfizer Proposal per share of Metsera common stock was $51.64 as calculated by Goldman Sachs',
    value_numeric: 51.64, value_unit: 'usd_per_share',
  }), []);
  assert.equal(struct.value_basis, 'npv');
});

/* ------------------------------ mix + CVR legs ---------------------------- */

test('a mix row does not harvest its own CVR leg as the upfront cash', () => {
  const { struct } = parseConsiderationMix(row({
    term_key: 'consideration_mix',
    value_text: '(i) 56.50 in cash plus (ii) one non-tradeable CVR representing the right to receive up to $34.50 in cash upon the achievement of unspecified milestones',
  }), []);
  assert.equal(struct.cash_per_share, 56.5);
});

test('an aggregate CVR is not a per-share CVR (the $4 billion vs $4.00 confusion)', () => {
  const { struct } = parseCvr(row({
    term_key: 'cvr',
    value_text: 'a non-tradable CVR representing the right to receive up to $4 billion based on unspecified milestones',
    value_numeric: 4e9, value_unit: 'usd',
  }));
  assert.equal(struct.cap, 4e9);
  assert.equal(struct.milestones[0].unit, 'usd');
});

test('a CVR milestone deadline is parsed or null — never invented', () => {
  const withDate = parseCvr(row({ term_key: 'cvr', value_text: '$2.50 upon first dosing in a registration trial for MET-097i for weekly dosing by December 31, 2026', value_numeric: 2.5, value_unit: 'usd_per_share' }));
  assert.equal(withDate.struct.milestones[0].deadline, '2026-12-31');
  const without = parseCvr(row({ term_key: 'cvr', value_text: '$4.00 per share in cash upon the FDA approval of DX-2930', value_numeric: 4, value_unit: 'usd_per_share' }));
  assert.equal(without.struct.milestones[0].deadline, null);
  assert.equal(deadline('no date here'), null);
});

test('a CVR stated only as terms yields terms, never a zero cap', () => {
  const { struct } = parseCvr(row({ term_key: 'cvr', value_text: 'the contingent value rights be non-transferable and unregistered' }));
  assert.equal(struct.transferability, 'non_transferable');
  assert.equal(struct.cap, undefined);
});

/* --------------------------- collar + aggregate --------------------------- */

test('collar bands and width are parsed into the signed schema', () => {
  const { struct } = parseCollar(row({
    term_key: 'collar',
    value_text: 'a collar range of $42.50 to $61.15, or representing an approximately 18% symmetrical collar around a midpoint of IonQ’s 10-day VWAP on January 20, 2026',
    value_numeric: 18, value_unit: 'pct',
  }));
  assert.equal(struct.floor_price, 42.5);
  assert.equal(struct.cap_price, 61.15);
  assert.equal(struct.structure, 'symmetrical');
  assert.equal(struct.reference_metric, 'vwap');
  assert.equal(struct.reference_window_days, 10);
});

test('an aggregate ceiling is amount_high, not amount', () => {
  const { struct } = parseAggregateValue(row({ term_key: 'aggregate_value', value_text: 'up to $10.5 billion', value_numeric: 1.05e10, value_unit: 'usd' }));
  assert.equal(struct.amount, undefined);
  assert.equal(struct.amount_high, 1.05e10);
});

/* --------------------------- signed-vocabulary law ------------------------ */

test('a field outside the signed value_schema is refused, never written', () => {
  assert.throws(() => assertSignedStruct('price_per_share', { made_up_field: 1 }), /not in the signed schema/);
  assert.throws(() => assertSignedStruct('consideration_mix', { special_dividend_payer: 'financier' }), /not a signed enum value/);
  assert.throws(() => assertSignedStruct('not_a_term', {}), /no signed value_schema/);
});

test('non-economics terms are left untouched', () => {
  const out = enrichPosition(row({ term_key: 'termination_fee', value_text: 'a termination fee of $1.1 billion' }), []);
  assert.equal(out.changed, false);
  assert.deepEqual(out.notes, ['not_an_economics_term']);
});

test('enrichment is idempotent: re-running over its own output changes nothing', () => {
  const r = row({ value_text: '$37.30 per share in cash', value_numeric: 37.3, value_unit: 'usd_per_share' });
  const first = enrichPosition(r, []);
  const second = enrichPosition({ ...r, term_key: first.term_key, value_struct: first.value_struct }, []);
  assert.equal(second.changed, false);
});
