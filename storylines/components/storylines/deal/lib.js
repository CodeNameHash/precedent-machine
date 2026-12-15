// WP-V5-018b/018c (steps 17-18) — shared pure helpers for the deal page.
// components/storylines/deal/ is a new dir owned by this packet; nothing
// here forks lib/query-exec's envelope contract, it just re-implements the
// same tiny, documented shapes locally so this packet does not import from
// lib/query-exec/lib/resolve (both out of file-ownership scope — VII.4 —
// while the publisher agent has them in flight). The shapes below are
// intentionally identical to lib/query-exec/typed.js's typedNumber()/
// citation() so components/chrome/fidelity/TypedNumber.js and CitationChip.js
// (which this packet builds on, per instructions, and does not fork) accept
// them without any adapter.
//
// IV.5 rule 1: every number here travels as {value, unit, basis_ref}. IV.5
// rule 2: no invented prose — reason codes are deterministic transforms of
// stored fields, never free text. IV.5 rule 3: every fact inspects — actions
// carry a citation() quintuple built straight off the action row.

'use strict';

const { clampContextWindow } = require('../../../lib/storylines/context-clamp');

/** {value, unit, basis_ref, reason?, _basis?} — mirrors query-exec's typedNumber(). */
function typedNumber(value, unit, basisRef, extra) {
  if (typeof value === 'string') {
    throw new Error('deal/lib: typedNumber received a string — never a preformatted number (IV.5 rule 1)');
  }
  if (value !== null && (typeof value !== 'number' || Number.isNaN(value))) {
    throw new Error(`deal/lib: typedNumber value must be a number or null, got ${typeof value}`);
  }
  if (!basisRef || typeof basisRef !== 'object' || typeof basisRef.table !== 'string' || !basisRef.table) {
    throw new Error('deal/lib: typedNumber requires basis_ref {table, id}');
  }
  const out = { value, unit, basis_ref: { table: basisRef.table, id: basisRef.id === undefined ? null : basisRef.id } };
  if (extra && extra.reason) out.reason = extra.reason;
  if (extra && Array.isArray(extra.inputs)) out._basis = { inputs: extra.inputs };
  return out;
}

/**
 * Design-polish follow-up (Ben, 2026-07-25): "TABLE OF CONTENTS" page
 * furniture was leaking into rendered context windows around spans. This
 * page never had a live context-window renderer wired up (only the bare,
 * already-clean verbatim_span) — context_start/context_end have always been
 * offsets only, with no text attached. If/when a caller starts passing the
 * full filing text (action.filing_text, out of this packet's reach — that's
 * lib/server data-loading), this clamps it through the one shared
 * furniture-avoidance primitive (lib/storylines/context-clamp.js) instead of
 * a raw substring. Absent filing_text, `context` stays null — never a
 * fabricated window.
 */
function buildContext(action) {
  if (!action || typeof action.filing_text !== 'string') return null;
  if (!Number.isInteger(action.context_start) || !Number.isInteger(action.context_end)) return null;
  if (!Number.isInteger(action.char_start) || !Number.isInteger(action.char_end)) return null;
  const windowChars = Math.max(action.char_start - action.context_start, action.context_end - action.char_end, 0) || 600;
  const clamped = clampContextWindow({
    text: action.filing_text,
    spanStart: action.char_start,
    spanEnd: action.char_end,
    windowChars,
  });
  // Renamed to match this codebase's existing char_start/char_end offset
  // naming (and its no-bare-numbers structural-key allowlist) rather than
  // the clamp module's generic start/end.
  return {
    text: clamped.text,
    context_start: clamped.start,
    context_end: clamped.end,
    truncated_for_furniture: clamped.truncatedForFurniture,
    trimmed_to_sentence: clamped.trimmedToSentence,
  };
}

/** Citation quintuple straight off an action row — mirrors query-exec's citation(). */
function buildCitation(action, { borrowedFrom = null } = {}) {
  if (!action) {
    return {
      filing_version_id: null,
      char_start: null,
      char_end: null,
      context_start: null,
      context_end: null,
      verbatim_span: null,
      span_hash: null,
      citation_action_id: null,
      borrowed_from: borrowedFrom,
      unresolved_reason: 'no_span_bearing_row',
    };
  }
  return {
    filing_version_id: action.filing_version_id ?? null,
    char_start: action.char_start ?? null,
    char_end: action.char_end ?? null,
    context_start: action.context_start ?? null,
    context_end: action.context_end ?? null,
    verbatim_span: action.verbatim_span ?? null,
    context: buildContext(action),
    span_hash: null,
    citation_action_id: action.id ?? null,
    borrowed_from: borrowedFrom,
    guard_passed: action.guard_passed ?? null,
    unverified_reason: action.unverified_reason ?? null,
    extractor_version: action.extractor_version ?? null,
  };
}

/** Deterministic label transform, never invented prose (IV.5 rule 2b). */
function humanizeReason(code) {
  if (!code) return 'reason not recorded';
  return String(code).replace(/_/g, ' ');
}

/** Actor display name: resolved canonical_name, else a typed "unresolved" label — never blank. */
function actorLabel(actorsById, partyId) {
  if (!partyId) return null;
  const a = actorsById && actorsById.get(partyId);
  return a && a.canonical_name ? a.canonical_name : `unresolved actor (${partyId})`;
}

/** ISO date bound label: point, range, or "open" (III.0/II.4 three-valued semantics) — never a guess. */
function boundLabel(lo, hi) {
  if (!lo && !hi) return 'open (unresolved)';
  if (lo && hi && lo === hi) return lo;
  if (lo && hi) return `${lo} .. ${hi}`;
  return lo || hi;
}

/** Coerce a value into a Date for scale math, or null (never Invent an epoch date). */
function toDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Build a [min,max] domain across every phase row's start/end lo/hi, padded
 * a few days each side so open-ended bars have somewhere to fade to. Null
 * when no dated row exists at all (caller renders an EmptyState, never a
 * fabricated axis).
 */
function dateDomain(phaseRows) {
  let min = null;
  let max = null;
  for (const p of phaseRows) {
    for (const iso of [p.start_lo, p.start_hi, p.end_lo, p.end_hi]) {
      const d = toDate(iso);
      if (!d) continue;
      if (!min || d < min) min = d;
      if (!max || d > max) max = d;
    }
  }
  if (!min || !max) return null;
  // pad the open (right) edge so an ongoing phase has room to visually fade
  const padMs = Math.max(3 * 24 * 3600 * 1000, (max - min) * 0.04);
  return { min, max: new Date(max.getTime() + padMs) };
}

/** Percent position (0-100) of an ISO date within a domain; null if either is unknown. */
function pct(iso, domain) {
  const d = toDate(iso);
  if (!d || !domain) return null;
  const span = domain.max - domain.min;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((d - domain.min) / span) * 100));
}

/* ------------------------------ banner view model -------------------------- */

/**
 * Which consideration_packages row is "the" headline package. Authority
 * order (never a guess among many historical proposal rounds — Metsera has
 * 34): (1) the package deal_facts.consideration_form names as its `source`
 * (that dim is derived FROM "the signed consideration package" per
 * lib/resolve/deal-facts.js — the one authoritative pointer); (2) if that
 * dim/source is absent, no package is selected — a typed null, never a
 * guess by recency (proposal rounds are not chronologically monotonic in
 * value, so "latest by created_at" is not a safe substitute for "signed").
 */
function selectCurrentPackage(packages, dealFacts) {
  const considerationForm = (dealFacts || []).find((f) => f.dim === 'consideration_form');
  const sourceId = considerationForm && considerationForm.basis && considerationForm.basis.source;
  if (sourceId) {
    const pkg = (packages || []).find((p) => p.id === sourceId);
    if (pkg) return { package: pkg, source: 'deal_facts.consideration_form.basis.source' };
  }
  return { package: null, source: 'none', reason: 'no_signed_package_identified' };
}

/** One package component -> a render-ready typed row (never a bare number). */
function buildComponentView(component, idx) {
  const inputs = (component._basis && component._basis.inputs) || [];
  const basisRef = { table: 'positions', id: inputs[0] || null };
  const isRange = !!component.range;
  return {
    key: `${component.form}-${idx}`,
    form: component.form,
    payer: component.payer || null,
    unit: component.unit,
    valueBasis: component.value_basis || null,
    perShareOrAggregate: component.per_share_or_aggregate || null,
    contingency: component.contingency || null,
    deadline: component.deadline || null,
    isRange,
    amount: isRange ? null : typedNumber(component.amount ?? null, component.unit || 'usd', basisRef, { inputs }),
    rangeLow: isRange ? typedNumber(component.range.low ?? null, component.unit || 'usd', basisRef, { inputs }) : null,
    rangeHigh: isRange ? typedNumber(component.range.high ?? null, component.unit || 'usd', basisRef, { inputs }) : null,
  };
}

/**
 * Pure builder: deal identity row + packages + deal_facts -> the banner's
 * view model. No DB access — same function backs getServerSideProps and the
 * fixture-driven render tests.
 */
function buildBannerViewModel({ deal, packages, dealFacts, status }) {
  if (!deal) throw new Error('deal/lib: buildBannerViewModel requires a deal identity row');
  const selection = selectCurrentPackage(packages, dealFacts);
  const pkg = selection.package;
  const headlineBasisRef = { table: 'consideration_packages', id: pkg ? pkg.id : null };
  const headline = pkg
    ? typedNumber(pkg.headline_per_share, 'usd_per_share', headlineBasisRef, {
        reason: pkg.headline_per_share === null ? (pkg.headline_basis && pkg.headline_basis.null_reason) || 'unavailable' : undefined,
        inputs: (pkg.headline_basis && pkg.headline_basis.inputs) || [],
      })
    : typedNumber(null, 'usd_per_share', { table: 'consideration_packages', id: null }, { reason: selection.reason });

  return {
    deal: {
      id: deal.deal_id,
      target: deal.pm_target || null,
      acquirer: deal.pm_acquirer || null,
      sector: deal.pm_sector || null,
      announceDate: deal.pm_announce_date || null,
      storylinesStatus: deal.storylines_status || null,
    },
    status: status || null,
    packageSelection: selection.source,
    package: pkg
      ? {
          id: pkg.id,
          headline,
          validUntil: pkg.valid_until || null,
          components: (pkg.components || []).map(buildComponentView),
          conditions: pkg.conditions || [],
        }
      : null,
    headline,
  };
}

/* ------------------------------ tracks view model --------------------------- */

/** One phase row -> render-ready bar geometry. Dates never invented: a bar
 *  with no resolvable domain position renders with pct: null and the caller
 *  shows it as a labeled unplaced chip instead of guessing a position. */
function buildPhaseBar(phase, domain) {
  const startPct = pct(phase.start_lo || phase.start_hi, domain);
  const rawEndPct = pct(phase.end_lo || phase.end_hi, domain);
  const isOpenEnded = !phase.end_lo && !phase.end_hi;
  // an open-ended bar draws to the domain's right pad edge (100%), never a
  // guessed close date
  const endPct = isOpenEnded ? 100 : rawEndPct;
  return {
    id: phase.id,
    phase: phase.phase,
    round: phase.round ?? null,
    certainty: phase.certainty,
    isFuzzy: phase.certainty === 'fuzzy',
    isOpenEnded,
    startLabel: boundLabel(phase.start_lo, phase.start_hi),
    endLabel: isOpenEnded ? 'ongoing (open)' : boundLabel(phase.end_lo, phase.end_hi),
    startPct,
    endPct,
    startActionId: phase.start_action_id || null,
    endActionId: phase.end_action_id || null,
  };
}

/**
 * Pure builder: tracks + track_phases + deal_phases + actor names -> the
 * tracks chart's view model. cohort part_of nesting comes straight off
 * tracks.parent_track_id (II.4 — the resolver already computed the split).
 */
function buildTracksViewModel({ tracks, trackPhases, dealPhases, actorsById }) {
  const domain = dateDomain([...(trackPhases || []), ...(dealPhases || [])]);
  const phasesByTrack = new Map();
  for (const p of trackPhases || []) {
    if (!phasesByTrack.has(p.track_id)) phasesByTrack.set(p.track_id, []);
    phasesByTrack.get(p.track_id).push(p);
  }

  const byId = new Map((tracks || []).map((t) => [t.id, t]));
  const rowOf = (t) => ({
    id: t.id,
    label: t.is_cohort ? t.label : actorLabel(actorsById, t.counterparty_party_id) || t.label,
    isCohort: !!t.is_cohort,
    cardinality: t.cardinality ?? null,
    parentId: t.parent_track_id || null,
    depth: t.parent_track_id ? 1 : 0,
    phases: (phasesByTrack.get(t.id) || [])
      .slice()
      .sort((a, b) => (a.start_lo || a.start_hi || '') < (b.start_lo || b.start_hi || '') ? -1 : 1)
      .map((p) => buildPhaseBar(p, domain)),
  });

  const parents = (tracks || []).filter((t) => !t.parent_track_id);
  const rows = [];
  for (const parent of parents.sort((a, b) => (a.label < b.label ? -1 : 1))) {
    rows.push(rowOf(parent));
    const children = (tracks || []).filter((t) => t.parent_track_id === parent.id);
    for (const child of children) rows.push(rowOf(child));
  }

  return {
    domain: domain ? { min: domain.min.toISOString().slice(0, 10), max: domain.max.toISOString().slice(0, 10) } : null,
    dealPhaseStrip: (dealPhases || [])
      .slice()
      .sort((a, b) => (a.start_lo || a.start_hi || '') < (b.start_lo || b.start_hi || '') ? -1 : 1)
      .map((p) => buildPhaseBar(p, domain)),
    rows,
    trackById: byId,
  };
}

/* ---------------------------- action inspector view model ------------------ */

const LINK_TARGET_LABEL = {
  action: 'action',
  track: 'track',
  agreement: 'agreement',
};

/** One action_links row -> a navigable (or honestly-unnavigable) link row. */
function buildLinkView(link, actionId) {
  const outgoing = link.from_action_id === actionId;
  const targetKind = link.target_kind || (link.to_action_id ? 'action' : link.to_track_id ? 'track' : 'agreement');
  const targetId = link.to_action_id || link.to_track_id || link.to_agreement_id || null;
  return {
    id: link.id,
    linkType: link.link_type,
    direction: outgoing ? 'outgoing' : 'incoming',
    targetKind,
    targetLabel: LINK_TARGET_LABEL[targetKind] || targetKind,
    targetId,
    // only actions have a rendered inspector anchor on this page; tracks/
    // agreements are named, never a dead unlabeled link.
    href: targetKind === 'action' && targetId ? `#action-${targetId}` : null,
    otherActionId: outgoing ? link.to_action_id || null : link.from_action_id,
  };
}

/**
 * Pure builder: one action row + its participants + its action_links ->
 * the inspector's view model. Guard flags are NEVER dropped (IV.5): even a
 * clean guard_passed=true, unverified_reason=null action carries those
 * fields through explicitly rather than omitting them when "nothing to
 * report" — silence is not the same as a positive result.
 */
function buildActionInspectorViewModel(action, { participants = [], actorsById, links = [] } = {}) {
  if (!action) throw new Error('deal/lib: buildActionInspectorViewModel requires an action row');
  const citation = buildCitation(action);
  const participantViews = participants.map((p) => ({
    partyId: p.party_id,
    label: actorLabel(actorsById, p.party_id),
    role: p.role,
    side: p.side,
    cardinality: p.cardinality ?? null,
    cohortNote: p.cohort_note || null,
  }));
  return {
    id: action.id,
    actionType: action.action_type,
    occurredOn: action.occurred_on || null,
    dateKind: action.date_kind || null,
    dateLo: action.date_lo || null,
    dateHi: action.date_hi || null,
    channel: action.channel || null,
    valence: action.valence || null,
    publicity: action.publicity || null,
    cause: action.cause || null,
    agreementType: action.agreement_type || null,
    documentStage: action.document_stage || null,
    attrs: action.attrs || {},
    citation,
    confidence:
      action.confidence === null || action.confidence === undefined
        ? null
        : typedNumber(action.confidence, 'rate', { table: 'actions', id: action.id }),
    guard: {
      passed: action.guard_passed === undefined ? null : action.guard_passed,
      unverifiedReason: action.unverified_reason || null,
      extractorVersion: action.extractor_version || null,
    },
    participants: participantViews,
    links: links.map((l) => buildLinkView(l, action.id)),
  };
}

/* -------------------------------- TrustStrip feed --------------------------- */

// Gate-review follow-up (M2 fix + commit 856a752 guard-key rename): the deal
// page reads L2 directly via lib/server/deal-page-data.js and never calls
// lib/query-exec's execute() at all (documented at the top of this file), so
// it has neither a real release watermark to pin to nor a real eval-ledger
// banner to compute. Rather than silently omit both disclosures — which is
// exactly the "post-publish drift invisible" / "silence reads as certainty"
// failure the gate review flagged — this page embeds STATIC, honestly-worded
// equivalents, in the SAME shape TrustStrip already knows how to render
// (release: {release_id, as_of, ...}; banner: {code, level, message, ...}).
// These are constants, not measurements: they say what this view does NOT
// know, never a fabricated number. lib/server/deal-page-data.js and the deal
// page itself are out of this edit's file-ownership row, so this is the only
// place in the deal-page pipeline where the disclosure can be attached.
const DEAL_PAGE_STATIC_RELEASE = Object.freeze({
  release_id: null,
  as_of: 'live_head',
  ordinal: null,
  created_at: null,
  note: 'this view reads L2 directly (lib/server/deal-page-data.js bypasses lib/query-exec) and is not pinned to a release watermark',
});

const DEAL_PAGE_STATIC_BANNER = Object.freeze({
  code: 'coverage_low',
  level: 'warning',
  message:
    'coverage: low — extraction recall not yet certified (this view bypasses lib/query-exec, so no eval-ledger banner is computed; treat recall as uncertified here too)',
  subjects: [],
  certified_subjects: [],
  absence_shaped: false,
  certified: false,
  source: 'deal_page_static_equivalent',
});

/**
 * A locally-computed coverage block (components/chrome/fidelity/TrustStrip.js
 * shape) for what this page actually rendered — NOT the full /api/trust/
 * report (that endpoint's inputs, coverage_index/agg_stats, are L3 and out
 * of scope per the packet brief: "if you read one, degrade to an EmptyState
 * naming what's pending"). Every count here is typed and traceable to rows
 * this page fetched, so the disclosure is honest about its own narrower
 * scope rather than silently impersonating the full trust report.
 */
function buildLocalCoverage({ inspectorVms, tracksVm, unresolvedBoundaryIds = [] }) {
  const ref = { table: 'actions', id: null };
  // Gate-review guard-key rename (commit 856a752): this page has no
  // open-world pool of its own to distinguish from served rows, so both new
  // keys read the same locally-computed count — but under the NEW names, not
  // the deprecated `guard_failed_hits` alias (TrustStrip.js's CORE_ROWS no
  // longer reads that key at all).
  const guardFailed = inspectorVms.filter((v) => v.guard.passed === false).length;
  const fuzzyPhases = (tracksVm.rows || []).reduce((n, r) => n + r.phases.filter((p) => p.isFuzzy).length, 0);
  return {
    matched: typedNumber(inspectorVms.length, 'count', ref),
    open_world_hits: typedNumber(0, 'count', ref),
    signature_guard_failed_hits: typedNumber(guardFailed, 'count', ref),
    served_rows_guard_flagged: typedNumber(guardFailed, 'count', ref),
    date_fuzzy: typedNumber(fuzzyPhases, 'count', { table: 'track_phases', id: null }),
    per_deal_caps_applied: typedNumber(0, 'count', ref),
    capped: false,
    exclusions: unresolvedBoundaryIds.length
      ? [
          {
            reason: 'boundary_action_id_unresolved',
            stage: 'deal_page_fetch',
            count: typedNumber(unresolvedBoundaryIds.length, 'count', ref),
            deal_ids: null,
          },
        ]
      : [],
    release: DEAL_PAGE_STATIC_RELEASE,
    banner: DEAL_PAGE_STATIC_BANNER,
  };
}

module.exports = {
  typedNumber,
  buildCitation,
  buildContext,
  humanizeReason,
  actorLabel,
  boundLabel,
  toDate,
  dateDomain,
  pct,
  selectCurrentPackage,
  buildComponentView,
  buildBannerViewModel,
  buildPhaseBar,
  buildTracksViewModel,
  buildLinkView,
  buildActionInspectorViewModel,
  buildLocalCoverage,
};
