// WP-V5-015 test fixtures — a hand-written in-memory corpus.
//
// CORRECTNESS GATE: the executors are proved against these fixtures with a
// fake PostgREST client. Live-DB calls are smoke-only (tracks/links/economics
// rows are being applied by a parallel agent and cannot be a correctness
// oracle).
//
// The four sequence deals are the enumerated three-valued cases named in the
// WP-V5-015 packet gate:
//   D-TOP   TopBuild-shaped, firm dates, gap 106d  -> MATCH
//   D-META  Metsera-shaped endgame, fuzzy bounds   -> POSSIBLE
//   D-ALL   every bound an interval / unresolved   -> POSSIBLE
//   D-NO    firm dates, gap 40d against min 60d    -> NO

'use strict';

const RELEASE_ID = 'rel-0001';
const OLD_RELEASE_ID = 'rel-0000';
const WATERMARK = 100;

function action(over) {
  return {
    id: over.id,
    lineage_key: `lk:${over.id}`,
    deal_id: over.deal_id,
    track_id: over.track_id ?? null,
    action_type: over.action_type,
    occurred_on: over.occurred_on ?? null,
    date_kind: over.date_kind ?? 'stated',
    date_lo: over.date_lo ?? over.occurred_on ?? null,
    date_hi: over.date_hi ?? over.occurred_on ?? null,
    date_method: 'stated',
    channel: over.channel ?? 'letter',
    valence: over.valence ?? null,
    publicity: over.publicity ?? 'confidential',
    conditioned_on: over.conditioned_on ?? [],
    cause: over.cause ?? null,
    agreement_type: over.agreement_type ?? null,
    document_stage: over.document_stage ?? null,
    attrs: over.attrs ?? {},
    filing_version_id: over.filing_version_id ?? `fv-${over.deal_id}`,
    char_start: over.char_start ?? 1000,
    char_end: over.char_end ?? 1120,
    context_start: over.context_start ?? Math.max(0, (over.char_start ?? 1000) - 300),
    context_end: over.context_end ?? (over.char_end ?? 1120) + 300,
    verbatim_span: over.verbatim_span ?? `verbatim span for ${over.id}`,
    confidence: over.confidence ?? 0.91,
    guard_passed: over.guard_passed ?? true,
    unverified_reason: over.guard_passed === false ? 'span_not_relocated' : null,
    extractor_version: over.extractor_version ?? 'v1.0-actions',
    superseded_by_id: null,
    superseded_at: null,
    source_mention_ids: [],
    row_version: over.row_version ?? 1,
    produced_by_run_id: 'run-1',
  };
}

function build() {
  const actions = [
    // --- D-EX: the exclusivity_declined two-substrate concept corpus ---
    action({
      id: 'A-EX-REQ',
      deal_id: 'D-EX',
      track_id: 'T-EX-1',
      action_type: 'exclusivity_requested',
      occurred_on: '2022-04-01',
      valence: 'propose',
      verbatim_span: 'Buyer requested a 30-day period of exclusivity.',
      char_start: 100,
      char_end: 148,
    }),
    action({
      id: 'A-EX-DECL',
      deal_id: 'D-EX',
      track_id: 'T-EX-1',
      action_type: 'exclusivity_declined',
      occurred_on: '2022-04-09',
      valence: 'reject',
      verbatim_span: 'The Board declined to grant exclusivity to Party A.',
      char_start: 200,
      char_end: 250,
    }),
    action({
      id: 'A-EX-RESP',
      deal_id: 'D-EX',
      track_id: 'T-EX-1',
      action_type: 'proposal_response_given',
      occurred_on: '2022-04-12',
      valence: 'counter',
      verbatim_span: 'Representatives responded that no exclusivity would be granted at this time.',
      char_start: 300,
      char_end: 375,
    }),
    // a response with the same shape but NO prior request on record
    action({
      id: 'A-EX-ORPHAN',
      deal_id: 'D-EX2',
      track_id: 'T-EX2-1',
      action_type: 'proposal_response_given',
      occurred_on: '2022-05-02',
      valence: 'reject',
      verbatim_span: 'The company rejected the proposed exclusivity terms outright.',
      char_start: 500,
      char_end: 560,
    }),
    // a guard-failed row: served, flagged, never silently dropped
    action({
      id: 'A-EX-GUARD',
      deal_id: 'D-EX',
      track_id: 'T-EX-1',
      action_type: 'exclusivity_declined',
      occurred_on: '2022-04-20',
      valence: 'reject',
      guard_passed: false,
      verbatim_span: 'declined exclusivity (span could not be relocated)',
      char_start: 600,
      char_end: 650,
    }),

    // --- sequence corpus ---
    action({ id: 'A-TOP-DORM', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'discussions_paused', occurred_on: '2019-03-01' }),
    action({ id: 'A-TOP-RES', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'discussions_resumed', occurred_on: '2019-06-15' }),
    action({ id: 'A-META-DORM', deal_id: 'D-META', track_id: 'T-META', action_type: 'discussions_paused', date_kind: 'interval', date_lo: '2020-01-05', date_hi: '2020-01-31' }),
    action({ id: 'A-META-RES', deal_id: 'D-META', track_id: 'T-META', action_type: 'discussions_resumed', date_kind: 'interval', date_lo: '2020-03-10', date_hi: '2020-03-20' }),
    action({ id: 'A-ALL-RES', deal_id: 'D-ALL', track_id: 'T-ALL', action_type: 'discussions_resumed', date_kind: 'unresolved', date_lo: null, date_hi: null, occurred_on: null }),
    action({ id: 'A-NO-DORM', deal_id: 'D-NO', track_id: 'T-NO', action_type: 'discussions_paused', occurred_on: '2021-05-01' }),
    action({ id: 'A-NO-RES', deal_id: 'D-NO', track_id: 'T-NO', action_type: 'discussions_resumed', occurred_on: '2021-06-10' }),

    // --- as-of corpus ---
    action({ id: 'A-WM-DRIFT', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'bid_revised', occurred_on: '2019-08-01', valence: 'raise', row_version: 2, verbatim_span: 'Buyer raised its offer to $40.00 per share.' }),
    action({ id: 'A-WM-NEW', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'bid_revised', occurred_on: '2019-09-01', valence: 'raise', row_version: 1, verbatim_span: 'Buyer raised its offer again after the release.' }),
  ];

  const positions = [
    {
      id: 'P-EX-1',
      deal_id: 'D-EX',
      mention_id: 'M-1',
      occurrence_id: null,
      action_id: 'A-EX-RESP',
      counterparty_actor_id: 'ACT-1',
      term_key: 'exclusivity',
      proposed_label: null,
      stance: 'counter',
      value_text: 'no exclusivity period',
      value_numeric: 0,
      value_unit: 'days',
      value_struct: null,
      proposed_by_actor_id: 'ACT-2',
      directed_at_actor_id: 'ACT-1',
      channel: 'letter',
      proposal_group_id: 'PG-1',
      stated_on: '2022-04-12',
      date_kind: 'stated',
      is_final: false,
      _resolver_version: 'v3',
      superseded_at: null,
      lineage_key: 'lk:P-EX-1',
      row_version: 1,
    },
    {
      id: 'P-EX-ORPHAN',
      deal_id: 'D-EX2',
      mention_id: 'M-2',
      occurrence_id: null,
      action_id: 'A-EX-ORPHAN',
      counterparty_actor_id: 'ACT-3',
      term_key: 'exclusivity',
      proposed_label: null,
      stance: 'reject',
      value_text: 'exclusivity rejected',
      value_numeric: null,
      value_unit: null,
      value_struct: null,
      proposed_by_actor_id: 'ACT-4',
      directed_at_actor_id: 'ACT-3',
      channel: 'call',
      proposal_group_id: 'PG-2',
      stated_on: '2022-05-02',
      date_kind: 'stated',
      is_final: false,
      _resolver_version: 'v3',
      superseded_at: null,
      lineage_key: 'lk:P-EX-ORPHAN',
      row_version: 1,
    },
  ];

  const postures = [
    {
      id: 'PO-1',
      deal_id: 'D-EX',
      mention_id: 'M-3',
      occurrence_id: null,
      action_id: 'A-EX-DECL',
      actor_id: 'ACT-2',
      directed_at_actor_id: 'ACT-1',
      posture_type: 'best_and_final',
      proposed_label: null,
      description: 'characterized the revised bid as best and final',
      channel: 'letter',
      stated_on: '2022-04-09',
      date_kind: 'stated',
      _resolver_version: 'v3',
      superseded_at: null,
      lineage_key: 'lk:PO-1',
      row_version: 1,
    },
  ];

  const action_links = [
    { id: 'L-1', from_action_id: 'A-EX-RESP', link_type: 'responds_to', target_kind: 'action', to_action_id: 'A-EX-REQ', to_track_id: null, to_agreement_id: null, superseded_at: null, superseded_by_id: null },
    { id: 'L-2', from_action_id: 'A-EX-DECL', link_type: 'triggered_by', target_kind: 'action', to_action_id: 'A-EX-REQ', to_track_id: null, to_agreement_id: null, superseded_at: null, superseded_by_id: null },
  ];

  const tracks = [
    { id: 'T-EX-1', deal_id: 'D-EX', counterparty_party_id: 'ACT-1', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Party A', superseded_at: null },
    { id: 'T-EX-2', deal_id: 'D-EX', counterparty_party_id: 'ACT-5', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Party B', superseded_at: null },
    { id: 'T-EX-3', deal_id: 'D-EX', counterparty_party_id: 'ACT-6', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Party C', superseded_at: null },
    { id: 'T-EX2-1', deal_id: 'D-EX2', counterparty_party_id: 'ACT-3', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Party A', superseded_at: null },
    // a cohort split: parent is NOT a leaf, child is (II.4 leaf-track rule)
    { id: 'T-COH-P', deal_id: 'D-EX2', counterparty_party_id: null, is_cohort: true, cardinality: 44, parent_track_id: null, label: 'contacted cohort', superseded_at: null },
    { id: 'T-COH-C', deal_id: 'D-EX2', counterparty_party_id: null, is_cohort: true, cardinality: 19, parent_track_id: 'T-COH-P', label: 'executed CAs', superseded_at: null },
    { id: 'T-TOP', deal_id: 'D-TOP', counterparty_party_id: 'ACT-7', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Bidder', superseded_at: null },
    { id: 'T-META', deal_id: 'D-META', counterparty_party_id: 'ACT-8', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Bidder', superseded_at: null },
    { id: 'T-ALL', deal_id: 'D-ALL', counterparty_party_id: 'ACT-9', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Bidder', superseded_at: null },
    { id: 'T-NO', deal_id: 'D-NO', counterparty_party_id: 'ACT-10', is_cohort: false, cardinality: 1, parent_track_id: null, label: 'Bidder', superseded_at: null },
  ];

  const track_phases = [
    { id: 'TP-TOP', track_id: 'T-TOP', phase: 'dormant', round: 1, start_action_id: 'A-TOP-DORM', end_action_id: 'A-TOP-RES', start_lo: '2019-03-01', start_hi: '2019-03-01', end_lo: '2019-06-15', end_hi: '2019-06-15', certainty: 'firm' },
    { id: 'TP-META', track_id: 'T-META', phase: 'dormant', round: 1, start_action_id: 'A-META-DORM', end_action_id: 'A-META-RES', start_lo: '2020-01-05', start_hi: '2020-01-31', end_lo: '2020-03-10', end_hi: '2020-03-20', certainty: 'fuzzy' },
    { id: 'TP-ALL', track_id: 'T-ALL', phase: 'dormant', round: 1, start_action_id: null, end_action_id: null, start_lo: null, start_hi: null, end_lo: null, end_hi: null, certainty: 'open' },
    { id: 'TP-NO', track_id: 'T-NO', phase: 'dormant', round: 1, start_action_id: 'A-NO-DORM', end_action_id: 'A-NO-RES', start_lo: '2021-05-01', start_hi: '2021-05-01', end_lo: '2021-06-10', end_hi: '2021-06-10', certainty: 'firm' },
  ];

  const deal_phases = [
    { id: 'DP-TOP', deal_id: 'D-TOP', phase: 'paused', start_action_id: 'A-TOP-DORM', end_action_id: 'A-TOP-RES', start_lo: '2019-03-01', start_hi: '2019-03-01', end_lo: '2019-06-15', end_hi: '2019-06-15', certainty: 'firm' },
    { id: 'DP-META', deal_id: 'D-META', phase: 'paused', start_action_id: 'A-META-DORM', end_action_id: 'A-META-RES', start_lo: '2020-01-05', start_hi: '2020-01-31', end_lo: '2020-03-10', end_hi: '2020-03-20', certainty: 'fuzzy' },
  ];

  // A topping_bid-shaped concept: an actions branch AND a track_phases branch
  // that borrows its citation from the SAME action, so the phrasebook dedup
  // collapses the phase row against the action row (7 raw -> 6 served in the
  // live corpus at Metsera).
  track_phases.push({
    id: 'TP-TOPPING',
    track_id: 'T-EX-1',
    phase: 'topping_period',
    round: 1,
    start_action_id: 'A-EX-DECL',
    end_action_id: null,
    start_lo: '2022-04-09',
    start_hi: '2022-04-09',
    end_lo: null,
    end_hi: null,
    certainty: 'firm',
  });

  const concepts = [
    {
      key: 'exclusivity_declined',
      label: 'Exclusivity declined',
      definition: 'A counterparty declines to grant exclusivity, by narrated action or by countered term.',
      version: 3,
      status: 'active',
      approved_by: 'ben',
      approved_at: '2026-07-20T00:00:00Z',
      text_signature: ['declined exclusivity', 'no exclusivity'],
      compiled_predicate: {
        kind: 'PHRASEBOOK',
        level: 'deal',
        select: {
          union: [
            { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] },
            {
              source: 'positions',
              where: [
                { field: 'term_key', op: 'eq', value: 'exclusivity' },
                { field: 'stance', op: 'in', value: ['counter', 'reject'] },
              ],
              requires_prior: {
                link_type: 'responds_to',
                selector: {
                  source: 'actions',
                  where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_requested' }],
                },
              },
            },
          ],
        },
      },
    },
    {
      key: 'borrowed_citation_twin',
      label: 'Action plus the phase it opened',
      definition: 'An action and the track phase whose start_action is that same action.',
      version: 1,
      status: 'active',
      approved_by: 'ben',
      approved_at: '2026-07-24T00:00:00Z',
      text_signature: [],
      compiled_predicate: {
        kind: 'PHRASEBOOK',
        level: 'deal',
        select: {
          union: [
            { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] },
            { source: 'track_phases', where: [{ field: 'phase', op: 'eq', value: 'topping_period' }] },
          ],
        },
      },
    },
    {
      key: 'filter_list_concept',
      label: 'Same union, served as a FILTER_LIST',
      definition: 'Identical predicate to borrowed_citation_twin but a FILTER_LIST kind, which does not dedup.',
      version: 1,
      status: 'active',
      approved_by: 'ben',
      approved_at: '2026-07-24T00:00:00Z',
      text_signature: [],
      compiled_predicate: {
        kind: 'FILTER_LIST',
        level: 'deal',
        select: {
          union: [
            { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_declined' }] },
            { source: 'track_phases', where: [{ field: 'phase', op: 'eq', value: 'topping_period' }] },
          ],
        },
      },
    },
    {
      key: 'draft_concept',
      label: 'Not yet approved',
      definition: null,
      version: 1,
      status: 'proposed',
      approved_by: null,
      approved_at: null,
      text_signature: [],
      compiled_predicate: { kind: 'PHRASEBOOK', select: { union: [{ source: 'actions' }] } },
    },
  ];

  const phrase_index = [
    { id: 'PI-1', action_type: 'exclusivity_declined', attr_hash: 'ah1', phrase_cluster_id: 'cluster-decline-a', action_id: 'A-EX-DECL', deal_id: 'D-EX', filing_version_id: 'fv-D-EX', span_hash: null, quality_score: 0.92, release_id: RELEASE_ID },
    { id: 'PI-2', action_type: 'proposal_response_given', attr_hash: 'ah2', phrase_cluster_id: 'cluster-decline-b', action_id: 'A-EX-RESP', deal_id: 'D-EX', filing_version_id: 'fv-D-EX', span_hash: 'stale-hash-deadbeef', quality_score: 0.71, release_id: RELEASE_ID },
  ];

  const coverage_index = [
    { id: 'CI-1', deal_id: 'D-EX', action_id: 'A-OW-1', reason: 'open_world', span_text: 'the parties declined exclusivity in an unusual way', release_id: RELEASE_ID },
    { id: 'CI-2', deal_id: 'D-EX', action_id: 'A-OW-2', reason: 'open_world', span_text: 'agreed there would be no exclusivity for the duration', release_id: RELEASE_ID },
    { id: 'CI-3', deal_id: 'D-EX2', action_id: 'A-GF-1', reason: 'guard_failed', span_text: 'declined exclusivity but the span failed the guard', release_id: RELEASE_ID },
    { id: 'CI-4', deal_id: 'D-EX', action_id: 'A-OW-3', reason: 'open_world', span_text: 'entirely unrelated antitrust discussion', release_id: RELEASE_ID },
  ];

  const stat_families = [{ key: 'process_prevalence', definition: 'prevalence of process events' }];

  const stat_registry = [
    {
      stat_key: 'exclusivity_grant_rate',
      stat_family: 'process_prevalence',
      eligibility_rule: 'all_deals',
      applicability_rule: 'action_family_present(F3)',
      examined_rule: 'track_count_known',
      denominator_semantics: 'prevalence',
      normalization: 'share of comparable deals',
      value_basis_policy: 'nominal',
      status: 'active',
      approved_by: 'ben',
    },
    {
      stat_key: 'retired_stat',
      stat_family: 'process_prevalence',
      eligibility_rule: 'all_deals',
      applicability_rule: null,
      examined_rule: null,
      denominator_semantics: 'median',
      normalization: 'durations in days',
      value_basis_policy: 'nominal',
      status: 'retired',
      approved_by: 'ben',
    },
  ];

  const agg_stats = [
    {
      id: 'AS-1',
      stat_key: 'exclusivity_grant_rate',
      cohort: [{ field: 'structure', op: 'eq', value: 'one_step_merger' }],
      value: 0.5,
      n: 2,
      denominators: { eligible: 6, applicable: 5, examined: 5, present: 2, comparable: 4, excluded: 2 },
      drill_query: null,
      excluded: { open_world: 3, guard_failed: 1, date_unknown: 2, reasons: { thin_extraction: 1, mixed_value_basis: 1 } },
      release_id: RELEASE_ID,
    },
  ];

  agg_stats.push({
    id: 'AS-SUPPRESSED',
    stat_key: 'suppressed_stat',
    cohort: [],
    // A suppressed stat publishes value=null WITH a typed null_reason, and an
    // excluded.suppressed block explaining who decides (mirrors the live
    // exclusivity_declined_rate row cut in release 3).
    value: {
      unit: 'rate',
      value: null,
      basis_ref: { id: null, table: 'agg_stats' },
      suppressed: true,
      null_reason: 'measure_substrate_mismatch_pending_signoff',
      denominator_semantics: 'prevalence',
    },
    n: 1,
    denominators: { eligible: 6, applicable: 6, examined: 6, present: 1, comparable: 6, excluded: 1 },
    drill_query: null,
    excluded: {
      reasons: { thin_extraction: 1 },
      open_world: 0,
      guard_failed: 0,
      date_unknown: 0,
      suppressed: {
        stage: 'measure',
        note: 'The signed measure names an exclusivity_declined action; the corpus contains none.',
        raised_by: 'M1 adversarial review, blocker B1',
        resolution: 'Ben rules on whether the signed measure covers the position substrate.',
        null_reason: 'measure_substrate_mismatch_pending_signoff',
        seed_measure: 'exclusivity_declined action present — an ACTION-substrate signal',
        publisher_measure: "F4 action with attrs.posture='reject_but_engage' OR exclusivity_terminated present",
      },
    },
    release_id: RELEASE_ID,
  });

  stat_registry.push({
    stat_key: 'suppressed_stat',
    stat_family: 'process_prevalence',
    eligibility_rule: 'all_deals',
    applicability_rule: null,
    examined_rule: null,
    denominator_semantics: 'prevalence',
    normalization: 'share of comparable deals',
    value_basis_policy: 'nominal',
    status: 'active',
    approved_by: 'ben',
  });

  const comparability = [
    { deal_id: 'D-EX', stat_family: 'process_prevalence', status: 'comparable', reason: null },
    { deal_id: 'D-TOP', stat_family: 'process_prevalence', status: 'comparable', reason: null },
    { deal_id: 'D-META', stat_family: 'process_prevalence', status: 'comparable', reason: null },
    { deal_id: 'D-ALL', stat_family: 'process_prevalence', status: 'comparable', reason: null },
    { deal_id: 'D-EX2', stat_family: 'process_prevalence', status: 'excluded', reason: 'thin_extraction' },
    { deal_id: 'D-NO', stat_family: 'process_prevalence', status: 'missing_basis', reason: 'mixed_value_basis' },
  ];

  const deal_facts = [
    { deal_id: 'D-EX', dim: 'structure', value: 'one_step_merger', basis: { source: 'derived', formula: 'merger agreement structure' } },
    { deal_id: 'D-EX2', dim: 'structure', value: 'tender_offer', basis: { source: 'extracted', quote: 'commenced a tender offer' } },
    { deal_id: 'D-TOP', dim: 'structure', value: 'tender_offer', basis: { source: 'extracted', quote: 'tender offer commenced' } },
    { deal_id: 'D-META', dim: 'structure', value: 'one_step_merger', basis: { source: 'derived', formula: 'one-step' } },
    { deal_id: 'D-EX', dim: 'era', value: '2022', basis: { source: 'derived', formula: 'signing year' } },
  ];

  const deals_local = [
    { deal_id: 'D-EX' }, { deal_id: 'D-EX2' }, { deal_id: 'D-TOP' },
    { deal_id: 'D-META' }, { deal_id: 'D-ALL' }, { deal_id: 'D-NO' },
  ];

  const deal_summaries = [
    {
      deal_id: 'D-EX',
      release_id: RELEASE_ID,
      produced_by_run_id: 'run-publish-1',
      payload: {
        header: {
          target: 'Example Target Inc.',
          acquirer: 'Example Buyer LLC',
          headline_per_share: {
            value: 40.5,
            unit: 'usd_per_share',
            basis_ref: { table: 'positions', id: 'P-EX-1' },
            _basis: { inputs: ['P-EX-1'] },
          },
          premium: {
            value: 32.1,
            unit: 'pct_premium',
            basis_ref: { table: 'actions', id: 'A-EX-DECL' },
          },
        },
        timeline: [
          {
            action_id: 'A-EX-REQ',
            action_type: 'exclusivity_requested',
            citation: { filing_version_id: 'fv-D-EX', char_start: 100, char_end: 148 },
          },
        ],
      },
    },
    {
      deal_id: 'D-EX2',
      release_id: RELEASE_ID,
      produced_by_run_id: 'run-publish-1',
      payload: {
        header: {
          // deliberately broken envelope: a bare numeric + an unresolvable ref
          headline_per_share: 62.2,
          fee: { value: 10, unit: 'usd', basis_ref: { table: 'positions', id: 'P-DOES-NOT-EXIST' } },
        },
      },
    },
  ];

  const releases = [
    {
      release_id: OLD_RELEASE_ID,
      created_at: '2026-07-01T00:00:00Z',
      publish_run_ids: ['run-publish-0'],
      vocab_version_id: 'vv-0',
      extractor_versions: ['v0.9-actions'],
      deal_watermarks: { 'D-EX': 10 },
    },
    {
      release_id: RELEASE_ID,
      created_at: '2026-07-20T00:00:00Z',
      publish_run_ids: ['run-publish-1'],
      vocab_version_id: 'vv-1',
      extractor_versions: ['v1.0-actions'],
      deal_watermarks: {
        'D-EX': WATERMARK, 'D-EX2': WATERMARK, 'D-TOP': WATERMARK,
        'D-META': WATERMARK, 'D-ALL': WATERMARK, 'D-NO': WATERMARK,
      },
    },
  ];

  // Revision history: A-WM-DRIFT drifted above the watermark (rewind to the
  // as-of row); A-WM-NEW was created above it (excluded entirely); every other
  // action is pre-ledger (chain exception, served + disclosed).
  const l2_revisions = [
    {
      id: 50,
      table_name: 'actions',
      row_id: 'A-WM-DRIFT',
      row_version: 1,
      cause: 'resolver',
      row: { ...action({ id: 'A-WM-DRIFT', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'bid_revised', occurred_on: '2019-08-01', valence: 'raise', verbatim_span: 'Buyer raised its offer to $38.00 per share.' }) },
    },
    {
      id: 150,
      table_name: 'actions',
      row_id: 'A-WM-DRIFT',
      row_version: 2,
      cause: 'resolver',
      row: { ...action({ id: 'A-WM-DRIFT', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'bid_revised', occurred_on: '2019-08-01', valence: 'raise', row_version: 2, verbatim_span: 'Buyer raised its offer to $40.00 per share.' }) },
    },
    {
      id: 200,
      table_name: 'actions',
      row_id: 'A-WM-NEW',
      row_version: 1,
      cause: 'resolver',
      row: { ...action({ id: 'A-WM-NEW', deal_id: 'D-TOP', track_id: 'T-TOP', action_type: 'bid_revised', occurred_on: '2019-09-01', valence: 'raise' }) },
    },
  ];

  return {
    actions,
    positions,
    postures,
    action_links,
    action_participants: [],
    tracks,
    track_phases,
    deal_phases,
    concepts,
    concept_versions: [],
    phrase_index,
    coverage_index,
    stat_families,
    stat_registry,
    agg_stats,
    comparability,
    deal_facts,
    deals_local,
    deal_summaries,
    releases,
    l2_revisions,
  };
}

module.exports = { build, RELEASE_ID, OLD_RELEASE_ID, WATERMARK };
