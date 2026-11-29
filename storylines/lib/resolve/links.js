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
// v1.4 rules added for the live run (docs/spec/research/taxonomy-v1.4-proposal.md):
//   Theme 1 R-CONTENT — every proposal_response_given / counterproposal_made
//     gets an `implements` link to the nearest preceding
//     board_determination_made / board_authorized_action in the same
//     deal + thread, so the conveyed board content is one hop away.
//   Theme 2 item 2 — requested-vs-given: diligence_access_granted /
//     diligence_information_provided link `responds_to` the nearest preceding
//     diligence_request_issued in the same deal + thread that shares a party.
//   Theme 4 / Theme 2 item 3 — co-emission: actions emitted from ONE
//     utterance (identical filing_version_id + char_start + char_end) link
//     `concurrent_with`, restricted to the registered co-emission pairings.
//
// THREAD PROXY (drafting resolution, stated in the packet report): the v5
// `actions` table carries no thread_id / paragraph_id column (verified
// against the live schema — II.2's enumerated columns have none), so "same
// thread" is evaluated as (deal_id, filing_version_id): the narrative unit a
// Background section occupies. Rows missing filing_version_id (synthetic
// fixture rows) fall back to deal scope only.
//
// Split mirrors lib/mapping/map-corpus.js: planLinks is PURE; emitLinksPlanSql
// renders the identical plan as idempotent SQL for the Supabase MCP path.

'use strict';

const { linkLineageKey, deterministicUuid } = require('../mapping/lineage');
const { sortActions } = require('./tracks');

const LINKS_RESOLVER_VERSION = 'links-v1.0.0';

// Actions that can sit on a supersession/response chain as "proposals".
const PROPOSAL_TYPES = new Set(['ioi_submitted', 'counterproposal_made', 'match_right_exercised']);

// R-CONTENT (v1.4 Theme 1).
const CONVEYANCE_TYPES = new Set(['proposal_response_given', 'counterproposal_made']);
const AUTHORIZATION_TYPES = new Set(['board_determination_made', 'board_authorized_action']);

// Requested-vs-given (v1.4 Theme 2 item 2).
const DILIGENCE_GIVEN_TYPES = new Set(['diligence_access_granted', 'diligence_information_provided']);

// Registered co-emission pairings (v1.4 Theme 4 co-emission rule + Theme 2
// item 3 reject_but_engage). Unordered type pairs, keyed 'a|b' with the pair
// sorted, so lookup is direction-free. NOTHING outside this list is linked:
// co-location in one span is necessary but not sufficient.
const CO_EMISSION_PAIRS = new Set(
  [
    // Theme 4: an utterance that both responds and sets a deadline.
    ['deadline_imposed', 'proposal_response_given'],
    ['deadline_imposed', 'counterproposal_made'],
    ['deadline_imposed', 'ioi_submitted'],
    ['deadline_imposed', 'improvement_demanded'],
    ['deadline_imposed', 'bid_guidance_given'],
    ['deadline_imposed', 'process_update_given'],
    // Ben round-4 6c5d235e: a contractual notice conveyed alongside the
    // waiver document executed in the same utterance.
    ['process_update_given', 'document_executed'],
    ['superior_proposal_notice_given', 'document_executed'],
    // Theme 2 item 3, reject_but_engage: "price insufficient BUT here is
    // (limited) diligence".
    ['proposal_response_given', 'diligence_access_granted'],
    ['proposal_response_given', 'diligence_information_provided'],
    // BR-8 multi-payload family: price move plus its exclusivity ask.
    ['ioi_submitted', 'exclusivity_requested'],
    ['counterproposal_made', 'exclusivity_requested'],
  ].map((p) => p.slice().sort().join('|'))
);

function coEmissionPairAllowed(a, b) {
  return CO_EMISSION_PAIRS.has([a.action_type, b.action_type].sort().join('|'));
}

/**
 * Thread identity. See the header's THREAD PROXY resolution: no thread or
 * paragraph column exists on actions, so a thread is (deal, filing version).
 */
function threadKeyOf(action) {
  return `${action.deal_id ?? ''}|${action.filing_version_id ?? ''}`;
}

/** Span identity for co-emission: one utterance = one exact source span. */
function spanKeyOf(action) {
  if (!action.filing_version_id || action.char_start === null || action.char_start === undefined) return null;
  if (action.char_end === null || action.char_end === undefined) return null;
  return `${action.filing_version_id}|${action.char_start}|${action.char_end}`;
}

/** All party ids touching an action (any role). */
function partySet(action) {
  return new Set((action.participants || []).map((p) => p.party_id));
}

function shareParty(a, b) {
  const s = partySet(a);
  for (const p of partySet(b)) if (s.has(p)) return true;
  return false;
}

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
  const authorizations = []; // board_determination_made / board_authorized_action
  const diligenceRequests = []; // diligence_request_issued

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

    // R-CONTENT (v1.4 Theme 1): the conveyed board content is one hop away.
    // Nearest PRECEDING authorization in the same deal + thread; conservative
    // — no authorization in the thread means no link, never a cross-thread
    // guess.
    if (CONVEYANCE_TYPES.has(a.action_type)) {
      const thread = threadKeyOf(a);
      const auth = latest(authorizations.filter((x) => threadKeyOf(x) === thread));
      if (auth) {
        emit(a, 'implements', auth, 0.85, 'R-CONTENT: conveys the nearest preceding board determination/authorization');
      } else {
        notes.push(
          `R-CONTENT: ${a.action_type} ${a.id} has no preceding board_determination_made/board_authorized_action in thread ${thread} — implements omitted (conservative)`
        );
      }
    }

    // Requested-vs-given (v1.4 Theme 2 item 2): what was asked vs what was
    // given becomes a thread walk. Requires a shared party so an unrelated
    // counterparty's request is never answered by someone else's grant.
    if (DILIGENCE_GIVEN_TYPES.has(a.action_type)) {
      const thread = threadKeyOf(a);
      const req = latest(
        diligenceRequests.filter((x) => threadKeyOf(x) === thread && shareParty(x, a))
      );
      if (req) {
        emit(a, 'responds_to', req, 0.85, 'requested-vs-given: answers the counterparty’s diligence request');
      } else {
        notes.push(
          `requested-vs-given: ${a.action_type} ${a.id} has no preceding diligence_request_issued with a shared party in thread ${thread} — responds_to omitted (conservative)`
        );
      }
    }

    if (PROPOSAL_TYPES.has(a.action_type)) proposals.push(a);
    if (a.action_type === 'superior_proposal_notice_given') notices.push(a);
    if (a.action_type === 'deadline_imposed') deadlines.push(a);
    if (AUTHORIZATION_TYPES.has(a.action_type)) authorizations.push(a);
    if (a.action_type === 'diligence_request_issued') diligenceRequests.push(a);
  }

  /* ---- co-emission: concurrent_with over one-utterance action groups ---- */
  // Two actions are co-emitted iff they carry the IDENTICAL source span
  // (filing_version_id, char_start, char_end). Only the registered type
  // pairings link; the group's primary is the earliest (occurred_on, id) row
  // so the direction is deterministic under replay.
  const bySpan = new Map();
  for (const a of ordered) {
    const k = spanKeyOf(a);
    if (!k) continue;
    if (!bySpan.has(k)) bySpan.set(k, []);
    bySpan.get(k).push(a);
  }
  for (const [spanKey, group] of bySpan) {
    if (group.length < 2) continue;
    const sorted = group
      .slice()
      .sort((x, y) => String(x.occurred_on || '').localeCompare(String(y.occurred_on || '')) || String(x.id).localeCompare(String(y.id)));
    const primary = sorted[0];
    for (const other of sorted.slice(1)) {
      if (!coEmissionPairAllowed(primary, other)) {
        notes.push(
          `co-emission: ${other.action_type} + ${primary.action_type} share span ${spanKey} but the pair is not registered — concurrent_with omitted (conservative)`
        );
        continue;
      }
      emit(other, 'concurrent_with', primary, 0.9, 'co-emitted from one utterance (multi-payload discipline)');
    }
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
  threadKeyOf,
  spanKeyOf,
  CO_EMISSION_PAIRS,
  coEmissionPairAllowed,
};
