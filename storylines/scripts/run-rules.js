#!/usr/bin/env node
// WP4: run the YAML rule pack over the live corpus and materialize storylines.
// Usage:
//   node scripts/run-rules.js               # all deals
//   node scripts/run-rules.js --deal <id>   # one deal
//   node scripts/run-rules.js --dry-run     # evaluate only, write nothing

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { loadRulePack } = require('../lib/rules/loader');
const { evaluatePack } = require('../lib/rules/evaluate');
const { loadDealContext, listDealIds } = require('../lib/rules/context');
const { materializeDeal } = require('../lib/rules/materialize');

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dealArg = args.includes('--deal') ? args[args.indexOf('--deal') + 1] : null;

  const rules = loadRulePack();
  console.log(`loaded ${rules.length} rules`);

  const client = await connectPg();
  try {
    const dealIds = dealArg ? [dealArg] : await listDealIds(client);
    for (const dealId of dealIds) {
      const ctx = await loadDealContext(client, dealId);
      const verdicts = evaluatePack(rules, ctx);
      const label = `${ctx.deal.target} <- ${ctx.deal.acquirer}`;
      if (verdicts.length === 0) {
        console.log(`\n${label}: no storylines`);
      } else {
        console.log(`\n${label}:`);
        for (const v of verdicts) {
          const unverified = v.citations.filter((c) => c.verified === false).length;
          console.log(
            `  ${v.rule_name} (sev ${v.severity}, ${v.citations.length} citation(s)${unverified ? `, ${unverified} unverified` : ''})`
          );
          console.log(`    ${v.headline}`);
        }
      }
      if (!dryRun) {
        const results = await materializeDeal(client, dealId, verdicts);
        const counts = results.reduce((acc, r) => ((acc[r.action] = (acc[r.action] || 0) + 1), acc), {});
        console.log(`  materialized: ${JSON.stringify(counts)}`);
      }
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
