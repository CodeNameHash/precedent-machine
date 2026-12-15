#!/usr/bin/env node
// WP-V5-011 (step 6) — corpus mapping CLI.
//
//   node scripts/map-corpus.js --dry-run [--deal <id>]
//       plan only; print per-deal reconciliation counts, write nothing.
//   node scripts/map-corpus.js --apply [--deal <id>]
//       map + persist through lib/pg (SUPABASE_DB_URL), one transaction per
//       deal, with a pipeline_runs receipt (status 'begun' before writes,
//       flipped to ok/failed after — II.8 stage-receipt contract).
//   node scripts/map-corpus.js --prelabel [--out db/crosswalk/adjudication-list.json]
//       emit the step-7 adjudication artifact for Ben's review.
//   node scripts/map-corpus.js --sql-out <file> [--deal <id>] [--input <corpus.json>]
//       emit the full mapping as ONE idempotent SQL file (apply via the
//       Supabase MCP without a pg connection — gen-vocab-seed-sql.js pattern).
//       Source rows come from the DB when credentials exist, else from a
//       --input snapshot (same shape as loadDealCorpus output, keyed by deal).
//
// Adjudication overrides (step 7): if db/crosswalk/adjudication-overrides.json
// exists it is applied deterministically — {occurrence_id: {action_type,
// attrs, rule_ref}} — versioned crosswalk overrides, never silent edits.

'use strict';

const fs = require('fs');
const path = require('path');

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();
const { connectPg, hasDbCredentials } = require('../lib/pg');
const { loadCrosswalk } = require('../lib/mapping/crosswalk');
const { buildAdjudicationList } = require('../lib/mapping/prelabel');
const {
  MAPPER_VERSION,
  loadDealCorpus,
  listDealIds,
  planDealMapping,
  persistDealPlan,
  emitPlanSql,
  formatCounts,
} = require('../lib/mapping/map-corpus');
const { deterministicUuid } = require('../lib/mapping/lineage');

const REPO_ROOT = path.join(__dirname, '..');
const ADJUDICATION_OUT = path.join(REPO_ROOT, 'db', 'crosswalk', 'adjudication-list.json');
const OVERRIDES_PATH = path.join(REPO_ROOT, 'db', 'crosswalk', 'adjudication-overrides.json');

function parseArgs(argv) {
  const args = { deals: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--deal') args.deals.push(argv[++i]);
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--apply') args.apply = true;
    else if (a === '--prelabel') args.prelabel = true;
    else if (a === '--sql-out') args.sqlOut = argv[++i];
    else if (a === '--input') args.input = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else {
      console.error(`unknown argument: ${a}`);
      process.exit(2);
    }
  }
  const modes = [args.dryRun, args.apply, args.prelabel, Boolean(args.sqlOut)].filter(Boolean);
  if (modes.length !== 1) {
    console.error('exactly one of --dry-run | --apply | --prelabel | --sql-out <file> required');
    process.exit(2);
  }
  return args;
}

function loadOverrides() {
  if (!fs.existsSync(OVERRIDES_PATH)) return {};
  const doc = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'));
  return doc.overrides || doc;
}

async function corporaFromDb(dealFilter) {
  const client = await connectPg();
  try {
    const dealIds = dealFilter.length ? dealFilter : await listDealIds(client);
    const corpora = [];
    for (const dealId of dealIds) corpora.push(await loadDealCorpus(client, dealId));
    return { corpora, client };
  } catch (err) {
    await client.end().catch(() => {});
    throw err;
  }
}

function corporaFromSnapshot(file, dealFilter) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const deals = doc.deals || doc;
  return Object.entries(deals)
    .filter(([dealId]) => !dealFilter.length || dealFilter.includes(dealId))
    .map(([dealId, c]) => ({ dealId, occurrences: [], references: [], mentions: [], positions: [], postures: [], ...c }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { crosswalk } = loadCrosswalk(); // throws when invalid — nothing runs on a bad crosswalk
  const overrides = loadOverrides();

  let corpora;
  let client = null;
  if (args.input) {
    corpora = corporaFromSnapshot(args.input, args.deals);
  } else {
    if (!hasDbCredentials()) {
      console.error('no DB credentials (SUPABASE_DB_URL); use --input <corpus.json> for offline runs');
      process.exit(1);
    }
    ({ corpora, client } = await corporaFromDb(args.deals));
  }

  try {
    if (args.prelabel) {
      const occurrences = corpora.flatMap((c) =>
        c.occurrences.map((o) => {
          const m = c.mentions.find((x) => x.id === o.primary_mention_id);
          return { ...o, verbatim_span: m ? m.verbatim_span : '' };
        })
      );
      const rows = buildAdjudicationList(occurrences);
      const outPath = args.out || ADJUDICATION_OUT;
      fs.writeFileSync(
        outPath,
        `${JSON.stringify(
          {
            artifact: 'adjudication_list',
            mapper_version: MAPPER_VERSION,
            crosswalk_version: crosswalk.crosswalk_version,
            note: 'Step-7 review artifact (roadmap VII.3): Ben adjudicates each row; decisions land in db/crosswalk/adjudication-overrides.json as versioned crosswalk overrides, and the mapping re-run applies them deterministically.',
            row_count: rows.length,
            rows,
          },
          null,
          2
        )}\n`
      );
      console.log(`wrote ${path.relative(REPO_ROOT, outPath)} (${rows.length} rows)`);
      const byConf = rows.reduce((m, r) => ((m[r.confidence] = (m[r.confidence] || 0) + 1), m), {});
      console.log(`  confidence: ${JSON.stringify(byConf)}`);
      return;
    }

    const plans = corpora.map((c) => planDealMapping(c, crosswalk, { overrides }));

    if (args.dryRun) {
      for (const plan of plans) console.log(formatCounts(plan));
      const total = plans.reduce((n, p) => n + p.counts.actions_out, 0);
      console.log(`\n${plans.length} deals, ${total} actions planned. Nothing written (--dry-run).`);
      return;
    }

    if (args.sqlOut) {
      const chunks = plans.map((plan) => emitPlanSql(plan));
      fs.writeFileSync(args.sqlOut, chunks.join('\n'));
      for (const plan of plans) console.log(formatCounts(plan));
      console.log(`\nwrote ${args.sqlOut} (${plans.length} deals; idempotent, apply via Supabase MCP)`);
      return;
    }

    // --apply
    for (const plan of plans) {
      // II.8 stage receipt: run row written BEFORE touching data, flipped after.
      const runId = deterministicUuid(
        `run:${plan.dealId}:${plan.mapperVersion}:${plan.crosswalkVersion}:${Date.now()}`
      );
      await client.query(
        `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, status, notes)
         values ($1, 'resolve', $2, $3::jsonb, $4, 'begun', 'corpus-mapping')`,
        [runId, plan.dealId, JSON.stringify({ crosswalk_version: plan.crosswalkVersion }), plan.mapperVersion]
      );
      try {
        await persistDealPlan(client, plan, { runId });
        await client.query(
          `update pipeline_runs set status='ok', finished_at=now(), output_counts=$2::jsonb where run_id=$1`,
          [runId, JSON.stringify(plan.counts)]
        );
        console.log(formatCounts(plan));
      } catch (err) {
        await client.query(
          `update pipeline_runs set status='failed', finished_at=now(), notes=$2 where run_id=$1`,
          [runId, `corpus-mapping failed: ${err.message}`.slice(0, 500)]
        );
        throw err;
      }
    }
    console.log(`\n${plans.length} deals applied.`);
  } finally {
    if (client) await client.end().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.stack || err.message);
    process.exit(1);
  });
}

module.exports = { parseArgs, loadOverrides };
