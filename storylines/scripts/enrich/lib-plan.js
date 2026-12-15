// step-6/7 enrichment — shared plan loading + in-memory application.
// A plan is a pure data document (db/crosswalk/enrich/<slug>.json). The same
// document drives the OFFLINE simulator (scripts/enrich/simulate.js) and the
// REST applier (scripts/enrich/apply-enrich.js), so what is proved locally is
// exactly what is written.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { actionLineageKey, deterministicUuid, sanitizeQuote } = require('../../lib/mapping/lineage');

const CACHE = process.env.ENRICH_CACHE ||
  path.join('/tmp/claude-0/-home-user-deal-storylines/e165ad2b-9b5d-51b2-8c7a-a91984e1cbd9/scratchpad', 'corpus');
const PLAN_DIR = path.join(__dirname, '..', '..', 'db', 'crosswalk', 'enrich');
const EXTRACTOR_VERSION = 'mapping-v1.4.0-enrich';

function loadCache() {
  const actors = JSON.parse(fs.readFileSync(path.join(CACHE, 'actors.json'), 'utf8'));
  const deals = {};
  for (const slug of fs.readdirSync(CACHE)) {
    const f = path.join(CACHE, slug, 'actions.json');
    if (!fs.existsSync(f)) continue;
    deals[slug] = JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  return { actors, deals };
}

function filingText(slug, fvId) {
  return fs.readFileSync(path.join(CACHE, slug, `${fvId}.txt`), 'utf8');
}

function loadPlans() {
  if (!fs.existsSync(PLAN_DIR)) return [];
  return fs.readdirSync(PLAN_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(PLAN_DIR, f), 'utf8')));
}

/** Guard-preserving merge: never drop a non-pending unverified_reason suffix. */
function mergeUnverified(existing, added) {
  const parts = new Set();
  for (const s of [existing, added]) {
    if (!s) continue;
    for (const p of String(s).split('+')) if (p.trim()) parts.add(p.trim());
  }
  return parts.size ? [...parts].sort().join('+') : null;
}

/**
 * Apply a plan to the cached action rows IN MEMORY, returning planned-action
 * rows in the shape lib/resolve/tracks.js consumes plus a write manifest.
 */
function applyPlanInMemory(dealCache, plan, { actorsByName, newActorIds }) {
  const rows = dealCache.actions.map((a) => ({ ...a, attrs: { ...(a.attrs || {}) }, participants: a.participants.map((p) => ({ ...p })) }));
  const byShort = new Map();
  for (const r of rows) byShort.set(r.id.slice(0, 8), r);
  const manifest = { action_updates: [], participant_updates: [], participant_inserts: [], action_inserts: [] };

  const resolveParty = (spec) => {
    if (spec.party_id) return spec.party_id;
    if (newActorIds && newActorIds.has(spec.party_name)) return newActorIds.get(spec.party_name);
    let cands = actorsByName.get(spec.party_name) || [];
    if (cands.length > 1) {
      // deal-scoped pseudonyms ("Party A") repeat across deals
      const scoped = cands.filter((c) => c.deal_id === plan.deal_id);
      if (scoped.length === 1) cands = scoped;
    }
    if (cands.length !== 1) throw new Error(`party_name '${spec.party_name}' resolves to ${cands.length} actors in ${plan.deal}`);
    return cands[0].id;
  };

  for (const u of plan.updates || []) {
    const r = byShort.get(u.id) || rows.find((x) => x.id === u.id);
    if (!r) throw new Error(`update: action ${u.id} not in deal ${plan.deal}`);
    const set = {};
    for (const k of ['action_type', 'occurred_on', 'date_kind', 'date_lo', 'date_hi', 'agreement_type', 'document_stage', 'channel', 'valence', 'publicity', 'cause', 'confidence']) {
      if (Object.prototype.hasOwnProperty.call(u, k)) set[k] = u[k];
    }
    if (u.attrs_set) Object.assign(set, { attrs: { ...r.attrs, ...u.attrs_set } });
    if (u.attrs_unset) {
      const at = set.attrs || { ...r.attrs };
      for (const k of u.attrs_unset) delete at[k];
      set.attrs = at;
    }
    if (u.unverified_add) set.unverified_reason = mergeUnverified(r.unverified_reason, u.unverified_add);
    // in-memory shape uses `type` for action_type
    if (set.action_type) r.type = set.action_type;
    if (set.attrs) r.attrs = set.attrs;
    for (const k of ['occurred_on', 'date_kind', 'date_lo', 'date_hi', 'agreement_type', 'channel', 'cause']) {
      if (k in set) r[k === 'occurred_on' ? 'on' : k === 'date_lo' ? 'lo' : k === 'date_hi' ? 'hi' : k] = set[k];
    }
    manifest.action_updates.push({ action_id: r.id, set, why: u.why });
  }

  for (const p of plan.participant_updates || []) {
    const r = rows.find((x) => x.participants.some((q) => q.prow === p.prow));
    if (!r) throw new Error(`participant row ${p.prow} not found in ${plan.deal}`);
    const q = r.participants.find((x) => x.prow === p.prow);
    const set = {};
    for (const k of ['side', 'role', 'cardinality', 'cohort_note']) if (Object.prototype.hasOwnProperty.call(p, k)) set[k] = p[k];
    Object.assign(q, set.cardinality !== undefined ? { ...set, card: set.cardinality } : set);
    manifest.participant_updates.push({ id: p.prow, set, why: p.why });
  }

  for (const p of plan.participant_inserts || []) {
    const r = byShort.get(p.action) || rows.find((x) => x.id === p.action);
    if (!r) throw new Error(`participant_insert: action ${p.action} not found`);
    const pid = resolveParty(p);
    if (r.participants.some((x) => x.pid === pid && x.role === p.role)) continue;
    r.participants.push({ pid, name: p.party_name || null, role: p.role, side: p.side || null, card: p.cardinality || 1, cohort_note: p.cohort_note || null, prow: null });
    manifest.participant_inserts.push({ action_id: r.id, party_id: pid, role: p.role, side: p.side || null, cardinality: p.cardinality || 1, cohort_note: p.cohort_note || null, why: p.why });
  }

  for (const n of plan.new_actions || []) {
    const parts = (n.participants || []).map((p) => ({
      party_id: resolveParty(p), role: p.role, side: p.side || null,
      cardinality: p.cardinality || 1, cohort_note: p.cohort_note || null, party_name: p.party_name,
    }));
    const lineage = actionLineageKey(
      { filing_version_id: n.fv, char_start: n.cs, char_end: n.ce },
      parts.map((p) => ({ party_id: p.party_id, role: p.role })),
      n.ordinal || 0
    );
    const id = deterministicUuid(`action:${lineage}`);
    const row = {
      id, lineage_key: lineage, deal_id: plan.deal_id, type: n.action_type, action_type: n.action_type,
      on: n.occurred_on || null, date_kind: n.date_kind, lo: n.date_lo || null, hi: n.date_hi || null,
      date_lo: n.date_lo || null, date_hi: n.date_hi || null, occurred_on: n.occurred_on || null,
      agreement_type: n.agreement_type || null, channel: n.channel || null, cause: n.cause || null,
      attrs: n.attrs || {}, fv: n.fv, filing_version_id: n.fv, cs: n.cs, ce: n.ce,
      char_start: n.cs, char_end: n.ce, span: n.verbatim_span, verbatim_span: n.verbatim_span,
      confidence: n.confidence ?? 0.8, guard: n.guard_passed !== false,
      unverified_reason: n.unverified_reason || null, ev: EXTRACTOR_VERSION,
      participants: parts.map((p) => ({ pid: p.party_id, name: p.party_name, role: p.role, side: p.side, card: p.cardinality, cohort_note: p.cohort_note, prow: null })),
      _new: true, _key: n.key,
    };
    rows.push(row);
    manifest.action_inserts.push({ key: n.key, id, lineage_key: lineage, row: n, participants: parts, why: n.why });
  }

  return { rows, manifest };
}

/** Shape cached rows into the planned-action form the R7/R8 planners expect. */
function toPlannedActions(rows) {
  return rows.map((r) => ({
    id: r.id,
    lineage_key: r.lineage_key || r.id,
    deal_id: r.deal_id,
    action_type: r.type,
    attrs: r.attrs || {},
    agreement_type: r.agreement_type || null,
    date_kind: r.date_kind,
    occurred_on: r.on || null,
    date_lo: r.lo || null,
    date_hi: r.hi || null,
    filing_version_id: r.fv,
    char_start: r.cs,
    char_end: r.ce,
    participants: (r.participants || []).map((p) => ({
      party_id: p.pid, role: p.role, side: p.side, cardinality: p.card || 1, cohort_note: p.cohort_note || null,
    })),
  }));
}

module.exports = { CACHE, PLAN_DIR, EXTRACTOR_VERSION, loadCache, loadPlans, filingText, applyPlanInMemory, toPlannedActions, mergeUnverified, sanitizeQuote };
