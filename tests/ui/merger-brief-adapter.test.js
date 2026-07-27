// lib/server/merger-brief-adapter.js — the live v5 ledger in the shape
// components/merger/* renders.
//
// Ben caught three failures on 2026-07-26 when /storylines/deals/[dealId] was
// still fed by exports/deal-objects.json (the OLD pipeline's static export):
//   (a) the body was not v5 data at all;
//   (b) the review tray showed 18 rows of dead workflow state;
//   (c) "$62.2" rendered where "$62.20" belongs.
// The fixtures below are Metsera-shaped (the real rows, trimmed) and pin each
// of those, plus the rule that a target-paid dividend is never an offer price.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  buildMergerBrief,
  offerPricePerShare,
  contingentCeiling,
  considerationLine,
  usdScaled,
} = require('../../lib/server/merger-brief-adapter');

/* ------------------------------- fixtures --------------------------------- */

const ACTION_TYPES = [
  { key: 'ioi_submitted', family: 'F2', family_name: 'IOIs & bids', display_label: 'Indication of interest submitted' },
  { key: 'match_right_exercised', family: 'F13', family_name: 'Post-signing', display_label: 'Match right exercised' },
  { key: 'board_met', family: 'F7', family_name: 'Board & committee', display_label: 'Board met' },
  { key: 'exclusivity_granted', family: 'F4', family_name: 'Exclusivity', display_label: 'Exclusivity granted' },
  { key: 'document_executed', family: 'F12', family_name: 'Documentation', display_label: 'Document executed' },
  { key: 'advisor_engaged', family: 'F8', family_name: 'Advisors & conflicts', display_label: 'Advisor engaged' },
  { key: 'litigation_filed', family: 'F15', family_name: 'Regulatory & litigation', display_label: 'Litigation filed' },
];

const NOVO = 'actor-novo';
const PFIZER = 'actor-pfizer';
const METSERA = 'actor-metsera';
const BOARD = 'actor-board';
const PAULWEISS = 'actor-pw';
const GS = 'actor-gs';
const FTC = 'actor-ftc';

const actorsById = new Map([
  [NOVO, { id: NOVO, canonical_name: 'Novo Nordisk', actor_type: 'company' }],
  [PFIZER, { id: PFIZER, canonical_name: 'Pfizer', actor_type: 'company' }],
  [METSERA, { id: METSERA, canonical_name: 'Metsera', actor_type: 'company' }],
  [BOARD, { id: BOARD, canonical_name: 'Board (Metsera)', actor_type: 'individual' }],
  [PAULWEISS, { id: PAULWEISS, canonical_name: 'Paul, Weiss, Rifkind, Wharton & Garrison LLP', actor_type: 'law_firm' }],
  [GS, { id: GS, canonical_name: 'Goldman Sachs & Co. LLC', actor_type: 'financial_advisor' }],
  [FTC, { id: FTC, canonical_name: 'U.S. Federal Trade Commission', actor_type: 'other' }],
]);

/** The real Metsera Nov 4 Novo package: a TARGET-paid dividend + a CVR. */
const NOV4_NOVO_PACKAGE = {
  id: 'pkg-nov4-novo',
  as_of_action_id: 'act-nov4-novo',
  headline_per_share: 62.2,
  headline_basis: { formula: 'sum(firm_per_share_components)', inputs: ['pos-div'] },
  components: [
    {
      form: 'special_dividend',
      unit: 'usd_per_share',
      payer: 'target',
      amount: 62.2,
      per_share_or_aggregate: 'per_share',
      _basis: { inputs: ['pos-div'] },
    },
    {
      form: 'cvr',
      unit: 'usd_per_share',
      payer: 'acquirer',
      range: { low: 0, high: 24 },
      contingency: { kind: 'milestone_schedule', milestones: [{ amount: 24, trigger: 'the achievement of certain clinical' }] },
      per_share_or_aggregate: 'per_share',
      _basis: { inputs: ['pos-cvr'] },
    },
  ],
};

/** The signed package: Pfizer's Nov 7 match — $65.60 cash + CVR up to $20.65. */
const SIGNED_PACKAGE = {
  id: 'pkg-signed',
  as_of_action_id: 'act-nov7-pfizer',
  headline_per_share: 65.6,
  headline_basis: { formula: 'sum(firm_per_share_components)', inputs: ['pos-cash'] },
  components: [
    { form: 'cash', unit: 'usd_per_share', payer: 'acquirer', amount: 65.6, per_share_or_aggregate: 'per_share', _basis: { inputs: ['pos-cash'] } },
    {
      form: 'cvr',
      unit: 'usd_per_share',
      payer: 'acquirer',
      range: { low: 0, high: 20.65 },
      contingency: { kind: 'milestone_schedule', milestones: [{ amount: 20.65, trigger: 'certain clinical development and regulatory milestones' }] },
      per_share_or_aggregate: 'per_share',
      _basis: { inputs: ['pos-cvr2'] },
    },
  ],
};

/** Novo's first bid: the same offer stated in aggregate AND per share. */
const JAN23_PACKAGE = {
  id: 'pkg-jan23',
  as_of_action_id: 'act-jan23-novo',
  headline_per_share: 21.13,
  headline_basis: { formula: 'sum(firm_per_share_components)', inputs: ['pos-agg'] },
  components: [
    { form: 'cash', unit: 'usd_per_share', payer: 'acquirer', amount: 2000000000, per_share_or_aggregate: 'per_share', _basis: { inputs: ['pos-agg'] } },
    { form: 'cash', unit: 'usd_per_share', payer: 'acquirer', amount: 21.13, per_share_or_aggregate: 'per_share', _basis: { inputs: ['pos-ps'] } },
  ],
};

function fixture(overrides = {}) {
  const actions = [
    {
      id: 'act-nda',
      action_type: 'document_executed',
      occurred_on: '2024-04-22',
      date_kind: 'stated',
      date_method: 'stated_retrospectively',
      agreement_type: 'nda',
      document_stage: 'execution',
      char_start: 100,
      verbatim_span: 'Metsera first entered into confidentiality agreements with Pfizer on April 22, 2024.',
      guard_passed: true,
      unverified_reason: null,
    },
    {
      id: 'act-jan23-novo',
      action_type: 'ioi_submitted',
      occurred_on: '2025-01-23',
      date_kind: 'stated',
      date_method: 'stated_in_span',
      char_start: 200,
      verbatim_span: 'On January 23, 2025, Party 1 sent to Metsera a non-binding proposal to acquire Metsera for $2.0 billion in cash, representing a price of $21.13 per share.',
      guard_passed: true,
      unverified_reason: null,
    },
    {
      id: 'act-board-jan23',
      action_type: 'board_met',
      occurred_on: '2025-01-23',
      date_kind: 'contained',
      date_method: 'contained_in_dated_occasion',
      char_start: 300,
      verbatim_span: 'Later on January 23, 2025, the Board held a meeting.',
      guard_passed: true,
      unverified_reason: null,
    },
    {
      id: 'act-nov4-novo',
      action_type: 'ioi_submitted',
      occurred_on: '2025-11-04',
      date_kind: 'contained',
      date_method: 'contained_in_dated_occasion',
      char_start: 400,
      verbatim_span: 'Metsera would pay a dividend of $62.20 in cash per share of Metsera common stock, and Novo Nordisk would issue one non-tradeable CVR representing the right to receive up to $24.00 in cash.',
      guard_passed: true,
      unverified_reason: null,
    },
    {
      id: 'act-ftc',
      action_type: 'litigation_filed',
      occurred_on: '2025-11-04',
      date_kind: 'stated',
      date_method: 'stated_in_span',
      char_start: 450,
      verbatim_span: 'A representative of Paul, Weiss received a letter from the FTC.',
      guard_passed: true,
      unverified_reason: null,
    },
    {
      id: 'act-nov7-pfizer',
      action_type: 'match_right_exercised',
      occurred_on: '2025-11-07',
      date_kind: 'stated',
      date_method: 'stated_in_span',
      char_start: 500,
      verbatim_span: 'Still later on November 7, 2025, Pfizer sent to Metsera a revised binding proposal to acquire Metsera for up to $86.25 per share, consisting of (i) $65.60 in cash, plus (ii) one non-tradeable CVR up to $20.65.',
      guard_passed: true,
      unverified_reason: null,
    },
    {
      // guard-flagged BUT decided: not pending work, so not in the review tray
      id: 'act-guardfail',
      action_type: 'board_met',
      occurred_on: '2025-11-04',
      date_kind: 'stated',
      date_method: 'stated_in_span',
      char_start: 600,
      verbatim_span: 'Later on November 4, 2025, the Board held a meeting.',
      guard_passed: false,
      unverified_reason: 'span_exceeds_800_chars',
    },
    {
      // genuinely undated: renders in the timeline with a "—" gutter, not hidden
      id: 'act-undated',
      action_type: 'board_met',
      occurred_on: null,
      date_kind: 'unresolved',
      date_method: null,
      char_start: 700,
      verbatim_span: 'Following discussion, the Board noted that the value of the potential payments under the CVR was uncertain.',
      guard_passed: true,
      unverified_reason: null,
    },
  ];

  const participants = [
    { action_id: 'act-nda', party_id: PFIZER, role: 'actor', side: 'bidder' },
    { action_id: 'act-nda', party_id: METSERA, role: 'counterparty', side: 'target' },
    { action_id: 'act-jan23-novo', party_id: NOVO, role: 'actor', side: 'bidder' },
    { action_id: 'act-jan23-novo', party_id: METSERA, role: 'counterparty', side: 'target' },
    // v5 tags the bidder as role=actor even on a TARGET board meeting
    { action_id: 'act-board-jan23', party_id: NOVO, role: 'actor', side: 'bidder' },
    { action_id: 'act-board-jan23', party_id: BOARD, role: 'present', side: 'target' },
    { action_id: 'act-board-jan23', party_id: PAULWEISS, role: 'present', side: 'target' },
    { action_id: 'act-board-jan23', party_id: GS, role: 'present', side: 'target' },
    { action_id: 'act-nov4-novo', party_id: NOVO, role: 'actor', side: 'bidder' },
    { action_id: 'act-nov4-novo', party_id: METSERA, role: 'counterparty', side: 'target' },
    // two role=actor participants: the acting party is ambiguous, so no prefix
    { action_id: 'act-ftc', party_id: FTC, role: 'actor', side: null },
    { action_id: 'act-ftc', party_id: NOVO, role: 'actor', side: 'bidder' },
    { action_id: 'act-nov7-pfizer', party_id: PFIZER, role: 'actor', side: 'bidder' },
    { action_id: 'act-nov7-pfizer', party_id: METSERA, role: 'counterparty', side: 'target' },
    { action_id: 'act-guardfail', party_id: BOARD, role: 'present', side: 'target' },
    { action_id: 'act-undated', party_id: BOARD, role: 'present', side: 'target' },
  ];

  return {
    deal: {
      deal_id: 'deal-metsera',
      pm_target: 'Metsera, Inc.',
      pm_acquirer: 'Pfizer Inc.',
      pm_sector: 'Biopharma',
      pm_announce_date: '2025-09-21',
      storylines_status: 'evaluated',
    },
    actions,
    participants,
    actorsById,
    links: [{ id: 'link-1', link_type: 'retells', from_action_id: 'act-guardfail', to_action_id: 'act-board-jan23' }],
    positions: [
      {
        id: 'pos-cash',
        term_key: 'price_per_share',
        counterparty_actor_id: PFIZER,
        proposed_by_actor_id: PFIZER,
        directed_at_actor_id: METSERA,
        value_text: '$65.60 in cash',
        value_numeric: 65.6,
        value_unit: 'usd_per_share',
        stated_on: '2025-11-07',
        date_kind: 'stated',
        is_final: true,
        stance: 'proposed',
        action_id: 'act-nov7-pfizer',
      },
      {
        id: 'pos-cvr2',
        term_key: 'cvr',
        counterparty_actor_id: PFIZER,
        proposed_by_actor_id: PFIZER,
        directed_at_actor_id: METSERA,
        value_text: 'one non-tradeable CVR representing the right to receive up to $20.65 in cash',
        value_numeric: 20.65,
        value_unit: 'usd_per_share',
        stated_on: '2025-11-07',
        date_kind: 'stated',
        is_final: true,
        stance: 'proposed',
        action_id: 'act-nov7-pfizer',
      },
      {
        id: 'pos-fee-pct',
        term_key: 'termination_fee',
        counterparty_actor_id: PFIZER,
        proposed_by_actor_id: METSERA,
        value_text: 'a termination fee of 3.7% of the equity value of Metsera',
        value_numeric: 3.7,
        value_unit: 'pct',
        stated_on: '2025-09-21',
        date_kind: 'stated',
        is_final: false,
      },
      {
        id: 'pos-fee-usd',
        term_key: 'termination_fee',
        counterparty_actor_id: PFIZER,
        proposed_by_actor_id: PFIZER,
        value_text: 'increased the Company Termination Fee from $190 million to $252 million',
        value_numeric: 252000000,
        value_unit: 'usd',
        stated_on: '2025-11-05',
        date_kind: 'stated',
        is_final: false,
      },
      {
        id: 'pos-match',
        term_key: 'matching_rights',
        counterparty_actor_id: PFIZER,
        proposed_by_actor_id: METSERA,
        value_text: 'commenced a two business day notice period',
        value_numeric: 2,
        value_unit: 'business_days',
        stated_on: '2025-11-04',
        date_kind: 'stated',
        is_final: false,
      },
    ],
    packages: [JAN23_PACKAGE, NOV4_NOVO_PACKAGE, SIGNED_PACKAGE],
    dealFacts: [
      { dim: 'consideration_form', value: 'cash_plus_cvr', basis: { source: 'pkg-signed', formula: 'component forms of the signed consideration package' } },
      { dim: 'sector', value: 'Biopharma', basis: { method: 'pm' } },
    ],
    tracks: [
      { id: 'trk-pfizer', counterparty_party_id: PFIZER, is_cohort: false, label: 'Pfizer' },
      { id: 'trk-novo', counterparty_party_id: NOVO, is_cohort: false, label: 'Novo' },
    ],
    dealPhases: [
      { id: 'dp1', phase: 'quiet_exploration', start_lo: '2024-04-22', end_lo: '2025-09-21', certainty: 'firm' },
      { id: 'dp2', phase: 'signed', start_lo: '2025-09-21', end_lo: null, certainty: 'firm' },
    ],
    agreements: [{ id: 'ag-ma', agreement_type: 'merger_agreement', counterparty_actor_id: PFIZER, superseded_at: null }],
    agreementVersions: [
      { agreement_id: 'ag-ma', version_kind: 'revised_draft', version_seq: 1, occurred_on: '2025-09-14', date_kind: 'stated' },
      { agreement_id: 'ag-ma', version_kind: 'execution', version_seq: 2, occurred_on: '2025-09-21', date_kind: 'stated' },
    ],
    holdings: [{ id: 'h1', holder_actor_id: GS, subject_actor_id: METSERA, stake_pct: null, stake_text: null, holder_kind: 'institutional', superseded_at: null }],
    interests: [],
    actionTypes: ACTION_TYPES,
    ...overrides,
  };
}

/* --------------------------------- tests ----------------------------------- */

test('offerPricePerShare: a target-paid dividend is never an offer price', () => {
  assert.equal(offerPricePerShare(NOV4_NOVO_PACKAGE), null);
  assert.equal(offerPricePerShare(SIGNED_PACKAGE), 65.6);
  // the aggregate restatement of the same offer does not disqualify it
  assert.equal(offerPricePerShare(JAN23_PACKAGE), 21.13);
});

test('offerPricePerShare: a zero headline is not a bid', () => {
  const pkg = {
    id: 'z',
    headline_per_share: 0,
    components: [{ form: 'cash', unit: 'usd_per_share', payer: 'acquirer', amount: 0, per_share_or_aggregate: 'per_share', _basis: {} }],
  };
  assert.equal(offerPricePerShare(pkg), null);
});

test('contingentCeiling reads the CVR range high, not a summed figure', () => {
  assert.equal(contingentCeiling(SIGNED_PACKAGE), 20.65);
  assert.equal(contingentCeiling(NOV4_NOVO_PACKAGE), 24);
  assert.equal(contingentCeiling(JAN23_PACKAGE), null);
});

test('considerationLine names the dividend as a dividend, at 2 dp', () => {
  assert.equal(
    considerationLine(NOV4_NOVO_PACKAGE),
    'special dividend $62.20/share paid by the target + CVR up to $24.00/share'
  );
  assert.equal(considerationLine(SIGNED_PACKAGE), 'cash $65.60/share + CVR up to $20.65/share');
  assert.equal(considerationLine(JAN23_PACKAGE), 'cash $2.00B + cash $21.13/share');
});

test('usdScaled: aggregates read as aggregates', () => {
  assert.equal(usdScaled(2000000000), '$2.00B');
  assert.equal(usdScaled(252000000), '$252M');
  assert.equal(usdScaled(21.13), '$21.13');
});

test('(a) the brief is v5 data: headline, dates and metrics all trace to ledger rows', () => {
  const d = buildMergerBrief(fixture());
  assert.equal(d.source, 'v5_ledger');
  assert.equal(d.perSharePrice, 65.6, 'final price is the signed package headline');
  assert.equal(d.metrics.finalPrice, 65.6);
  assert.equal(d.resolved.packageSelection, 'deal_facts.consideration_form.basis.source');
  assert.equal(d.signingDate, '2025-09-21', 'signing date is deal_phases[phase=signed].start_lo');
  assert.equal(d.firstContactDate, '2024-04-22');
  assert.equal(d.metrics.daysFirstContactToSigning, 517);
  assert.equal(d.cvrs.present, true);
  assert.equal(d.cvrs.maxValuePerShare, 20.65);
  assert.equal(d.metrics.terminationFeePct, 3.7);
  assert.equal(d.metrics.terminationFeeValue, 252, 'usd fee normalised to millions');
  assert.equal(d.metrics.matchingPeriodDays, 2);
  assert.equal(d.status, 'Signed');
});

test('(a) every timeline event carries its v5 actions.id', () => {
  const d = buildMergerBrief(fixture());
  const ids = d.events.map((e) => e.id);
  assert.deepEqual(
    ids,
    ['act-nda', 'act-jan23-novo', 'act-board-jan23', 'act-nov4-novo', 'act-ftc', 'act-guardfail', 'act-nov7-pfizer', 'act-undated'],
    'dated events in date order (ties by source offset), undated last — never hidden'
  );
  for (const e of d.events) assert.ok(e.actionType, 'the v5 action_type travels with the event');
});

test('(a) the Nov 4 Novo proposal is present, labelled a dividend, and carries NO offer price', () => {
  const d = buildMergerBrief(fixture());
  const nov4 = d.events.find((e) => e.id === 'act-nov4-novo');
  assert.ok(nov4, 'the dividend-structured proposal is on the timeline');
  assert.equal(nov4.category, 'bid');
  assert.equal(nov4.price, undefined, '$62.20 is a target-paid dividend, not an offer price');
  // One announcement line per priced event (Ben, 2026-07-27): the typed
  // package mix renders once, in the price voice, never as a big number
  // plus a repeating description.
  assert.match(nov4.announcement, /special dividend \$62\.20\/share paid by the target/);
  assert.match(nov4.announcement, /CVR up to \$24\.00/);
  assert.equal(nov4.description, null, 'no second line repeating the package');
  // and it is not on the offer series either
  assert.ok(!d.bidHistory.some((b) => b.price === 62.2), 'no $62.20 point on the offer series');
  for (const s of d.priceChart.series) {
    assert.ok(!s.points.some((p) => p.cash === 62.2), `${s.bidder} series has no dividend point`);
  }
});

test('(a) prices come from packages: the signed $65.60 is the offer series end point', () => {
  const d = buildMergerBrief(fixture());
  const pfizer = d.priceChart.series.find((s) => s.bidder === 'Pfizer');
  assert.ok(pfizer.isWinner, 'the acquirer is the winning series');
  const last = pfizer.points[pfizer.points.length - 1];
  assert.equal(last.cash, 65.6);
  assert.equal(last.cvrTop, 86.25, 'the CVR is a dotted riser, never summed into firm cash');
  assert.equal(last.cvrLabel, '+CVR up to $20.65');
  assert.deepEqual(
    d.bidHistory.map((b) => [b.date, b.bidder, b.price]),
    [
      ['2025-01-23', 'Novo Nordisk', 21.13],
      ['2025-11-07', 'Pfizer', 65.6],
    ]
  );
});

test('(b) the review tray is the v5 pending queue — 0 rows, not the stale 18', () => {
  const d = buildMergerBrief(fixture());
  assert.deepEqual(d.reviewTray, [], 'pending_adjudication is 0, so the tray is empty and the drawer disappears');
  assert.equal(d.resolved.pendingAdjudication, 0);
  // a guard-flagged row is a DECIDED row: it renders in the timeline and is
  // counted, but it is not pending work
  assert.equal(d.resolved.guardFlagged, 1);
  assert.ok(d.events.some((e) => e.id === 'act-guardfail'));
  // the undated action is visible too, with no invented date
  const undated = d.events.find((e) => e.id === 'act-undated');
  assert.equal(undated.date, null);
  assert.equal(undated.dateKind, 'unresolved');
});

test('(b) a genuinely pending row DOES reach the tray', () => {
  const f = fixture();
  f.actions.push({
    id: 'act-pending',
    action_type: 'board_met',
    occurred_on: '2025-10-01',
    date_kind: 'stated',
    char_start: 800,
    verbatim_span: 'span',
    guard_passed: false,
    unverified_reason: 'pending_adjudication:BR-10',
  });
  const d = buildMergerBrief(f);
  assert.equal(d.reviewTray.length, 1);
  assert.equal(d.reviewTray[0].id, 'act-pending');
  assert.equal(d.resolved.pendingAdjudication, 1);
});

// Ben, 2026-07-26: "Don't just say 'Document Executed' say 'Pfizer NDA signed'
// or similar - don't bury the lede." Titles are now composed by
// lib/storylines/event-title.js — still from typed fields only, still falling
// back to action_types.display_label when a template's fields are absent.
test('titles lead with what happened, and every input is a stored field', () => {
  const d = buildMergerBrief(fixture());
  const byId = new Map(d.events.map((e) => [e.id, e]));

  // bidder (action_participants.side + actors.canonical_name) + action type
  assert.equal(byId.get('act-jan23-novo').title, 'Novo Nordisk submits a proposal');
  assert.equal(byId.get('act-nov7-pfizer').title, 'Pfizer exercises its match right');
  // F7 never names an actor: v5 tags the bidder under discussion as
  // role='actor' on a target board meeting, so "Board meets" is the honest title
  // Ben, 2026-07-27: board titles name their company — "Metsera board meets".
  assert.equal(byId.get('act-board-jan23').title, 'Metsera board meets');
  // two role=actor participants -> the acting party is ambiguous -> unnamed
  assert.equal(byId.get('act-ftc').title, 'Litigation filed');
  // agreement_type + the counterparty on the other side of the agreement
  assert.equal(byId.get('act-nda').title, 'Pfizer NDA signed');

  // Every title traces to a rule id, and no rule can emit a registry key.
  for (const ev of d.events) {
    assert.ok(ev.titleRule, `${ev.id} records which rule produced its title`);
    assert.doesNotMatch(ev.title, /[a-z]+_[a-z]+/, `${ev.id} title carries no raw registry key: ${ev.title}`);
  }
});

test('a row whose template fields are absent falls back to the signed display label', () => {
  const { buildEventTitle } = require('../../lib/storylines/event-title');
  // document_executed with no agreement_type and no participants: every
  // template branch declines, so the floor is action_types.display_label.
  const bare = buildEventTitle({
    actionType: 'document_executed',
    family: 'F12',
    displayLabel: 'Document executed',
    participants: [],
  });
  assert.equal(bare.title, 'Document executed');
  assert.equal(bare.rule, 'display_label');

  // and an action type with no rule at all still never renders its key
  const unknown = buildEventTitle({ actionType: 'some_future_type', family: null, displayLabel: null });
  assert.equal(unknown.title, 'Some future type');
});

test('descriptions are typed consideration lines or verbatim excerpts — never paraphrase', () => {
  const d = buildMergerBrief(fixture());
  const nda = d.events.find((e) => e.id === 'act-nda');
  assert.ok(
    nda.verbatimSpanIncluded === undefined && nda.disclosure.startsWith('Metsera first entered into'),
    'the disclosure is the untouched verbatim span'
  );
  assert.ok(
    nda.description && nda.disclosure.startsWith(nda.description.replace(/…$/, '')),
    'the description is a prefix of the verbatim span, not a rewrite'
  );
});

test('categories map off the signed vocabulary families', () => {
  const d = buildMergerBrief(fixture());
  const cat = (id) => d.events.find((e) => e.id === id).category;
  assert.equal(cat('act-jan23-novo'), 'bid'); // F2
  assert.equal(cat('act-nov7-pfizer'), 'bid'); // priced package
  assert.equal(cat('act-board-jan23'), 'board'); // F7
  assert.equal(cat('act-nda'), 'document'); // F12
  assert.equal(cat('act-ftc'), 'other'); // F15
});

test('retellings come from action_links[link_type=retells]', () => {
  const d = buildMergerBrief(fixture());
  const board = d.events.find((e) => e.id === 'act-board-jan23');
  assert.equal(board.retellings.length, 1);
  assert.equal(board.retellings[0].kind, 'retells');
  assert.ok(board.retellings[0].quote.startsWith('Later on November 4, 2025'));
});

test('parties: buyer-side actors are only called bidders when the ledger says they bid', () => {
  const d = buildMergerBrief(fixture());
  const roles = new Map(d.parties.map((p) => [p.name, p.role]));
  assert.equal(roles.get('Metsera, Inc.'), 'Target');
  assert.equal(roles.get('Pfizer Inc.'), 'Acquirer (selected)');
  assert.equal(roles.get('Novo Nordisk'), 'Competing bidder');
  const target = d.parties.find((p) => p.role === 'Target');
  assert.equal(target.legalCounsel.firm, 'Paul, Weiss, Rifkind, Wharton & Garrison LLP');
  assert.equal(target.financialAdvisor.firm, 'Goldman Sachs & Co. LLC');
  // v5 records advisor engagement per SIDE, so counsel is never attributed to
  // a named bidder — that would be an inference
  const buyer = d.parties.find((p) => p.role === 'Acquirer (selected)');
  assert.equal(buyer.legalCounsel, null);
  assert.equal(buyer.financialAdvisor, null);
});

test('advisorCoverage names every engaged advisor with an explicit state', () => {
  const d = buildMergerBrief(fixture());
  assert.deepEqual(
    d.advisorCoverage.map((a) => [a.fullName, a.kind, a.state]),
    [
      ['Goldman Sachs & Co. LLC', 'financial_advisor', 'nothing_on_record'],
      ['Paul, Weiss, Rifkind, Wharton & Garrison LLP', 'counsel', 'nothing_on_record'],
    ]
  );
});

test('agreements render as version chains from agreement_versions', () => {
  const d = buildMergerBrief(fixture());
  assert.equal(d.agreements.length, 1);
  const chain = d.agreements[0];
  assert.equal(chain.type, 'Merger Agreement');
  assert.equal(chain.counterparty, 'Pfizer');
  assert.deepEqual(chain.versions.map((v) => [v.versionSeq, v.kindLabel, v.date]), [
    [1, 'Revised draft', '2025-09-14'],
    [2, 'Execution version', '2025-09-21'],
  ]);
  assert.equal(d.documents.length, 2, 'flat rows mirror the chain, never diverge from it');
});

test('termThreads come from positions, grouped per counterparty thread', () => {
  const d = buildMergerBrief(fixture());
  assert.equal(d.termsSource, 'positions');
  assert.equal(d.termsEvolution, null, 'v5 has no per-draft term matrix');
  const priceThread = d.termThreads.find((t) => t.termKey === 'price_per_share');
  assert.equal(priceThread.counterparty, 'Pfizer');
  assert.equal(priceThread.positions[0].value, '$65.60 in cash');
  assert.equal(priceThread.positions[0].proposedBy, 'Pfizer');
  assert.equal(priceThread.positions[0].isFinal, true);
});

test('absent fields are honest nulls with a stated reason — never backfilled', () => {
  const d = buildMergerBrief(fixture());
  assert.equal(d.premium, null);
  assert.equal(d.unaffectedPrice, null);
  assert.equal(d.enterpriseValue, null);
  assert.equal(d.targetTicker, null);
  assert.equal(d.acquirerTicker, null);
  for (const key of ['premium', 'unaffectedPrice', 'enterpriseValue', 'metrics.premium', 'metrics.enterpriseValue']) {
    assert.match(d._provenance[key].nullReason, /v5 ledger/, `${key} explains its own absence`);
  }
});

test('the basis block quotes the positions rows behind the headline', () => {
  const d = buildMergerBrief(fixture());
  assert.equal(d._basis.perSharePrice.formula, 'sum(firm_per_share_components)');
  assert.deepEqual(
    d._basis.perSharePrice.inputs.map((i) => [i.name, i.value]),
    [
      ['cash', '$65.60'],
      ['CVR', 'up to $20.65'],
    ]
  );
  assert.equal(d._basis.perSharePrice.inputs[0].source.quote, '$65.60 in cash');
});

test('superseded rows never reach the page', () => {
  const f = fixture();
  f.actions.push({
    id: 'act-superseded',
    action_type: 'ioi_submitted',
    occurred_on: '2025-05-01',
    date_kind: 'stated',
    char_start: 900,
    verbatim_span: 'superseded row',
    superseded_at: '2026-07-10T00:00:00Z',
    superseded_by_id: 'act-jan23-novo',
    guard_passed: true,
  });
  const d = buildMergerBrief(f);
  assert.ok(!d.events.some((e) => e.id === 'act-superseded'));
  assert.equal(d.resolved.actions, 8);
});

test('the whole payload is JSON-serialisable (getServerSideProps rejects undefined)', () => {
  const d = buildMergerBrief(fixture());
  const walk = (node, p = '$') => {
    assert.notEqual(node, undefined, `${p} is undefined — Next cannot serialise it`);
    if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${p}[${i}]`));
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, `${p}.${k}`);
  };
  walk(JSON.parse(JSON.stringify(d)));
  // and the raw object carries no undefined-valued key either
  const raw = (node, p = '$') => {
    if (Array.isArray(node)) node.forEach((v, i) => raw(v, `${p}[${i}]`));
    else if (node && typeof node === 'object' && !(node instanceof Map)) {
      for (const [k, v] of Object.entries(node)) {
        if (v === undefined) assert.fail(`${p}.${k} is explicitly undefined`);
        raw(v, `${p}.${k}`);
      }
    }
  };
  const { events, ...rest } = d;
  raw(rest);
});

test('no /storylines route reads the stale exports/deal-objects.json', () => {
  const root = path.resolve(__dirname, '../..');
  const dir = path.join(root, 'pages', 'storylines');
  const walk = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
  const offenders = [];
  for (const file of walk(dir)) {
    const src = fs.readFileSync(file, 'utf8');
    // the export is only ever reachable through lib/ui/deal-objects.js
    if (/deal-objects/.test(src) && !/^\s*\/\//m.test(src.match(/.*deal-objects.*/)[0])) {
      offenders.push(path.relative(root, file));
    }
  }
  assert.deepEqual(offenders, [], 'a /storylines page is still reading the pre-rebuild static export');
});
