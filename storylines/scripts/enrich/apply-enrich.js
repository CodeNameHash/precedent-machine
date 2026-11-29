#!/usr/bin/env node
// step-6/7 enrichment — REST APPLIER.
//
// Applies db/crosswalk/enrich/*.json to the live ledger over PostgREST only.
// Contract (REBUILD-ROADMAP II.2 / II.8, CLAUDE.md project law):
//   * ONE pipeline_runs row for the pass: 'begun' before any write, flipped to
//     'ok'/'partial' after a verify pass.
//   * produced_by_run_id on every row this pass writes or touches.
//   * every actions.row_version bump gets EXACTLY ONE explaining l2_revisions
//     row (cause='resolver').
//   * read-then-reconcile: an already-applied change is a no-op, so the pass is
//     idempotent and safe to re-run.
//   * guard flags are never dropped — unverified_reason is merged, not
//     replaced, and non-pending suffixes survive.
//
// Usage: node scripts/enrich/apply-enrich.js [--dry] [--deal <slug>]
'use strict';
const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { actionLineageKey, deterministicUuid, sanitizeQuote } = require('../../lib/mapping/lineage');
const { loadPlans, mergeUnverified, EXTRACTOR_VERSION } = require('./lib-plan');

const CAUSE_REF = `step-6/7 ledger enrichment ${EXTRACTOR_VERSION} (scripts/enrich/apply-enrich.js)`;
const PATCHABLE = ['action_type', 'occurred_on', 'date_kind', 'date_lo', 'date_hi', 'date_method',
  'channel', 'valence', 'publicity', 'cause', 'agreement_type', 'document_stage', 'attrs',
  'verbatim_span', 'confidence', 'guard_passed', 'unverified_reason', 'extractor_version'];

function gitRef() {
  try { return execSync('git rev-parse HEAD', { cwd: `${__dirname}/../..` }).toString().trim(); } catch { return null; }
}

async function main() {
  const argv = process.argv.slice(2);
  const dry = argv.includes('--dry');
  const onlyDeal = argv.includes('--deal') ? argv[argv.indexOf('--deal') + 1] : null;

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const plans = loadPlans().filter((p) => !onlyDeal || p.deal === onlyDeal);
  const runId = randomUUID();
  const counts = { action_updates: 0, action_inserts: 0, participant_updates: 0, participant_inserts: 0, actor_inserts: 0, revisions: 0, noop: 0 };

  const before = await rest.count('actions', 'select=id&superseded_by_id=is.null&superseded_at=is.null');
  const beforeParts = await rest.count('action_participants', 'select=id');
  console.log(`before: actions=${before} participants=${beforeParts}`);

  const consumed = [];
  for (const p of plans) for (const n of p.new_actions || []) consumed.push(`${n.fv}:${n.cs}-${n.ce}`);

  if (!dry) {
    await rest.insert('pipeline_runs', [{
      run_id: runId,
      stage: 'resolve',
      deal_id: null,
      input_refs: {
        packet: 'step-6/7 ledger enrichment',
        plans: plans.map((p) => `db/crosswalk/enrich/${p.deal}.json`),
        vocab_version: 'v1.4',
        gate_receipt_addressed: 'b20da03e-2b5e-412a-b251-458bd5de09a1',
        consumed: ['actions', 'action_participants', 'actors', 'filing_versions(normalized text)', 'db/seeds/vocab/*.json'],
      },
      code_version: EXTRACTOR_VERSION,
      git_ref: gitRef(),
      model_id: 'claude-opus-5[1m]',
      status: 'begun',
      consumed_paragraph_ids: consumed,
      notes: 'step-6/7 enrichment: attribute population, aggregate actors, endgame retypes, F10 pause/resume recovery, track-membership sides',
    }], { returning: false });
    console.log(`pipeline_runs receipt ${runId} (begun)`);
  }

  const revisions = [];
  const pushRev = (row) => revisions.push({
    table_name: 'actions', row_id: String(row.id), row_version: row.row_version,
    row, cause: 'resolver', cause_ref: CAUSE_REF, produced_by_run_id: runId,
  });

  for (const plan of plans) {
    const existing = await rest.selectAll('actions', `deal_id=eq.${plan.deal_id}&superseded_by_id=is.null&superseded_at=is.null&select=*`);
    const byId = new Map(existing.map((r) => [r.id, r]));
    const byShort = new Map(existing.map((r) => [r.id.slice(0, 8), r]));
    const resolve = (ref) => byId.get(ref) || byShort.get(ref);

    /* --- 0. new actors (aggregate/cohort party substrate, II.5) --- */
    const actorIdByName = new Map();
    for (const a of plan.new_actors || []) {
      const id = deterministicUuid(`actor:${plan.deal_id}:${a.canonical_name}`);
      actorIdByName.set(a.canonical_name, id);
      const cur = await rest.selectAll('actors', `id=eq.${id}&select=id`);
      if (!cur.length && !dry) {
        await rest.insert('actors', [{ id, canonical_name: a.canonical_name, actor_type: a.actor_type, is_pseudonym: !!a.is_pseudonym, deal_id: plan.deal_id }], { returning: false });
        counts.actor_inserts += 1;
      }
    }
    const nameCache = new Map();
    const resolveParty = async (spec) => {
      if (spec.party_id) return spec.party_id;
      if (actorIdByName.has(spec.party_name)) return actorIdByName.get(spec.party_name);
      const k = spec.party_name;
      if (!nameCache.has(k)) {
        let rows = await rest.selectAll('actors', `canonical_name=eq.${encodeURIComponent(k)}&select=id,deal_id`);
        if (rows.length > 1) { const s = rows.filter((r) => r.deal_id === plan.deal_id); if (s.length === 1) rows = s; }
        if (rows.length !== 1) throw new Error(`${plan.deal}: party '${k}' resolves to ${rows.length} actors`);
        nameCache.set(k, rows[0].id);
      }
      return nameCache.get(k);
    };

    /* --- 1. action updates (retypes + attrs + columns) --- */
    for (const u of plan.updates || []) {
      const cur = resolve(u.id);
      if (!cur) throw new Error(`${plan.deal}: update target ${u.id} not found among current rows`);
      const next = {};
      for (const f of PATCHABLE) if (Object.prototype.hasOwnProperty.call(u, f)) next[f] = u[f];
      if (u.attrs_set || u.attrs_unset) {
        const at = { ...(cur.attrs || {}), ...(u.attrs_set || {}) };
        for (const k of u.attrs_unset || []) delete at[k];
        next.attrs = at;
      }
      if (u.unverified_add) next.unverified_reason = mergeUnverified(cur.unverified_reason, u.unverified_add);
      next.extractor_version = EXTRACTOR_VERSION;
      // guard discipline: never drop an existing flag
      if (next.unverified_reason === undefined) next.unverified_reason = cur.unverified_reason;
      const changed = Object.entries(next).some(([k, v]) =>
        (k === 'attrs' ? JSON.stringify(cur[k] || {}) !== JSON.stringify(v || {}) : String(cur[k] ?? '') !== String(v ?? '')));
      if (!changed) { counts.noop += 1; continue; }
      if (dry) { counts.action_updates += 1; continue; }
      const upd = await rest.patch('actions', `id=eq.${cur.id}`, { ...next, row_version: cur.row_version + 1, produced_by_run_id: runId });
      pushRev(upd[0]);
      counts.action_updates += 1;
    }

    /* --- 2. new actions (full span provenance) --- */
    for (const n of plan.new_actions || []) {
      const parts = [];
      for (const p of n.participants || []) parts.push({ ...p, party_id: await resolveParty(p) });
      const lineage = actionLineageKey({ filing_version_id: n.fv, char_start: n.cs, char_end: n.ce },
        parts.map((p) => ({ party_id: p.party_id, role: p.role })), n.ordinal || 0);
      const id = deterministicUuid(`action:${lineage}`);
      const already = await rest.selectAll('actions', `lineage_key=eq.${lineage}&superseded_by_id=is.null&superseded_at=is.null&select=id`);
      if (already.length) { counts.noop += 1; continue; }
      const row = {
        id, lineage_key: lineage, deal_id: plan.deal_id, action_type: n.action_type,
        occurred_on: n.occurred_on ?? null, date_kind: n.date_kind, date_lo: n.date_lo ?? null, date_hi: n.date_hi ?? null,
        date_method: n.date_method || 'span_stated', channel: n.channel || null, valence: n.valence || null,
        publicity: n.publicity || null, cause: n.cause || null, agreement_type: n.agreement_type || null,
        document_stage: n.document_stage || null, attrs: n.attrs || {},
        filing_version_id: n.fv, char_start: n.cs, char_end: n.ce,
        context_start: n.context ? n.context[0] : null, context_end: n.context ? n.context[1] : null,
        verbatim_span: sanitizeQuote(n.verbatim_span), confidence: n.confidence ?? 0.8,
        guard_passed: n.guard_passed !== false, unverified_reason: n.unverified_reason || null,
        extractor_version: EXTRACTOR_VERSION, produced_by_run_id: runId,
      };
      if (dry) { counts.action_inserts += 1; continue; }
      const ins = await rest.insert('actions', [row]);
      pushRev(ins[0]);
      counts.action_inserts += 1;
      const prows = parts.map((p) => ({
        action_id: id, party_id: p.party_id, role: p.role, side: p.side || null,
        cardinality: p.cardinality || 1, cohort_note: p.cohort_note || null,
      }));
      if (prows.length) { await rest.insert('action_participants', prows, { returning: false }); counts.participant_inserts += prows.length; }
    }

    /* --- 3. participant reconciliation --- */
    const actionIds = existing.map((r) => r.id);
    const curParts = await rest.selectIn('action_participants', 'action_id', actionIds, 'select=*');
    const partById = new Map(curParts.map((r) => [r.id, r]));
    for (const pu of plan.participant_updates || []) {
      const cur = partById.get(pu.prow);
      if (!cur) continue;
      const next = {};
      for (const f of ['side', 'role', 'cardinality', 'cohort_note']) if (Object.prototype.hasOwnProperty.call(pu, f)) next[f] = pu[f];
      const changed = Object.entries(next).some(([k, v]) => String(cur[k] ?? '') !== String(v ?? ''));
      if (!changed) { counts.noop += 1; continue; }
      if (dry) { counts.participant_updates += 1; continue; }
      await rest.patch('action_participants', `id=eq.${pu.prow}`, next, { returning: false });
      counts.participant_updates += 1;
    }
    for (const pi of plan.participant_inserts || []) {
      const target = resolve(pi.action);
      if (!target) throw new Error(`${plan.deal}: participant_insert target ${pi.action} not found`);
      const partyId = await resolveParty(pi);
      const dup = curParts.find((r) => r.action_id === target.id && r.party_id === partyId && r.role === pi.role);
      if (dup) { counts.noop += 1; continue; }
      if (dry) { counts.participant_inserts += 1; continue; }
      await rest.insert('action_participants', [{
        action_id: target.id, party_id: partyId, role: pi.role, side: pi.side || null,
        cardinality: pi.cardinality || 1, cohort_note: pi.cohort_note || null,
      }], { returning: false });
      counts.participant_inserts += 1;
    }
  }

  /* --- 4. lineage: exactly one revision per row_version bump --- */
  if (!dry && revisions.length) {
    await rest.insert('l2_revisions', revisions, { returning: false });
    counts.revisions = revisions.length;
  }

  /* --- 5. verify + receipt --- */
  const after = await rest.count('actions', 'select=id&superseded_by_id=is.null&superseded_at=is.null');
  const afterParts = await rest.count('action_participants', 'select=id');
  const expectInserts = counts.action_inserts;
  const ok = after - before === expectInserts && afterParts >= beforeParts;
  console.log(`after: actions=${after} (+${after - before}, expected +${expectInserts}) participants=${afterParts} (+${afterParts - beforeParts})`);
  console.log('counts', JSON.stringify(counts));
  if (!dry) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: ok ? 'ok' : 'partial',
      finished_at: new Date().toISOString(),
      output_counts: { ...counts, actions_before: before, actions_after: after, participants_before: beforeParts, participants_after: afterParts },
      notes: ok ? 'step-6/7 enrichment applied; row counts verified' : 'step-6/7 enrichment applied; VERIFY MISMATCH — see output_counts',
    }, { returning: false });
    console.log(`receipt ${runId} -> ${ok ? 'ok' : 'partial'}`);
  }
  if (!ok) process.exitCode = 3;
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
