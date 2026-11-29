#!/usr/bin/env node
// Derive rules/background_norms.yaml from the events corpus + WP5 mining
// output (WP9 spec "Corpus-norm driver": auto-derived, refreshed monthly).
// Only verified (guard-passing) events count toward norms. Every
// typical_events_present entry carries a real corpus exemplar with
// filing_version_id + char span so the WP9 gap report can cite it.
//
// Usage: node scripts/derive-background-norms.js [--out norms/background_norms.yaml]

const fs = require('fs');
const path = require('path');
const YAML = require('yaml');
const { loadEnvLocal } = require('../lib/env');
const { connectPg } = require('../lib/pg');
const { SECTION_ORDER, EVENT_TYPE_SECTION } = require('../lib/draft/norms');

const MIN_COHORT_N = 8; // below this a stratum is labeled insufficient_data (12-deal seed corpus: every sector stratum is)

async function main() {
  loadEnvLocal();
  const outPath =
    process.argv.includes('--out')
      ? process.argv[process.argv.indexOf('--out') + 1]
      : path.join(process.cwd(), 'norms', 'background_norms.yaml');

  const client = await connectPg();
  try {
    const deals = (
      await client.query('select deal_id, pm_target, pm_acquirer, pm_sector from deals_local order by pm_announce_date')
    ).rows;
    const presence = (
      await client.query(
        `select event_type::text, deal_id, count(*) n, min(date_start) first_date
           from events where hallucination_check_passed
          group by event_type, deal_id`
      )
    ).rows;
    // Exemplar per event type: dated, verified, compact span (fits a report line).
    const exemplars = (
      await client.query(
        `select distinct on (event_type) event_type::text, deal_id, filing_version_id,
                char_start, char_end, verbatim_span
           from events
          where hallucination_check_passed and date_start is not null
            and char_end - char_start between 60 and 320
          order by event_type, char_end - char_start asc`
      )
    ).rows;
    // WP5 level-2 sequence motifs from the latest finished run.
    const motifs = (
      await client.query(
        `select detail from mining_findings
          where level = 2 and finding_type = 'motif'
            and run_id = (select id from mining_runs where level = 2 and finished_at is not null
                          order by finished_at desc limit 1)
          order by (detail->>'support_count')::numeric desc nulls last
          limit 15`
      )
    ).rows;

    const dealById = new Map(deals.map((d) => [d.deal_id, d]));
    const exemplarByType = new Map(
      exemplars.map((e) => [
        e.event_type,
        {
          deal: `${dealById.get(e.deal_id)?.pm_acquirer || '?'} / ${dealById.get(e.deal_id)?.pm_target || e.deal_id}`,
          filing_version_id: e.filing_version_id,
          char_start: e.char_start,
          char_end: e.char_end,
          verbatim: e.verbatim_span,
        },
      ])
    );

    function cohortNorms(dealIds) {
      const ids = new Set(dealIds);
      const byType = new Map();
      for (const row of presence) {
        if (!ids.has(row.deal_id)) continue;
        if (!byType.has(row.event_type)) byType.set(row.event_type, new Set());
        byType.get(row.event_type).add(row.deal_id);
      }
      const events = [...byType.entries()]
        .map(([et, set]) => ({
          event_type: et,
          presence_rate: Math.round((set.size / ids.size) * 100) / 100,
          deals_present: set.size,
          deals_total: ids.size,
          section: EVENT_TYPE_SECTION[et] || null,
          example: exemplarByType.get(et) || null,
        }))
        .sort((a, b) => b.presence_rate - a.presence_rate || a.event_type.localeCompare(b.event_type));
      return {
        n: ids.size,
        typical_sections_in_order: SECTION_ORDER,
        typical_events_present: events,
      };
    }

    const cohorts = { all_deals: cohortNorms(deals.map((d) => d.deal_id)) };
    const bySector = new Map();
    for (const d of deals) {
      if (!d.pm_sector) continue;
      if (!bySector.has(d.pm_sector)) bySector.set(d.pm_sector, []);
      bySector.get(d.pm_sector).push(d.deal_id);
    }
    for (const [sector, ids] of bySector) {
      const c = cohortNorms(ids);
      if (c.n < MIN_COHORT_N) c.insufficient_data = true;
      cohorts[`sector:${sector}`] = c;
    }

    const doc = {
      generated_at: new Date().toISOString(),
      source: `derived from ${deals.length} seed deals (verified events only) + latest WP5 level-2 motif run`,
      min_cohort_n: MIN_COHORT_N,
      sequence_motifs: motifs
        .map((m) => ({ pattern: m.detail.pattern, support_count: m.detail.support_count ?? null }))
        .filter((m) => Array.isArray(m.pattern)),
      cohorts,
    };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, YAML.stringify(doc, { lineWidth: 0 }));
    console.log(
      `wrote ${outPath}: ${Object.keys(cohorts).length} cohorts, ` +
        `${cohorts.all_deals.typical_events_present.length} event-type norms, ${doc.sequence_motifs.length} motifs`
    );
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
