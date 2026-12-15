// WP4: materialize rule fires into storylines / storyline_events.
// Idempotent per (deal, rule): identical re-fires are skipped; changed fires
// insert a new storyline and set superseded_by_id on the old one (never
// deleted, per WP4-rules.md).

const { RULE_ENGINE_VERSION } = require('./evaluate');

function citationKey(verdict) {
  return [
    verdict.rule_version,
    verdict.headline,
    String(verdict.severity),
    ...verdict.citations.map((c) => `${c.event_id}:${c.role}`).sort(),
  ].join('|');
}

/**
 * Write one fired verdict. Returns {action: 'inserted'|'skipped'|'superseded', storyline_id}.
 */
async function materializeVerdict(client, dealId, verdict) {
  const existing = await client.query(
    `select s.id, s.rule_version, s.severity, s.headline,
            coalesce(json_agg(json_build_object('event_id', se.event_id, 'role', se.role))
              filter (where se.id is not null), '[]') as citations
     from storylines s
     left join storyline_events se on se.storyline_id = s.id
     where s.deal_id = $1 and s.rule_name = $2 and s.superseded_by_id is null
     group by s.id`,
    [dealId, verdict.rule_name]
  );

  for (const row of existing.rows) {
    const key = [
      row.rule_version,
      row.headline,
      String(Number(row.severity)),
      ...row.citations.map((c) => `${c.event_id}:${c.role}`).sort(),
    ].join('|');
    if (key === citationKey(verdict)) return { action: 'skipped', storyline_id: row.id };
  }

  const inserted = await client.query(
    `insert into storylines (deal_id, rule_name, rule_version, severity, headline, _extractor_version)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [dealId, verdict.rule_name, verdict.rule_version, verdict.severity, verdict.headline, RULE_ENGINE_VERSION]
  );
  const storylineId = inserted.rows[0].id;

  for (const cite of verdict.citations) {
    await client.query(
      `insert into storyline_events (storyline_id, event_id, role) values ($1, $2, $3)`,
      [storylineId, cite.event_id, cite.role]
    );
  }

  let action = 'inserted';
  for (const row of existing.rows) {
    await client.query(`update storylines set superseded_by_id = $1 where id = $2`, [storylineId, row.id]);
    action = 'superseded';
  }
  return { action, storyline_id: storylineId };
}

/** Materialize all fired verdicts for a deal; stamps deals_local bookkeeping. */
async function materializeDeal(client, dealId, verdicts) {
  const results = [];
  for (const verdict of verdicts) {
    if (!verdict.fired) continue;
    results.push({ rule: verdict.rule_name, ...(await materializeVerdict(client, dealId, verdict)) });
  }
  await client.query(
    `update deals_local set storylines_status = 'evaluated', storylines_last_run_at = now() where deal_id = $1`,
    [dealId]
  );
  return results;
}

module.exports = { materializeDeal, materializeVerdict };
