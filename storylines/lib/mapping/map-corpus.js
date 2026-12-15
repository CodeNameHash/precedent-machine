// WP-V5-011 (step 6) — the corpus mapping resolver.
// Three versioned mechanisms (REBUILD-ROADMAP VII.3 step 6):
//   (a) type-level crosswalk       -> lib/mapping/crosswalk.js + db/crosswalk/
//   (b) row-merge for fan-in       -> planDealMapping merge pass (mentions
//       sharing filing_version + span/proposal_group collapse into ONE action
//       owning all the group's positions)
//   (c) adjudication pre-labeling  -> lib/mapping/prelabel.js (step-7 artifact)
//
// Split: planDealMapping is PURE (rows in, plan out — unit-testable, no DB);
// persistDealPlan writes one deal in ONE transaction (II.2) with lineage
// matching (matched rows KEEP ids), l2_revisions appends, and
// produced_by_run_id stamping; emitPlanSql renders the identical plan as
// idempotent SQL for application through the Supabase MCP (no pg connection),
// mirroring scripts/gen-vocab-seed-sql.js.

'use strict';

const {
  actionLineageKey,
  participantSetHash,
  childLineageKey,
  linkLineageKey,
  deterministicUuid,
  sanitizeQuote,
} = require('./lineage');
const { routeAttrs, dispositionOf } = require('./crosswalk');
const { prelabelOccurrence } = require('./prelabel');

const MAPPER_VERSION = 'mapping-v1.0.0';

// Legacy channel value split by amendments §C item 15.
const CHANNEL_RENAMES = { filing: 'sec_filing' };

const PRICE_TERM_KEYS = new Set(['price_per_share', 'aggregate_value', 'consideration_mix']);

/* ------------------------------ load side --------------------------------- */

/**
 * Read one deal's current L2 rows (occurrences + primary mentions + actors +
 * references + positions + postures). Source is Supabase L2, NOT the export
 * JSON (which drops event_type) — roadmap step 6 header.
 */
async function loadDealCorpus(client, dealId) {
  const occRes = await client.query(
    `select o.id, o.deal_id, o.event_type::text as event_type, o.date_kind,
            to_char(o.date_start, 'YYYY-MM-DD') as date_start,
            to_char(o.date_end, 'YYYY-MM-DD') as date_end,
            o.channel, o.primary_mention_id, dr.method as date_method
     from occurrences o
     left join date_resolutions dr on dr.occurrence_id = o.id
     where o.deal_id = $1 and o.superseded_at is null`,
    [dealId]
  );
  const occurrences = occRes.rows;

  const refRes = await client.query(
    `select er.mention_id, er.occurrence_id, er.reference_kind, er.matched_by,
            er.recapped_in_occurrence_id
     from event_references er
     join occurrences o on o.id = er.occurrence_id
     where o.deal_id = $1 and er.superseded_at is null and o.superseded_at is null`,
    [dealId]
  );
  const references = refRes.rows;

  const mentionIds = [
    ...new Set([...occurrences.map((o) => o.primary_mention_id), ...references.map((r) => r.mention_id)]),
  ];
  let mentions = [];
  if (mentionIds.length) {
    const mRes = await client.query(
      `select e.id, e.filing_version_id, e.char_start, e.char_end, e.verbatim_span,
              e.agreement_type, e.channel, e.hallucination_check_passed,
              e.unverified_reason, e._extractor_version,
              e._confidence::float8 as _confidence
       from events e where e.id = any($1::uuid[])`,
      [mentionIds]
    );
    mentions = mRes.rows.map((m) => ({ ...m, actors: [] }));
    const byId = new Map(mentions.map((m) => [m.id, m]));
    const aRes = await client.query(
      `select ea.event_id, ea.actor_id, ea.role::text as role, ea.direction
       from event_actors ea where ea.event_id = any($1::uuid[])`,
      [mentionIds]
    );
    for (const row of aRes.rows) {
      const m = byId.get(row.event_id);
      if (m) m.actors.push({ actor_id: row.actor_id, role: row.role, direction: row.direction });
    }
  }

  const posRes = await client.query(
    `select id, occurrence_id, mention_id, proposal_group_id, term_key, action_id, lineage_key
     from positions where deal_id = $1 and superseded_at is null`,
    [dealId]
  );
  const postRes = await client.query(
    `select id, occurrence_id, mention_id, posture_type, action_id, lineage_key
     from postures where deal_id = $1 and superseded_at is null`,
    [dealId]
  );

  return {
    dealId,
    occurrences,
    references,
    mentions,
    positions: posRes.rows,
    postures: postRes.rows,
  };
}

async function listDealIds(client) {
  const res = await client.query(
    `select distinct deal_id from occurrences where superseded_at is null order by deal_id`
  );
  return res.rows.map((r) => r.deal_id);
}

/* ------------------------------ plan side --------------------------------- */

function participantsFromMention(mention, roleMap) {
  const seen = new Set();
  const out = [];
  for (const a of mention.actors || []) {
    const role = roleMap[a.direction === null || a.direction === undefined ? 'null' : a.direction] || 'actor';
    const key = `${a.actor_id}:${role}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const side = /^target/.test(a.role || '') ? 'target' : /^bidder/.test(a.role || '') ? 'bidder' : null;
    out.push({
      party_id: a.actor_id,
      role,
      side,
      cardinality: 1,
      // preserve the wp1 actor_role (advisor kind etc.) — the fa_/lc_ type
      // collapse loses nothing because the kind lives here (crosswalk notes).
      cohort_note: a.role || null,
    });
  }
  return out;
}

function datesFromOccurrence(occ) {
  const out = { occurred_on: null, date_kind: occ.date_kind, date_lo: null, date_hi: null, date_method: occ.date_method || null };
  if (occ.date_kind === 'stated' || occ.date_kind === 'contained') {
    out.occurred_on = occ.date_start || null;
  } else if (occ.date_kind === 'interval') {
    out.date_lo = occ.date_start || null;
    out.date_hi = occ.date_end || null;
  }
  return out;
}

/**
 * Resolve the mapping target for one occurrence.
 * Returns {action_type, attrs, columns, pending, rule_ref, confidence,
 *          open_world, exceptions: []}.
 */
function targetFor(occ, mention, entry, crosswalk, { override, prelabel } = {}) {
  const disposition = dispositionOf(entry);
  const exceptions = [];

  if (disposition === 'drop') {
    return {
      action_type: 'open_world',
      attrs: {},
      columns: {},
      pending: false,
      open_world: entry.open_world,
      exceptions,
    };
  }

  let actionType;
  let attrsMap;
  let pending = false;
  let ruleRef = null;
  let confidence = null;

  if (disposition === 'adjudication') {
    if (override) {
      actionType = override.action_type;
      attrsMap = override.attrs || {};
      ruleRef = override.rule_ref || null;
    } else {
      const p = prelabel || prelabelOccurrence({ event_type: occ.event_type, verbatim_span: mention.verbatim_span });
      actionType = p.proposed_action_type;
      attrsMap = p.proposed_attrs || {};
      ruleRef = p.rule_ref;
      confidence = p.confidence;
      pending = true; // written, but flagged pending Ben's step-7 adjudication
    }
  } else {
    actionType = entry.action_type;
    attrsMap = { ...(entry.attrs || {}) };
  }

  const { columns, attrs } = routeAttrs(attrsMap);

  // Row-carried agreement_type / channel supplement static attrs, never
  // override them (a conflict flags the row — crosswalk agreement_signed note).
  if (mention.agreement_type) {
    if (columns.agreement_type && columns.agreement_type !== mention.agreement_type) {
      exceptions.push({
        kind: 'agreement_type_conflict',
        occurrence_id: occ.id,
        reason: `static ${columns.agreement_type} vs row ${mention.agreement_type}; static kept`,
      });
    } else if (!columns.agreement_type) {
      columns.agreement_type = mention.agreement_type;
    }
  }
  const rowChannel = mention.channel || occ.channel || null;
  if (!columns.channel && rowChannel) {
    columns.channel = CHANNEL_RENAMES[rowChannel] || rowChannel;
  }

  // BR-6: lifecycle keys win — an executed EXCLUSIVITY document is
  // exclusivity_granted, not document_executed.
  if (actionType === 'document_executed' && columns.agreement_type === 'exclusivity') {
    actionType = 'exclusivity_granted';
    delete columns.document_stage;
  }

  return { action_type: actionType, attrs, columns, pending, rule_ref: ruleRef, confidence, open_world: null, exceptions };
}

/**
 * PURE mapping planner for one deal.
 *
 * @param {object} corpus - shape of loadDealCorpus output
 * @param {object} crosswalk - validated crosswalk document
 * @param {object} [opts]
 * @param {object} [opts.overrides] - step-7 adjudication overrides keyed by
 *   occurrence_id: {action_type, attrs, rule_ref} (versioned crosswalk
 *   overrides — roadmap step 7).
 * @param {object} [opts.runMeta] - {runId} stamped onto planned rows.
 */
function planDealMapping(corpus, crosswalk, opts = {}) {
  const overrides = opts.overrides || {};
  const roleMapDefault = crosswalk.default_participant_role_mapping;
  const mentionById = new Map(corpus.mentions.map((m) => [m.id, m]));
  const positionsByOcc = new Map();
  for (const p of corpus.positions) {
    if (!p.occurrence_id) continue;
    if (!positionsByOcc.has(p.occurrence_id)) positionsByOcc.set(p.occurrence_id, []);
    positionsByOcc.get(p.occurrence_id).push(p);
  }
  const posturesByOcc = new Map();
  for (const p of corpus.postures) {
    if (!p.occurrence_id) continue;
    if (!posturesByOcc.has(p.occurrence_id)) posturesByOcc.set(p.occurrence_id, []);
    posturesByOcc.get(p.occurrence_id).push(p);
  }

  const exceptions = [];
  const adjudication = [];
  const seeds = []; // one per occurrence: pre-merge action seeds

  for (const occ of corpus.occurrences) {
    const entry = crosswalk.entries[occ.event_type];
    if (!entry) throw new Error(`no crosswalk entry for event_type '${occ.event_type}' (occurrence ${occ.id})`);
    const mention = mentionById.get(occ.primary_mention_id);
    if (!mention) {
      exceptions.push({ kind: 'missing_primary_mention', occurrence_id: occ.id, reason: 'primary mention not loaded' });
      continue;
    }
    const target = targetFor(occ, mention, entry, crosswalk, { override: overrides[occ.id] });
    exceptions.push(...target.exceptions);
    if (target.pending) {
      adjudication.push({
        occurrence_id: occ.id,
        deal: corpus.dealId,
        date: occ.date_start || null,
        old_event_type: occ.event_type,
        quote: sanitizeQuote(mention.verbatim_span),
        proposed_action_type: target.action_type,
        proposed_attrs: { ...target.attrs, ...target.columns },
        rule_ref: target.rule_ref,
        confidence: target.confidence,
      });
    }
    seeds.push({
      occ,
      mention,
      entry,
      target,
      positions: positionsByOcc.get(occ.id) || [],
      postures: posturesByOcc.get(occ.id) || [],
      participants: participantsFromMention(mention, entry.participant_role_mapping || roleMapDefault),
    });
  }

  /* ---- mechanism (b): row-merge for fan-in ---- */
  const mergeSeeds = seeds.filter((s) => dispositionOf(s.entry) === 'merge');
  const groups = new Map(); // group key -> [seed]
  const clustered = new Set();
  // proposal_group_id grouping first (the strong signal)
  for (const s of mergeSeeds) {
    const pg = [...new Set(s.positions.map((p) => p.proposal_group_id).filter(Boolean))].sort()[0];
    if (!pg) continue;
    const key = `pg|${s.mention.filing_version_id}|${s.target.action_type}|${pg}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
    clustered.add(s);
  }
  // span-overlap clustering for the rest (same fv + same target + overlap)
  const rest = mergeSeeds.filter((s) => !clustered.has(s));
  const byFvType = new Map();
  for (const s of rest) {
    const k = `${s.mention.filing_version_id}|${s.target.action_type}`;
    if (!byFvType.has(k)) byFvType.set(k, []);
    byFvType.get(k).push(s);
  }
  for (const [k, list] of byFvType) {
    list.sort((a, b) => a.mention.char_start - b.mention.char_start || a.mention.char_end - b.mention.char_end);
    let cluster = null;
    let clusterEnd = -1;
    let idx = 0;
    for (const s of list) {
      if (cluster && s.mention.char_start < clusterEnd) {
        cluster.push(s);
        clusterEnd = Math.max(clusterEnd, s.mention.char_end);
      } else {
        idx += 1;
        cluster = [s];
        clusterEnd = s.mention.char_end;
        groups.set(`span|${k}|${idx}`, cluster);
      }
    }
  }

  const seedToGroup = new Map();
  for (const [key, list] of groups) for (const s of list) seedToGroup.set(s, key);

  // Build planned actions: merged groups collapse to one; everything else 1:1.
  const planned = [];
  const occToAction = new Map(); // occurrence_id -> planned action
  const emitted = new Set();

  function primaryOf(list) {
    const priced = list.filter((s) => s.positions.some((p) => PRICE_TERM_KEYS.has(p.term_key)));
    const pool = priced.length ? priced : list;
    return pool.slice().sort(
      (a, b) =>
        a.mention.char_start - b.mention.char_start ||
        String(a.mention.id).localeCompare(String(b.mention.id))
    )[0];
  }

  function buildAction(list) {
    const primary = primaryOf(list);
    const charStart = Math.min(...list.map((s) => s.mention.char_start));
    const charEnd = Math.max(...list.map((s) => s.mention.char_end));
    const participants = [];
    const seenP = new Set();
    for (const s of list) {
      for (const p of s.participants) {
        const k = `${p.party_id}:${p.role}`;
        if (!seenP.has(k)) {
          seenP.add(k);
          participants.push(p);
        }
      }
    }
    const dates = datesFromOccurrence(primary.occ);
    const action = {
      deal_id: corpus.dealId,
      action_type: primary.target.action_type,
      attrs: primary.target.attrs,
      ...primary.target.columns,
      ...dates,
      filing_version_id: primary.mention.filing_version_id,
      char_start: charStart,
      char_end: charEnd,
      verbatim_span: sanitizeQuote(primary.mention.verbatim_span),
      confidence: primary.mention._confidence ?? null,
      guard_passed: Boolean(primary.mention.hallucination_check_passed) && !primary.target.pending,
      unverified_reason: primary.target.pending
        ? `pending_adjudication:${primary.target.rule_ref}${primary.mention.unverified_reason ? `;${primary.mention.unverified_reason}` : ''}`
        : primary.mention.unverified_reason || null,
      extractor_version: primary.mention._extractor_version || 'unknown',
      source_mention_ids: [...new Set(list.map((s) => s.mention.id))],
      participants,
      position_ids: list.flatMap((s) => s.positions.map((p) => p.id)),
      posture_ids: list.flatMap((s) => s.postures.map((p) => p.id)),
      occurrence_ids: list.map((s) => s.occ.id),
      merged_from: list.length,
      open_world: primary.target.open_world || null,
      pending_adjudication: primary.target.pending || false,
    };
    for (const s of list) occToAction.set(s.occ.id, action);
    return action;
  }

  for (const s of seeds) {
    if (emitted.has(s)) continue;
    const groupKey = seedToGroup.get(s);
    const list = groupKey ? groups.get(groupKey) : [s];
    for (const member of list) emitted.add(member);
    planned.push(buildAction(list));
  }

  /* ---- lineage keys: emission ordinal within exact span (II.2) ---- */
  const bySpan = new Map();
  for (const a of planned) {
    const k = `${a.filing_version_id}|${a.char_start}|${a.char_end}`;
    if (!bySpan.has(k)) bySpan.set(k, []);
    bySpan.get(k).push(a);
  }
  for (const list of bySpan.values()) {
    list.sort(
      (a, b) =>
        a.action_type.localeCompare(b.action_type) ||
        participantSetHash(a.participants).localeCompare(participantSetHash(b.participants)) ||
        String(a.source_mention_ids[0]).localeCompare(String(b.source_mention_ids[0]))
    );
    list.forEach((a, ordinal) => {
      a.emission_ordinal = ordinal;
      a.lineage_key = actionLineageKey(a, a.participants, ordinal);
      a.id = deterministicUuid(`action:${a.lineage_key}`);
    });
  }

  /* ---- retells links + reference mention folding (dedup preserved) ---- */
  const links = [];
  for (const ref of corpus.references) {
    const toAction = occToAction.get(ref.occurrence_id);
    if (!toAction) {
      exceptions.push({ kind: 'reference_unattached', mention_id: ref.mention_id, reason: 'occurrence not mapped' });
      continue;
    }
    if (!toAction.source_mention_ids.includes(ref.mention_id)) {
      toAction.source_mention_ids.push(ref.mention_id);
    }
    if (
      (ref.reference_kind === 'recap' || ref.reference_kind === 'pluperfect_backstory') &&
      ref.recapped_in_occurrence_id
    ) {
      const fromAction = occToAction.get(ref.recapped_in_occurrence_id);
      if (!fromAction) {
        exceptions.push({ kind: 'retell_container_unmapped', mention_id: ref.mention_id, reason: 'recapped_in occurrence not mapped' });
        continue;
      }
      if (fromAction === toAction) continue;
      links.push({
        from_lineage_key: fromAction.lineage_key,
        link_type: 'retells',
        target_kind: 'action',
        to_lineage_key: toAction.lineage_key,
        confidence: ref.matched_by === 'deterministic' ? 1 : 0.8,
        lineage_key: linkLineageKey(fromAction.lineage_key, 'retells', toAction.lineage_key),
      });
    }
  }
  // dedupe identical links
  const seenLinks = new Set();
  const dedupedLinks = links.filter((l) => {
    if (seenLinks.has(l.lineage_key)) return false;
    seenLinks.add(l.lineage_key);
    return true;
  });

  /* ---- positions / postures attachment plan + exception list ---- */
  const positionPlan = [];
  const posturePlan = [];
  for (const p of corpus.positions) {
    const action = p.occurrence_id ? occToAction.get(p.occurrence_id) : null;
    if (action) {
      positionPlan.push({
        id: p.id,
        action_lineage_key: action.lineage_key,
        lineage_key: childLineageKey(action.lineage_key, 'position', `${p.mention_id}|${p.term_key}|${p.id}`),
      });
    } else {
      // "zero orphans" is NOT the bar — occurrence_id is nullable by design;
      // every unattached row lands on the named exception list with a reason.
      exceptions.push({
        kind: 'position_unattached',
        position_id: p.id,
        reason: p.occurrence_id
          ? `occurrence ${p.occurrence_id} not current/mapped`
          : 'occurrence_id null by design (position outlived occurrence resolution)',
      });
    }
  }
  for (const p of corpus.postures) {
    const action = p.occurrence_id ? occToAction.get(p.occurrence_id) : null;
    if (action) {
      posturePlan.push({
        id: p.id,
        action_lineage_key: action.lineage_key,
        lineage_key: childLineageKey(action.lineage_key, 'posture', `${p.mention_id}|${p.posture_type}|${p.id}`),
      });
    } else {
      exceptions.push({
        kind: 'posture_unattached',
        posture_id: p.id,
        reason: p.occurrence_id
          ? `occurrence ${p.occurrence_id} not current/mapped`
          : 'occurrence_id null by design',
      });
    }
  }

  const openWorld = planned.filter((a) => a.action_type === 'open_world');
  const counts = {
    occurrences_in: corpus.occurrences.length,
    actions_out: planned.length,
    merged_away: planned.reduce((n, a) => n + (a.merged_from - 1), 0),
    fan_in_groups: planned.filter((a) => a.merged_from > 1).length,
    adjudication_pending: adjudication.length,
    open_world: openWorld.length,
    retells_links: dedupedLinks.length,
    positions_total: corpus.positions.length,
    positions_attached: positionPlan.length,
    postures_total: corpus.postures.length,
    postures_attached: posturePlan.length,
    participants: planned.reduce((n, a) => n + a.participants.length, 0),
    exceptions: exceptions.length,
  };

  return {
    dealId: corpus.dealId,
    mapperVersion: MAPPER_VERSION,
    crosswalkVersion: crosswalk.crosswalk_version,
    actions: planned,
    links: dedupedLinks,
    positions: positionPlan,
    postures: posturePlan,
    adjudication,
    exceptions,
    counts,
  };
}

/* ------------------------------ persist side ------------------------------ */

const ACTION_CONTENT_FIELDS = [
  'action_type', 'occurred_on', 'date_kind', 'date_lo', 'date_hi', 'date_method',
  'channel', 'valence', 'publicity', 'cause', 'agreement_type', 'document_stage',
  'filing_version_id', 'char_start', 'char_end', 'verbatim_span', 'confidence',
  'guard_passed', 'unverified_reason', 'extractor_version',
];

function actionContentEqual(existing, planned) {
  for (const f of ACTION_CONTENT_FIELDS) {
    const a = existing[f] === undefined ? null : existing[f];
    const b = planned[f] === undefined ? null : planned[f];
    if (String(a ?? '') !== String(b ?? '')) return false;
  }
  if (JSON.stringify(existing.attrs || {}) !== JSON.stringify(planned.attrs || {})) return false;
  const em = (existing.source_mention_ids || []).slice().sort().join(',');
  const pm = (planned.source_mention_ids || []).slice().sort().join(',');
  return em === pm;
}

async function appendRevision(client, table, rowId, rowVersion, rowJson, runId, causeRef) {
  await client.query(
    `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)
     values ($1, $2, $3, $4::jsonb, 'resolver', $5, $6)
     on conflict on constraint v5_l2_revisions_version_uq do nothing`,
    [table, String(rowId), rowVersion, JSON.stringify(rowJson), causeRef, runId]
  );
}

/**
 * Persist one deal's plan in ONE transaction (II.2: a crashed run leaves no
 * half-updated deal). Lineage matching: matched rows KEEP their id (fields
 * updated, row_version incremented, revision appended); unmatched old rows
 * are superseded (never deleted); unmatched new rows get new ids.
 */
async function persistDealPlan(client, plan, { runId }) {
  const causeRef = `corpus-mapping ${plan.mapperVersion} crosswalk ${plan.crosswalkVersion}`;
  await client.query('begin');
  try {
    const existingRes = await client.query(
      `select * from actions
       where deal_id = $1 and superseded_by_id is null and superseded_at is null`,
      [plan.dealId]
    );
    const byLineage = new Map(existingRes.rows.map((r) => [r.lineage_key, r]));
    const matchedIds = new Set();
    const idOf = new Map(); // lineage_key -> uuid

    for (const a of plan.actions) {
      const existing = byLineage.get(a.lineage_key);
      const values = {
        action_type: a.action_type,
        occurred_on: a.occurred_on,
        date_kind: a.date_kind,
        date_lo: a.date_lo,
        date_hi: a.date_hi,
        date_method: a.date_method,
        channel: a.channel || null,
        valence: a.valence || null,
        publicity: a.publicity || null,
        cause: a.cause || null,
        agreement_type: a.agreement_type || null,
        document_stage: a.document_stage || null,
        attrs: a.attrs || {},
        filing_version_id: a.filing_version_id,
        char_start: a.char_start,
        char_end: a.char_end,
        verbatim_span: a.verbatim_span,
        confidence: a.confidence,
        guard_passed: a.guard_passed,
        unverified_reason: a.unverified_reason,
        extractor_version: a.extractor_version,
        source_mention_ids: a.source_mention_ids,
      };
      if (existing) {
        matchedIds.add(existing.id);
        idOf.set(a.lineage_key, existing.id);
        if (!actionContentEqual(existing, { ...values, attrs: a.attrs })) {
          const upd = await client.query(
            `update actions set
               action_type=$2, occurred_on=$3, date_kind=$4, date_lo=$5, date_hi=$6,
               date_method=$7, channel=$8, valence=$9, publicity=$10, cause=$11,
               agreement_type=$12, document_stage=$13, attrs=$14::jsonb,
               verbatim_span=$15, confidence=$16, guard_passed=$17,
               unverified_reason=$18, extractor_version=$19,
               source_mention_ids=$20::uuid[],
               row_version = row_version + 1, produced_by_run_id=$21
             where id = $1
             returning row_version, to_jsonb(actions.*) as row`,
            [
              existing.id, values.action_type, values.occurred_on, values.date_kind,
              values.date_lo, values.date_hi, values.date_method, values.channel,
              values.valence, values.publicity, values.cause, values.agreement_type,
              values.document_stage, JSON.stringify(values.attrs), values.verbatim_span,
              values.confidence, values.guard_passed, values.unverified_reason,
              values.extractor_version, values.source_mention_ids, runId,
            ]
          );
          await appendRevision(client, 'actions', existing.id, upd.rows[0].row_version, upd.rows[0].row, runId, causeRef);
        }
      } else {
        const ins = await client.query(
          `insert into actions
             (id, lineage_key, deal_id, action_type, occurred_on, date_kind, date_lo,
              date_hi, date_method, channel, valence, publicity, cause, agreement_type,
              document_stage, attrs, filing_version_id, char_start, char_end,
              verbatim_span, confidence, guard_passed, unverified_reason,
              extractor_version, source_mention_ids, produced_by_run_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,
                   $17,$18,$19,$20,$21,$22,$23,$24,$25::uuid[],$26)
           returning row_version, to_jsonb(actions.*) as row`,
          [
            a.id, a.lineage_key, plan.dealId, values.action_type, values.occurred_on,
            values.date_kind, values.date_lo, values.date_hi, values.date_method,
            values.channel, values.valence, values.publicity, values.cause,
            values.agreement_type, values.document_stage, JSON.stringify(values.attrs),
            values.filing_version_id, values.char_start, values.char_end,
            values.verbatim_span, values.confidence, values.guard_passed,
            values.unverified_reason, values.extractor_version,
            values.source_mention_ids, runId,
          ]
        );
        idOf.set(a.lineage_key, a.id);
        await appendRevision(client, 'actions', a.id, ins.rows[0].row_version, ins.rows[0].row, runId, causeRef);
      }
    }

    // Supersede unmatched old current rows (never delete).
    for (const old of existingRes.rows) {
      if (matchedIds.has(old.id) || idOf.has(old.lineage_key)) continue;
      const upd = await client.query(
        `update actions set superseded_at = now(), superseded_reason = 'corpus-mapping-replay',
                row_version = row_version + 1, produced_by_run_id = $2
         where id = $1
         returning row_version, to_jsonb(actions.*) as row`,
        [old.id, runId]
      );
      await appendRevision(client, 'actions', old.id, upd.rows[0].row_version, upd.rows[0].row, runId, causeRef);
    }

    // Participants: reconcile per action (replace on change only).
    for (const a of plan.actions) {
      const actionId = idOf.get(a.lineage_key);
      const cur = await client.query(
        `select party_id, role, side, cardinality, cohort_note from action_participants where action_id = $1`,
        [actionId]
      );
      const curKey = cur.rows.map((r) => `${r.party_id}:${r.role}:${r.side ?? ''}`).sort().join('|');
      const newKey = a.participants.map((p) => `${p.party_id}:${p.role}:${p.side ?? ''}`).sort().join('|');
      if (curKey === newKey) continue;
      await client.query(`delete from action_participants where action_id = $1`, [actionId]);
      for (const p of a.participants) {
        const ins = await client.query(
          `insert into action_participants (action_id, party_id, role, side, cardinality, cohort_note)
           values ($1,$2,$3,$4,$5,$6)
           returning id, to_jsonb(action_participants.*) as row`,
          [actionId, p.party_id, p.role, p.side, p.cardinality || 1, p.cohort_note]
        );
        await appendRevision(client, 'action_participants', ins.rows[0].id, 1, ins.rows[0].row, runId, causeRef);
      }
    }

    // Links (retells) — lineage-matched like the other ledgers.
    for (const l of plan.links) {
      const fromId = idOf.get(l.from_lineage_key);
      const toId = idOf.get(l.to_lineage_key);
      if (!fromId || !toId) continue;
      const ex = await client.query(
        `select id from action_links where lineage_key = $1 and superseded_by_id is null and superseded_at is null`,
        [l.lineage_key]
      );
      if (ex.rows.length) continue;
      const ins = await client.query(
        `insert into action_links
           (from_action_id, link_type, target_kind, to_action_id, confidence, lineage_key, produced_by_run_id)
         values ($1,'retells','action',$2,$3,$4,$5)
         returning id, row_version, to_jsonb(action_links.*) as row`,
        [fromId, toId, l.confidence, l.lineage_key, runId]
      );
      await appendRevision(client, 'action_links', ins.rows[0].id, ins.rows[0].row_version, ins.rows[0].row, runId, causeRef);
    }

    // Positions / postures attachment (input_lineage: every mapped row).
    for (const p of plan.positions) {
      const actionId = idOf.get(p.action_lineage_key);
      const upd = await client.query(
        `update positions set action_id=$2, lineage_key=$3, produced_by_run_id=$4,
                row_version = row_version + 1
         where id = $1 and (action_id is distinct from $2 or lineage_key is distinct from $3)
         returning row_version, to_jsonb(positions.*) as row`,
        [p.id, actionId, p.lineage_key, runId]
      );
      if (upd.rows.length) {
        await appendRevision(client, 'positions', p.id, upd.rows[0].row_version, upd.rows[0].row, runId, causeRef);
      }
    }
    for (const p of plan.postures) {
      const actionId = idOf.get(p.action_lineage_key);
      const upd = await client.query(
        `update postures set action_id=$2, lineage_key=$3, produced_by_run_id=$4,
                row_version = row_version + 1
         where id = $1 and (action_id is distinct from $2 or lineage_key is distinct from $3)
         returning row_version, to_jsonb(postures.*) as row`,
        [p.id, actionId, p.lineage_key, runId]
      );
      if (upd.rows.length) {
        await appendRevision(client, 'postures', p.id, upd.rows[0].row_version, upd.rows[0].row, runId, causeRef);
      }
    }

    // open_world_candidates (triage state preserved on re-run).
    for (const a of plan.actions) {
      if (!a.open_world) continue;
      const actionId = idOf.get(a.lineage_key);
      await client.query(
        `insert into open_world_candidates (action_id, proposed_label, proposed_family, cluster_id)
         values ($1,$2,$3,$4)
         on conflict (action_id) do update
           set proposed_label = excluded.proposed_label,
               proposed_family = excluded.proposed_family`,
        [actionId, a.open_world.proposed_label, a.open_world.proposed_family, null]
      );
    }

    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}

/* ------------------------------ SQL emission ------------------------------ */

const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const qb = (v) => (v === null || v === undefined ? 'null' : v ? 'true' : 'false');
const qn = (v) => (v === null || v === undefined ? 'null' : String(v));
const qj = (v) => (v === null || v === undefined ? `'{}'::jsonb` : `${q(JSON.stringify(v))}::jsonb`);
const quuidArr = (a) =>
  !a || !a.length ? `'{}'::uuid[]` : `array[${a.map(q).join(', ')}]::uuid[]`;

const CURRENT = 'superseded_by_id is null and superseded_at is null';

/**
 * Render one deal's plan as idempotent SQL (Supabase-MCP-appliable; mirrors
 * scripts/gen-vocab-seed-sql.js). Re-running the file is a no-op for
 * unchanged content: upserts key on the v5_actions_lineage_current_uq partial
 * unique index, row_version bumps only when content differs, and every
 * l2_revisions insert is guarded by the (table,row_id,row_version) constraint.
 */
function emitPlanSql(plan, { runId } = {}) {
  const run = runId || deterministicUuid(`run:${plan.dealId}:${plan.mapperVersion}:${plan.crosswalkVersion}`);
  const causeRef = `corpus-mapping ${plan.mapperVersion} crosswalk ${plan.crosswalkVersion}`;
  const out = [];
  out.push(`-- corpus mapping for deal ${plan.dealId} (${plan.mapperVersion}, crosswalk ${plan.crosswalkVersion})`);
  out.push(`-- GENERATED by lib/mapping/map-corpus.js emitPlanSql — idempotent; safe to re-run.`);
  out.push('begin;');
  out.push('');
  out.push(
    `insert into pipeline_runs (run_id, stage, deal_id, input_refs, code_version, finished_at, status, output_counts, notes)\n` +
      `values (${q(run)}, 'resolve', ${q(plan.dealId)}, ${qj({ crosswalk_version: plan.crosswalkVersion })}, ${q(plan.mapperVersion)}, now(), 'ok', ${qj(plan.counts)}, 'corpus-mapping (sql-out)')\n` +
      `on conflict (run_id) do nothing;`
  );
  out.push('');

  const contentCols =
    `(actions.action_type, actions.occurred_on, actions.date_kind, actions.date_lo, actions.date_hi, actions.date_method, actions.channel, actions.valence, actions.publicity, actions.cause, actions.agreement_type, actions.document_stage, actions.attrs, actions.verbatim_span, actions.guard_passed, actions.unverified_reason, actions.source_mention_ids)`;
  const excludedCols =
    `(excluded.action_type, excluded.occurred_on, excluded.date_kind, excluded.date_lo, excluded.date_hi, excluded.date_method, excluded.channel, excluded.valence, excluded.publicity, excluded.cause, excluded.agreement_type, excluded.document_stage, excluded.attrs, excluded.verbatim_span, excluded.guard_passed, excluded.unverified_reason, excluded.source_mention_ids)`;

  for (const a of plan.actions) {
    out.push(
      `insert into actions\n` +
        `  (id, lineage_key, deal_id, action_type, occurred_on, date_kind, date_lo, date_hi, date_method,\n` +
        `   channel, valence, publicity, cause, agreement_type, document_stage, attrs,\n` +
        `   filing_version_id, char_start, char_end, verbatim_span, confidence, guard_passed,\n` +
        `   unverified_reason, extractor_version, source_mention_ids, produced_by_run_id)\n` +
        `values (${q(a.id)}, ${q(a.lineage_key)}, ${q(plan.dealId)}, ${q(a.action_type)}, ${q(a.occurred_on)}, ${q(a.date_kind)}, ${q(a.date_lo)}, ${q(a.date_hi)}, ${q(a.date_method)},\n` +
        `        ${q(a.channel || null)}, ${q(a.valence || null)}, ${q(a.publicity || null)}, ${q(a.cause || null)}, ${q(a.agreement_type || null)}, ${q(a.document_stage || null)}, ${qj(a.attrs || {})},\n` +
        `        ${q(a.filing_version_id)}, ${qn(a.char_start)}, ${qn(a.char_end)}, ${q(a.verbatim_span)}, ${qn(a.confidence)}, ${qb(a.guard_passed)},\n` +
        `        ${q(a.unverified_reason)}, ${q(a.extractor_version)}, ${quuidArr(a.source_mention_ids)}, ${q(run)})\n` +
        `on conflict (lineage_key) where superseded_by_id is null and superseded_at is null\n` +
        `do update set action_type = excluded.action_type, occurred_on = excluded.occurred_on, date_kind = excluded.date_kind,\n` +
        `  date_lo = excluded.date_lo, date_hi = excluded.date_hi, date_method = excluded.date_method,\n` +
        `  channel = excluded.channel, valence = excluded.valence, publicity = excluded.publicity, cause = excluded.cause,\n` +
        `  agreement_type = excluded.agreement_type, document_stage = excluded.document_stage, attrs = excluded.attrs,\n` +
        `  verbatim_span = excluded.verbatim_span, confidence = excluded.confidence, guard_passed = excluded.guard_passed,\n` +
        `  unverified_reason = excluded.unverified_reason, source_mention_ids = excluded.source_mention_ids,\n` +
        `  row_version = actions.row_version + 1, produced_by_run_id = excluded.produced_by_run_id\n` +
        `where ${contentCols} is distinct from ${excludedCols};`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'actions', a.id::text, a.row_version, to_jsonb(a), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from actions a where a.lineage_key = ${q(a.lineage_key)} and a.${CURRENT.replace(/ and /g, ' and a.')}\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );

    // participants: deterministic replace
    out.push(
      `delete from action_participants where action_id in\n` +
        `  (select id from actions where lineage_key = ${q(a.lineage_key)} and ${CURRENT});`
    );
    for (const p of a.participants) {
      const pid = deterministicUuid(`participant:${a.lineage_key}:${p.party_id}:${p.role}`);
      out.push(
        `insert into action_participants (id, action_id, party_id, role, side, cardinality, cohort_note)\n` +
          `select ${q(pid)}, a.id, ${q(p.party_id)}, ${q(p.role)}, ${q(p.side)}, ${qn(p.cardinality || 1)}, ${q(p.cohort_note)}\n` +
          `from actions a where a.lineage_key = ${q(a.lineage_key)} and a.${CURRENT.replace(/ and /g, ' and a.')};`
      );
      out.push(
        `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
          `select 'action_participants', ${q(pid)}, 1, to_jsonb(ap), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
          `from action_participants ap where ap.id = ${q(pid)}\n` +
          `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
      );
    }

    if (a.open_world) {
      out.push(
        `insert into open_world_candidates (action_id, proposed_label, proposed_family)\n` +
          `select a.id, ${q(a.open_world.proposed_label)}, ${q(a.open_world.proposed_family)}\n` +
          `from actions a where a.lineage_key = ${q(a.lineage_key)} and a.${CURRENT.replace(/ and /g, ' and a.')}\n` +
          `on conflict (action_id) do update set proposed_label = excluded.proposed_label, proposed_family = excluded.proposed_family;`
      );
    }
    out.push('');
  }

  for (const l of plan.links) {
    out.push(
      `insert into action_links (from_action_id, link_type, target_kind, to_action_id, confidence, lineage_key, produced_by_run_id)\n` +
        `select f.id, 'retells', 'action', t.id, ${qn(l.confidence)}, ${q(l.lineage_key)}, ${q(run)}\n` +
        `from actions f, actions t\n` +
        `where f.lineage_key = ${q(l.from_lineage_key)} and f.${CURRENT.replace(/ and /g, ' and f.')}\n` +
        `  and t.lineage_key = ${q(l.to_lineage_key)} and t.${CURRENT.replace(/ and /g, ' and t.')}\n` +
        `  and not exists (select 1 from action_links x where x.lineage_key = ${q(l.lineage_key)} and x.superseded_by_id is null and x.superseded_at is null);`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'action_links', al.id::text, al.row_version, to_jsonb(al), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from action_links al where al.lineage_key = ${q(l.lineage_key)} and al.superseded_by_id is null and al.superseded_at is null\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );
  }
  out.push('');

  for (const p of plan.positions) {
    out.push(
      `update positions p set action_id = a.id, lineage_key = ${q(p.lineage_key)}, produced_by_run_id = ${q(run)}, row_version = p.row_version + 1\n` +
        `from actions a where p.id = ${q(p.id)} and a.lineage_key = ${q(p.action_lineage_key)} and a.${CURRENT.replace(/ and /g, ' and a.')}\n` +
        `  and (p.action_id is distinct from a.id or p.lineage_key is distinct from ${q(p.lineage_key)});`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'positions', p.id::text, p.row_version, to_jsonb(p), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from positions p where p.id = ${q(p.id)} and p.action_id is not null\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );
  }
  for (const p of plan.postures) {
    out.push(
      `update postures p set action_id = a.id, lineage_key = ${q(p.lineage_key)}, produced_by_run_id = ${q(run)}, row_version = p.row_version + 1\n` +
        `from actions a where p.id = ${q(p.id)} and a.lineage_key = ${q(p.action_lineage_key)} and a.${CURRENT.replace(/ and /g, ' and a.')}\n` +
        `  and (p.action_id is distinct from a.id or p.lineage_key is distinct from ${q(p.lineage_key)});`
    );
    out.push(
      `insert into l2_revisions (table_name, row_id, row_version, row, cause, cause_ref, produced_by_run_id)\n` +
        `select 'postures', p.id::text, p.row_version, to_jsonb(p), 'resolver', ${q(causeRef)}, ${q(run)}\n` +
        `from postures p where p.id = ${q(p.id)} and p.action_id is not null\n` +
        `on conflict on constraint v5_l2_revisions_version_uq do nothing;`
    );
  }

  out.push('');
  out.push('commit;');
  out.push('');
  return out.join('\n');
}

/* ------------------------------ reporting -------------------------------- */

function formatCounts(plan) {
  const c = plan.counts;
  return [
    `deal ${plan.dealId}: ${c.occurrences_in} occurrences -> ${c.actions_out} actions`,
    `  fan-in: ${c.fan_in_groups} merge groups (${c.merged_away} rows merged away)`,
    `  adjudication pending: ${c.adjudication_pending}   open_world: ${c.open_world}   retells links: ${c.retells_links}`,
    `  positions: ${c.positions_attached}/${c.positions_total} attached   postures: ${c.postures_attached}/${c.postures_total} attached`,
    `  participants: ${c.participants}   exceptions: ${c.exceptions}`,
  ].join('\n');
}

module.exports = {
  MAPPER_VERSION,
  loadDealCorpus,
  listDealIds,
  planDealMapping,
  persistDealPlan,
  emitPlanSql,
  formatCounts,
  // exported for tests
  targetFor,
  datesFromOccurrence,
  participantsFromMention,
};
