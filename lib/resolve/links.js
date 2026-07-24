// WP-V5-012 (step 8) — R8 link resolver.
// Roadmap: VII.3 step 8 + corpus-mapping-report link-type verdict. Infers
// responds_to / supersedes / matches / conditioned_on / expires / retells
// from proposal groups, supersession chains, date adjacency and EXPLICIT
// references. CONSERVATIVE by contract: only high-confidence links are
// emitted — everything else is absent, not guessed.
//
// part_of is emitted by the R7 track builder (lib/resolve/tracks.js): its
// only link_types target_kind is 'track' (cohort membership); occasion
// containment is already carried by actions.date_anchor_action_id, so R8
// does not re-derive it (drafting resolution, stated in the packet report).
//
// Split mirrors lib/mapping/map-corpus.js: planLinks is PURE; emitLinksPlanSql
// renders the identical plan as idempotent SQL for the Supabase MCP path.

'use strict';

const { linkLineageKey, deterministicUuid } = require('../mapping/lineage');
const { sortActions } = require('./tracks');

const LINKS_RESOLVER_VERSION = 'links-v1.0.0';

// Actions that can sit on a supersession/response chain as "proposals".
const PROPOSAL_TYPES = new Set(['ioi_submitted', 'counterproposal_made', 'match_right_exercised']);

function attrOf(action, key) {
  if (action.attrs && action.attrs[key] !== undefined) return action.attrs[key];
  if (action[key] !== undefined) return action[key];
  return undefined;
}

/** Identity of the acting side: sorted actor-role party ids. */
function actorKey(action) {
  const actors = (action.participants || []).filter((p) => p.role === 'actor');
  const pool = actors.length ? actors : action.participants || [];
  return pool.map((p) => p.party_id).sort().join('|');
}

function latest(list) {
  return list.length ? list[list.length - 1] : null;
}

/**
 * PURE R8 planner for one deal.
 * @param {string} dealId
 * @param {Array} actions - planned-action rows (map-corpus shape; sorted here)
 * @param {object} [opts]
 * @param {Array} [opts.retells] - carried mention->occurrence references:
 *   [{from, to, confidence}] by action id (map-corpus preserves the substrate;
 *   R8 re-emits them so the link set is complete in one pass).
 * @param {object} [opts.runMeta] {runId}
 */
function planLinks(dealId, actions, opts = {}) {
  const ordered = sortActions(actions);
  const byId = new Map(actions.map((a) => [a.id, a]));
  const refOf = (a) => a.lineage_key || a.id;
  const links = [];
  const notes = [];
  const seen = new Set();

  function emit(from, type, to, confidence, why) {
    if (!from || !to || from === to) return;
    const lineage = linkLineageKey(refOf(from), type, refOf(to));
    if (seen.has(lineage)) return;
    seen.add(lineage);
    links.push({
      from_action_id: from.id,
      from_action_ref: refOf(from),
      link_type: type,
      target_kind: 'action',
      to_action_id: to.id,
      to_action_ref: refOf(to),
      confidence,
      lineage_key: lineage,
      why: why || null,
    });
  }

  const proposals = []; // chronological proposal actions
  const notices = []; // superior_proposal_notice_given
  const deadlines = []; // deadline_imposed

  for (const a of ordered) {
    const myActors = actorKey(a);

    if (a.action_type === 'ioi_submitted') {
      // supersedes: a revised proposal replaces the SAME party's latest prior
      // proposal (round number = chain length). Initial bids supersede nothing.
      if (attrOf(a, 'revision') === 'revised') {
        const prior = latest(proposals.filter((p) => actorKey(p) === myActors));
        if (prior) emit(a, 'supersedes', prior, 0.9, 'revised proposal supersedes same party’s prior proposal');
        else notes.push(`ioi ${a.id} marked revised but no prior proposal by the same party — supersedes omitted (conservative)`);
      }
    }

    if (a.action_type === 'counterproposal_made' || a.action_type === 'proposal_response_given') {
      // responds_to: nearest prior proposal from the OTHER side.
      const prior = latest(proposals.filter((p) => actorKey(p) !== myActors));
      if (prior) emit(a, 'responds_to', prior, 0.9, 'answers the counterparty’s latest proposal');
      else notes.push(`${a.action_type} ${a.id}: no prior opposing proposal — responds_to omitted (conservative)`);
    }

    if (a.action_type === 'match_right_exercised') {
      // The Metsera Nov 7 triple (link-type verdict): responds_to the SCP
      // notice + supersedes own bid + MATCHES the competing topping bid.
      const notice = latest(notices);
      if (notice) emit(a, 'responds_to', notice, 0.9, 'match answers the superior-proposal notice');
      const own = latest(proposals.filter((p) => actorKey(p) === myActors));
      if (own) emit(a, 'supersedes', own, 0.9, 'match supersedes the incumbent’s own prior bid');
      const topping = latest(
        proposals.filter(
          (p) => p.action_type === 'ioi_submitted' && attrOf(p, 'context') === 'topping' && actorKey(p) !== myActors
        )
      );
      if (topping) emit(a, 'matches', topping, 0.9, 'cross-thread counter matching the competing topping bid');
      else notes.push(`match_right_exercised ${a.id}: no prior topping ioi by another party — matches omitted (conservative)`);
    }

    if (a.action_type === 'deadline_lapsed') {
      // expires: the validity deadline that passed (deadline_imposed pairing,
      // amendments item 9). Nearest prior imposition only.
      const imposed = latest(deadlines);
      if (imposed) emit(a, 'expires', imposed, 0.9, 'imposed deadline passed without the demanded action');
      else notes.push(`deadline_lapsed ${a.id}: no prior deadline_imposed — expires omitted (conservative)`);
    }

    // conditioned_on: EXPLICIT reference only (the condition is itself a
    // recorded action, e.g. the press-release condition). Never inferred.
    const condRef = attrOf(a, 'conditioned_on_action_id');
    if (condRef) {
      const target = byId.get(condRef);
      if (target) emit(a, 'conditioned_on', target, 1, 'explicit condition reference');
      else notes.push(`action ${a.id}: conditioned_on_action_id '${condRef}' not found — link omitted`);
    }

    if (PROPOSAL_TYPES.has(a.action_type)) proposals.push(a);
    if (a.action_type === 'superior_proposal_notice_given') notices.push(a);
    if (a.action_type === 'deadline_imposed') deadlines.push(a);
  }

  // retells: carried through from the mention/occurrence substrate (recap /
  // pluperfect_backstory references) — passthrough with existence checks only.
  for (const r of opts.retells || []) {
    const from = byId.get(r.from);
    const to = byId.get(r.to);
    if (!from || !to) {
      notes.push(`retell ${r.from}->${r.to}: endpoint not in action set — omitted`);
      continue;
    }
    emit(from, 'retells', to, r.confidence != null ? r.confidence : 1, 'mention-level retelling (recap analytics + dedup)');
  }

  const countsByType = {};
  for (const l of links) countsByType[l.link_type] = (countsByType[l.link_type] || 0) + 1;

  return {
    dealId,
    resolverVersion: LINKS_RESOLVER_VERSION,
    links,
    counts: { actions_in: actions.length, links: links.length, by_type: countsByType },
    notes,
    runId: opts.runMeta ? opts.runMeta.runId || null : null,
  };
}

/* ------------------------------ SQL emission ------------------------------ */

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const qn = (v) => (v === null || v === undefined ? 'null' : String(v));
const qj = (v) => (v === null || v === undefined ? `'{}'::jsonb` : `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`);

/**
 * Render one deal's R8 plan as idempotent SQL (mirrors map-corpus emitPlanSql
 * link emission): inserts are lineage-guarded so re-runs are no-ops; every
 * insert appends an l2_revisions row under the version-unique constraint.
 * from/to action ids must be persisted actions.id uuids.
 */
function emitLinksPlanSql(plan, { runId } = {}) {
  const run = runId || plan.runId || deterministicUuid(`run:${plan.dealId}:${plan.resolverVersion}`);
  const causeRef = `link-resolver ${plan.resolverVersion}`;
  const out = [];
  out.push(`-- R8 links for deal ${plan.dealId} (${plan.resolverVersion})`);
  out.push(`-- GENERATED by lib/resolve/links.js emitLinksPlanSql — idempotent; safe to re-run.`);
  out.push('begin;');
  out.push('');
  out.push(
    `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, finished_at, status, output_counts, notes)\n` +
      `values (${q(run)}, 'resolve', ${q(plan.dealId)}, ${qj({})}, ${q(plan.resolverVersion)}, now(), 'ok', ${qj(plan.counts)}, 'link-resolver (sql-out)')\n` +
      `on conflict (run_id) do nothing;`
  );
  out.push('');
  for (const l of plan.links) {
    out.push(
      `insert into action_links (from_action_id, link_type, target_kind, to_action_id, confidence, lineage_key, produced_by_run_id)\n` +
        `select ${q(l.from_action_id)}, ${q(l.link_type)}, 'action', ${q(l.to_action_id)}, ${qn(l.confidence)}, ${q(l.lineage_key)}, ${q(run)}\n` +
        `where not exists (select 1 from action_links x where x.lineage_key = ${q(l.lineage_key)} and x.superseded_by_id is null and x.superseded_at is null);`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'action_links', al.id::text, al.row_version, to_jsonb(al), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from action_links al where al.lineage_key = ${q(l.lineage_key)} and al.superseded_by_id is null and al.superseded_at is null\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );
  }
  out.push('');
  out.push('commit;');
  out.push('');
  return out.join('\n');
}

module.exports = {
  LINKS_RESOLVER_VERSION,
  planLinks,
  emitLinksPlanSql,
  actorKey,
};
