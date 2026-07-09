// WP5 corpus loader. Bulk queries (no per-deal round trips) building one
// context per deal — a superset of the WP4 rules-context shape, with
// narrative_summary and storyline attachment needed by Levels 3-4.
// Deliberately queries deals_local rather than assuming a deal count: new
// deals (e.g. mid-run ingests) are picked up automatically.

async function loadCorpus(client) {
  const deals = (
    await client.query(
      `select deal_id, pm_target as target, pm_acquirer as acquirer,
              pm_sector as sector, pm_announce_date::date::text as announce_date
       from deals_local order by pm_announce_date`
    )
  ).rows;

  const events = (
    await client.query(
      `select e.id, e.deal_id, e.event_type::text as event_type,
              e.date_start::date::text as date_start, e.date_end::date::text as date_end,
              e.verbatim_span, e.narrative_summary, e.char_start, e.char_end,
              e.price_per_share, e.price_total_usd,
              e.filing_version_id, e.hallucination_check_passed, e._extractor_version,
              coalesce(json_agg(json_build_object('actor_id', a.id, 'name', a.canonical_name,
                'role', ea.role)) filter (where a.id is not null), '[]') as actors
       from events e
       left join event_actors ea on ea.event_id = e.id
       left join actors a on a.id = ea.actor_id
       where e.superseded_by_id is null and e.superseded_at is null
       group by e.id
       order by e.deal_id, e.date_start nulls last, e.char_start`
    )
  ).rows;

  const fees = (
    await client.query(
      `select id, deal_id, direction, tier, amount_usd, amount_pct_of_equity,
              trigger_description, source_event_id, verbatim_span
       from termination_fees`
    )
  ).rows;

  const prices = (
    await client.query(
      `select deal_id, per_share_cash, per_share_stock_ratio, cvr_present, cvr_max_value,
              collar_present, _source_event_id
       from price_terms`
    )
  ).rows;

  const filings = (
    await client.query(`select deal_id, form_type, filing_scope from filings`)
  ).rows;

  const storylineEventIds = new Set(
    (
      await client.query(
        `select distinct se.event_id
         from storyline_events se
         join storylines s on s.id = se.storyline_id and s.superseded_by_id is null`
      )
    ).rows.map((r) => r.event_id)
  );

  const byDeal = (rows) => {
    const m = new Map();
    for (const r of rows) {
      if (!m.has(r.deal_id)) m.set(r.deal_id, []);
      m.get(r.deal_id).push(r);
    }
    return m;
  };
  const eventsBy = byDeal(events);
  const feesBy = byDeal(fees);
  const pricesBy = byDeal(prices);
  const filingsBy = byDeal(filings);

  const ctxs = deals.map((deal) => ({
    deal,
    events: eventsBy.get(deal.deal_id) || [],
    termination_fees: feesBy.get(deal.deal_id) || [],
    price_terms: pricesBy.get(deal.deal_id) || [],
    filings: filingsBy.get(deal.deal_id) || [],
  }));

  const extractorVersions = [...new Set(events.map((e) => e._extractor_version).filter(Boolean))].sort();

  return { ctxs, allEvents: events, storylineEventIds, extractorVersions };
}

module.exports = { loadCorpus };
