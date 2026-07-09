#!/usr/bin/env node
// M2 validation-report stats (docs/architecture/DATA-MODEL-V2.md §7 M2).
// Read-only queries over the freshly resolved L2 graph; prints the numbers
// docs/reports/resolver-v1-validation.md is built from.

const { loadEnvLocal } = require('../lib/env');
const { connectPg } = require('../lib/pg');
const { CONFLICT_TYPES } = require('../lib/export/deal-object');

loadEnvLocal();

async function main() {
  const client = await connectPg();
  const q = async (sql, params) => (await client.query(sql, params)).rows;
  try {
    const deals = await q(`select deal_id, pm_target from deals_local order by pm_target`);
    const names = Object.fromEntries(deals.map((d) => [d.deal_id, d.pm_target]));

    const out = { deals: {}, totals: {} };

    // R1: dates by method / kind.
    out.methodTotals = await q(`
      select coalesce(dr.method, 'unresolved') as method, count(*)::int as n
      from occurrences o left join date_resolutions dr on dr.occurrence_id = o.id
      where o.superseded_at is null group by 1 order by 2 desc`);
    out.kindTotals = await q(`
      select date_kind, count(*)::int as n from occurrences
      where superseded_at is null group by 1 order by 2 desc`);

    // Undated-mention accounting: how did the 24% resolve?
    out.undatedMentions = await q(`
      with undated as (
        select e.id from events e
        where e.superseded_by_id is null and e.superseded_at is null and e.date_start is null
      )
      select coalesce(dr.method, o.date_kind) as outcome, count(*)::int as n
      from undated u
      left join occurrences o on o.primary_mention_id = u.id and o.superseded_at is null
      left join date_resolutions dr on dr.occurrence_id = o.id
      group by 1 order by 2 desc`);
    out.undatedAsReferences = await q(`
      select count(*)::int as n from events e
      join event_references er on er.mention_id = e.id and er.superseded_at is null
      where e.superseded_by_id is null and e.superseded_at is null and e.date_start is null`);

    // Per-deal rollup.
    for (const d of deals) {
      const [occ] = await q(
        `select count(*)::int as occurrences,
                count(*) filter (where date_kind = 'stated')::int as stated,
                count(*) filter (where date_kind = 'contained')::int as contained,
                count(*) filter (where date_kind = 'interval')::int as interval,
                count(*) filter (where date_kind = 'unresolved')::int as unresolved
         from occurrences where deal_id = $1 and superseded_at is null`,
        [d.deal_id]
      );
      const [refs] = await q(
        `select count(*)::int as refs from event_references er
         join occurrences o on o.id = er.occurrence_id
         where o.deal_id = $1 and er.superseded_at is null`,
        [d.deal_id]
      );
      const refKinds = await q(
        `select er.reference_kind, count(*)::int as n from event_references er
         join occurrences o on o.id = er.occurrence_id
         where o.deal_id = $1 and er.superseded_at is null group by 1`,
        [d.deal_id]
      );
      const [agr] = await q(
        `select count(distinct a.id)::int as agreements, count(v.id)::int as versions
         from agreements a left join agreement_versions v on v.agreement_id = a.id
         where a.deal_id = $1 and a.superseded_at is null`,
        [d.deal_id]
      );
      const chains = await q(
        `select a.agreement_type, act.canonical_name as counterparty,
                array_agg(v.version_kind order by v.version_seq) as chain
         from agreements a
         join agreement_versions v on v.agreement_id = a.id
         left join actors act on act.id = a.counterparty_actor_id
         where a.deal_id = $1 and a.superseded_at is null
         group by a.id, a.agreement_type, act.canonical_name
         order by count(v.id) desc limit 3`,
        [d.deal_id]
      );
      const interests = await q(
        `select act.canonical_name as holder, i.interest_kind, i.status
         from interests i join actors act on act.id = i.holder_actor_id
         where i.deal_id = $1 and i.superseded_at is null`,
        [d.deal_id]
      );
      const holdings = await q(
        `select act.canonical_name as holder, h.stake_pct, h.holder_kind
         from holdings h join actors act on act.id = h.holder_actor_id
         where h.deal_id = $1 and h.superseded_at is null`,
        [d.deal_id]
      );
      const flags = await q(
        `select flag, count(*)::int as n from resolver_flags
         where deal_id = $1 and superseded_at is null group by 1`,
        [d.deal_id]
      );
      out.deals[d.deal_id] = {
        name: names[d.deal_id],
        ...occ,
        refs: refs.refs,
        refKinds,
        agreements: agr.agreements,
        versions: agr.versions,
        chains,
        interests,
        holdings,
        flags,
      };
    }

    // Interests diff vs old conflicts projection.
    const conflictTypes = [...CONFLICT_TYPES];
    out.oldConflicts = await q(
      `select e.deal_id, count(*)::int as n from events e
       where e.superseded_by_id is null and e.superseded_at is null
         and e.event_type::text = any($1)
       group by 1`,
      [conflictTypes]
    );
    out.newInterests = await q(`
      select deal_id, count(*)::int as n from interests
      where superseded_at is null group by 1`);

    // Invariant checks.
    out.invariants = {};
    [out.invariants.occ_missing_version] = await q(
      `select count(*)::int as n from occurrences where _resolver_version is null or _resolver_version = ''`
    );
    [out.invariants.contained_without_anchor] = await q(`
      select count(*)::int as n from occurrences o
      left join date_resolutions dr on dr.occurrence_id = o.id
      where o.superseded_at is null and o.date_kind in ('contained')
        and (dr.anchor_before_mention_id is null)`);
    [out.invariants.interval_without_bounds] = await q(`
      select count(*)::int as n from occurrences o
      left join date_resolutions dr on dr.occurrence_id = o.id
      where o.superseded_at is null and o.date_kind = 'interval'
        and (dr.anchor_before_mention_id is null or dr.anchor_after_mention_id is null)`);
    [out.invariants.contained_date_not_in_anchor_span] = await q(`
      select count(*)::int as n from occurrences o
      join date_resolutions dr on dr.occurrence_id = o.id
      join events anchor on anchor.id = dr.anchor_before_mention_id
      where o.superseded_at is null and o.date_kind = 'contained'
        and anchor.date_start is distinct from o.date_start`);
    [out.invariants.interests_without_holder] = await q(
      `select count(*)::int as n from interests where holder_actor_id is null`
    );
    [out.invariants.interests_without_sources] = await q(
      `select count(*)::int as n from interests where cardinality(source_mention_ids) = 0`
    );
    [out.invariants.mentions_deleted_check] = await q(
      `select count(*)::int as n from events where superseded_by_id is null and superseded_at is null`
    );
    [out.invariants.duplicate_current_occ_per_mention] = await q(`
      select count(*)::int as n from (
        select primary_mention_id from occurrences where superseded_at is null
        group by 1 having count(*) > 1) d`);

    console.log(JSON.stringify(out, null, 1));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});
