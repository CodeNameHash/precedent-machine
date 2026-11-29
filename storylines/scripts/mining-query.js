#!/usr/bin/env node
// WP5 cross-deal query surface (CLI). Results always carry citation spans
// (filing_version_id + char range), never bare rows. The WP6 /query page can
// mount these same queries; this CLI is the WP5 verify surface.
//
// Usage:
//   node scripts/mining-query.js --with-event financial_advisor_conflict_cleared
//   node scripts/mining-query.js --top-decile termination_fee_pct_of_equity
//   node scripts/mining-query.js --advisor-crossover --months 12
//   node scripts/mining-query.js --rollover [--sector biopharma] [--since 2022-01-01]
//   node scripts/mining-query.js --outliers            # latest level-1 findings
//   node scripts/mining-query.js --anomalies           # latest level-3 findings

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { loadCorpus } = require('../lib/mining/load');
const { computeDealFeatures, FEATURE_NAMES } = require('../lib/mining/features');
const { latestRunId } = require('../lib/mining/persist');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? null : process.argv[i + 1] || true;
}

function cite(e) {
  return `[fv ${e.filing_version_id} @ ${e.char_start}-${e.char_end}]`;
}

async function withEvent(client, eventType) {
  const res = await client.query(
    `select d.pm_target as target, d.pm_acquirer as acquirer, e.id, e.deal_id,
            e.date_start::date::text as date_start, e.verbatim_span,
            e.filing_version_id, e.char_start, e.char_end, e.hallucination_check_passed
     from events e join deals_local d on d.deal_id = e.deal_id
     where e.event_type = $1::event_type and e.superseded_by_id is null and e.superseded_at is null
     order by d.pm_target, e.date_start nulls last`,
    [eventType]
  );
  const byDeal = new Map();
  for (const r of res.rows) {
    if (!byDeal.has(r.deal_id)) byDeal.set(r.deal_id, []);
    byDeal.get(r.deal_id).push(r);
  }
  console.log(`deals with ${eventType}: ${byDeal.size}`);
  for (const rows of byDeal.values()) {
    console.log(`\n${rows[0].target} <- ${rows[0].acquirer}`);
    for (const r of rows) {
      console.log(
        `  ${r.date_start || 'undated'} ${cite(r)}${r.hallucination_check_passed ? '' : ' (unverified)'}`
      );
      console.log(`    "${r.verbatim_span.replace(/\s+/g, ' ').slice(0, 220)}"`);
    }
  }
}

async function topDecile(client, feature) {
  if (!FEATURE_NAMES.includes(feature)) {
    throw new Error(`unknown feature ${feature}; one of ${FEATURE_NAMES.join(', ')}`);
  }
  const corpus = await loadCorpus(client);
  const rows = corpus.ctxs
    .map((ctx) => {
      const { features, citations } = computeDealFeatures(ctx);
      return { target: ctx.deal.target, deal_id: ctx.deal.deal_id, value: features[feature], citations: citations[feature] };
    })
    .filter((r) => r.value != null)
    .sort((a, b) => b.value - a.value);
  const k = Math.max(1, Math.ceil(rows.length / 10));
  console.log(`top decile of ${feature} (${rows.length} deals with values, top ${k}):`);
  const eventById = new Map(corpus.allEvents.map((e) => [e.id, e]));
  for (const r of rows.slice(0, k)) {
    const cites = (r.citations || [])
      .map((id) => eventById.get(id))
      .filter(Boolean)
      .map(cite)
      .join(' ');
    console.log(`  ${r.target}: ${r.value} ${cites}`);
  }
}

// Advisors with a conflict-cleared event on one deal appearing as
// bidder_financial_advisor on another deal within N months.
async function advisorCrossover(client, months) {
  const res = await client.query(
    `with cleared as (
       select ea.actor_id, a.canonical_name, e.deal_id, e.date_start, e.id as event_id,
              e.filing_version_id, e.char_start, e.char_end
       from events e
       join event_actors ea on ea.event_id = e.id
       join actors a on a.id = ea.actor_id
       where e.event_type = 'financial_advisor_conflict_cleared' and e.superseded_by_id is null and e.superseded_at is null
     ),
     bidder_side as (
       select ea.actor_id, e.deal_id, e.date_start, e.id as event_id,
              e.filing_version_id, e.char_start, e.char_end
       from events e
       join event_actors ea on ea.event_id = e.id
       where ea.role = 'bidder_financial_advisor' and e.superseded_by_id is null and e.superseded_at is null
     )
     select c.canonical_name, c.deal_id as cleared_deal, b.deal_id as bidder_deal,
            c.date_start::date::text as cleared_date, b.date_start::date::text as bidder_date,
            dc.pm_target as cleared_target, db.pm_target as bidder_target,
            c.event_id as cleared_event, c.filing_version_id as c_fv, c.char_start as c_cs, c.char_end as c_ce,
            b.event_id as bidder_event, b.filing_version_id as b_fv, b.char_start as b_cs, b.char_end as b_ce
     from cleared c
     join bidder_side b on b.actor_id = c.actor_id and b.deal_id <> c.deal_id
     join deals_local dc on dc.deal_id = c.deal_id
     join deals_local db on db.deal_id = b.deal_id
     where c.date_start is not null and b.date_start is not null
       and abs(extract(epoch from (b.date_start::timestamp - c.date_start::timestamp))) <= $1 * 30.44 * 86400`,
    [months]
  );
  console.log(`advisor crossover within ${months} months: ${res.rows.length} pairing(s)`);
  for (const r of res.rows) {
    console.log(
      `  ${r.canonical_name}: cleared on ${r.cleared_target} (${r.cleared_date}) ` +
        `[fv ${r.c_fv} @ ${r.c_cs}-${r.c_ce}] / bidder-side on ${r.bidder_target} (${r.bidder_date}) ` +
        `[fv ${r.b_fv} @ ${r.b_cs}-${r.b_ce}]`
    );
  }
}

async function rollover(client, sector, since) {
  const res = await client.query(
    `select d.pm_target as target, d.pm_sector as sector,
            d.pm_announce_date::date::text as announce_date,
            ca.arrangement_type::text, ca.verbatim_span,
            e.filing_version_id, e.char_start, e.char_end
     from contingent_arrangements ca
     join deals_local d on d.deal_id = ca.deal_id
     left join events e on e.id = ca.disclosed_in_event_id
     where ca.arrangement_type = 'management_rollover'
       and ($1::text is null or lower(d.pm_sector) like '%' || lower($1) || '%')
       and ($2::date is null or d.pm_announce_date >= $2::date)
     order by d.pm_announce_date`,
    [sector, since]
  );
  console.log(`management rollover disclosures: ${res.rows.length}`);
  for (const r of res.rows) {
    const c = r.filing_version_id ? ` [fv ${r.filing_version_id} @ ${r.char_start}-${r.char_end}]` : '';
    console.log(`  ${r.target} (${r.sector}, ${r.announce_date})${c}`);
    if (r.verbatim_span) console.log(`    "${String(r.verbatim_span).replace(/\s+/g, ' ').slice(0, 220)}"`);
  }
}

async function showFindings(client, level, types) {
  const runId = await latestRunId(client, level);
  if (!runId) {
    console.log(`no finished level-${level} run yet — run scripts/mining-run.js first`);
    return;
  }
  const res = await client.query(
    `select f.*, d.pm_target as target from mining_findings f
     left join deals_local d on d.deal_id = f.deal_id
     where f.run_id = $1 and f.finding_type = any($2)
     order by f.robust_z desc nulls last, f.value desc nulls last`,
    [runId, types]
  );
  console.log(`level ${level} findings (run ${runId}): ${res.rows.length}`);
  for (const r of res.rows) {
    if (r.finding_type === 'feature_outlier') {
      console.log(
        `  ${r.target} · ${r.feature}=${r.value} vs median ${r.cohort_median} (MAD ${r.cohort_mad}), ` +
          `z=${r.robust_z} [${r.cohort_dimension}=${r.cohort_value}, n=${r.cohort_n}, ` +
          `${r.sufficient ? 'sufficient' : 'insufficient_data'}]`
      );
    } else {
      console.log(`  ${r.target || ''} ${r.finding_type} value=${r.value} ${JSON.stringify(r.detail).slice(0, 160)}`);
    }
  }
}

async function main() {
  const client = await connectPg();
  try {
    if (arg('--with-event')) await withEvent(client, arg('--with-event'));
    else if (arg('--top-decile')) await topDecile(client, arg('--top-decile'));
    else if (arg('--advisor-crossover')) await advisorCrossover(client, Number(arg('--months')) || 12);
    else if (arg('--rollover')) await rollover(client, arg('--sector') || null, arg('--since') || null);
    else if (arg('--outliers')) await showFindings(client, 1, ['feature_outlier']);
    else if (arg('--anomalies')) await showFindings(client, 3, ['phrasing_anomaly']);
    else {
      console.log('usage: see header of scripts/mining-query.js');
      process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
