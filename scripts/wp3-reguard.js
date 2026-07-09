#!/usr/bin/env node
// Recompute the three-part hallucination guard over stored events after a
// guard-logic change (the guard is a deterministic post-check, so it can be
// re-audited without re-extraction). Updates hallucination_check_passed /
// unverified_reason / _extractor_version only where the verdict changed.
// span_not_found_in_source is location state, not guard state — it is
// preserved and keeps the event unverified.
// Usage: node scripts/wp3-reguard.js [--dry-run]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { runGuard } = require('../lib/extract/guard');
const { EXTRACTOR_VERSION } = require('../lib/extract/constants');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const c = await connectPg();
  const { rows } = await c.query(`
    select e.id, e.date_start::text, e.date_end::text, e.date_expression,
           e.verbatim_span, e.hallucination_check_passed, e.unverified_reason,
           coalesce(json_agg(json_build_object('name', a.canonical_name))
                    filter (where a.id is not null), '[]') as actors
    from events e
    left join event_actors ea on ea.event_id = e.id
    left join actors a on a.id = ea.actor_id
    group by e.id`);

  let upgraded = 0;
  let downgraded = 0;
  let unchanged = 0;
  for (const r of rows) {
    const spanMissing = (r.unverified_reason || '').includes('span_not_found_in_source');
    const { reasons } = runGuard({
      date_start: r.date_start,
      date_end: r.date_end,
      date_expression: r.date_expression,
      verbatim_span: r.verbatim_span,
      actors: r.actors,
    });
    if (spanMissing) reasons.unshift('span_not_found_in_source');
    const passed = reasons.length === 0;
    const reason = passed ? null : reasons.join(';');
    if (passed === r.hallucination_check_passed && reason === r.unverified_reason) {
      unchanged += 1;
      continue;
    }
    if (passed && !r.hallucination_check_passed) upgraded += 1;
    else if (!passed && r.hallucination_check_passed) downgraded += 1;
    if (!dryRun) {
      await c.query(
        `update events set hallucination_check_passed=$1, unverified_reason=$2, _extractor_version=$3 where id=$4`,
        [passed, reason, EXTRACTOR_VERSION, r.id]
      );
    }
  }
  console.log(JSON.stringify({
    guard_version: EXTRACTOR_VERSION, dry_run: dryRun,
    events: rows.length, upgraded, downgraded, unchanged,
  }, null, 2));
  await c.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
