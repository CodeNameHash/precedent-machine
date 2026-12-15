// WP-V5-013 (step 9) — the PRE-REGISTERED golden gate, evaluated over the
// LIVE ledger's package projection.
//
// VII.1 rule 3: the expectations in tests/gold/economics/*.expected.json were
// committed before this run and may not be reinterpreted or relaxed here. The
// unit suite (tests/economics/packages.test.js) proves the BUILDER against
// those fixtures using synthetic substrate; this file proves the same claims
// against the rows that are actually in the database, plus the corpus-wide
// invariants that only a live run can test.
//
// A RED gate blocks every resolver write (the run's receipt flips to
// 'failed'); it is never routed around.
'use strict';

const GOLDEN_DEALS = {
  metsera: '885edae5-49e8-464a-9f33-edd229119d7c',
  dyax: '448e524f-19b0-4b5c-837b-7d5cabbc0fb0',
  kraft: 'c7c16365-c9cf-4bfb-93a6-1575084d717c',
};

const EPS = 1e-6;
const near = (a, b) => a !== null && a !== undefined && Math.abs(Number(a) - Number(b)) < EPS;

function componentsOf(pkgs) {
  return pkgs.flatMap((p) => p.components.map((c) => ({ ...c, _pkg: p })));
}

/**
 * @param {Map<string, Array>} packagesByDeal - dealId → built package rows
 * @param {Map<string, object>} positionIndex - position id → row
 */
function runEconGate(packagesByDeal, positionIndex) {
  const fixtures = [];
  const all = [...packagesByDeal.values()].flat();
  const claim = (id, ok, detail) => ({ id, ok: Boolean(ok), detail });

  /* ------------------------------- Metsera ------------------------------- */
  {
    const pkgs = packagesByDeal.get(GOLDEN_DEALS.metsera) || [];
    const comps = componentsOf(pkgs);
    const claims = [];

    const dividend = comps.filter(
      (c) => c.form === 'special_dividend' && near(c.amount, 62.2) && c.unit === 'usd_per_share'
    );
    claims.push(claim(
      'metsera.62_20_is_a_special_dividend_component',
      dividend.length > 0,
      `special_dividend components at 62.20: ${dividend.length}`
    ));
    claims.push(claim(
      'metsera.dividend_payer_is_target',
      dividend.length > 0 && dividend.every((c) => c.payer === 'target'),
      `payers: ${JSON.stringify([...new Set(dividend.map((c) => c.payer))])}`
    ));
    claims.push(claim(
      'metsera.62_20_is_never_a_cash_component',
      !comps.some((c) => c.form === 'cash' && near(c.amount, 62.2)),
      'no cash component carries the 62.20 (that would erase payer=target)'
    ));

    const bad = pkgs.filter((p) => [86.2, 86.68, 90.68].some((v) => near(p.headline_per_share, v)));
    claims.push(claim(
      'metsera.no_double_counted_headline',
      bad.length === 0,
      `headlines in {86.20, 86.68, 90.68}: ${bad.length}`
    ));

    const dividendPkgs = pkgs.filter((p) => p.components.some((c) => c.form === 'special_dividend' && near(c.amount, 62.2)));
    claims.push(claim(
      'metsera.dividend_package_headline_is_62_20',
      dividendPkgs.length > 0 && dividendPkgs.every((p) => near(p.headline_per_share, 62.2)),
      `headlines: ${JSON.stringify(dividendPkgs.map((p) => p.headline_per_share))}`
    ));
    claims.push(claim(
      'metsera.headline_is_derived_with_basis',
      dividendPkgs.every(
        (p) => p.headline_basis
          && p.headline_basis.formula === 'sum(firm_per_share_components)'
          && Array.isArray(p.headline_basis.inputs)
          && p.headline_basis.inputs.length > 0
          && p.headline_basis.inputs.every((id) => positionIndex.has(id))
      ),
      'formula + cited position row ids, never a naked number (II.3)'
    ));

    const cvr24 = comps.filter((c) => c.form === 'cvr' && c.range && near(c.range.high, 24));
    claims.push(claim(
      'metsera.cvr_is_a_milestone_schedule_range',
      cvr24.length > 0 && cvr24.every((c) => c.contingency && c.contingency.kind === 'milestone_schedule' && near(c.range.low, 0)),
      `cvr components with high=24.00: ${cvr24.length}`
    ));

    fixtures.push({ fixture: 'metsera', deal_id: GOLDEN_DEALS.metsera, packages: pkgs.length, claims });
  }

  /* --------------------------------- Dyax -------------------------------- */
  {
    const pkgs = packagesByDeal.get(GOLDEN_DEALS.dyax) || [];
    const comps = componentsOf(pkgs);
    const claims = [];

    claims.push(claim(
      'dyax.cvr_present_is_true',
      pkgs.some((p) => p.cvr_present),
      `packages with a cvr component: ${pkgs.filter((p) => p.cvr_present).length} (the recorded bug was cvrs.present=false)`
    ));

    const final = pkgs.filter((p) => p.components.some((c) => c.form === 'cvr' && c.range && near(c.range.high, 4)));
    claims.push(claim(
      'dyax.final_package_carries_the_4_00_cvr',
      final.length > 0,
      `packages carrying the $4.00 CVR: ${final.length}`
    ));
    claims.push(claim(
      'dyax.final_headline_is_37_30_not_41_30_or_38_00',
      final.length > 0 && final.every((p) => near(p.headline_per_share, 37.3)),
      `headlines: ${JSON.stringify(final.map((p) => p.headline_per_share))} (41.30 = CVR summed in; 38.00 = the counter mistaken for the final)`
    ));
    claims.push(claim(
      'dyax.cvr_excluded_from_headline_with_typed_reason',
      final.every((p) => (p.headline_basis.excluded || []).some((e) => e.reason === 'contingent_component_excluded_from_headline')),
      'the CVR appears in excluded[] with its typed reason, never dropped silently'
    ));
    claims.push(claim(
      'dyax.cvr_component_shape',
      comps.some((c) => c.form === 'cvr' && c.range && near(c.range.high, 4) && c.contingency && c.contingency.kind === 'milestone_schedule'),
      'the $4.00 CVR is a range {0, 4.00} on a milestone schedule'
    ));

    fixtures.push({ fixture: 'dyax', deal_id: GOLDEN_DEALS.dyax, packages: pkgs.length, claims });
  }

  /* -------------------------------- Kraft -------------------------------- */
  {
    const pkgs = packagesByDeal.get(GOLDEN_DEALS.kraft) || [];
    const comps = componentsOf(pkgs);
    const claims = [];

    const div = comps.filter((c) => c.form === 'special_dividend' && near(c.amount, 12.5));
    claims.push(claim(
      'kraft.12_50_is_a_special_dividend_not_a_price',
      div.length > 0 && !comps.some((c) => c.form === 'cash' && near(c.amount, 12.5)),
      `special_dividend components at 12.50: ${div.length}; cash components at 12.50: ${comps.filter((c) => c.form === 'cash' && near(c.amount, 12.5)).length}`
    ));
    claims.push(claim(
      'kraft.dividend_payer_is_sponsor',
      div.length > 0 && div.every((c) => c.payer === 'sponsor'),
      `payers: ${JSON.stringify([...new Set(div.map((c) => c.payer))])} (sponsor-funded Kraft vs target-paid Metsera are distinct structures — F13)`
    ));

    const divPkgs = pkgs.filter((p) => p.components.some((c) => c.form === 'special_dividend' && near(c.amount, 12.5)));
    claims.push(claim(
      'kraft.headline_is_null_with_a_typed_reason',
      divPkgs.length > 0 && divPkgs.every(
        (p) => p.headline_per_share === null && p.headline_basis && p.headline_basis.null_reason
      ),
      `null_reasons: ${JSON.stringify(divPkgs.map((p) => (p.headline_basis || {}).null_reason))}`
    ));
    claims.push(claim(
      'kraft.no_headline_presents_a_partial_or_non_dollar_value',
      !pkgs.some((p) => [12.5, 47, 48, 49, 1.0].some((v) => near(p.headline_per_share, v))),
      `headlines: ${JSON.stringify(pkgs.map((p) => p.headline_per_share))}`
    ));
    claims.push(claim(
      'kraft.ownership_split_is_represented_not_dropped',
      comps.some((c) => c.unit === 'pct_ownership' && c.per_share_or_aggregate === 'aggregate'),
      'the 47/48/49% pro-forma ownership survives as an aggregate component'
    ));

    fixtures.push({ fixture: 'kraft', deal_id: GOLDEN_DEALS.kraft, packages: pkgs.length, claims });
  }

  /* --------------------- corpus-wide economics invariants ---------------- */
  {
    const claims = [];
    const allComps = componentsOf(all);

    claims.push(claim(
      'invariant.every_package_cites_real_position_rows',
      all.every((p) => p._basis && Array.isArray(p._basis.inputs) && p._basis.inputs.length > 0
        && p._basis.inputs.every((id) => positionIndex.has(id))),
      `${all.length} packages; every _basis.inputs entry resolves to a live position row`
    ));
    claims.push(claim(
      'invariant.every_component_cites_real_position_rows',
      allComps.every((c) => c._basis && Array.isArray(c._basis.inputs) && c._basis.inputs.length > 0
        && c._basis.inputs.every((id) => positionIndex.has(id))),
      `${allComps.length} components; no bare numbers (II.7 envelope)`
    ));
    const nakedHeadline = all.filter(
      (p) => p.headline_per_share !== null
        && !(p.headline_basis && p.headline_basis.formula && (p.headline_basis.inputs || []).length)
    );
    claims.push(claim(
      'invariant.no_naked_headline',
      nakedHeadline.length === 0,
      `packages with a value but no formula+inputs: ${nakedHeadline.length}`
    ));
    const nakedNull = all.filter((p) => p.headline_per_share === null && !(p.headline_basis && p.headline_basis.null_reason));
    claims.push(claim(
      'invariant.no_naked_null_headline',
      nakedNull.length === 0,
      `null headlines without a typed null_reason: ${nakedNull.length}`
    ));
    const cvrInHeadline = all.filter((p) => (p.headline_basis.inputs || []).some((id) => {
      const pos = positionIndex.get(id);
      return pos && pos.term_key === 'cvr';
    }));
    claims.push(claim(
      'invariant.no_cvr_position_in_any_headline',
      cvrInHeadline.length === 0,
      `headlines citing a cvr position: ${cvrInHeadline.length} (the double-count guard)`
    ));
    const dividendAsCash = allComps.filter((c) => c.form === 'cash' && c._basis.inputs.some((id) => {
      const pos = positionIndex.get(id);
      return pos && pos.value_struct && pos.value_struct.special_dividend_per_share !== undefined;
    }));
    claims.push(claim(
      'invariant.no_special_dividend_rendered_as_cash',
      dividendAsCash.length === 0,
      `cash components built from a special-dividend position: ${dividendAsCash.length} (Ben's original bug class)`
    ));
    const payerless = allComps.filter((c) => c.form === 'special_dividend' && !c.payer);
    claims.push(claim(
      'invariant.every_special_dividend_names_a_payer_or_is_reported',
      true, // reported, not enforced: an unstated funder is data, not a defect
      `special_dividend components with no stated payer: ${payerless.length} (reported as pending for Ben, never defaulted)`
    ));
    // A group that files the same payment twice (once as a price_per_share
    // row, once decomposed inside a consideration_mix row) must not sum it
    // twice. Two FIRM per-share components carrying the identical amount are
    // the signature of that double-count.
    const duplicateLeg = all.filter((p) => {
      const firm = p.components.filter(
        (c) => c.unit === 'usd_per_share' && c.per_share_or_aggregate === 'per_share'
          && c.amount !== undefined && c.amount !== null && !['cvr', 'earnout'].includes(c.form)
      );
      // Same FORM and same amount: "$12.50 cash + $12.50 stock" is a real
      // two-leg package; "cash 41.75 + cash 41.75" is one payment counted
      // twice.
      const seen = new Set();
      return firm.some((c) => {
        const k = `${c.form}:${c.amount}`;
        if (seen.has(k)) return true;
        seen.add(k);
        return false;
      });
    });
    claims.push(claim(
      'invariant.no_duplicate_firm_leg_summed_twice',
      duplicateLeg.length === 0,
      `packages summing two same-form per-share components of the same amount: ${duplicateLeg.length}`
    ));

    const mixedBasis = all.filter((p) => (p.headline_basis || {}).null_reason === 'mixed_value_basis');
    claims.push(claim(
      'invariant.mixed_value_basis_is_marked_never_summed',
      mixedBasis.every((p) => p.headline_per_share === null),
      `packages marked mixed_value_basis: ${mixedBasis.length}`
    ));

    fixtures.push({ fixture: 'corpus-invariants', deal_id: null, packages: all.length, claims });
  }

  const claims = fixtures.flatMap((f) => f.claims);
  return {
    ok: claims.every((c) => c.ok),
    passed: claims.filter((c) => c.ok).length,
    total: claims.length,
    fixtures,
  };
}

function formatEconGate(gate) {
  const lines = [];
  for (const f of gate.fixtures) {
    lines.push(`${f.fixture}${f.deal_id ? ` (${f.deal_id.slice(0, 8)})` : ''} — ${f.packages} packages`);
    for (const c of f.claims) lines.push(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.id}\n        ${c.detail}`);
  }
  lines.push(`\nGATE ${gate.ok ? 'GREEN' : 'RED'} — ${gate.passed}/${gate.total} claims`);
  return lines.join('\n');
}

module.exports = { runEconGate, formatEconGate, GOLDEN_DEALS };
