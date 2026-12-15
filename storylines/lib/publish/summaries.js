// WP-V5-014 (step 12) — deal_summaries construction.
//
// REBUILD-ROADMAP II.7: "deal_summaries(deal_id, …) — per-deal header/
// storyline/timeline payloads, replacing the committed 2.3 MB JSON."
// Value envelope (enumerated, binding): "every numeric in the payload is
// {value, unit, basis_ref: {table, id}} where basis_ref points into
// consideration_packages / actions / positions; `_basis.inputs` MUST be
// position row ids (or action ids), never bare numbers."
// IV.5: no LLM prose, no unlabeled derivation — every derived number says how
// it was derived and from which rows.
//
// The narrated storyline is NOT built here: WP-V5-013b owns the rules engine
// and its output is not live, so this payload carries the header, the typed
// headline facts, the track/phase digest and the counts, and declares the
// storyline slot absent with a typed reason rather than filling it with prose.

'use strict';

const { contentHash } = require('./hash');

const SUMMARY_VERSION = 'publish-summaries-v1.0.0';

/**
 * A typed number. `basis_ref` names the row it came from; `derivation`, when
 * present, names the formula and the row ids it consumed — never bare numbers
 * (the walk-back invariant).
 */
function typed(value, unit, basisRef, extra = {}) {
  return {
    value: value === undefined ? null : value,
    unit,
    basis_ref: basisRef || { table: null, id: null },
    ...extra,
  };
}

/** A count is a typed number with unit 'count'. */
function count(n, basisRef, extra = {}) {
  return typed(n, 'count', basisRef, extra);
}

/** Group a list into {key: n} with sorted keys. */
function tally(list, keyOf) {
  const m = new Map();
  for (const x of list) {
    const k = keyOf(x);
    if (k === null || k === undefined) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))));
}

/**
 * The headline consideration, typed. Every component's amount carries its own
 * unit, value basis and `_basis.inputs` (position row ids) exactly as the
 * step-9 projection stored them — the publisher re-labels, it never re-derives.
 */
function considerationBlock(pkg) {
  if (!pkg) {
    return {
      present: false,
      absent_reason: 'no_signed_package_projected',
      headline_per_share: typed(null, 'usd_per_share', { table: 'consideration_packages', id: null }, {
        null_reason: 'no_signed_package_projected',
      }),
      components: [],
    };
  }
  const ref = { table: 'consideration_packages', id: String(pkg.id) };
  return {
    present: true,
    package_id: String(pkg.id),
    proposal_group_id: pkg.proposal_group_id ?? null,
    as_of_action_id: pkg.as_of_action_id ?? null,
    value_basis: pkg.value_basis ?? null,
    headline_per_share: typed(
      pkg.headline_per_share === null || pkg.headline_per_share === undefined ? null : Number(pkg.headline_per_share),
      'usd_per_share',
      ref,
      {
        null_reason:
          pkg.headline_per_share === null || pkg.headline_per_share === undefined
            ? (pkg.headline_basis && pkg.headline_basis.null_reason) || 'headline_not_derivable'
            : null,
        derivation: pkg.headline_basis
          ? { formula: pkg.headline_basis.formula ?? null, inputs: pkg.headline_basis.inputs || [], excluded: pkg.headline_basis.excluded || [] }
          : null,
      }
    ),
    components: (pkg.components || []).map((c, i) => ({
      form: c.form,
      payer: c.payer ?? null,
      per_share_or_aggregate: c.per_share_or_aggregate ?? null,
      value_basis: c.value_basis ?? null,
      contingency: c.contingency ?? null,
      amount: typed(c.amount === null || c.amount === undefined ? null : Number(c.amount), c.unit || 'unitless', ref, {
        component_index: i,
        derivation: { formula: 'stated_component', inputs: (c._basis && c._basis.inputs) || [] },
        null_reason: c.amount === null || c.amount === undefined ? 'component_amount_not_stated' : null,
      }),
    })),
  };
}

/** deal_facts, typed, each carrying the builder's own basis object. */
function factsBlock(facts) {
  const out = {};
  for (const f of [...facts].sort((a, b) => a.dim.localeCompare(b.dim))) {
    const ref = { table: 'deal_facts', id: `${f.deal_id}:${f.dim}` };
    const raw = f.value && typeof f.value === 'object' && 'value' in f.value ? f.value.value : f.value;
    out[f.dim] =
      typeof raw === 'number'
        ? typed(raw, (f.value && f.value.unit) || 'unitless', ref, { basis: f.basis ?? null })
        : { value: raw ?? null, unit: null, basis_ref: ref, basis: f.basis ?? null };
  }
  return out;
}

/** Track / phase digest: the substrate the tracks chart reads (II.4). */
function trackDigest(tracks, phasesByTrack) {
  const leafIds = new Set(
    tracks.filter((t) => !tracks.some((c) => String(c.parent_track_id) === String(t.id))).map((t) => String(t.id))
  );
  const trackRows = [...tracks]
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((t) => {
      const phases = [...(phasesByTrack.get(t.id) || [])].sort(
        (p, q) => String(p.start_lo || '').localeCompare(String(q.start_lo || '')) || String(p.id).localeCompare(String(q.id))
      );
      return {
        track_id: String(t.id),
        label: t.label ?? null,
        is_cohort: Boolean(t.is_cohort),
        is_leaf: leafIds.has(String(t.id)),
        parent_track_id: t.parent_track_id ? String(t.parent_track_id) : null,
        counterparty_party_id: t.counterparty_party_id ? String(t.counterparty_party_id) : null,
        cardinality: count(t.cardinality ?? null, { table: 'tracks', id: String(t.id) }, {
          null_reason: t.cardinality === null || t.cardinality === undefined ? 'not_a_cohort_or_unresolved' : null,
        }),
        phases: phases.map((p) => ({
          phase: p.phase,
          round: p.round ?? null,
          certainty: p.certainty ?? null,
          start: { lo: p.start_lo ?? null, hi: p.start_hi ?? null },
          end: { lo: p.end_lo ?? null, hi: p.end_hi ?? null },
          start_action_id: p.start_action_id ? String(p.start_action_id) : null,
          end_action_id: p.end_action_id ? String(p.end_action_id) : null,
        })),
      };
    });
  return {
    tracks: count(trackRows.length, { table: 'tracks', id: null }),
    leaf_tracks: count(trackRows.filter((t) => t.is_leaf).length, { table: 'tracks', id: null }, {
      rule: 'leaf_tracks_only (II.4)',
    }),
    cohort_tracks: count(trackRows.filter((t) => t.is_cohort).length, { table: 'tracks', id: null }),
    phase_rows: count(
      trackRows.reduce((n, t) => n + t.phases.length, 0),
      { table: 'track_phases', id: null }
    ),
    rows: trackRows,
  };
}

/**
 * Build one deal's serving payload.
 *
 * @param {object} env {deal, dealRow, facts, packages, signedPackage, tracks,
 *   phasesByTrack, dealPhases, actions, participantsByAction, positions,
 *   links, coverageRows, coverageMatrixSlice, measures, comparability,
 *   complete, signingDate, firstContact}
 */
function buildDealSummary(env) {
  const dealRef = { table: 'deals_local', id: env.deal_id };
  const actions = env.actions || [];
  const dated = actions.filter((a) => a.occurred_on);
  const dates = dated.map((a) => a.occurred_on).sort();

  const payload = {
    schema: SUMMARY_VERSION,
    deal_id: env.deal_id,
    header: {
      target: env.dealRow.pm_target ?? null,
      acquirer: env.dealRow.pm_acquirer ?? null,
      sector: env.dealRow.pm_sector ?? null,
      announce_date: env.dealRow.pm_announce_date ?? null,
      signing_date: env.signingDate ?? null,
      first_contact_date: env.firstContact ?? null,
      // Derived durations are typed AND say how they were derived (IV.5).
      first_contact_to_signing_days: typed(
        env.measures.first_contact_to_signing_days,
        'days',
        { table: 'actions', id: null },
        {
          derivation: {
            formula: 'signing_date - first_contact_date',
            inputs: [
              ...actions
                .filter((a) => a.action_type === 'document_executed' && a.agreement_type === 'merger_agreement')
                .map((a) => String(a.id)),
              ...actions.filter((a) => a.family === 'F1' && a.occurred_on === env.firstContact).map((a) => String(a.id)),
            ],
          },
          null_reason: env.measures.first_contact_to_signing_days === null ? 'endpoint_date_unresolved' : null,
        }
      ),
    },
    consideration: considerationBlock(env.signedPackage),
    facts: factsBlock(env.facts || []),
    timeline: {
      first_action_date: dates.length ? dates[0] : null,
      last_action_date: dates.length ? dates[dates.length - 1] : null,
      dated_actions: count(dated.length, { table: 'actions', id: null }),
      undated_actions: count(actions.length - dated.length, { table: 'actions', id: null }),
      date_fuzzy_actions: count(
        actions.filter((a) => a.date_kind === 'interval' || a.date_kind === 'unresolved').length,
        { table: 'actions', id: null },
        { rule: 'date_kind in (interval, unresolved)' }
      ),
      deal_phases: (env.dealPhases || [])
        .slice()
        .sort((a, b) => String(a.start_lo || '').localeCompare(String(b.start_lo || '')))
        .map((p) => ({
          phase: p.phase,
          certainty: p.certainty ?? null,
          start: { lo: p.start_lo ?? null, hi: p.start_hi ?? null },
          end: { lo: p.end_lo ?? null, hi: p.end_hi ?? null },
          start_action_id: p.start_action_id ? String(p.start_action_id) : null,
        })),
    },
    tracks: trackDigest(env.tracks || [], env.phasesByTrack || new Map()),
    counts: {
      actions: count(actions.length, dealRef),
      actions_by_family: tally(actions, (a) => a.family),
      actions_by_type: tally(actions, (a) => a.action_type),
      participants: count(env.participantCount ?? 0, { table: 'action_participants', id: null }),
      positions: count((env.positions || []).length, { table: 'positions', id: null }),
      consideration_packages: count((env.packages || []).length, { table: 'consideration_packages', id: null }),
      action_links: count((env.links || []).length, { table: 'action_links', id: null }),
      guard_failed_actions: count(actions.filter((a) => a.guard_passed === false).length, dealRef, {
        rule: 'flag-never-drop: served, flagged, counted',
      }),
      open_world_actions: count(actions.filter((a) => a.action_type === 'open_world').length, dealRef),
    },
    comparability: {
      complete: env.complete,
      by_family: Object.fromEntries(
        [...(env.comparability || [])]
          .sort((a, b) => a.stat_family.localeCompare(b.stat_family))
          .map((c) => [c.stat_family, { status: c.status, reason: c.reason ?? null }])
      ),
    },
    coverage: {
      note: 'Per-concept coverage counts. text_signature counts open_world/guard_failed ONLY (II.1); matched comes from the concept compiled_predicate.',
      index_rows: count((env.coverageRows || []).length, { table: 'coverage_index', id: null }),
      by_concept: (env.coverageMatrixSlice || []).map((c) => ({
        concept_key: c.concept_key,
        concept_status: c.concept_status,
        matched: count(c.matched, { table: 'actions', id: null }),
        open_world: count(c.open_world, { table: 'coverage_index', id: null }),
        guard_failed: count(c.guard_failed, { table: 'coverage_index', id: null }),
        date_fuzzy: count(c.date_fuzzy, { table: 'actions', id: null }),
      })),
    },
    storyline: {
      present: false,
      absent_reason: 'rules_engine_output_not_published (WP-V5-013b)',
      note: 'No prose is synthesized at publish time (IV.5): an absent storyline is declared, never filled.',
    },
  };

  payload.payload_hash = contentHash(payload);
  return payload;
}

module.exports = { SUMMARY_VERSION, typed, count, tally, considerationBlock, factsBlock, trackDigest, buildDealSummary };
