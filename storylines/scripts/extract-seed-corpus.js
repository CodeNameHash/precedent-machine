#!/usr/bin/env node
// Run the WP3 extractor over the seed corpus Backgrounds.
// Deal names below are DATA (seed corpus references), not code constants —
// same convention as scripts/ingest-seed-corpus.js.
// Usage: node scripts/extract-seed-corpus.js [--only <target-substring>] [--priority] [--wipe|--supersede]
//   --priority   extract in MVP-gate order (Redfin, SecureWorks, Dyax, Covance first)
//   --wipe       delete previously extracted events for the selected deal(s)
//               before re-extracting. Requires --only (refuses to wipe the
//               whole corpus). Dev-only escape hatch.
//   --supersede  WP7 re-extraction contract: extract under the current
//               EXTRACTOR_VERSION, then mark pre-existing current rows
//               superseded (superseded_by_id -> matched successor, or
//               superseded_at only). Old rows are preserved for the history
//               view; run `node scripts/run-rules.js` afterwards to
//               re-evaluate storylines, and `node scripts/run-eval.js` to
//               gate the new version against the corrections eval set.
//
// Crash recovery: runs checkpoint per batch into .extract-runs/. Re-running
// the same command resumes where the previous run stopped (completed batches
// are skipped; quarantined batches are retried). Monitor with
// scripts/extract-status.js.

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { connectPg } = require('../lib/pg');
const { createLlmBackend } = require('../lib/extract/llm');
const { extractFilingVersion } = require('../lib/extract/extractor');
const { createRunLedger } = require('../lib/extract/ledger');
const { EXTRACTOR_VERSION } = require('../lib/extract/constants');
const { supersedeReplacedEvents } = require('../lib/feedback/reextract');

// accession -> deal context hints (target/acquirer names help the extractor
// assign target_* vs bidder_* roles; they are corpus data, not embedded logic).
const SEED_CONTEXT = [
  { target: 'Redfin',      acquirer: 'Rocket',           accession: '0001104659-25-044603', priority: 1 },
  { target: 'SecureWorks', acquirer: 'Sophos',           accession: '0001104659-24-121884', priority: 2 },
  { target: 'Dyax',        acquirer: 'Shire',            accession: '0001193125-15-402574', priority: 3 },
  { target: 'Covance',     acquirer: 'LabCorp',          accession: '0001193125-15-013241', priority: 4 },
  { target: 'SkyWater',    acquirer: 'IonQ',             accession: '0001193125-26-129336', priority: 5 },
  { target: 'TopBuild',    acquirer: 'QXO',              accession: '0001104659-26-068303', priority: 6 },
  { target: 'Envestnet',   acquirer: 'BCPE',             accession: '0001193125-24-206267', priority: 7 },
  { target: 'Cooper Tire', acquirer: 'Goodyear',         accession: '0001193125-21-104935', priority: 8 },
  { target: 'Prometheus',  acquirer: 'Merck',            accession: '0001193125-23-146068', priority: 9 },
  { target: 'Forest City', acquirer: 'Brookfield',       accession: '0001193125-18-298438', priority: 10 },
  { target: 'Kraft',       acquirer: 'H.J. Heinz',       accession: '0001193125-15-210645', priority: 11 },
  // Contested deal: primary DEFM14A + DEFA14A proxy supplement carrying the
  // "Update to Background of the Merger" (competing-bid period).
  { target: 'Metsera',     acquirer: 'Pfizer',           accession: '0001193125-25-242494', priority: 12 },
  { target: 'Metsera',     acquirer: 'Pfizer',           accession: '0001193125-25-273435', priority: 13 },
];

function parseArgs(argv) {
  const args = { only: null, priority: false, wipe: false, supersede: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--only') args.only = argv[++i];
    else if (argv[i] === '--priority') args.priority = true;
    else if (argv[i] === '--wipe') args.wipe = true;
    else if (argv[i] === '--supersede') args.supersede = true;
  }
  if (args.wipe && !args.only) {
    console.error('--wipe requires --only <target-substring>; refusing to wipe the whole corpus.');
    process.exit(1);
  }
  if (args.wipe && args.supersede) {
    console.error('--wipe and --supersede are mutually exclusive.');
    process.exit(1);
  }
  return args;
}

/** Delete one filing version's extracted rows (events + children) in one tx. */
async function wipeFilingVersion(filingVersionId) {
  const c = await connectPg();
  try {
    await c.query('begin');
    const del = async (sql) => (await c.query(sql, [filingVersionId])).rowCount;
    const counts = {
      // WP4 storyline citations reference events; drop them first, then any
      // storyline left uncited (run-rules re-materializes after re-extraction).
      // Supersede pointers into the uncited set are detached before deleting
      // so chains (old -> superseded_by -> deleted) can't violate the FK.
      storyline_events: await del(`delete from storyline_events where event_id in (select id from events where filing_version_id=$1)`),
      storylines: await (async () => {
        const uncitedSql = `select s.id from storylines s
          where s.deal_id in (select f.deal_id from filings f join filing_versions fv on fv.filing_id=f.id where fv.id=$1)
            and not exists (select 1 from storyline_events se where se.storyline_id = s.id)`;
        await c.query(`update storylines set superseded_by_id=null where superseded_by_id in (${uncitedSql})`, [filingVersionId]);
        return (await c.query(`delete from storylines where id in (${uncitedSql})`, [filingVersionId])).rowCount;
      })(),
      actor_relationships: await del(`delete from actor_relationships where source_event_id in (select id from events where filing_version_id=$1)`),
      termination_fees: await del(`delete from termination_fees where source_event_id in (select id from events where filing_version_id=$1)`),
      contingent_arrangements: await del(`delete from contingent_arrangements where disclosed_in_event_id in (select id from events where filing_version_id=$1)`),
      price_terms: await del(`delete from price_terms where _source_event_id in (select id from events where filing_version_id=$1)`),
      events: await del(`delete from events where filing_version_id=$1`), // event_actors cascade
    };
    await c.query('commit');
    return counts;
  } catch (err) {
    await c.query('rollback').catch(() => {});
    throw err;
  } finally {
    await c.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = getLocalClient();
  const backend = createLlmBackend();
  const ledger = createRunLedger({ extractorVersion: EXTRACTOR_VERSION });
  console.log(`LLM backend: ${backend.name} (model: ${backend.model}, concurrency: ${backend.concurrency}, batching: ${JSON.stringify(backend.batching)})`);
  console.log(`Run ledger: ${ledger.dir}/ (watch with: node scripts/extract-status.js)`);

  const seeds = [...SEED_CONTEXT].sort((a, b) => (args.priority ? a.priority - b.priority : 0));
  const report = [];

  for (const seed of seeds) {
    if (args.only && !seed.target.toLowerCase().includes(args.only.toLowerCase())) continue;

    const { data: filing, error: fErr } = await client
      .from('filings')
      .select('id, deal_id, form_type, filing_date')
      .eq('accession_number', seed.accession)
      .single();
    if (fErr || !filing) {
      report.push({ target: seed.target, error: `filing not found: ${fErr && fErr.message}` });
      continue;
    }
    const { data: fv, error: vErr } = await client
      .from('filing_versions')
      .select('id')
      .eq('filing_id', filing.id)
      .order('fetched_at', { ascending: false })
      .limit(1)
      .single();
    if (vErr || !fv) {
      report.push({ target: seed.target, error: `filing_version not found: ${vErr && vErr.message}` });
      continue;
    }
    if (!filing.deal_id) {
      report.push({ target: seed.target, error: 'no deal_id resolved (PM handshake required first)' });
      continue;
    }

    console.log(`\n=== ${seed.target} (${filing.form_type}, fv=${fv.id}) ===`);
    if (args.wipe) {
      const wiped = await wipeFilingVersion(fv.id);
      ledger.clearCheckpoint(fv.id);
      console.log(`  wiped: ${JSON.stringify(wiped)}`);
    }
    const started = Date.now();
    try {
      const stats = await extractFilingVersion({
        client,
        backend,
        ledger,
        filingVersionId: fv.id,
        ctx: {
          dealId: filing.deal_id,
          formType: filing.form_type,
          filingDate: filing.filing_date,
          targetName: seed.target,
          acquirerName: seed.acquirer,
        },
        onProgress: (msg) => console.log(`  ${seed.target}: ${msg}`),
      });
      let supersession = null;
      if (args.supersede) {
        const pg = await connectPg();
        try {
          supersession = await supersedeReplacedEvents(pg, fv.id, EXTRACTOR_VERSION);
        } finally {
          await pg.end();
        }
      }
      const row = {
        target: seed.target,
        seconds: Math.round((Date.now() - started) / 1000),
        ...stats,
        ...(supersession ? { supersession } : {}),
      };
      report.push(row);
      console.log(JSON.stringify(row, null, 2));
    } catch (err) {
      report.push({ target: seed.target, error: err.message });
      console.error(`  FAILED: ${err.message}`);
    }
  }

  console.log('\n===== EXTRACTION REPORT =====');
  console.log(JSON.stringify(report, null, 2));

  const ok = report.filter((r) => !('error' in r));
  const sum = (k) => ok.reduce((n, r) => n + (r[k] || 0), 0);
  console.log('\n===== TOTALS =====');
  console.log(JSON.stringify({
    deals: ok.length,
    wall_s: sum('seconds'),
    llm_calls: sum('llm_calls'),
    llm_s_cumulative: Math.round(sum('llm_ms') / 1000),
    db_s: Math.round(sum('db_ms') / 1000),
    events_stored: sum('events_stored'),
    events_duplicate: sum('events_duplicate'),
    verified: sum('verified'),
    unverified: sum('unverified'),
    batches_skipped: sum('batches_skipped'),
    batches_quarantined: sum('batches_quarantined'),
  }, null, 2));
  if (sum('batches_quarantined') > 0) {
    console.log('\nQuarantined batches recorded in .extract-runs/retry-queue.jsonl — re-run the same command to retry them.');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
