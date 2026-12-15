#!/usr/bin/env node
// WP-V5-013 / 013c (steps 9–10) — LIVE economics-substrate enrichment pass.
//
// Usage:
//   node scripts/econ/enrich-positions.js            # plan only, no writes
//   node scripts/econ/enrich-positions.js --apply    # write, with lineage
//   node scripts/econ/enrich-positions.js --apply --twice   # + no-op proof
//
// WHAT IT WRITES, AND ONLY THIS: `positions.value_struct` (typed sub-values
// against the SIGNED term-value-schemas seed) and, for the special-dividend
// bug class, `positions.term_key` (moved to another ALREADY-SIGNED key). No
// other table, no other column, no new vocabulary.
//
// LINEAGE (II.2/II.8, binding): one pipeline_runs stage receipt (begun →
// ok/failed), produced_by_run_id on every touched row, one row_version bump
// per changed row and EXACTLY ONE l2_revisions row explaining each bump.
// Idempotent read-then-reconcile: a second pass changes nothing.
'use strict';

const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { enrichPosition, POSITION_STRUCTS_VERSION } = require('./position-structs');

const CURRENT = 'superseded_at=is.null';

/**
 * Canonical JSON: keys sorted at every level. Postgres `jsonb` does NOT
 * preserve key order (it stores keys sorted by length then bytes), so a
 * naive JSON.stringify comparison between the plan's object and the row read
 * back reports a difference that does not exist — and a "no-op" second pass
 * would rewrite every row forever. Idempotency has to be proved against
 * canonical content, not against key order.
 */
function canonical(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function gitRef() {
  try {
    return execSync('git rev-parse HEAD', { cwd: `${__dirname}/../..` }).toString().trim();
  } catch {
    return null;
  }
}

/** Group the live rows by proposal_group_id (a proposal group is exactly one
 *  action's stated terms — verified live: 0 of 382 groups span two actions). */
function groupIndex(positions) {
  const byGroup = new Map();
  for (const p of positions) {
    const g = p.proposal_group_id || `ungrouped:${p.id}`;
    if (!byGroup.has(g)) byGroup.set(g, []);
    byGroup.get(g).push(p);
  }
  return byGroup;
}

/**
 * PURE planner: live position rows → the set of changes to apply.
 * @returns {{changes, gaps, notes, counts}}
 */
function planEnrichment(positions) {
  const byGroup = groupIndex(positions);
  const changes = [];
  const gaps = [];
  const noteCounts = {};
  let considered = 0;

  for (const p of positions) {
    const siblings = (byGroup.get(p.proposal_group_id || `ungrouped:${p.id}`) || []).filter((x) => x.id !== p.id);
    const r = enrichPosition(p, siblings);
    if (r.notes.includes('not_an_economics_term')) continue;
    considered += 1;
    for (const n of r.notes) noteCounts[n] = (noteCounts[n] || 0) + 1;
    if (!r.value_struct) {
      gaps.push({
        position_id: p.id,
        deal_id: p.deal_id,
        term_key: r.term_key,
        reason: r.notes[0] || 'unknown',
        value_text: (p.value_text || '').slice(0, 160),
      });
    }
    if (r.changed) {
      changes.push({
        id: p.id,
        deal_id: p.deal_id,
        from_term_key: p.term_key,
        term_key: r.term_key,
        value_struct: r.value_struct,
        row_version: p.row_version || 1,
        notes: r.notes,
      });
    }
  }

  return {
    changes,
    gaps,
    counts: {
      positions_scanned: positions.length,
      economics_rows: considered,
      changes: changes.length,
      term_key_corrections: changes.filter((c) => c.from_term_key !== c.term_key).length,
      structs_written: changes.filter((c) => c.value_struct).length,
      gaps: gaps.length,
    },
    notes: noteCounts,
  };
}

/** Apply the plan over REST with full lineage. Returns {counts, changed}. */
async function applyEnrichment(rest, plan, { runId, causeRef }) {
  const counts = { positions_updated: 0, revisions_written: 0, already_current: 0 };
  const revisions = [];

  for (const c of plan.changes) {
    // Read-then-reconcile: re-read the live row so a replay after a partial
    // run compares against reality, not against the plan's snapshot.
    const live = await rest.selectAll('positions', `id=eq.${c.id}&select=*`);
    if (!live.length) throw new Error(`enrich: position ${c.id} vanished mid-run`);
    const cur = live[0];
    const sameStruct = canonical(cur.value_struct || null) === canonical(c.value_struct || null);
    const sameTerm = cur.term_key === c.term_key;
    if (sameStruct && sameTerm) {
      counts.already_current += 1;
      continue;
    }
    const updated = await rest.patch('positions', `id=eq.${c.id}`, {
      term_key: c.term_key,
      value_struct: c.value_struct,
      row_version: (cur.row_version || 1) + 1,
      produced_by_run_id: runId,
    });
    counts.positions_updated += 1;
    revisions.push({
      table_name: 'positions',
      row_id: String(c.id),
      row_version: updated[0].row_version,
      row: updated[0],
      cause: 'resolver',
      cause_ref: causeRef,
      produced_by_run_id: runId,
    });
  }

  if (revisions.length) {
    await rest.insert('l2_revisions', revisions, { returning: false });
    counts.revisions_written = revisions.length;
  }
  return { counts, changed: counts.positions_updated > 0 };
}

async function main() {
  const argv = process.argv.slice(2);
  const doApply = argv.includes('--apply');
  const doTwice = argv.includes('--twice');

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const positions = await rest.selectAll('positions', `${CURRENT}&select=*&order=id`);
  console.log(`positions loaded: ${positions.length}`);

  const plan = planEnrichment(positions);
  console.log('plan:', JSON.stringify(plan.counts));
  console.log('notes:', JSON.stringify(plan.notes, null, 1));
  console.log('\nterm_key corrections (the special-dividend bug class):');
  for (const c of plan.changes.filter((x) => x.from_term_key !== x.term_key)) {
    console.log(`  ${c.deal_id.slice(0, 8)} ${c.from_term_key} -> ${c.term_key} ${JSON.stringify(c.value_struct)}`);
  }
  console.log(`\ngaps (${plan.gaps.length}) — no value_struct derivable; reported, never guessed:`);
  const gapByReason = {};
  for (const g of plan.gaps) gapByReason[g.reason] = (gapByReason[g.reason] || 0) + 1;
  console.log(' ', JSON.stringify(gapByReason));

  if (!doApply) {
    console.log('\n--apply not requested; nothing written.');
    return;
  }

  const runId = randomUUID();
  await rest.insert('pipeline_runs', [{
    run_id: runId,
    stage: 'resolve',
    deal_id: null,
    input_refs: {
      packet: 'WP-V5-013/013c',
      consumed: ['positions', 'db/seeds/vocab/term-value-schemas.json'],
      positions_scanned: positions.length,
      vocab_version: 'v1.4',
    },
    code_version: POSITION_STRUCTS_VERSION,
    git_ref: gitRef(),
    status: 'begun',
    notes: 'economics substrate enrichment: positions.value_struct + special-dividend term_key corrections',
  }], { returning: false });
  console.log(`\npipeline_runs receipt: ${runId} (begun)`);

  const causeRef = `step9/10 economics substrate enrichment ${POSITION_STRUCTS_VERSION}`;
  let first;
  try {
    first = await applyEnrichment(rest, plan, { runId, causeRef });
  } catch (err) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'failed', finished_at: new Date().toISOString(), notes: `enrichment failed: ${err.message}`,
    }, { returning: false });
    throw err;
  }
  console.log('pass-1:', JSON.stringify(first.counts));

  let second = null;
  if (doTwice) {
    second = await applyEnrichment(rest, plan, { runId, causeRef });
    console.log('pass-2 (idempotency proof):', JSON.stringify(second.counts));
    if (second.changed) console.error('IDEMPOTENCY FAILURE: second pass wrote rows.');
  }

  await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
    status: second && second.changed ? 'partial' : 'ok',
    finished_at: new Date().toISOString(),
    output_counts: { ...plan.counts, pass1: first.counts, pass2: second ? second.counts : null },
    notes: 'economics substrate enrichment applied',
  }, { returning: false });
  console.log(`receipt ${runId} finished.`);
}

module.exports = { planEnrichment, applyEnrichment, groupIndex, canonical };

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
