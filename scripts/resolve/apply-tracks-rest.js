// WP-V5-012 (step 8) — REST applier for R7/R8 output.
//
// Raw Postgres is unreachable from this sandbox, so writes go through
// PostgREST via the SupabaseRest client in lib/mapping/apply-rest.js. There
// are no transactions over REST; idempotency is carried by (a) deterministic
// ids + II.2 lineage keys and (b) read-then-reconcile on every table, so a
// second pass inserts nothing, patches nothing, and appends no revision.
//
// Lineage contract (II.2):
//   tracks         — lineage-matched (keeps id, bumps row_version, one
//                    l2_revisions row per bump, cause 'resolver').
//   action_links   — lineage-matched, insert-only-if-absent + revision.
//   track_phases / deal_phases — DERIVED, never overlayable: reconciled by
//                    deterministic id (insert missing, delete extras). They
//                    are NOT in the l2_revisions table_name check list, so
//                    they carry produced_by_run_id and no revisions.
'use strict';

const { deterministicUuid } = require('../../lib/mapping/lineage');

const CURRENT = 'superseded_by_id=is.null&superseded_at=is.null';

const TRACK_CONTENT_FIELDS = [
  'counterparty_party_id', 'is_cohort', 'cardinality', 'parent_track_id', 'label',
];

function trackDbRow(t, runId) {
  return {
    id: t.id,
    deal_id: t.deal_id,
    counterparty_party_id: t.counterparty_party_id ?? null,
    is_cohort: !!t.is_cohort,
    cardinality: t.cardinality ?? null,
    parent_track_id: t.parent_track_id ?? null,
    label: t.label ?? null,
    lineage_key: t.lineage_key,
    produced_by_run_id: runId,
  };
}

function trackContentEqual(existing, planned) {
  for (const f of TRACK_CONTENT_FIELDS) {
    const a = existing[f] === undefined ? null : existing[f];
    const b = planned[f] === undefined ? null : planned[f];
    if (String(a ?? '') !== String(b ?? '')) return false;
  }
  return true;
}

function phaseId(kind, ownerLineage, p, i) {
  return deterministicUuid(`${kind}:${ownerLineage}|${p.phase}|${p.round ?? ''}|${i}`);
}

function revision(table, row, runId, causeRef) {
  return {
    table_name: table,
    row_id: String(row.id),
    row_version: row.row_version || 1,
    row,
    cause: 'resolver',
    cause_ref: causeRef,
    produced_by_run_id: runId,
  };
}

/**
 * Apply one deal's R7 + R8 plans.
 * @returns {{counts, changed}} changed=false proves a replay no-op.
 */
async function applyDealResolveRest(rest, { dealId, trackPlan, linkPlan, runId, causeRef }) {
  const revisions = [];
  const counts = {
    tracks_inserted: 0, tracks_updated: 0, tracks_superseded: 0,
    track_phases_inserted: 0, track_phases_deleted: 0,
    deal_phases_inserted: 0, deal_phases_deleted: 0,
    links_inserted: 0,
  };

  /* ---------------------------- tracks (lineage) --------------------------- */
  const existingTracks = await rest.selectAll('tracks', `deal_id=eq.${dealId}&${CURRENT}&select=*`);
  const byLineage = new Map(existingTracks.map((r) => [r.lineage_key, r]));
  const idOf = new Map(); // plan track key -> live id

  // Parents first so parent_track_id FKs resolve.
  const ordered = trackPlan.tracks.slice().sort((a, b) => (a.parent_key ? 1 : 0) - (b.parent_key ? 1 : 0));
  const planKeyById = new Map(trackPlan.tracks.map((t) => [t.key, t]));

  for (const t of ordered) {
    // Re-point parent_track_id at the LIVE parent id (lineage match may have
    // preserved an older uuid than the plan's deterministic one).
    const parentPlan = t.parent_key ? planKeyById.get(t.parent_key) : null;
    const resolvedParentId = parentPlan ? idOf.get(parentPlan.key) || parentPlan.id : null;
    const row = trackDbRow({ ...t, parent_track_id: resolvedParentId }, runId);
    const cur = byLineage.get(t.lineage_key);
    if (cur) {
      idOf.set(t.key, cur.id);
      if (!trackContentEqual(cur, row)) {
        const { id: _i, lineage_key: _l, deal_id: _d, ...patchable } = row;
        const upd = await rest.patch('tracks', `id=eq.${cur.id}`, {
          ...patchable,
          row_version: cur.row_version + 1,
        });
        revisions.push(revision('tracks', upd[0], runId, causeRef));
        counts.tracks_updated += 1;
      }
    } else {
      const ins = await rest.insert('tracks', [row]);
      idOf.set(t.key, ins[0].id);
      revisions.push(revision('tracks', ins[0], runId, causeRef));
      counts.tracks_inserted += 1;
    }
  }

  // Supersede-never-delete for tracks the plan no longer produces.
  const plannedTrackKeys = new Set(trackPlan.tracks.map((t) => t.lineage_key));
  for (const old of existingTracks) {
    if (plannedTrackKeys.has(old.lineage_key)) continue;
    const upd = await rest.patch('tracks', `id=eq.${old.id}`, {
      superseded_at: new Date().toISOString(),
      row_version: old.row_version + 1,
      produced_by_run_id: runId,
    });
    revisions.push(revision('tracks', upd[0], runId, causeRef));
    counts.tracks_superseded += 1;
  }

  /* ------------------- track_phases / deal_phases (derived) ---------------- */
  const liveTrackIds = [...idOf.values()];
  const curTrackPhases = liveTrackIds.length
    ? await rest.selectIn('track_phases', 'track_id', liveTrackIds, 'select=id')
    : [];
  const wantTrackPhases = [];
  const perTrackIndex = new Map();
  for (const p of trackPlan.trackPhases) {
    const t = planKeyById.get(p.track_key);
    const i = perTrackIndex.get(p.track_key) || 0;
    perTrackIndex.set(p.track_key, i + 1);
    wantTrackPhases.push({
      id: phaseId('track_phase', t.lineage_key, p, i),
      track_id: idOf.get(p.track_key),
      phase: p.phase,
      round: p.round ?? null,
      start_action_id: p.start_action_id ?? null,
      end_action_id: p.end_action_id ?? null,
      start_lo: p.start_lo ?? null,
      start_hi: p.start_hi ?? null,
      end_lo: p.end_lo ?? null,
      end_hi: p.end_hi ?? null,
      certainty: p.certainty,
      produced_by_run_id: runId,
    });
  }
  const haveTP = new Set(curTrackPhases.map((r) => r.id));
  const wantTPIds = new Set(wantTrackPhases.map((r) => r.id));
  const tpInsert = wantTrackPhases.filter((r) => !haveTP.has(r.id));
  const tpDelete = curTrackPhases.filter((r) => !wantTPIds.has(r.id)).map((r) => r.id);
  if (tpDelete.length) {
    await rest.delete('track_phases', `id=in.(${tpDelete.map((i) => `"${i}"`).join(',')})`);
    counts.track_phases_deleted = tpDelete.length;
  }
  if (tpInsert.length) {
    await rest.insert('track_phases', tpInsert, { returning: false });
    counts.track_phases_inserted = tpInsert.length;
  }

  const curDealPhases = await rest.selectAll('deal_phases', `deal_id=eq.${dealId}&select=id`);
  const wantDealPhases = trackPlan.dealPhases.map((p, i) => ({
    id: phaseId('deal_phase', dealId, p, i),
    deal_id: dealId,
    phase: p.phase,
    start_action_id: p.start_action_id ?? null,
    end_action_id: p.end_action_id ?? null,
    start_lo: p.start_lo ?? null,
    start_hi: p.start_hi ?? null,
    end_lo: p.end_lo ?? null,
    end_hi: p.end_hi ?? null,
    certainty: p.certainty,
    produced_by_run_id: runId,
  }));
  const haveDP = new Set(curDealPhases.map((r) => r.id));
  const wantDPIds = new Set(wantDealPhases.map((r) => r.id));
  const dpInsert = wantDealPhases.filter((r) => !haveDP.has(r.id));
  const dpDelete = curDealPhases.filter((r) => !wantDPIds.has(r.id)).map((r) => r.id);
  if (dpDelete.length) {
    await rest.delete('deal_phases', `id=in.(${dpDelete.map((i) => `"${i}"`).join(',')})`);
    counts.deal_phases_deleted = dpDelete.length;
  }
  if (dpInsert.length) {
    await rest.insert('deal_phases', dpInsert, { returning: false });
    counts.deal_phases_inserted = dpInsert.length;
  }

  /* ------------------------------ action_links ----------------------------- */
  const allLinks = [
    ...linkPlan.links.map((l) => ({ ...l, target_kind: 'action' })),
    ...trackPlan.links.map((l) => ({ ...l, target_kind: 'track', to_track_id: idOf.get(l.to_track_key) })),
  ];
  if (allLinks.length) {
    const keys = allLinks.map((l) => l.lineage_key);
    const curLinks = await rest.selectIn('action_links', 'lineage_key', keys, `${CURRENT}&select=lineage_key`);
    const have = new Set(curLinks.map((r) => r.lineage_key));
    const inserts = allLinks
      .filter((l) => !have.has(l.lineage_key))
      .map((l) => ({
        id: deterministicUuid(`link:${l.lineage_key}`),
        from_action_id: l.from_action_id,
        link_type: l.link_type,
        target_kind: l.target_kind,
        to_action_id: l.target_kind === 'action' ? l.to_action_id : null,
        to_track_id: l.target_kind === 'track' ? l.to_track_id : null,
        confidence: l.confidence,
        lineage_key: l.lineage_key,
        produced_by_run_id: runId,
      }));
    if (inserts.length) {
      const rows = await rest.insert('action_links', inserts);
      for (const r of rows) revisions.push(revision('action_links', r, runId, causeRef));
      counts.links_inserted = inserts.length;
    }
  }

  /* ----------------------------- l2_revisions ------------------------------ */
  if (revisions.length) {
    await rest.insert('l2_revisions', revisions, {
      onConflict: 'table_name,row_id,row_version',
      ignoreDuplicates: true,
      returning: false,
    });
  }

  const changed = Object.values(counts).some((n) => n > 0);
  return { counts, revisions: revisions.length, changed };
}

/**
 * Write the pre-registered co-emission action rows (scripts/resolve/co-emissions.js)
 * BEFORE any link references them — action_links.from_action_id is a FK.
 * Lineage-matched on the II.2 key, so a replay inserts nothing.
 * @returns {{counts, idByLineage: Map}}
 */
async function applyCoEmittedActionsRest(rest, coPlan, { runId, causeRef }) {
  const counts = { co_actions_inserted: 0, co_participants_inserted: 0 };
  const idByLineage = new Map();
  if (!coPlan.actions.length) return { counts, idByLineage };

  const keys = coPlan.actions.map((a) => a.lineage_key);
  const existing = await rest.selectIn('actions', 'lineage_key', keys, `${CURRENT}&select=id,lineage_key`);
  for (const r of existing) idByLineage.set(r.lineage_key, r.id);

  const revisions = [];
  for (const a of coPlan.actions) {
    if (idByLineage.has(a.lineage_key)) continue; // replay: already present
    const row = {
      id: a.id,
      lineage_key: a.lineage_key,
      deal_id: a.deal_id,
      action_type: a.action_type,
      occurred_on: a.occurred_on ?? null,
      date_kind: a.date_kind || 'unresolved',
      date_lo: a.date_lo ?? null,
      date_hi: a.date_hi ?? null,
      date_method: a.date_method ?? null,
      channel: a.channel ?? null,
      agreement_type: a.agreement_type ?? null,
      attrs: a.attrs || {},
      filing_version_id: a.filing_version_id,
      char_start: a.char_start,
      char_end: a.char_end,
      context_start: a.context_start ?? null,
      context_end: a.context_end ?? null,
      verbatim_span: a.verbatim_span,
      confidence: a.confidence ?? null,
      guard_passed: a.guard_passed ?? false,
      unverified_reason: a.unverified_reason ?? null,
      extractor_version: a.extractor_version,
      source_mention_ids: a.source_mention_ids ?? null,
      produced_by_run_id: runId,
    };
    const ins = await rest.insert('actions', [row]);
    idByLineage.set(a.lineage_key, ins[0].id);
    revisions.push(revision('actions', ins[0], runId, causeRef));
    counts.co_actions_inserted += 1;

    const partRows = (a.participants || []).map((p) => ({
      id: deterministicUuid(`participant:${a.lineage_key}:${p.party_id}:${p.role}`),
      action_id: ins[0].id,
      party_id: p.party_id,
      role: p.role,
      side: p.side,
      cardinality: p.cardinality || 1,
      cohort_note: p.cohort_note ?? null,
    }));
    if (partRows.length) {
      const got = await rest.insert('action_participants', partRows);
      for (const r of got) revisions.push({ ...revision('action_participants', r, runId, causeRef), row_version: 1 });
      counts.co_participants_inserted += partRows.length;
    }
  }

  if (revisions.length) {
    await rest.insert('l2_revisions', revisions, {
      onConflict: 'table_name,row_id,row_version',
      ignoreDuplicates: true,
      returning: false,
    });
  }
  return { counts, idByLineage };
}

module.exports = {
  applyDealResolveRest,
  applyCoEmittedActionsRest,
  trackDbRow,
  trackContentEqual,
  phaseId,
};
