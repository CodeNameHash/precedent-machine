#!/usr/bin/env node
// WP3 verification report: per-deal event stats, guard failures by reason,
// actors/pseudonyms, event_type distribution, and the MVP-gate query
// ("deals with a financial advisor conflict/clearance event, with cited spans").
// Usage: node scripts/wp3-report.js

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');

async function main() {
  const c = await connectPg();

  const perDeal = await c.query(`
    select e.deal_id,
           f.form_type,
           count(*) as events,
           count(*) filter (where e.hallucination_check_passed) as verified,
           count(*) filter (where not e.hallucination_check_passed) as unverified,
           count(distinct e.event_type) as distinct_types,
           min(e.date_start) as earliest,
           max(e.date_start) as latest
    from events e
    join filing_versions fv on fv.id = e.filing_version_id
    join filings f on f.id = fv.filing_id
    group by e.deal_id, f.form_type
    order by events desc`);
  console.log('--- events per deal ---');
  console.table(perDeal.rows);

  const reasons = await c.query(`
    select unnest(string_to_array(unverified_reason, ';')) as reason, count(*)
    from events where not hallucination_check_passed
    group by 1 order by 2 desc`);
  console.log('--- guard failures by reason ---');
  console.table(reasons.rows);

  const types = await c.query(`
    select event_type, count(*),
           count(*) filter (where hallucination_check_passed) as verified
    from events group by 1 order by 2 desc`);
  console.log('--- event_type distribution ---');
  console.table(types.rows);

  const actors = await c.query(`
    select actor_type, count(*) as actors,
           count(*) filter (where is_pseudonym) as pseudonyms
    from actors group by 1 order by 2 desc`);
  console.log('--- actors ---');
  console.table(actors.rows);

  const pseudos = await c.query(`
    select deal_id, array_agg(canonical_name order by canonical_name) as pseudonyms
    from actors where is_pseudonym group by deal_id`);
  console.log('--- pseudonyms by deal ---');
  for (const r of pseudos.rows) console.log(r.deal_id, r.pseudonyms.join(', '));

  const side = await c.query(`
    select 'actor_relationships' as tbl, count(*) from actor_relationships
    union all select 'termination_fees', count(*) from termination_fees
    union all select 'contingent_arrangements', count(*) from contingent_arrangements
    union all select 'price_terms', count(*) from price_terms
    union all select 'event_actors', count(*) from event_actors`);
  console.log('--- side tables ---');
  console.table(side.rows);

  // MVP gate 5: financial advisor conflict/clearance events with cited spans.
  const gate = await c.query(`
    select e.deal_id, e.event_type, e.hallucination_check_passed,
           e.char_start, e.char_end, left(e.verbatim_span, 110) as span_preview
    from events e
    where e.event_type in ('financial_advisor_conflict_disclosed',
                           'financial_advisor_conflict_cleared',
                           'financial_advisor_disclosure_letter_delivered')
    order by e.deal_id, e.event_type`);
  console.log('--- MVP gate: advisor conflict/clearance events (cited) ---');
  console.table(gate.rows);

  await c.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
