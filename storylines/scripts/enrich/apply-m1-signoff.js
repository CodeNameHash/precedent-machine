#!/usr/bin/env node
// M1 sign-off applier — Ben's rulings of 2026-07-25 over the live ledger.
//
// Applies db/crosswalk/m1-signoff-2026-07-25.json over PostgREST only.
// Contract (REBUILD-ROADMAP II.2 / II.8, CLAUDE.md project law):
//   * ONE pipeline_runs row for the pass: 'begun' before any write, flipped to
//     'ok'/'partial' after a verify pass.
//   * produced_by_run_id on every row this pass writes or touches.
//   * every row_version bump gets EXACTLY ONE explaining l2_revisions row
//     (cause='resolver', cause_ref carrying 'ben-signoff-2026-07-25').
//   * read-then-reconcile: an already-applied change is a no-op, so the pass is
//     idempotent and safe to re-run.
//   * guard flags are never dropped — clearing the adjudication guard strips
//     ONLY the pending_adjudication:* suffix and preserves every other one.
//   * no DDL, no RPC, no edge functions. Registry writes are plain inserts of
//     new rows plus the one owner-approved status flip; a classifier denial on
//     the status flip is recorded and NOT retried.
//
// Usage: node scripts/enrich/apply-m1-signoff.js [--dry]
'use strict';
const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { actionLineageKey, linkLineageKey, deterministicUuid, sanitizeQuote } =
  require('../../lib/mapping/lineage');

const SIGNOFF = 'ben-signoff-2026-07-25';
const CAUSE_REF = `M1 sign-off rulings (${SIGNOFF}; scripts/enrich/apply-m1-signoff.js)`;
const EXTRACTOR_VERSION = 'mapping-v1.5.0-m1-signoff';
const PLAN_FILE = path.join(__dirname, '..', '..', 'db', 'crosswalk', 'm1-signoff-2026-07-25.json');
const SEED_DIR = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab');

function gitRef() {
  try { return execSync('git rev-parse HEAD', { cwd: `${__dirname}/../..` }).toString().trim(); } catch { return null; }
}

/** Strip ONLY the pending_adjudication suffix; every other guard survives. */
function clearPending(existing) {
  if (!existing) return null;
  const kept = String(existing).split('+').map((s) => s.trim())
    .filter((s) => s && !s.startsWith('pending_adjudication'));
  return kept.length ? kept.sort().join('+') : null;
}

async function main() {
  const dry = process.argv.slice(2).includes('--dry');
  const plan = JSON.parse(fs.readFileSync(PLAN_FILE, 'utf8'));
  const attrsSeed = JSON.parse(fs.readFileSync(path.join(SEED_DIR, 'attributes.json'), 'utf8'));
  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const runId = randomUUID();
  const counts = {
    dimension_inserts: 0, registry_inserts: 0, status_flips: 0, status_flips_blocked: 0,
    action_updates: 0, action_inserts: 0, participant_inserts: 0,
    action_supersedes: 0, link_inserts: 0, link_supersedes: 0, revisions: 0, noop: 0,
  };
  const blocked = [];

  const live = 'superseded_by_id=is.null&superseded_at=is.null';
  const before = {
    actions: await rest.count('actions', `select=id&${live}`),
    pending: await rest.count('actions', `select=id&${live}&unverified_reason=like.*pending_adjudication*`),
    deadline_lapsed: await rest.count('actions', `select=id&${live}&action_type=eq.deadline_lapsed`),
    strategic_review: await rest.count('actions', `select=id&${live}&action_type=eq.strategic_review_initiated`),
    expires_links: await rest.count('action_links', `select=id&${live}&link_type=eq.expires`),
    dimensions: await rest.count('attribute_dimensions', 'select=dimension'),
  };
  console.log('before:', JSON.stringify(before));

  if (!dry) {
    await rest.insert('pipeline_runs', [{
      run_id: runId,
      stage: 'resolve',
      deal_id: null,
      input_refs: {
        packet: 'M1 sign-off rulings',
        plan: 'db/crosswalk/m1-signoff-2026-07-25.json',
        approval: SIGNOFF,
        vocab_version: attrsSeed.vocab_version,
        consumed: ['actions', 'action_links', 'action_participants', 'attribute_dimensions',
          'attribute_registry', 'action_types', 'db/seeds/vocab/*.json'],
      },
      code_version: EXTRACTOR_VERSION,
      git_ref: gitRef(),
      model_id: 'claude-opus-5[1m]',
      status: 'begun',
      notes: "Ben's M1 gate sign-off: notice_basis + information_kind/detail vocabulary, strategic_review_initiated activation, deadline_lapsed retirement, BR-10 adjudications",
    }], { returning: false });
    console.log(`pipeline_runs receipt ${runId} (begun)`);
  }

  const revisions = [];
  const pushRev = (table, row) => revisions.push({
    table_name: table, row_id: String(row.id), row_version: row.row_version,
    row, cause: 'resolver', cause_ref: CAUSE_REF, produced_by_run_id: runId,
  });

  /* --- 1. vocabulary: new registry rows (plain inserts, never status flips) --- */
  const dimByName = new Map(attrsSeed.dimensions.map((d) => [d.dimension, d]));
  for (const name of plan.vocab.attribute_dimension_inserts) {
    const d = dimByName.get(name);
    if (!d) throw new Error(`seed is missing dimension '${name}' — regenerate before applying`);
    const cur = await rest.selectAll('attribute_dimensions', `dimension=eq.${name}&select=dimension`);
    if (cur.length) { counts.noop += 1; continue; }
    if (dry) { counts.dimension_inserts += 1; continue; }
    await rest.insert('attribute_dimensions', [{
      dimension: d.dimension, definition: d.definition, status: d.status,
      pending_owner: !!d.pending_owner, applies_to: d.applies_to || null,
    }], { returning: false });
    counts.dimension_inserts += 1;
  }
  for (const [dimension, keys] of Object.entries(plan.vocab.attribute_registry_inserts)) {
    const d = dimByName.get(dimension);
    for (const k of keys) {
      const v = (d.values || []).find((x) => x.key === k);
      if (!v) throw new Error(`seed is missing ${dimension}.${k}`);
      const cur = await rest.selectAll('attribute_registry',
        `dimension=eq.${dimension}&key=eq.${k}&select=key`);
      if (cur.length) { counts.noop += 1; continue; }
      if (dry) { counts.registry_inserts += 1; continue; }
      await rest.insert('attribute_registry', [{
        dimension, key: k, display_label: v.display_label,
        definition: v.definition || null, status: d.status, value_schema: null,
      }], { returning: false });
      counts.registry_inserts += 1;
    }
  }

  /* --- 2. owner-approved action_type status flip (classifier-sensitive) ---- */
  for (const f of plan.vocab.action_type_status_flips) {
    const cur = await rest.selectAll('action_types', `key=eq.${f.key}&select=key,status`);
    if (!cur.length) throw new Error(`action_types row '${f.key}' not found`);
    if (cur[0].status === f.to) { counts.noop += 1; continue; }
    if (dry) { counts.status_flips += 1; continue; }
    try {
      await rest.patch('action_types', `key=eq.${f.key}`, { status: f.to }, { returning: false });
      counts.status_flips += 1;
    } catch (e) {
      // One attempt only — never retry variations of a denied registry write.
      counts.status_flips_blocked += 1;
      blocked.push({ table: 'action_types', key: f.key, from: cur[0].status, to: f.to, error: e.message.slice(0, 300) });
      console.error(`BLOCKED registry write: action_types.${f.key} ${cur[0].status} -> ${f.to}`);
    }
  }

  /* --- 3. action updates ---------------------------------------------------- */
  const short = (id) => id.slice(0, 8);
  const allLive = await rest.selectAll('actions', `${live}&select=*`);
  const byShort = new Map(allLive.map((r) => [short(r.id), r]));
  const resolve = (ref) => byShort.get(ref) || allLive.find((r) => r.id === ref);

  for (const u of plan.updates) {
    const cur = resolve(u.id);
    if (!cur) throw new Error(`update target ${u.id} not found among live rows`);
    const next = {};
    if (u.action_type) next.action_type = u.action_type;
    if (u.attrs_set) next.attrs = { ...(cur.attrs || {}), ...u.attrs_set };
    if (u.clear_pending) {
      next.unverified_reason = clearPending(cur.unverified_reason);
      next.guard_passed = true;
    }
    next.extractor_version = EXTRACTOR_VERSION;
    const changed = Object.entries(next).some(([k, v]) =>
      (k === 'attrs' ? JSON.stringify(cur[k] || {}) !== JSON.stringify(v || {})
        : String(cur[k] ?? '') !== String(v ?? '')));
    if (!changed) { counts.noop += 1; continue; }
    if (dry) { counts.action_updates += 1; continue; }
    const upd = await rest.patch('actions', `id=eq.${cur.id}`,
      { ...next, row_version: cur.row_version + 1, produced_by_run_id: runId });
    pushRev('actions', upd[0]);
    counts.action_updates += 1;
  }

  /* --- 4. co-emitted actions (full span provenance) ------------------------- */
  const newIdByKey = new Map();
  for (const n of plan.new_actions) {
    const base = resolve(n.same_span_as);
    if (!base) throw new Error(`new_action base span ${n.same_span_as} not found`);
    const parts = await rest.selectAll('action_participants',
      `action_id=eq.${base.id}&select=party_id,role,side,cardinality,cohort_note`);
    const lineage = actionLineageKey(
      { filing_version_id: base.filing_version_id, char_start: base.char_start, char_end: base.char_end },
      parts.map((p) => ({ party_id: p.party_id, role: p.role })),
      n.ordinal || 0
    );
    const id = deterministicUuid(`action:${lineage}`);
    newIdByKey.set(n.key, id);
    const already = await rest.selectAll('actions', `lineage_key=eq.${lineage}&${live}&select=id`);
    if (already.length) { newIdByKey.set(n.key, already[0].id); counts.noop += 1; continue; }
    if (dry) { counts.action_inserts += 1; continue; }
    const ins = await rest.insert('actions', [{
      id, lineage_key: lineage, deal_id: base.deal_id, action_type: n.action_type,
      occurred_on: n.occurred_on ?? null, date_kind: n.date_kind || base.date_kind,
      date_lo: n.date_lo ?? null, date_hi: n.date_hi ?? null, date_method: base.date_method || 'span_stated',
      channel: n.channel ?? null, valence: n.valence ?? null, publicity: n.publicity ?? null,
      cause: n.cause ?? null, agreement_type: null, document_stage: null, attrs: n.attrs || {},
      filing_version_id: base.filing_version_id, char_start: base.char_start, char_end: base.char_end,
      context_start: base.context_start, context_end: base.context_end,
      verbatim_span: sanitizeQuote(base.verbatim_span), confidence: n.confidence ?? 0.8,
      guard_passed: true, unverified_reason: null, track_id: base.track_id ?? null,
      extractor_version: EXTRACTOR_VERSION, produced_by_run_id: runId,
    }]);
    pushRev('actions', ins[0]);
    counts.action_inserts += 1;
    if (parts.length) {
      await rest.insert('action_participants', parts.map((p) => ({ ...p, action_id: id })), { returning: false });
      counts.participant_inserts += parts.length;
    }
  }

  /* --- 5. co-emission links ------------------------------------------------- */
  for (const l of plan.new_links) {
    const from = resolve(l.from);
    const toId = newIdByKey.get(l.to_new_action);
    if (!from || !toId) throw new Error(`link endpoints unresolved: ${l.from} -> ${l.to_new_action}`);
    const toRows = await rest.selectAll('actions', `id=eq.${toId}&${live}&select=id,lineage_key`);
    if (!toRows.length) { if (dry) { counts.link_inserts += 1; continue; } throw new Error(`link target ${toId} is not a live row`); }
    const lineage = linkLineageKey(from.lineage_key || from.id, l.link_type, toRows[0].lineage_key || toId);
    const already = await rest.selectAll('action_links', `lineage_key=eq.${lineage}&${live}&select=id`);
    if (already.length) { counts.noop += 1; continue; }
    if (dry) { counts.link_inserts += 1; continue; }
    const ins = await rest.insert('action_links', [{
      from_action_id: from.id, link_type: l.link_type, target_kind: 'action',
      to_action_id: toId, confidence: l.confidence ?? 0.9, lineage_key: lineage,
      produced_by_run_id: runId,
    }]);
    pushRev('action_links', ins[0]);
    counts.link_inserts += 1;
  }

  /* --- 6. supersedes (retype would duplicate an existing row) --------------- */
  const now = new Date().toISOString();
  for (const s of plan.supersedes) {
    const cur = resolve(s.id);
    if (!cur) { counts.noop += 1; continue; } // already superseded on a prior run
    const by = resolve(s.superseded_by);
    if (!by) throw new Error(`supersede target ${s.superseded_by} is not a live row`);
    if (dry) { counts.action_supersedes += 1; continue; }
    const upd = await rest.patch('actions', `id=eq.${cur.id}`, {
      superseded_by_id: by.id, superseded_at: now, superseded_reason: s.reason,
      row_version: cur.row_version + 1, produced_by_run_id: runId,
    });
    pushRev('actions', upd[0]);
    counts.action_supersedes += 1;
  }
  for (const s of plan.link_supersedes) {
    const rows = await rest.selectAll('action_links', `${live}&select=*`);
    const cur = rows.find((r) => short(r.id) === s.id || r.id === s.id);
    if (!cur) { counts.noop += 1; continue; }
    if (dry) { counts.link_supersedes += 1; continue; }
    const upd = await rest.patch('action_links', `id=eq.${cur.id}`, {
      superseded_at: now, row_version: cur.row_version + 1, produced_by_run_id: runId,
    });
    pushRev('action_links', upd[0]);
    counts.link_supersedes += 1;
  }

  /* --- 7. lineage: exactly one revision per row_version bump ---------------- */
  if (!dry && revisions.length) {
    await rest.insert('l2_revisions', revisions, { returning: false });
    counts.revisions = revisions.length;
  }

  /* --- 8. verify + receipt -------------------------------------------------- */
  const after = {
    actions: await rest.count('actions', `select=id&${live}`),
    pending: await rest.count('actions', `select=id&${live}&unverified_reason=like.*pending_adjudication*`),
    deadline_lapsed: await rest.count('actions', `select=id&${live}&action_type=eq.deadline_lapsed`),
    strategic_review: await rest.count('actions', `select=id&${live}&action_type=eq.strategic_review_initiated`),
    expires_links: await rest.count('action_links', `select=id&${live}&link_type=eq.expires`),
    dimensions: await rest.count('attribute_dimensions', 'select=dimension'),
  };
  // dangling check: every live link must point at live rows
  const liveLinks = await rest.selectAll('action_links', `${live}&select=id,from_action_id,to_action_id,link_type`);
  const liveIds = new Set((await rest.selectAll('actions', `${live}&select=id`)).map((r) => r.id));
  const dangling = liveLinks.filter((l) => !liveIds.has(l.from_action_id) || (l.to_action_id && !liveIds.has(l.to_action_id)));

  console.log('after:', JSON.stringify(after));
  console.log('counts', JSON.stringify(counts));
  console.log('dangling links:', dangling.length);
  if (blocked.length) console.log('BLOCKED writes:', JSON.stringify(blocked, null, 1));

  const ok = after.pending === 0 && after.deadline_lapsed === 0 && after.expires_links === 0 &&
    dangling.length === 0 && counts.status_flips_blocked === 0;
  if (!dry) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: ok ? 'ok' : 'partial',
      finished_at: new Date().toISOString(),
      output_counts: { ...counts, before, after, dangling_links: dangling.length, blocked },
      notes: ok
        ? 'M1 sign-off rulings applied; pending_adjudication=0, deadline_lapsed=0, no dangling links'
        : 'M1 sign-off rulings applied; see output_counts (blocked registry write and/or verify mismatch)',
    }, { returning: false });
    console.log(`receipt ${runId} -> ${ok ? 'ok' : 'partial'}`);
  }
  if (!ok) process.exitCode = 3;
}
main().catch((e) => { console.error(e.stack || e.message); process.exitCode = 1; });
