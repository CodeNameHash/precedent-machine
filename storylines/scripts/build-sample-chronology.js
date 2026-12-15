#!/usr/bin/env node
// Construct the MVP-gate-8 sample chronology from a REAL deal's extracted
// events (public EDGAR data — the "redacted-to-public" sample). Default:
// Dyax / Shire. Renders dated, verified events as an attorney-style
// chronology list, deliberately:
//   - EXCLUDING advisor-clearance + projections events, so the gap report
//     must flag them (WP9 spec "Verify" item 1);
//   - APPENDING two synthetic attorney-note lines (marked in the manifest):
//     a privileged line (must land in "flagged for review", never the draft)
//     and a retention line (must land in the omissions log).
//
// Usage: node scripts/build-sample-chronology.js [--target Dyax] [--out tests/fixtures/draft/sample-chronology.txt]

const fs = require('fs');
const path = require('path');
const { loadEnvLocal } = require('../lib/env');
const { connectPg } = require('../lib/pg');

const EXCLUDE_TYPES = new Set([
  'financial_advisor_conflict_cleared',
  'financial_advisor_disclosure_letter_delivered',
  'management_projections_delivered',
]);

const SYNTHETIC_LINES = [
  'November 1, 2015 — Outside counsel advised the board to reject any structure without a CVR; counsel cautioned that the regulatory covenant was too weak. [PRIVILEGED — ATTORNEY WORK PRODUCT]',
  'October 30, 2015 — Mr. Christensen discussed his post-closing retention package and severance terms with representatives of the acquirer.',
];

function fmtDate(d) {
  const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

async function main() {
  loadEnvLocal();
  const argv = process.argv.slice(2);
  const targetHint = argv.includes('--target') ? argv[argv.indexOf('--target') + 1] : 'Dyax';
  const outPath = argv.includes('--out')
    ? argv[argv.indexOf('--out') + 1]
    : path.join(process.cwd(), 'tests', 'fixtures', 'draft', 'sample-chronology.txt');

  const client = await connectPg();
  try {
    const deal = (
      await client.query('select * from deals_local where pm_target ilike $1 limit 1', [`%${targetHint}%`])
    ).rows[0];
    if (!deal) throw new Error(`no deal matching ${targetHint}`);
    const events = (
      await client.query(
        `select event_type::text, date_start, narrative_summary
           from events
          where deal_id = $1 and hallucination_check_passed
          order by date_start nulls last, char_start`,
        [deal.deal_id]
      )
    ).rows;

    const kept = [];
    const excluded = [];
    const seen = new Set();
    for (const e of events) {
      // Exclusions are tracked across ALL verified events for the deal (even
      // undated ones that never become chronology lines) — the gate asserts
      // these types come back as gaps.
      if (EXCLUDE_TYPES.has(e.event_type)) {
        excluded.push(e);
        continue;
      }
      if (!e.date_start || !e.narrative_summary) continue;
      const key = `${e.date_start.toISOString().slice(0, 10)}|${e.narrative_summary.slice(0, 60)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(e);
    }

    const lines = kept.map((e) => `- ${fmtDate(e.date_start)} — ${e.narrative_summary}`);
    for (const s of SYNTHETIC_LINES) lines.push(`- ${s}`);
    const text = lines.join('\n') + '\n';

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, text);
    fs.writeFileSync(
      outPath.replace(/\.txt$/, '.json'),
      JSON.stringify(
        {
          note: 'Gate-8 sample: real extracted events rendered as an attorney chronology (public EDGAR data). Last two lines are SYNTHETIC test lines (privilege / retention), not filing content.',
          deal_id: deal.deal_id,
          dealFacts: {
            target: deal.pm_target,
            bidder: deal.pm_acquirer,
            structure: 'one-step merger',
            announceDate: deal.pm_announce_date ? deal.pm_announce_date.toISOString().slice(0, 10) : null,
            industry: deal.pm_sector,
          },
          events_used: kept.length,
          events_excluded: excluded.map((e) => e.event_type),
          synthetic_lines: SYNTHETIC_LINES.length,
        },
        null,
        2
      )
    );
    console.log(`wrote ${outPath}: ${kept.length} event lines + ${SYNTHETIC_LINES.length} synthetic, excluded ${excluded.length} (${[...new Set(excluded.map((e) => e.event_type))].join(', ')})`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
