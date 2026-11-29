// WP10 DB loader: everything reviewChronology needs from live data — the
// WP5 corpus contexts, the WP4 rule pack, and per-rule corpus fires for
// preview cards. Also exports a deal's own events as a structured draft for
// the WP6 "review chronology" self-audit deep link.

const fs = require('fs');
const path = require('path');
const { loadCorpus } = require('../mining/load');
const { loadRulePack, DEFAULT_RULES_DIR } = require('../rules/loader');

/** Rules dir that works both from Node scripts (__dirname-relative) and
 * inside Next's bundled server, where __dirname is virtual (cwd fallback —
 * same convention as ../pages/storylines/legacy/query.js). */
function rulesDir() {
  return fs.existsSync(DEFAULT_RULES_DIR) ? DEFAULT_RULES_DIR : path.join(require('../root').storylinesRoot(), 'rules');
}

/** rule_name -> deals where the rule genuinely fired (active storylines). */
async function loadCorpusFires(client) {
  const res = await client.query(
    `select distinct s.rule_name, s.deal_id, d.pm_target as target, d.pm_acquirer as acquirer
     from storylines s
     join deals_local d on d.deal_id = s.deal_id
     where s.superseded_by_id is null
     order by s.rule_name, d.pm_target`
  );
  const fires = {};
  for (const r of res.rows) {
    if (!fires[r.rule_name]) fires[r.rule_name] = [];
    fires[r.rule_name].push({ deal_id: r.deal_id, target: r.target, acquirer: r.acquirer });
  }
  return fires;
}

/** Load all review inputs in one call. */
async function loadReviewInputs(client) {
  const { ctxs } = await loadCorpus(client);
  const corpusFires = await loadCorpusFires(client);
  const rules = loadRulePack(rulesDir());
  return { corpusCtxs: ctxs, corpusFires, rules };
}

/** A deal's stored events as a structured draft (self-audit input). */
async function loadDealAsDraft(client, dealId) {
  const dealRes = await client.query(
    `select deal_id, pm_target as target, pm_acquirer as acquirer, pm_sector as sector,
            pm_announce_date::date::text as announce_date
     from deals_local where deal_id = $1`,
    [dealId]
  );
  if (dealRes.rows.length === 0) throw new Error(`unknown deal_id ${dealId}`);
  const deal = dealRes.rows[0];

  const events = await client.query(
    `select e.id, e.event_type::text as event_type, e.date_start::date::text as date_start,
            coalesce(e.narrative_summary, e.verbatim_span) as text,
            coalesce(json_agg(json_build_object('name', a.canonical_name, 'role', ea.role))
              filter (where a.id is not null), '[]') as actors
     from events e
     left join event_actors ea on ea.event_id = e.id
     left join actors a on a.id = ea.actor_id
     where e.deal_id = $1 and e.superseded_by_id is null and e.hallucination_check_passed
     group by e.id
     order by e.date_start nulls last, e.char_start`,
    [dealId]
  );

  const items = events.rows.map((e, i) => ({
    line: i + 1,
    date: e.date_start,
    event_type: e.event_type,
    actors: e.actors,
    text: String(e.text || '').replace(/\s+/g, ' ').trim(),
  }));
  return { deal, items };
}

module.exports = { loadReviewInputs, loadCorpusFires, loadDealAsDraft };
