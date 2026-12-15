#!/usr/bin/env node
// WP4 verification report: storylines per deal, rule-fire matrix, citation
// verification counts, and the MVP gate-5 cross-deal query ("deals with a
// financial advisor conflict clearance event" must return Dyax and Covance
// with cited spans). Usage: node scripts/wp4-report.js

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');

async function main() {
  const c = await connectPg();

  const perDeal = await c.query(`
    select d.pm_target as target, count(*) as storylines,
           array_agg(s.rule_name order by s.rule_name) as rules
    from storylines s
    join deals_local d on d.deal_id = s.deal_id
    where s.superseded_by_id is null
    group by d.pm_target
    order by d.pm_target`);
  console.log('--- storylines per deal (active) ---');
  for (const r of perDeal.rows) console.log(`${r.target} (${r.storylines}): ${r.rules.join(', ')}`);

  const perRule = await c.query(`
    select s.rule_name, s.rule_version, count(*) as fires,
           round(avg(s.severity), 2) as avg_severity
    from storylines s
    where s.superseded_by_id is null
    group by 1, 2 order by fires desc, s.rule_name`);
  console.log('\n--- fires per rule ---');
  console.table(perRule.rows);

  const citations = await c.query(`
    select count(*) as total,
           count(*) filter (where e.hallucination_check_passed) as verified,
           count(*) filter (where not e.hallucination_check_passed) as unverified
    from storyline_events se
    join events e on e.id = se.event_id
    join storylines s on s.id = se.storyline_id
    where s.superseded_by_id is null`);
  console.log('\n--- storyline citations ---');
  console.table(citations.rows);

  const orphans = await c.query(`
    select count(*) as storylines_without_citations
    from storylines s
    where s.superseded_by_id is null
      and not exists (select 1 from storyline_events se where se.storyline_id = s.id)`);
  console.log('--- storylines without citations (must be 0) ---');
  console.table(orphans.rows);

  // MVP gate 5: cross-deal query — deals with a financial advisor conflict
  // clearance event, with cited spans. Must return Dyax and Covance.
  const gate = await c.query(`
    select d.pm_target as target, e.event_type, e.hallucination_check_passed as verified,
           e.filing_version_id, e.char_start, e.char_end,
           left(e.verbatim_span, 140) as span_preview
    from events e
    join deals_local d on d.deal_id = e.deal_id
    where e.event_type = 'financial_advisor_conflict_cleared'
    order by d.pm_target, e.char_start`);
  console.log('\n--- MVP gate 5: advisor conflict clearance events (cited) ---');
  for (const r of gate.rows) {
    console.log(`${r.target} | ${r.event_type} | verified=${r.verified} | chars ${r.char_start}-${r.char_end}`);
    console.log(`  "${r.span_preview.replace(/\s+/g, ' ')}..."`);
  }
  const targets = new Set(gate.rows.map((r) => r.target));
  const gatePass = [...targets].some((t) => t.startsWith('Dyax')) && [...targets].some((t) => t.startsWith('Covance'));
  console.log(`\ngate 5 ${gatePass ? 'PASS' : 'FAIL'}: returns ${[...targets].join(', ')}`);

  await c.end();
  if (!gatePass) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
