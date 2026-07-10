// L1 read side for the resolvers: one deal's current mentions (+ actors),
// paragraph blocks, and filing order. pg client in, plain JS objects out —
// dates as 'YYYY-MM-DD' strings, numerics as numbers.

async function loadDealContext(client, dealId) {
  const fvRes = await client.query(
    `select v.id, f.filing_date, f.form_type
     from filing_versions v join filings f on f.id = v.filing_id
     where f.deal_id = $1
     order by f.filing_date, v.created_at`,
    [dealId]
  );
  const filingSeq = new Map(fvRes.rows.map((r, i) => [r.id, i]));
  const fvIds = fvRes.rows.map((r) => r.id);

  const evRes = await client.query(
    `select e.id, e.deal_id, e.filing_version_id, e.char_start, e.char_end,
            e.event_type::text as event_type,
            to_char(e.date_start, 'YYYY-MM-DD') as date_start,
            to_char(e.date_end, 'YYYY-MM-DD') as date_end,
            e.date_expression, e.verbatim_span, e.narrative_summary,
            e.hallucination_check_passed, e.unverified_reason,
            e.price_per_share::float8 as price_per_share,
            e.price_total_usd::float8 as price_total_usd,
            e.price_note,
            e.mention_kind, e.channel, e.agreement_type,
            e.positions_payload, e.postures_payload
     from events e
     where e.deal_id = $1 and e.superseded_by_id is null and e.superseded_at is null`,
    [dealId]
  );
  const mentions = evRes.rows.map((r) => ({
    ...r,
    filing_seq: filingSeq.get(r.filing_version_id) || 0,
    actors: [],
  }));
  const byId = new Map(mentions.map((m) => [m.id, m]));

  if (mentions.length) {
    const eaRes = await client.query(
      `select ea.event_id, ea.actor_id, ea.role::text as role, ea.direction,
              a.canonical_name as name, a.actor_type
       from event_actors ea join actors a on a.id = ea.actor_id
       where ea.event_id = any($1::uuid[])`,
      [mentions.map((m) => m.id)]
    );
    for (const row of eaRes.rows) {
      const m = byId.get(row.event_id);
      if (m) m.actors.push({ actor_id: row.actor_id, role: row.role, direction: row.direction, name: row.name, actor_type: row.actor_type });
    }
  }

  let paragraphs = [];
  if (fvIds.length) {
    const pRes = await client.query(
      `select filing_version_id, para_index, char_start, char_end
       from section_paragraphs where filing_version_id = any($1::uuid[])`,
      [fvIds]
    );
    paragraphs = pRes.rows;
  }

  return { dealId, mentions, paragraphs };
}

async function listDealIds(client) {
  const res = await client.query(
    `select distinct deal_id from events
     where superseded_by_id is null and superseded_at is null
     order by deal_id`
  );
  return res.rows.map((r) => r.deal_id);
}

module.exports = { loadDealContext, listDealIds };
