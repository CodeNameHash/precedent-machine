#!/usr/bin/env node
// Post-resume cleanup (see RESUME.md): during the interrupted v0.4.0 run,
// --supersede executed on filings whose new rows were partly quarantined, so
// some old rows were superseded with superseded_by_id = null ("orphaned")
// even though their true successor arrived later via the retry pass. Re-link
// them using the same successor matcher as the WP7 contract. Idempotent;
// touches only superseded rows that still lack a successor pointer.
// Usage: node scripts/relink-superseded-orphans.js [--dry-run]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { pickSuccessor } = require('../lib/feedback/reextract');
const { EXTRACTOR_VERSION } = require('../lib/extract/constants');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const c = await connectPg();
  try {
    const fvRes = await c.query(`
      select distinct filing_version_id from events
      where superseded_at is not null and superseded_by_id is null
        and _extractor_version <> $1`, [EXTRACTOR_VERSION]);
    let relinked = 0;
    let stillOrphaned = 0;
    for (const { filing_version_id: fv } of fvRes.rows) {
      const orphans = (await c.query(`
        select id, char_start, char_end, event_type::text as event_type
        from events
        where filing_version_id = $1 and superseded_at is not null
          and superseded_by_id is null and _extractor_version <> $2`, [fv, EXTRACTOR_VERSION])).rows;
      const successors = (await c.query(`
        select id, char_start, char_end, event_type::text as event_type
        from events
        where filing_version_id = $1 and _extractor_version = $2
          and superseded_at is null and superseded_by_id is null`, [fv, EXTRACTOR_VERSION])).rows;
      for (const old of orphans) {
        const succ = pickSuccessor(old, successors);
        if (!succ) {
          stillOrphaned += 1;
          continue;
        }
        relinked += 1;
        if (!dryRun) {
          await c.query(`update events set superseded_by_id = $1 where id = $2`, [succ.id, old.id]);
        }
      }
    }
    console.log(JSON.stringify({ dryRun, relinked, still_orphaned: stillOrphaned }, null, 2));
  } finally {
    await c.end();
  }
}

main().catch((err) => {
  console.error(err.stack || err);
  process.exit(1);
});
