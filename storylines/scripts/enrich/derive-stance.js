#!/usr/bin/env node
// positions.stance enrichment — PLAN BUILDER (read-only).
//
// Reads the live ledger over PostgREST, derives a stance for every current
// position row from its OWN verbatim-grounded value_text plus its owning
// action's speech act (lib/enrich/stance.js), applies the hand-adjudicated
// overrides in db/crosswalk/enrich/stance/overrides.json, and writes one plan
// per deal to db/crosswalk/enrich/stance/<deal-slug>.json.
//
// Read-only: this script NEVER writes to the database. scripts/enrich/
// apply-stance.js is the only writer.
//
// Usage: node scripts/enrich/derive-stance.js [--print]
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { deriveStance } = require('../../lib/enrich/stance');

const OUT_DIR = path.join(__dirname, '..', '..', 'db', 'crosswalk', 'enrich', 'stance');
const OVERRIDES = path.join(OUT_DIR, 'overrides.json');
const DERIVER_VERSION = 'stance-v1.0.0';

function slugify(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function loadLive(rest) {
  const positions = await rest.selectAll(
    'positions',
    'superseded_at=is.null&select=id,deal_id,term_key,value_text,action_id,stance,row_version,' +
      'proposed_by_actor_id,counterparty_actor_id,directed_at_actor_id,produced_by_run_id'
  );
  const actions = await rest.selectAll(
    'actions',
    'superseded_by_id=is.null&superseded_at=is.null&select=id,deal_id,action_type,valence,verbatim_span'
  );
  const deals = await rest.selectAll('deals_local', 'select=deal_id,pm_target');
  return { positions, actions, deals };
}

function buildPlans({ positions, actions, deals }, overrides) {
  const byAction = new Map(actions.map((a) => [a.id, a]));
  const dealName = new Map(deals.map((d) => [d.deal_id, d.pm_target]));
  const plans = new Map();

  for (const p of positions) {
    const a = p.action_id ? byAction.get(p.action_id) : null;
    const ov = overrides.positions ? overrides.positions[p.id] : null;
    let out;
    if (ov) {
      out = { stance: ov.stance ?? null, rule: 'override.adjudicated', evidence: ov.evidence || null, reason: ov.reason || null };
    } else {
      out = deriveStance({
        action_type: a ? a.action_type : null,
        valence: a ? a.valence : null,
        value_text: p.value_text,
        proposed_by_actor_id: p.proposed_by_actor_id,
        counterparty_actor_id: p.counterparty_actor_id,
      });
    }
    const slug = slugify(dealName.get(p.deal_id) || p.deal_id);
    if (!plans.has(slug)) {
      plans.set(slug, {
        deal: slug,
        deal_id: p.deal_id,
        target: dealName.get(p.deal_id) || null,
        generated_by: 'scripts/enrich/derive-stance.js',
        deriver_version: DERIVER_VERSION,
        stance_updates: [],
        left_null: [],
      });
    }
    const plan = plans.get(slug);
    const row = {
      position_id: p.id,
      action_id: p.action_id || null,
      action_type: a ? a.action_type : null,
      term_key: p.term_key,
      stance: out.stance,
      rule: out.rule,
      evidence: out.evidence,
      value_text: (p.value_text || '').replace(/\s+/g, ' ').slice(0, 240),
    };
    if (out.stance) plan.stance_updates.push(row);
    else plan.left_null.push({ ...row, reason: out.reason });
  }
  return [...plans.values()].sort((x, y) => x.deal.localeCompare(y.deal));
}

async function main() {
  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const live = await loadLive(rest);
  const overrides = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')) : { positions: {} };
  const plans = buildPlans(live, overrides);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tally = { positions: live.positions.length, filled: 0, null: 0, by_stance: {}, by_reason: {} };
  for (const plan of plans) {
    fs.writeFileSync(path.join(OUT_DIR, `${plan.deal}.json`), `${JSON.stringify(plan, null, 2)}\n`);
    tally.filled += plan.stance_updates.length;
    tally.null += plan.left_null.length;
    for (const r of plan.stance_updates) tally.by_stance[r.stance] = (tally.by_stance[r.stance] || 0) + 1;
    for (const r of plan.left_null) tally.by_reason[r.reason] = (tally.by_reason[r.reason] || 0) + 1;
  }
  console.log(JSON.stringify(tally, null, 2));
  if (process.argv.includes('--print')) {
    for (const plan of plans) {
      for (const r of plan.stance_updates) console.log([plan.deal, r.stance, r.rule, r.action_type, r.term_key, r.position_id.slice(0, 8)].join(' | '), '::', r.value_text.slice(0, 110));
      for (const r of plan.left_null) console.log([plan.deal, 'NULL', r.reason, r.action_type, r.term_key, r.position_id.slice(0, 8)].join(' | '), '::', r.value_text.slice(0, 110));
    }
  }
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
module.exports = { buildPlans, slugify, DERIVER_VERSION };
