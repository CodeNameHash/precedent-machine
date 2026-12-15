// WP7 re-extraction contract (docs/spec/wp/WP7-feedback.md §Re-extraction).
//
// Triggers (listReextractionCandidates):
//   - new filing_version with no events (amendment / correction re-fetch)
//   - extractor version bump (current rows carry an older _extractor_version)
//   - >= 3 corrections accumulated on one filing_version since its last
//     extraction
//   (rule-pack bumps re-evaluate storylines only — scripts/run-rules.js
//    already supersedes changed storylines; no event re-extraction needed.)
//
// Supersession (supersedeReplacedEvents), run AFTER a re-extraction wrote the
// new version's rows:
//   1. old rows are never deleted; each gets superseded_at (+ superseded_by_id
//      when a successor row exists) and stays queryable in the history view;
//   2. successor matching: exact (span, type) first, then same-type best
//      overlap, then no successor (event no longer extracted);
//   3. human-corr rows are superseded like extractor rows — the eval set
//      (lib/feedback/evalset.js) is what forces the new version to reproduce
//      corrected facts before it can merge.

/** Pick the successor for an old event among new-version rows. Pure. */
function pickSuccessor(oldEvent, newEvents) {
  let best = null;
  let bestOverlap = 0;
  for (const cand of newEvents) {
    if (cand.event_type !== oldEvent.event_type) continue;
    if (cand.char_start === oldEvent.char_start && cand.char_end === oldEvent.char_end) return cand;
    const overlap = Math.min(cand.char_end, oldEvent.char_end) - Math.max(cand.char_start, oldEvent.char_start);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = cand;
    }
  }
  return best;
}

/**
 * Supersede all pre-`newVersion` current rows of one filing version.
 * `client` is pg. Returns { superseded, matched, orphaned }.
 */
async function supersedeReplacedEvents(client, filingVersionId, newVersion) {
  const res = await client.query(
    `select id, char_start, char_end, event_type::text as event_type, _extractor_version
     from events
     where filing_version_id = $1 and superseded_by_id is null and superseded_at is null`,
    [filingVersionId]
  );
  const newRows = res.rows.filter((e) => e._extractor_version === newVersion);
  const oldRows = res.rows.filter((e) => e._extractor_version !== newVersion);
  let matched = 0;
  let orphaned = 0;
  await client.query('begin');
  try {
    for (const old of oldRows) {
      const successor = pickSuccessor(old, newRows);
      if (successor) matched += 1;
      else orphaned += 1;
      await client.query(
        `update events set superseded_by_id = $1, superseded_at = now(), superseded_reason = $2 where id = $3`,
        [successor ? successor.id : null, `reextraction:${newVersion}`, old.id]
      );
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
  return { superseded: oldRows.length, matched, orphaned };
}

/**
 * List filing versions due for re-extraction, with reasons. `client` is pg.
 * Returns [{ filing_version_id, deal_id, form_type, reasons: [...] }].
 * @param {*} client
 * @param {{extractorVersion?: string, correctionsThreshold?: number}} [opts]
 */
async function listReextractionCandidates(client, { extractorVersion, correctionsThreshold = 3 } = {}) {
  const res = await client.query(
    `with current_events as (
       select filing_version_id, _extractor_version, created_at
       from events where superseded_by_id is null and superseded_at is null
     ),
     fv as (
       select v.id as filing_version_id, f.deal_id, f.form_type, v.created_at,
              (select count(*) from current_events ce where ce.filing_version_id = v.id) as event_count,
              (select count(distinct ce._extractor_version) filter (where ce._extractor_version <> $1 and ce._extractor_version not like 'human-corr/%')
                 from current_events ce where ce.filing_version_id = v.id) as stale_versions,
              (select max(ce.created_at) from current_events ce where ce.filing_version_id = v.id) as last_extracted_at
       from filing_versions v join filings f on f.id = v.filing_id
     )
     select fv.*,
            (select count(*) from event_corrections c
              where c.filing_version_id = fv.filing_version_id
                and (fv.last_extracted_at is null or c.created_at > fv.last_extracted_at)) as corrections_since
     from fv order by fv.deal_id, fv.created_at`,
    [extractorVersion || '']
  );
  const candidates = [];
  for (const row of res.rows) {
    const reasons = [];
    if (Number(row.event_count) === 0) reasons.push('new_filing_version');
    if (extractorVersion && Number(row.stale_versions) > 0) reasons.push(`extractor_version_stale (< ${extractorVersion})`);
    if (Number(row.corrections_since) >= correctionsThreshold) {
      reasons.push(`corrections_accumulated (${row.corrections_since} >= ${correctionsThreshold})`);
    }
    if (reasons.length) {
      candidates.push({
        filing_version_id: row.filing_version_id,
        deal_id: row.deal_id,
        form_type: row.form_type,
        reasons,
      });
    }
  }
  return candidates;
}

module.exports = { pickSuccessor, supersedeReplacedEvents, listReextractionCandidates };
