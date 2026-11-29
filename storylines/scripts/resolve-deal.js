#!/usr/bin/env node
// Data Model v2, M2: run resolvers R1–R6 for one deal or the whole corpus.
//   node scripts/resolve-deal.js --deal <deal_id>
//   node scripts/resolve-deal.js --all
// Idempotent per (deal, RESOLVER_VERSION); a version bump supersedes prior
// L2 rows (WP7-mirroring semantics in lib/resolve/persist.js). LLM assist is
// off unless DS_RESOLVE_LLM=1 — deterministic-first per §4.2.

const { loadEnvLocal } = require('../lib/env');
const { connectPg } = require('../lib/pg');
const { resolveDealPure, RESOLVER_VERSION } = require('../lib/resolve');
const { loadDealContext, listDealIds } = require('../lib/resolve/load');
const { collectOccasionAssistPairs } = require('../lib/resolve/occurrences');
const { agreementTypeOf, classifyVersionKind } = require('../lib/resolve/agreements');
const { prepareAssist, enabled: assistEnabled } = require('../lib/resolve/llm-assist');
const { persistDealResolution } = require('../lib/resolve/persist');

loadEnvLocal();

function parseArgs(argv) {
  const args = { all: false, deal: null };
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--all') args.all = true;
    else if (argv[i] === '--deal') args.deal = argv[(i += 1)];
    else throw new Error(`Unknown arg: ${argv[i]}`);
  }
  if (!args.all && !args.deal) throw new Error('Usage: resolve-deal.js [--deal <id>|--all]');
  return args;
}

function summarize(plan) {
  const byKind = {};
  for (const o of plan.occurrences) byKind[o.date_kind] = (byKind[o.date_kind] || 0) + 1;
  const byMethod = {};
  for (const o of plan.occurrences) {
    if (o.resolution) byMethod[o.resolution.method] = (byMethod[o.resolution.method] || 0) + 1;
  }
  return {
    occurrences: plan.occurrences.length,
    date_kinds: byKind,
    methods: byMethod,
    references: plan.references.length,
    recapped_in: plan.references.filter((r) => r.recapped_in_occurrence_key).length,
    background_statements: (plan.backgroundStatements || []).length,
    agreements: plan.agreements.length,
    agreement_versions: plan.agreements.reduce((n, a) => n + a.versions.length, 0),
    positions: (plan.positions || []).length,
    postures: (plan.postures || []).length,
    interests: plan.interests.length,
    interests_excluded: plan.interestsExcluded.length,
    holdings: plan.holdings.length,
    flags: plan.flags.length,
  };
}

async function resolveOne(client, dealId) {
  const ctx = await loadDealContext(client, dealId);
  if (!ctx.mentions.length) {
    console.log(`${dealId}: no current mentions, skipping`);
    return null;
  }
  let assist = null;
  if (assistEnabled()) {
    const occasionPairs = collectOccasionAssistPairs(ctx);
    const versionMentions = ctx.mentions.filter(
      (m) => agreementTypeOf(m) && classifyVersionKind(m, null) === 'unknown'
    );
    assist = await prepareAssist({ occasionPairs, versionMentions });
    console.log(
      `${dealId}: llm assist on (${occasionPairs.length} occasion pairs, ${versionMentions.length} version classifications)`
    );
  }
  const plan = resolveDealPure({ dealId: ctx.dealId, mentions: ctx.mentions, paragraphs: ctx.paragraphs, assist });
  await persistDealResolution(client, plan);
  const s = summarize(plan);
  console.log(
    `${dealId}: ${s.occurrences} occurrences (${Object.entries(s.date_kinds).map(([k, v]) => `${k}:${v}`).join(' ')}), ` +
      `${s.references} refs (${s.recapped_in} recapped_in), ${s.background_statements} background, ` +
      `${s.agreements} agreements/${s.agreement_versions} versions, ` +
      `${s.positions} positions, ${s.postures} postures, ` +
      `${s.interests} interests (${s.interests_excluded} excluded), ` +
      `${s.holdings} holdings, ${s.flags} flags`
  );
  return s;
}

async function main() {
  const args = parseArgs(process.argv);
  const client = await connectPg();
  try {
    const dealIds = args.all ? await listDealIds(client) : [args.deal];
    console.log(`resolver ${RESOLVER_VERSION} over ${dealIds.length} deal(s)`);
    const totals = {};
    for (const dealId of dealIds) {
      const s = await resolveOne(client, dealId);
      if (!s) continue;
      for (const [k, v] of Object.entries(s)) {
        if (typeof v === 'number') totals[k] = (totals[k] || 0) + v;
        else if (typeof v === 'object') {
          totals[k] = totals[k] || {};
          for (const [k2, v2] of Object.entries(v)) totals[k][k2] = (totals[k][k2] || 0) + v2;
        }
      }
    }
    console.log('totals:', JSON.stringify(totals, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});
