// WP4: build a deal context (the evaluator's input) from the database.
// One shape shared by the live pipeline and the JSON test fixtures:
//   { deal, events (with actors), termination_fees, price_terms,
//     contingent_arrangements, actor_relationships, filings }
// Unverified events are included — rules see them as visible-but-unverified.

async function loadDealContext(client, dealId) {
  const dealRes = await client.query(
    `select deal_id, pm_target as target, pm_acquirer as acquirer,
            pm_announce_date::date::text as announce_date
     from deals_local where deal_id = $1`,
    [dealId]
  );
  if (dealRes.rows.length === 0) throw new Error(`unknown deal_id ${dealId}`);
  const deal = dealRes.rows[0];

  const eventsRes = await client.query(
    `select e.id, e.event_type::text as event_type,
            e.date_start::date::text as date_start, e.date_end::date::text as date_end,
            e.date_expression, e.verbatim_span, e.char_start, e.char_end,
            e.price_per_share, e.price_total_usd,
            e.hallucination_check_passed, e.filing_version_id,
            coalesce(json_agg(json_build_object(
              'actor_id', a.id, 'name', a.canonical_name, 'role', ea.role,
              'is_related_party', ea.is_related_party,
              'related_party_type', ea.related_party_type,
              'role_notes', ea.role_notes)) filter (where a.id is not null), '[]') as actors
     from events e
     left join event_actors ea on ea.event_id = e.id
     left join actors a on a.id = ea.actor_id
     where e.deal_id = $1 and e.superseded_by_id is null and e.superseded_at is null
     group by e.id
     order by e.date_start nulls last, e.char_start`,
    [dealId]
  );

  // Sequential on purpose: a single pg client cannot run parallel queries.
  const fees = await client.query(
      `select id, direction, tier, amount_usd, amount_pct_of_equity,
              trigger_description, window_days, source_event_id, verbatim_span
       from termination_fees where deal_id = $1`,
    [dealId]
  );
  const price = await client.query(
      `select deal_id, per_share_cash, per_share_stock_ratio, cvr_present, cvr_max_value,
              collar_present, collar_low, collar_high, _source_event_id
       from price_terms where deal_id = $1`,
    [dealId]
  );
  const contingent = await client.query(
      `select ca.id, ca.arrangement_type::text as arrangement_type, ca.counterparty_actor_id,
              ca.beneficiary_actor_id, b.canonical_name as beneficiary_name,
              ca.payout_trigger, ca.amount_usd, ca.disclosed_in_event_id, ca.verbatim_span
       from contingent_arrangements ca
       left join actors b on b.id = ca.beneficiary_actor_id
       where ca.deal_id = $1`,
    [dealId]
  );
  const relationships = await client.query(
      `select ar.id, ar.relationship_type::text as relationship_type, ar.disclosed_status,
              ar.cleared_by, ar.source_event_id,
              ar.disclosed_date_start::date::text as disclosed_date_start,
              aa.canonical_name as actor_a_name, ab.canonical_name as actor_b_name,
              ar.verbatim_span
       from actor_relationships ar
       left join actors aa on aa.id = ar.actor_a_id
       left join actors ab on ab.id = ar.actor_b_id
       where ar.deal_id = $1`,
    [dealId]
  );
  const filings = await client.query(`select form_type, filing_scope from filings where deal_id = $1`, [dealId]);

  return {
    deal,
    events: eventsRes.rows,
    termination_fees: fees.rows,
    price_terms: price.rows,
    contingent_arrangements: contingent.rows,
    actor_relationships: relationships.rows,
    filings: filings.rows,
  };
}

async function listDealIds(client) {
  const res = await client.query(`select deal_id from deals_local order by pm_target`);
  return res.rows.map((r) => r.deal_id);
}

module.exports = { loadDealContext, listDealIds };
