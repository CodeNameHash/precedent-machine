// WP-V5-014 test fixtures — a small hand-written corpus for the publisher.
//
// Small enough to reason about by hand, shaped like the real ledger: two
// deals, near-duplicate narrations that MUST cluster, distinct narrations that
// MUST NOT, a guard-failed action, an open-world action, an unresolved-cohort
// track, and a full revision ledger so watermarks are computable.

'use strict';

const { FakeRest } = require('../query-exec/fake-client');

const DEALS = [
  { deal_id: 'D-ONE', pm_target: 'Alpha Corp.', pm_acquirer: 'Beta Holdings', pm_sector: 'Technology', pm_announce_date: '2020-03-01' },
  { deal_id: 'D-TWO', pm_target: 'Gamma Inc.', pm_acquirer: 'Delta LLC', pm_sector: 'Healthcare', pm_announce_date: '2021-06-15' },
];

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
    channel: over.channel ?? null,
    valence: over.valence ?? null,
    publicity: over.publicity ?? null,
    cause: over.cause ?? null,
    agreement_type: over.agreement_type ?? null,
    document_stage: over.document_stage ?? null,
    attrs: over.attrs ?? {},
    filing_version_id: over.filing_version_id ?? `fv-${over.deal_id}`,
    char_start: over.char_start ?? 1000,
    char_end: over.char_end ?? 1120,
    verbatim_span: over.verbatim_span,
    confidence: over.confidence ?? 0.9,
    guard_passed: over.guard_passed ?? true,
    unverified_reason: over.guard_passed === false ? 'span_not_relocated' : null,
    extractor_version: 'v1.0-actions',
    row_version: over.row_version ?? 1,
    produced_by_run_id: over.produced_by_run_id ?? 'run-resolve',
    superseded_by_id: null,
    superseded_at: null,
    family: over.family ?? null,
  };
}

// Three board-meeting narrations: A1 and A2 differ only in party name, date and
// number (so normalization makes them identical -> ONE cluster). A3 narrates a
// different thing entirely -> its own cluster.
const A1 =
  'On March 3, 2020, the board of directors of Alpha Corp. met with its financial advisors to review the revised proposal of $42.00 per share and to consider the process alternatives available to the company.';
const A2 =
  'On July 9, 2021, the board of directors of Gamma Inc. met with its financial advisors to review the revised proposal of $18.50 per share and to consider the process alternatives available to the company.';
const A3 =
  'The parties executed the merger agreement following the satisfaction of the remaining closing conditions and the delivery of the required officer certificates.';

const ACTIONS = [
  action({ id: 'a1', deal_id: 'D-ONE', action_type: 'board_met', family: 'F7', occurred_on: '2020-03-03', verbatim_span: A1 }),
  action({ id: 'a2', deal_id: 'D-TWO', action_type: 'board_met', family: 'F7', occurred_on: '2021-07-09', verbatim_span: A2 }),
  action({ id: 'a3', deal_id: 'D-ONE', action_type: 'board_met', family: 'F7', occurred_on: '2020-04-01', verbatim_span: A3 }),
  action({
    id: 'a4',
    deal_id: 'D-ONE',
    action_type: 'document_executed',
    family: 'F14',
    agreement_type: 'merger_agreement',
    occurred_on: '2020-05-01',
    verbatim_span: 'Alpha Corp. and Beta Holdings executed the Agreement and Plan of Merger on May 1, 2020.',
    row_version: 2,
  }),
  action({
    id: 'a5',
    deal_id: 'D-ONE',
    action_type: 'exclusivity_granted',
    family: 'F4',
    occurred_on: '2020-02-01',
    verbatim_span: 'Alpha Corp. granted Beta Holdings a period of exclusivity through February 28, 2020.',
  }),
  action({
    id: 'a6',
    deal_id: 'D-TWO',
    action_type: 'board_met',
    family: 'F7',
    date_kind: 'unresolved',
    occurred_on: null,
    guard_passed: false,
    verbatim_span: 'The board met on an unspecified date to discuss the exclusivity request and the standstill provisions.',
  }),
  action({
    id: 'a7',
    deal_id: 'D-TWO',
    action_type: 'open_world',
    family: null,
    occurred_on: '2021-02-02',
    verbatim_span: 'The special committee retained an unaffiliated valuation firm to opine on the exclusivity arrangement.',
  }),
];

const PARTICIPANTS = [
  { action_id: 'a1', party_id: 'p-alpha', role: 'actor', side: 'target', cardinality: 1 },
  { action_id: 'a2', party_id: 'p-gamma', role: 'actor', side: 'target', cardinality: 1 },
  { action_id: 'a4', party_id: 'p-alpha', role: 'actor', side: 'target', cardinality: 1 },
  { action_id: 'a4', party_id: 'p-beta', role: 'counterparty', side: 'bidder', cardinality: 1 },
];

const ACTORS = [
  { id: 'p-alpha', canonical_name: 'Alpha Corp.', actor_type: 'company', deal_id: null },
  { id: 'p-beta', canonical_name: 'Beta Holdings', actor_type: 'company', deal_id: null },
  { id: 'p-gamma', canonical_name: 'Gamma Inc.', actor_type: 'company', deal_id: null },
];

const TRACKS = [
  { id: 't1', deal_id: 'D-ONE', counterparty_party_id: 'p-beta', is_cohort: false, cardinality: null, parent_track_id: null, label: 'Beta', superseded_at: null, superseded_by_id: null },
  { id: 't2', deal_id: 'D-TWO', counterparty_party_id: null, is_cohort: true, cardinality: 12, parent_track_id: null, label: 'cohort', superseded_at: null, superseded_by_id: null },
];

const TRACK_PHASES = [
  { id: 'tp1', track_id: 't1', phase: 'bidding', round: 1, start_action_id: 'a5', end_action_id: null, start_lo: '2020-02-01', start_hi: '2020-02-01', end_lo: null, end_hi: null, certainty: 'firm' },
];

const DEAL_PHASES = [
  { id: 'dp1', deal_id: 'D-ONE', phase: 'negotiation', start_action_id: 'a1', end_action_id: 'a4', start_lo: '2020-03-03', start_hi: '2020-03-03', end_lo: '2020-05-01', end_hi: '2020-05-01', certainty: 'firm' },
];

const POSITIONS = [
  { id: 'pos1', deal_id: 'D-ONE', action_id: 'a1', term_key: 'price_per_share', value_numeric: 42, value_unit: 'usd_per_share', value_struct: null, proposal_group_id: 'pg1', stated_on: '2020-03-03', date_kind: 'stated', is_final: false, row_version: 1, superseded_at: null },
];

const PACKAGES = [
  {
    id: 'pk1',
    deal_id: 'D-ONE',
    proposal_group_id: 'pg1',
    as_of_action_id: 'a1',
    components: [
      { form: 'cash', unit: 'usd_per_share', payer: 'acquirer', amount: 42, value_basis: 'nominal', per_share_or_aggregate: 'per_share', _basis: { inputs: ['pos1'] } },
    ],
    headline_per_share: 42,
    headline_basis: { inputs: ['pos1'], formula: 'sum(cash)', excluded: [] },
    value_basis: 'nominal',
  },
];

const FACTS = [
  { deal_id: 'D-ONE', dim: 'sector', value: 'Technology', basis: { source: 'pm.sector', method: 'pm', locked: true } },
  { deal_id: 'D-ONE', dim: 'size_bucket', value: { value: 1200, unit: 'usd_millions' }, basis: { source: 'derived', method: 'formula' } },
];

const COMPARABILITY = [
  { deal_id: 'D-ONE', stat_family: 'process_timing', status: 'comparable', reason: null },
  { deal_id: 'D-TWO', stat_family: 'process_timing', status: 'excluded', reason: 'thin_extraction' },
];

const CONCEPTS = [
  {
    key: 'exclusivity_granted_concept',
    label: 'Exclusivity granted',
    status: 'active',
    version: 1,
    text_signature: ['exclusivity', 'standstill provisions'],
    compiled_predicate: {
      kind: 'PHRASEBOOK',
      select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'exclusivity_granted' }] }] },
      limit_contract: { page_size: 25 },
    },
  },
];

// One revision per row_version, ids ascending. a4 has row_version 2 so it owns
// revisions 4 and 5 — the law "exactly one explaining revision per bump".
const REVISIONS = [
  { id: 1, table_name: 'actions', row_id: 'a1', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-ONE', row: { deal_id: 'D-ONE' } },
  { id: 2, table_name: 'actions', row_id: 'a2', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-TWO', row: { deal_id: 'D-TWO' } },
  { id: 3, table_name: 'actions', row_id: 'a3', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-ONE', row: { deal_id: 'D-ONE' } },
  { id: 4, table_name: 'actions', row_id: 'a4', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-ONE', row: { deal_id: 'D-ONE' } },
  { id: 5, table_name: 'actions', row_id: 'a4', row_version: 2, cause: 'overlay', produced_by_run_id: 'run-resolve', deal_id: 'D-ONE', row: { deal_id: 'D-ONE' } },
  { id: 6, table_name: 'actions', row_id: 'a5', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-ONE', row: { deal_id: 'D-ONE' } },
  { id: 7, table_name: 'actions', row_id: 'a6', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-TWO', row: { deal_id: 'D-TWO' } },
  { id: 8, table_name: 'actions', row_id: 'a7', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: 'D-TWO', row: { deal_id: 'D-TWO' } },
  // A join-table revision with NO deal_id in the row: it must resolve through
  // its action, or the D-ONE watermark silently sits at 6 instead of 9.
  { id: 9, table_name: 'action_participants', row_id: 'ap1', row_version: 1, cause: 'resolver', produced_by_run_id: 'run-resolve', deal_id: null, action_id: 'a4', row: { deal_id: null, action_id: 'a4' } },
];

/**
 * PostgREST projects `alias:row->>key` out of a jsonb column; the shared
 * fake-client does not implement that syntax, so the publisher's real query
 * would silently come back with those columns missing. This wrapper adds the
 * projection, so the emulator matches the database the code actually talks to.
 */
class PublisherFakeRest extends FakeRest {
  async selectAll(table, query) {
    return this._project(await super.selectAll(table, query), query, table);
  }

  _project(rows, query, table) {
    const aliases = [...String(query).matchAll(/([a-z_]+):row->>([a-z_]+)/g)].map((m) => [m[1], m[2]]);
    if (!aliases.length) return rows;
    const source = new Map((this.tables[table] || []).map((r) => [String(r.id), r]));
    return rows.map((r) => {
      const src = source.get(String(r.id)) || {};
      const out = { ...r };
      for (const [alias, key] of aliases) out[alias] = (src.row && src.row[key] !== undefined ? src.row[key] : src[key]) ?? null;
      return out;
    });
  }
}

const RUNS = [
  { run_id: 'run-resolve', stage: 'resolve', deal_id: null, status: 'ok', code_version: 'v1', git_ref: 'abc', started_at: '2026-01-01T00:00:00Z', finished_at: '2026-01-01T00:01:00Z', notes: null, output_counts: null },
];

const FILING_VERSIONS = [
  { id: 'fv-D-ONE', content_hash: 'h1', char_count: 100000, normalized_text_hash: 'n1', normalizer_version: 'v1' },
  { id: 'fv-D-TWO', content_hash: 'h2', char_count: 100000, normalized_text_hash: 'n2', normalizer_version: 'v1' },
];

const EVENTS = [
  { id: 'e1', deal_id: 'D-ONE', produced_by_run_id: 'run-resolve', chain_exception: null },
  { id: 'e2', deal_id: 'D-TWO', produced_by_run_id: null, chain_exception: 'pre-ledger' },
];

/** The shape lib/publish/index.js planPublish() consumes. */
function makeLedger(over = {}) {
  const actions = over.actions || ACTIONS;
  const deals = over.deals || DEALS;
  const namesByAction = new Map();
  const participantsByAction = new Map();
  const actorName = new Map(ACTORS.map((a) => [a.id, a.canonical_name]));
  for (const p of PARTICIPANTS) {
    participantsByAction.set(p.action_id, (participantsByAction.get(p.action_id) || 0) + 1);
    const list = namesByAction.get(p.action_id) || [];
    const n = actorName.get(p.party_id);
    if (n && !list.includes(n)) list.push(n);
    namesByAction.set(p.action_id, list);
  }
  const principals = new Map(deals.map((d) => [d.deal_id, [d.pm_target, d.pm_acquirer].filter(Boolean)]));
  for (const a of actions) {
    const list = namesByAction.get(a.id) || [];
    for (const n of principals.get(a.deal_id) || []) if (!list.includes(n)) list.push(n);
    namesByAction.set(a.id, list);
  }
  const phasesByTrack = new Map();
  for (const p of TRACK_PHASES) {
    if (!phasesByTrack.has(p.track_id)) phasesByTrack.set(p.track_id, []);
    phasesByTrack.get(p.track_id).push(p);
  }
  const byDeal = new Map(
    deals.map((d) => [
      d.deal_id,
      {
        deal_id: d.deal_id,
        row: d,
        actions: actions.filter((a) => a.deal_id === d.deal_id),
        positions: POSITIONS.filter((p) => p.deal_id === d.deal_id),
        tracks: TRACKS.filter((t) => t.deal_id === d.deal_id),
        deal_phases: DEAL_PHASES.filter((p) => p.deal_id === d.deal_id),
        links: [],
        packages: PACKAGES.filter((p) => p.deal_id === d.deal_id),
        facts: FACTS.filter((f) => f.deal_id === d.deal_id),
        comparability: COMPARABILITY.filter((c) => c.deal_id === d.deal_id),
      },
    ])
  );
  return {
    deals,
    actions,
    participants: PARTICIPANTS,
    actors: ACTORS,
    positions: POSITIONS,
    tracks: TRACKS,
    trackPhases: TRACK_PHASES,
    dealPhases: DEAL_PHASES,
    links: [],
    packages: PACKAGES,
    facts: FACTS,
    comparability: COMPARABILITY,
    concepts: CONCEPTS,
    revisions: over.revisions || REVISIONS,
    namesByAction,
    participantsByAction,
    phasesByTrack,
    byDeal,
    totals: { deals: deals.length, actions: actions.length },
  };
}

/** Tables for the FakeRest PostgREST emulator. */
function makeTables(over = {}) {
  return {
    deals_local: DEALS,
    actions: over.actions || ACTIONS,
    action_participants: PARTICIPANTS,
    actors: ACTORS,
    positions: POSITIONS,
    postures: [],
    tracks: TRACKS,
    track_phases: TRACK_PHASES,
    deal_phases: DEAL_PHASES,
    action_links: [],
    consideration_packages: PACKAGES,
    deal_facts: FACTS,
    comparability: COMPARABILITY,
    concepts: CONCEPTS,
    l2_revisions: over.revisions || REVISIONS,
    pipeline_runs: over.runs || RUNS,
    filing_versions: FILING_VERSIONS,
    events: EVENTS,
    releases: over.releases || [],
    open_world_candidates: [],
    phrase_index: [],
    agg_stats: [],
    coverage_index: [],
    deal_summaries: [],
    stat_registry: [],
  };
}

module.exports = {
  DEALS,
  ACTIONS,
  A1,
  A2,
  A3,
  PARTICIPANTS,
  ACTORS,
  TRACKS,
  TRACK_PHASES,
  DEAL_PHASES,
  POSITIONS,
  PACKAGES,
  FACTS,
  COMPARABILITY,
  CONCEPTS,
  REVISIONS,
  RUNS,
  FILING_VERSIONS,
  EVENTS,
  makeLedger,
  makeTables,
  PublisherFakeRest,
};
