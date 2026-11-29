#!/usr/bin/env node
// positions.stance enrichment — REST APPLIER.
//
// Applies db/crosswalk/enrich/stance/*.json (plus thread-links.json) to the
// live ledger over PostgREST only. Contract (REBUILD-ROADMAP II.2 / II.8,
// CLAUDE.md project law):
//   * ONE pipeline_runs receipt for the pass: 'begun' before any write,
//     flipped to 'ok'/'partial' after an independent verify pass.
//   * produced_by_run_id on every row this pass writes.
//   * every row_version bump gets EXACTLY ONE explaining l2_revisions row
//     (cause='resolver'), inserted with on_conflict ignore so a replay of a
//     crashed run cannot double-explain a version.
//   * read-then-reconcile: an already-applied change is a no-op, so a second
//     pass writes zero rows (idempotency, proven by --dry after a live run).
//   * NEVER clears data: a plan that leaves a stance null never nulls a stance
//     that already exists on the row.
//
// Usage: node scripts/enrich/apply-stance.js [--dry] [--deal <slug>]
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { childLineageKey, linkLineageKey, deterministicUuid } = require('../../lib/mapping/lineage');
const { STANCE_VALUES } = require('../../lib/enrich/stance');
const { DERIVER_VERSION } = require('./derive-stance');

const PLAN_DIR = path.join(__dirname, '..', '..', 'db', 'crosswalk', 'enrich', 'stance');
const CAUSE_REF = `positions.stance enrichment ${DERIVER_VERSION} (scripts/enrich/apply-stance.js)`;
const RESOLVER_VERSION = 'v2.1.0-stance';

function gitRef() {
  try { return execSync('git rev-parse HEAD', { cwd: path.join(__dirname, '..', '..') }).toString().trim(); } catch { return null; }
}

function loadPlans(onlyDeal) {
  return fs.readdirSync(PLAN_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'overrides.json' && f !== 'thread-links.json')
    .map((f) => JSON.parse(fs.readFileSync(path.join(PLAN_DIR, f), 'utf8')))
    .filter((p) => !onlyDeal || p.deal === onlyDeal)
    .sort((a, b) => a.deal.localeCompare(b.deal));
}

function loadThreadPlan() {
  const p = path.join(PLAN_DIR, 'thread-links.json');
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : { links: [], new_positions: [] };
}

async function main() {
  const argv = process.argv.slice(2);
  const dry = argv.includes('--dry');
  const correct = argv.includes('--correct');
  const onlyDeal = argv.includes('--deal') ? argv[argv.indexOf('--deal') + 1] : null;

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const plans = loadPlans(onlyDeal);
  const thread = onlyDeal ? { links: [], new_positions: [] } : loadThreadPlan();
  const runId = randomUUID();
  const counts = { stance_set: 0, stance_corrected: 0, stance_noop: 0, stance_conflict: 0, position_inserts: 0, link_inserts: 0, link_noop: 0, lineage_backfills: 0, revisions: 0 };

  const before = await rest.count('positions', 'select=id&superseded_at=is.null&stance=not.is.null');
  console.log(`before: positions with stance = ${before}`);

  if (!dry) {
    await rest.insert('pipeline_runs', [{
      run_id: runId,
      stage: 'resolve',
      deal_id: null,
      input_refs: {
        packet: 'positions.stance enrichment (F2 column fill)',
        plans: plans.map((p) => `db/crosswalk/enrich/stance/${p.deal}.json`),
        thread_plan: 'db/crosswalk/enrich/stance/thread-links.json',
        overrides: 'db/crosswalk/enrich/stance/overrides.json',
        vocab_version: 'v1.4',
        registry_dimension: 'position_stance',
        consumed: ['positions', 'actions(verbatim_span, action_type, valence)', 'action_links', 'db/seeds/vocab/attributes.json'],
      },
      code_version: DERIVER_VERSION,
      git_ref: gitRef(),
      model_id: 'claude-opus-5[1m]',
      status: 'begun',
      notes: correct
        ? 'positions.stance corrections (M1 adversarial gate review): recital-vs-stance direction rule, Metsera conditional grant, SecureWorks lineage backfill'
        : 'positions.stance derivation from source spans + responds_to thread links required by taxonomy v1.1 item 28',
    }], { returning: false });
    console.log(`pipeline_runs receipt ${runId} (begun)`);
  }

  const revisions = [];
  const pushRev = (table, row) => revisions.push({
    table_name: table, row_id: String(row.id), row_version: row.row_version,
    row, cause: 'resolver', cause_ref: CAUSE_REF, produced_by_run_id: runId,
  });

  /* --- 1. stance fills --- */
  for (const plan of plans) {
    const current = await rest.selectAll(
      'positions',
      `deal_id=eq.${plan.deal_id}&superseded_at=is.null&select=id,stance,row_version`
    );
    const byId = new Map(current.map((r) => [r.id, r]));
    for (const u of plan.stance_updates || []) {
      if (!STANCE_VALUES.includes(u.stance)) throw new Error(`${plan.deal}: stance '${u.stance}' not in the position_stance registry`);
      const cur = byId.get(u.position_id);
      if (!cur) throw new Error(`${plan.deal}: position ${u.position_id} not found among current rows`);
      if (cur.stance === u.stance) { counts.stance_noop += 1; continue; }
      if (cur.stance && cur.stance !== u.stance && !correct) {
        // A value this pass did not plan: report, never silently overwrite.
        // Re-run with --correct to apply an adjudicated correction.
        counts.stance_conflict += 1;
        console.warn(`conflict: ${u.position_id} live='${cur.stance}' planned='${u.stance}' — left as-is (use --correct)`);
        continue;
      }
      if (cur.stance && cur.stance !== u.stance) {
        console.log(`correction: ${u.position_id} ${cur.stance} -> ${u.stance} (${u.rule})`);
        counts.stance_corrected += 1;
      }
      if (dry) { counts.stance_set += 1; continue; }
      const upd = await rest.patch('positions', `id=eq.${u.position_id}`, {
        stance: u.stance,
        produced_by_run_id: runId,
        row_version: cur.row_version + 1,
      });
      pushRev('positions', upd[0]);
      counts.stance_set += 1;
    }
  }

  /* --- 2. new positions (span-grounded extraction gaps) --- */
  for (const np of thread.new_positions || []) {
    const parent = (await rest.selectAll('actions', `id=eq.${np.action_id}&select=id,lineage_key`))[0];
    if (!parent) throw new Error(`new position: owning action ${np.action_id} not found`);
    const lineage = childLineageKey(parent.lineage_key, 'position', `${np.term_key}:stance-enrich`);
    const id = deterministicUuid(`position:${lineage}`);
    const already = await rest.selectAll('positions', `id=eq.${id}&select=id,stance,row_version`);
    if (already.length) { counts.stance_noop += 1; continue; }
    if (dry) { counts.position_inserts += 1; continue; }
    const row = {
      id,
      deal_id: np.deal_id,
      mention_id: np.mention_id,
      occurrence_id: np.occurrence_id,
      counterparty_actor_id: np.counterparty_actor_id,
      term_key: np.term_key,
      value_text: np.value_text,
      value_numeric: np.value_numeric ?? null,
      value_unit: np.value_unit ?? null,
      proposed_by_actor_id: np.proposed_by_actor_id,
      directed_at_actor_id: np.directed_at_actor_id,
      channel: np.channel ?? null,
      stated_on: np.stated_on ?? null,
      date_kind: np.date_kind,
      is_final: false,
      _resolver_version: RESOLVER_VERSION,
      action_id: np.action_id,
      lineage_key: lineage,
      row_version: 1,
      stance: np.stance,
      produced_by_run_id: runId,
    };
    const ins = await rest.insert('positions', [row]);
    pushRev('positions', ins[0]);
    counts.position_inserts += 1;
  }

  /* --- 3. responds_to thread links (taxonomy v1.1 item 28 precondition) --- */
  for (const l of thread.links || []) {
    const lineage = linkLineageKey(l.from_action_id, l.link_type, l.to_action_id);
    const already = await rest.selectAll(
      'action_links',
      `lineage_key=eq.${lineage}&superseded_by_id=is.null&superseded_at=is.null&select=id`
    );
    if (already.length) { counts.link_noop += 1; continue; }
    const dupe = await rest.selectAll(
      'action_links',
      `from_action_id=eq.${l.from_action_id}&to_action_id=eq.${l.to_action_id}&link_type=eq.${l.link_type}` +
        `&superseded_by_id=is.null&superseded_at=is.null&select=id`
    );
    if (dupe.length) { counts.link_noop += 1; continue; }
    if (dry) { counts.link_inserts += 1; continue; }
    const ins = await rest.insert('action_links', [{
      id: deterministicUuid(`link:${lineage}`),
      from_action_id: l.from_action_id,
      link_type: l.link_type,
      target_kind: 'action',
      to_action_id: l.to_action_id,
      confidence: l.confidence ?? 0.85,
      lineage_key: lineage,
      row_version: 1,
      produced_by_run_id: runId,
    }]);
    pushRev('action_links', ins[0]);
    counts.link_inserts += 1;
  }

  /* --- 3b. lineage backfill: rows carrying no produced_by_run_id and no
     explaining revision at their CURRENT version. row_version is NOT bumped —
     the row content is unchanged; what was missing is the explanation. --- */
  const orphans = await rest.selectAll(
    'positions',
    'superseded_at=is.null&produced_by_run_id=is.null&select=*'
  );
  for (const row of orphans) {
    const have = await rest.selectAll(
      'l2_revisions',
      `table_name=eq.positions&row_id=eq.${row.id}&row_version=eq.${row.row_version}&select=id`
    );
    if (have.length) { counts.stance_noop += 1; continue; }
    if (dry) { counts.lineage_backfills += 1; continue; }
    const upd = await rest.patch('positions', `id=eq.${row.id}`, { produced_by_run_id: runId });
    revisions.push({
      table_name: 'positions',
      row_id: String(row.id),
      row_version: upd[0].row_version,
      row: upd[0],
      cause: 'resolver',
      cause_ref: `${CAUSE_REF} — lineage backfill: pre-ledger attachment gap`,
      produced_by_run_id: runId,
    });
    counts.lineage_backfills += 1;
  }

  /* --- 4. lineage: exactly one revision per row_version bump --- */
  if (!dry && revisions.length) {
    await rest.insert('l2_revisions', revisions, {
      onConflict: 'table_name,row_id,row_version',
      ignoreDuplicates: true,
      returning: false,
    });
    counts.revisions = revisions.length;
  }

  /* --- 5. verify + receipt --- */
  const verify = await verifyStance(rest, plans, thread);
  const after = await rest.count('positions', 'select=id&superseded_at=is.null&stance=not.is.null');
  console.log(`after: positions with stance = ${after} (+${after - before})`);
  console.log('counts', JSON.stringify(counts));
  if (!verify.ok) console.error('VERIFY MISMATCH', JSON.stringify(verify.mismatches).slice(0, 800));
  if (!dry) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: verify.ok ? 'ok' : 'partial',
      finished_at: new Date().toISOString(),
      output_counts: { ...counts, stance_before: before, stance_after: after, checks: verify.checks },
      notes: verify.ok
        ? 'positions.stance enrichment applied; every planned stance verified on the live row'
        : `positions.stance enrichment applied; VERIFY MISMATCH: ${JSON.stringify(verify.mismatches).slice(0, 400)}`,
    }, { returning: false });
    console.log(`receipt ${runId} -> ${verify.ok ? 'ok' : 'partial'}`);
  }
  if (!verify.ok) process.exitCode = 3;
}

/** Independent re-read: every planned stance is on the live row; links exist. */
async function verifyStance(rest, plans, thread) {
  const mismatches = [];
  const checks = {};
  let planned = 0;
  let matched = 0;
  for (const plan of plans) {
    const current = await rest.selectAll('positions', `deal_id=eq.${plan.deal_id}&superseded_at=is.null&select=id,stance`);
    const byId = new Map(current.map((r) => [r.id, r]));
    for (const u of plan.stance_updates || []) {
      planned += 1;
      const cur = byId.get(u.position_id);
      if (cur && cur.stance === u.stance) matched += 1;
      else mismatches.push({ position_id: u.position_id, want: u.stance, got: cur ? cur.stance : 'missing' });
    }
  }
  checks.stance_rows = { expected: planned, actual: matched };
  let links = 0;
  for (const l of thread.links || []) {
    const rows = await rest.selectAll(
      'action_links',
      `from_action_id=eq.${l.from_action_id}&to_action_id=eq.${l.to_action_id}&link_type=eq.${l.link_type}` +
        `&superseded_by_id=is.null&superseded_at=is.null&select=id`
    );
    if (rows.length) links += 1;
    else mismatches.push({ link: `${l.from_action_id}->${l.to_action_id}`, got: 'missing' });
  }
  checks.links = { expected: (thread.links || []).length, actual: links };
  let newPos = 0;
  for (const np of thread.new_positions || []) {
    const rows = await rest.selectAll(
      'positions',
      `action_id=eq.${np.action_id}&term_key=eq.${np.term_key}&superseded_at=is.null&select=id,stance`
    );
    if (rows.some((r) => r.stance === np.stance)) newPos += 1;
    else mismatches.push({ new_position: `${np.action_id}:${np.term_key}`, want: np.stance, got: rows.map((r) => r.stance) });
  }
  checks.new_positions = { expected: (thread.new_positions || []).length, actual: newPos };
  const stillOrphan = await rest.count('positions', 'select=id&superseded_at=is.null&produced_by_run_id=is.null');
  checks.positions_without_run_id = { expected: 0, actual: stillOrphan };
  if (stillOrphan !== 0) mismatches.push({ lineage: 'positions without produced_by_run_id', count: stillOrphan });
  return { ok: mismatches.length === 0, checks, mismatches };
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { loadPlans, loadThreadPlan, verifyStance };
