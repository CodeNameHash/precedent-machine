// WP-V5-018b/018c — IV.5 rule 1 sweep over the deal-page view models:
// "Serving payloads carry {value, unit, basis_ref} — never preformatted
// strings [or bare numbers]." Mirrors lib/query-exec/typed.js's
// assertTypedNumbers walk (same structural-key allowlist idea — chart
// geometry/pagination controls are POINTERS, not measured facts, same
// status as query-exec's char_start/page_size/round) but scoped to the pure
// view-model builders in components/storylines/deal/lib.js, since those
// (not query-exec) are this packet's payload boundary.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildBannerViewModel,
  buildTracksViewModel,
  buildActionInspectorViewModel,
} = require('../../../components/storylines/deal/lib');

// Structural pointers, never measured serving values: chart geometry percent
// positions, nesting depth, cohort/participant cardinality counts (already
// baked into the resolver's own `label` prose string, not re-rendered as a
// standalone figure by this packet), bidding round ordinal (query-exec's own
// STRUCTURAL_NUMERIC_KEYS already exempts 'round' for the identical reason),
// and pagination controls.
const STRUCTURAL_KEYS = new Set([
  'startPct',
  'endPct',
  'depth',
  'cardinality',
  'round',
  'page',
  'pageSize',
  'total',
  // citation offsets ARE the citation, not a measured quantity — same
  // exemption lib/query-exec/typed.js's STRUCTURAL_NUMERIC_KEYS makes.
  'char_start',
  'char_end',
  'context_start',
  'context_end',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map);
}

/** Is this a well-formed {value, unit, basis_ref} envelope? */
function isTypedNumber(v) {
  return isPlainObject(v) && 'value' in v && 'unit' in v && 'basis_ref' in v;
}

function assertNoBareNumbers(node, path = '$') {
  if (isTypedNumber(node)) {
    assert.equal(typeof node.unit, 'string', `${path}: typed-number envelope missing a unit`);
    assert.ok(node.basis_ref && typeof node.basis_ref === 'object', `${path}: typed-number envelope missing basis_ref`);
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => assertNoBareNumbers(v, `${path}[${i}]`));
    return;
  }
  if (node instanceof Map) {
    for (const [k, v] of node) assertNoBareNumbers(v, `${path}{${k}}`);
    return;
  }
  if (isPlainObject(node)) {
    for (const [k, v] of Object.entries(node)) {
      if (typeof v === 'number') {
        assert.ok(STRUCTURAL_KEYS.has(k), `${path}/${k} = ${v} is a bare number outside the structural allowlist (IV.5 rule 1)`);
        continue;
      }
      assertNoBareNumbers(v, `${path}/${k}`);
    }
  }
}

test('no-bare-numbers: DealBanner view model (Metsera-shaped fixture)', () => {
  const deal = { deal_id: 'd1', pm_target: 'Target', pm_acquirer: 'Acquirer', pm_sector: 'Biopharma', pm_announce_date: '2025-01-01', storylines_status: 'evaluated' };
  const packages = [
    {
      id: 'pkg1',
      headline_per_share: 65.6,
      headline_basis: { null_reason: null, inputs: ['pos1'] },
      valid_until: null,
      components: [
        { form: 'special_dividend', unit: 'usd_per_share', amount: 65.6, payer: 'target', value_basis: 'nominal', _basis: { inputs: ['pos1'] } },
        { form: 'cvr', unit: 'usd_per_share', payer: 'acquirer', range: { low: 0, high: 20.65 }, _basis: { inputs: ['pos2'] } },
      ],
    },
  ];
  const dealFacts = [{ dim: 'consideration_form', value: 'cash_plus_cvr', basis: { source: 'pkg1' } }];
  const vm = buildBannerViewModel({ deal, packages, dealFacts, status: { phase: 'signed', label: 'signed' } });
  assertNoBareNumbers(vm);
});

test('no-bare-numbers: DealBanner view model with a null headline', () => {
  const deal = { deal_id: 'd1', pm_target: 'Target', pm_acquirer: 'Acquirer' };
  const packages = [{ id: 'pkg1', headline_per_share: null, headline_basis: { null_reason: 'aggregate_only' }, components: [] }];
  const dealFacts = [{ dim: 'consideration_form', value: 'cash', basis: { source: 'pkg1' } }];
  assertNoBareNumbers(buildBannerViewModel({ deal, packages, dealFacts, status: null }));
});

test('no-bare-numbers: TracksChart view model (cohort split + fuzzy + open-ended fixture)', () => {
  const tracks = [
    { id: 'root', deal_id: 'd', is_cohort: true, cardinality: 44, parent_track_id: null, label: 'Cohort (44 parties)' },
    { id: 'child', deal_id: 'd', is_cohort: true, cardinality: 19, parent_track_id: 'root', label: 'Cohort subset (19 of parent)' },
  ];
  const trackPhases = [
    { id: 'p1', track_id: 'root', phase: 'contacted', round: null, start_action_id: 'a1', end_action_id: 'a2', start_lo: '2021-01-05', start_hi: '2021-01-05', end_lo: '2021-02-01', end_hi: '2021-02-01', certainty: 'firm' },
    { id: 'p2', track_id: 'child', phase: 'bidding', round: 2, start_action_id: 'a2', end_action_id: null, start_lo: '2021-02-01', start_hi: '2021-02-10', end_lo: null, end_hi: null, certainty: 'fuzzy' },
  ];
  const dealPhases = [{ id: 'dp1', phase: 'announced_process', start_action_id: 'a1', end_action_id: null, start_lo: '2021-01-05', start_hi: '2021-01-05', end_lo: null, end_hi: null, certainty: 'firm' }];
  assertNoBareNumbers(buildTracksViewModel({ tracks, trackPhases, dealPhases, actorsById: new Map() }));
});

test('no-bare-numbers: ActionInspector view model, including confidence and participant cardinality', () => {
  const action = {
    id: 'act-1',
    action_type: 'proposal_received',
    occurred_on: '2020-09-09',
    attrs: { width_pct: 15, num_bidders: 3 },
    filing_version_id: 'fv-1',
    char_start: 10,
    char_end: 50,
    verbatim_span: 'span text',
    guard_passed: true,
    unverified_reason: null,
    confidence: 0.9,
  };
  const vm = buildActionInspectorViewModel(action, {
    participants: [{ party_id: 'a1', role: 'actor', side: 'target', cardinality: 3, cohort_note: null }],
    actorsById: new Map([['a1', { canonical_name: 'ACME' }]]),
    links: [],
  });
  // attrs is an opaque extracted-value bag rendered as a raw JSON dump (same
  // convention as TypedNumber's own basis <code> block) — the sweep does not
  // walk into it, matching query-exec's IR_ECHO_KEYS carve-out pattern.
  const { attrs, ...rest } = vm;
  assertNoBareNumbers(rest);
});
