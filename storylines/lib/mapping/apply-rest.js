// WP-V5-011 (step 6) — REST (PostgREST) applier for corpus-mapping plans.
//
// Applies a planDealMapping plan over Supabase HTTPS REST instead of a pg
// connection. No transactions are available over REST, so the applier relies
// on (a) deterministic ids/lineage keys — a crashed run re-applied converges
// to the same rows — and (b) a per-deal verify pass before the pipeline_runs
// receipt flips to 'ok' ('partial' on any mismatch, II.8 stage receipts).
//
// Write order respects FK dependencies:
//   pipeline_runs (status 'begun')
//   -> actions (lineage-key upsert; read-then-insert/patch because the
//      v5_actions_lineage_current_uq unique index is PARTIAL — Postgres
//      cannot infer it for a plain ON CONFLICT (lineage_key), so PostgREST
//      on_conflict=lineage_key fails; we match on lineage_key where
//      superseded_by_id/superseded_at are null ourselves)
//   -> action_participants
//   -> positions / postures attachment PATCHes
//   -> action_links
//   -> open_world_candidates (read-then-insert/patch so triage is preserved)
//   -> l2_revisions (INSERT only; the table is trigger-enforced append-only)
//   -> pipeline_runs receipt flip after verify.
//
// SECURITY: url + service key are EXPLICIT constructor params. This module
// never reads process.env (the session environment carries stale credentials
// for a different project) and never logs the key.

'use strict';

const { deterministicUuid } = require('./lineage');

const MAX_BATCH = 200; // rows per POST
const IN_CHUNK = 50; // ids per in.() filter (URL-length safety)
const PAGE = 1000; // rows per Range page

/* ------------------------------ REST client ------------------------------- */

class SupabaseRest {
  /** @param {string} url e.g. https://xyz.supabase.co  @param {string} serviceKey */
  constructor(url, serviceKey) {
    if (!url || !serviceKey) throw new Error('SupabaseRest requires explicit url + service key');
    this.base = `${url.replace(/\/$/, '')}/rest/v1`;
    this._key = serviceKey;
  }

  _headers(extra = {}) {
    return {
      apikey: this._key,
      Authorization: `Bearer ${this._key}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  async _request(method, pathq, opts = /** @type {{body?: any, headers?: any}} */ ({})) {
    const { body, headers } = opts;
    const res = await fetch(`${this.base}/${pathq}`, {
      method,
      headers: this._headers(headers),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = /** @type {Error & {status?: number, body?: string}} */ (
        new Error(`${method} ${pathq} -> HTTP ${res.status}: ${text.slice(0, 500)}`)
      );
      err.status = res.status;
      err.body = text;
      throw err;
    }
    return { status: res.status, contentRange: res.headers.get('content-range'), json: text ? JSON.parse(text) : null };
  }

  /** Paginated select of every matching row. */
  async selectAll(table, query) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { json } = await this._request('GET', `${table}?${query}`, {
        headers: { Range: `${from}-${from + PAGE - 1}` },
      });
      rows.push(...json);
      if (json.length < PAGE) break;
    }
    return rows;
  }

  /** Exact count without fetching rows. */
  async count(table, query) {
    const { contentRange } = await this._request('GET', `${table}?${query}`, {
      headers: { Range: '0-0', Prefer: 'count=exact' },
    });
    const m = /\/(\d+)$/.exec(contentRange || '');
    if (!m) throw new Error(`count(${table}): no content-range`);
    return Number(m[1]);
  }

  /** Batched INSERT returning the inserted representations. */
  async insert(table, rows, opts = /** @type {{onConflict?: string, ignoreDuplicates?: boolean, returning?: boolean}} */ ({})) {
    const { onConflict, ignoreDuplicates, returning = true } = opts;
    const out = [];
    for (let i = 0; i < rows.length; i += MAX_BATCH) {
      const batch = rows.slice(i, i + MAX_BATCH);
      const prefer = [returning ? 'return=representation' : 'return=minimal'];
      if (ignoreDuplicates) prefer.push('resolution=ignore-duplicates');
      const q = onConflict ? `${table}?on_conflict=${onConflict}&select=*` : `${table}?select=*`;
      const { json } = await this._request('POST', q, {
        body: batch,
        headers: { Prefer: prefer.join(',') },
      });
      if (returning && Array.isArray(json)) out.push(...json);
    }
    return out;
  }

  async patch(table, filterQuery, body, opts = /** @type {{returning?: boolean}} */ ({})) {
    const { returning = true } = opts;
    const { json } = await this._request('PATCH', `${table}?${filterQuery}&select=*`, {
      body,
      headers: { Prefer: returning ? 'return=representation' : 'return=minimal' },
    });
    return json;
  }

  async delete(table, filterQuery) {
    await this._request('DELETE', `${table}?${filterQuery}`, { headers: { Prefer: 'return=minimal' } });
  }

  /** in.() filter helper with chunking; returns concatenated rows. */
  async selectIn(table, column, values, restQuery) {
    const rows = [];
    for (let i = 0; i < values.length; i += IN_CHUNK) {
      const chunk = values.slice(i, i + IN_CHUNK);
      const q = `${column}=in.(${chunk.map((v) => `"${v}"`).join(',')})${restQuery ? `&${restQuery}` : ''}`;
      rows.push(...(await this.selectAll(table, q)));
    }
    return rows;
  }
}

/* ------------------------------ corpus load ------------------------------- */

/** REST mirror of loadDealCorpus (lib/mapping/map-corpus.js). */
async function loadDealCorpusRest(rest, dealId) {
  const occRows = await rest.selectAll(
    'occurrences',
    `deal_id=eq.${dealId}&superseded_at=is.null` +
      `&select=id,deal_id,event_type,date_kind,date_start,date_end,channel,primary_mention_id,date_resolutions(method)`
  );
  const occurrences = occRows.map((o) => ({
    id: o.id,
    deal_id: o.deal_id,
    event_type: o.event_type,
    date_kind: o.date_kind,
    date_start: o.date_start,
    date_end: o.date_end,
    channel: o.channel,
    primary_mention_id: o.primary_mention_id,
    date_method: o.date_resolutions ? o.date_resolutions.method : null,
  }));

  // event_references joined through current occurrences of this deal.
  // Two FKs point at occurrences (occurrence_id, recapped_in_occurrence_id) —
  // the embed must name the FK constraint or PostgREST returns HTTP 300.
  const refRows = await rest.selectAll(
    'event_references',
    `superseded_at=is.null&occ.deal_id=eq.${dealId}&occ.superseded_at=is.null` +
      `&select=mention_id,occurrence_id,reference_kind,matched_by,recapped_in_occurrence_id,` +
      `occ:occurrences!event_references_occurrence_id_fkey!inner(deal_id,superseded_at)`
  );
  const references = refRows.map(({ occ: _o, ...r }) => r);

  const mentionIds = [
    ...new Set([...occurrences.map((o) => o.primary_mention_id), ...references.map((r) => r.mention_id)]),
  ].filter(Boolean);

  // Mentions: pull the deal's events (smaller than an in.() sweep), then keep
  // the referenced ones; embed actors.
  const eventRows = await rest.selectAll(
    'events',
    `deal_id=eq.${dealId}` +
      `&select=id,filing_version_id,char_start,char_end,verbatim_span,agreement_type,channel,` +
      `hallucination_check_passed,unverified_reason,_extractor_version,_confidence,` +
      `event_actors(actor_id,role,direction)`
  );
  const wanted = new Set(mentionIds);
  const mentions = eventRows
    .filter((e) => wanted.has(e.id))
    .map((e) => ({
      id: e.id,
      filing_version_id: e.filing_version_id,
      char_start: e.char_start,
      char_end: e.char_end,
      verbatim_span: e.verbatim_span,
      agreement_type: e.agreement_type,
      channel: e.channel,
      hallucination_check_passed: e.hallucination_check_passed,
      unverified_reason: e.unverified_reason,
      _extractor_version: e._extractor_version,
      _confidence: e._confidence === null ? null : Number(e._confidence),
      actors: (e.event_actors || []).map((a) => ({ actor_id: a.actor_id, role: a.role, direction: a.direction })),
    }));

  const positions = await rest.selectAll(
    'positions',
    `deal_id=eq.${dealId}&superseded_at=is.null` +
      `&select=id,occurrence_id,mention_id,proposal_group_id,term_key,action_id,lineage_key,row_version`
  );
  const postures = await rest.selectAll(
    'postures',
    `deal_id=eq.${dealId}&superseded_at=is.null` +
      `&select=id,occurrence_id,mention_id,posture_type,action_id,lineage_key,row_version`
  );

  return { dealId, occurrences, references, mentions, positions, postures };
}

/* --------------------------- overrides adapter ---------------------------- */

// Attr keys safe to carry across a *changed* decision, per target family.
const CAUSE_TYPES = new Set([
  'discussions_paused',
  'discussions_terminated',
  'party_withdrew_from_process',
  'bid_withdrawn',
]);
const PUBLICITY_TYPES = new Set([
  'public_statement_issued',
  'transaction_announced',
  'media_report_published',
]);

/**
 * Adapt the round-1-shaped overrides document
 * ({overrides: [{occurrence_id, decided_action_type, ...}], accepted_ids: []})
 * into the {occurrence_id: {action_type, attrs, rule_ref}} map that
 * planDealMapping consumes. The adjudication-list rows supply the proposal
 * (for accepted ids) and the rule_ref/attrs context.
 */
function adaptOverrides(overridesDoc, adjudicationDoc) {
  const byId = new Map((adjudicationDoc.rows || []).map((r) => [r.occurrence_id, r]));
  const out = {};

  for (const id of overridesDoc.accepted_ids || []) {
    const row = byId.get(id);
    if (!row) throw new Error(`accepted_id ${id} not in adjudication-list`);
    out[id] = { action_type: row.proposed_action_type, attrs: { ...(row.proposed_attrs || {}) }, rule_ref: row.rule_ref };
  }

  for (const o of overridesDoc.overrides || []) {
    const row = byId.get(o.occurrence_id);
    if (!row) throw new Error(`override occurrence ${o.occurrence_id} not in adjudication-list`);
    const decided = o.decided_action_type;
    let attrs = {};
    if (decided === row.proposed_action_type) {
      attrs = { ...(row.proposed_attrs || {}) };
    } else {
      // Carry only family-safe attrs across a changed decision.
      const src = row.proposed_attrs || {};
      if (src.cause && CAUSE_TYPES.has(decided)) attrs.cause = src.cause;
      if (src.publicity && PUBLICITY_TYPES.has(decided)) attrs.publicity = src.publicity;
    }
    out[o.occurrence_id] = { action_type: decided, attrs, rule_ref: row.rule_ref };
  }

  return out;
}

/* ------------------------------ apply side -------------------------------- */

const ACTION_CONTENT_FIELDS = [
  'action_type', 'occurred_on', 'date_kind', 'date_lo', 'date_hi', 'date_method',
  'channel', 'valence', 'publicity', 'cause', 'agreement_type', 'document_stage',
  'filing_version_id', 'char_start', 'char_end', 'verbatim_span', 'confidence',
  'guard_passed', 'unverified_reason', 'extractor_version',
];

function actionDbRow(plan, a, runId) {
  return {
    id: a.id,
    lineage_key: a.lineage_key,
    deal_id: plan.dealId,
    action_type: a.action_type,
    occurred_on: a.occurred_on ?? null,
    date_kind: a.date_kind,
    date_lo: a.date_lo ?? null,
    date_hi: a.date_hi ?? null,
    date_method: a.date_method ?? null,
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
    produced_by_run_id: runId,
  };
}

function actionContentEqual(existing, plannedRow) {
  for (const f of ACTION_CONTENT_FIELDS) {
    const a = existing[f] === undefined ? null : existing[f];
    const b = plannedRow[f] === undefined ? null : plannedRow[f];
    if (String(a ?? '') !== String(b ?? '')) return false;
  }
  if (JSON.stringify(existing.attrs || {}) !== JSON.stringify(plannedRow.attrs || {})) return false;
  const em = (existing.source_mention_ids || []).slice().sort().join(',');
  const pm = (plannedRow.source_mention_ids || []).slice().sort().join(',');
  return em === pm;
}

function revisionRow(table, row, runId, causeRef) {
  const rowId = table === 'actions' || table === 'action_links' || table === 'action_participants'
    ? String(row.id)
    : String(row.id);
  return {
    table_name: table,
    row_id: rowId,
    row_version: row.row_version || 1,
    row,
    cause: 'resolver',
    cause_ref: causeRef,
    produced_by_run_id: runId,
  };
}

/**
 * Apply one deal's plan over REST. Returns {runId, verify} where verify is
 * {ok, checks: {...}}. The pipeline_runs receipt is flipped to 'ok' only when
 * every per-deal check matches; otherwise 'partial'.
 */
async function applyDealPlanRest(rest, plan, opts = /** @type {{runId?: string}} */ ({})) {
  const { runId: givenRunId } = opts;
  const runId = givenRunId || deterministicUuid(`run:${plan.dealId}:${plan.mapperVersion}:${plan.crosswalkVersion}:${Date.now()}`);
  const causeRef = `corpus-mapping ${plan.mapperVersion} crosswalk ${plan.crosswalkVersion}`;

  // 1. Stage receipt BEFORE writes (II.8).
  await rest.insert('pipeline_runs', [{
    run_id: runId,
    stage: 'resolve',
    deal_id: plan.dealId,
    input_refs: { crosswalk_version: plan.crosswalkVersion },
    code_version: plan.mapperVersion,
    status: 'begun',
    notes: 'corpus-mapping (rest-apply)',
  }], { returning: false });

  const revisions = [];

  try {
    // 2. Actions: read current, then insert / patch / supersede.
    const existing = await rest.selectAll(
      'actions',
      `deal_id=eq.${plan.dealId}&superseded_by_id=is.null&superseded_at=is.null&select=*`
    );
    const byLineage = new Map(existing.map((r) => [r.lineage_key, r]));
    const idOf = new Map();
    const toInsert = [];

    for (const a of plan.actions) {
      const row = actionDbRow(plan, a, runId);
      const cur = byLineage.get(a.lineage_key);
      if (cur) {
        idOf.set(a.lineage_key, cur.id);
        if (!actionContentEqual(cur, row)) {
          const { id: _id, lineage_key: _lk, deal_id: _dl, filing_version_id: _fv, char_start: _cs, char_end: _ce, ...patchable } = row;
          const upd = await rest.patch('actions', `id=eq.${cur.id}`, {
            ...patchable,
            row_version: cur.row_version + 1,
          });
          revisions.push(revisionRow('actions', upd[0], runId, causeRef));
        }
      } else {
        idOf.set(a.lineage_key, a.id);
        toInsert.push(row);
      }
    }
    const inserted = await rest.insert('actions', toInsert);
    for (const r of inserted) revisions.push(revisionRow('actions', r, runId, causeRef));

    // Supersede unmatched old current rows (never delete).
    const plannedKeys = new Set(plan.actions.map((a) => a.lineage_key));
    for (const old of existing) {
      if (plannedKeys.has(old.lineage_key)) continue;
      const upd = await rest.patch('actions', `id=eq.${old.id}`, {
        superseded_at: new Date().toISOString(),
        superseded_reason: 'corpus-mapping-replay',
        row_version: old.row_version + 1,
        produced_by_run_id: runId,
      });
      revisions.push(revisionRow('actions', upd[0], runId, causeRef));
    }

    // 3. Participants: reconcile per action (replace only on change).
    const actionIds = plan.actions.map((a) => idOf.get(a.lineage_key));
    const curParts = await rest.selectIn('action_participants', 'action_id', actionIds, 'select=*');
    const curByAction = new Map();
    for (const p of curParts) {
      if (!curByAction.has(p.action_id)) curByAction.set(p.action_id, []);
      curByAction.get(p.action_id).push(p);
    }
    const partInserts = [];
    for (const a of plan.actions) {
      const actionId = idOf.get(a.lineage_key);
      const cur = curByAction.get(actionId) || [];
      const curKey = cur.map((r) => `${r.party_id}:${r.role}:${r.side ?? ''}`).sort().join('|');
      const newKey = a.participants.map((p) => `${p.party_id}:${p.role}:${p.side ?? ''}`).sort().join('|');
      if (curKey === newKey) continue;
      if (cur.length) await rest.delete('action_participants', `action_id=eq.${actionId}`);
      for (const p of a.participants) {
        partInserts.push({
          id: deterministicUuid(`participant:${a.lineage_key}:${p.party_id}:${p.role}`),
          action_id: actionId,
          party_id: p.party_id,
          role: p.role,
          side: p.side,
          cardinality: p.cardinality || 1,
          cohort_note: p.cohort_note,
        });
      }
    }
    const partRows = await rest.insert('action_participants', partInserts);
    for (const r of partRows) revisions.push({ ...revisionRow('action_participants', r, runId, causeRef), row_version: 1 });

    // 4. Positions / postures attachment PATCHes.
    for (const [table, planned] of [['positions', plan.positions], ['postures', plan.postures]]) {
      const current = await rest.selectAll(
        table,
        `deal_id=eq.${plan.dealId}&superseded_at=is.null&select=id,action_id,lineage_key,row_version`
      );
      const curById = new Map(current.map((r) => [r.id, r]));
      for (const p of planned) {
        const actionId = idOf.get(p.action_lineage_key);
        const cur = curById.get(p.id);
        if (!cur) throw new Error(`${table} row ${p.id} vanished during apply`);
        if (cur.action_id === actionId && cur.lineage_key === p.lineage_key) continue;
        const upd = await rest.patch(table, `id=eq.${p.id}`, {
          action_id: actionId,
          lineage_key: p.lineage_key,
          produced_by_run_id: runId,
          row_version: cur.row_version + 1,
        });
        revisions.push(revisionRow(table, upd[0], runId, causeRef));
      }
    }

    // 5. Links (retells).
    if (plan.links.length) {
      const linkKeys = plan.links.map((l) => l.lineage_key);
      const curLinks = await rest.selectIn(
        'action_links', 'lineage_key', linkKeys,
        'superseded_by_id=is.null&superseded_at=is.null&select=lineage_key'
      );
      const have = new Set(curLinks.map((r) => r.lineage_key));
      const linkInserts = plan.links
        .filter((l) => !have.has(l.lineage_key))
        .map((l) => ({
          id: deterministicUuid(`link:${l.lineage_key}`),
          from_action_id: idOf.get(l.from_lineage_key),
          link_type: 'retells',
          target_kind: 'action',
          to_action_id: idOf.get(l.to_lineage_key),
          confidence: l.confidence,
          lineage_key: l.lineage_key,
          produced_by_run_id: runId,
        }))
        .filter((l) => l.from_action_id && l.to_action_id);
      const linkRows = await rest.insert('action_links', linkInserts);
      for (const r of linkRows) revisions.push(revisionRow('action_links', r, runId, causeRef));
    }

    // 6. open_world_candidates: read-then-insert/patch (preserves triage).
    const owActions = plan.actions.filter((a) => a.open_world);
    if (owActions.length) {
      const owIds = owActions.map((a) => idOf.get(a.lineage_key));
      const curOw = await rest.selectIn('open_world_candidates', 'action_id', owIds, 'select=action_id,proposed_label,proposed_family');
      const curOwBy = new Map(curOw.map((r) => [r.action_id, r]));
      const owInserts = [];
      for (const a of owActions) {
        const actionId = idOf.get(a.lineage_key);
        const cur = curOwBy.get(actionId);
        if (!cur) {
          owInserts.push({
            action_id: actionId,
            proposed_label: a.open_world.proposed_label,
            proposed_family: a.open_world.proposed_family,
          });
        } else if (cur.proposed_label !== a.open_world.proposed_label || cur.proposed_family !== a.open_world.proposed_family) {
          await rest.patch('open_world_candidates', `action_id=eq.${actionId}`, {
            proposed_label: a.open_world.proposed_label,
            proposed_family: a.open_world.proposed_family,
          }, { returning: false });
        }
      }
      await rest.insert('open_world_candidates', owInserts, { returning: false });
    }

    // 7. l2_revisions: INSERT only (append-only table), duplicate-version safe.
    await rest.insert('l2_revisions', revisions.map((r) => ({ ...r, row_version: r.row_version || (r.row && r.row.row_version) || 1 })), {
      onConflict: 'table_name,row_id,row_version',
      ignoreDuplicates: true,
      returning: false,
    });

    // 8. Per-deal verify, then flip the receipt.
    const verify = await verifyDealRest(rest, plan);
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: verify.ok ? 'ok' : 'partial',
      finished_at: new Date().toISOString(),
      output_counts: plan.counts,
      notes: verify.ok ? 'corpus-mapping (rest-apply)' : `corpus-mapping (rest-apply) verify mismatch: ${JSON.stringify(verify.mismatches).slice(0, 400)}`,
    }, { returning: false });

    return { runId, verify };
  } catch (err) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'failed',
      finished_at: new Date().toISOString(),
      notes: `corpus-mapping failed: ${String(err.message).slice(0, 450)}`,
    }, { returning: false }).catch(() => {});
    throw err;
  }
}

/** Per-deal post-apply verification against the plan. */
async function verifyDealRest(rest, plan) {
  const dealId = plan.dealId;
  const current = await rest.selectAll(
    'actions',
    `deal_id=eq.${dealId}&superseded_by_id=is.null&superseded_at=is.null&select=id,lineage_key,action_type,unverified_reason`
  );
  const checks = {};
  const mismatches = [];
  const expectKeys = new Set(plan.actions.map((a) => a.lineage_key));
  checks.actions = { expected: plan.actions.length, actual: current.length };
  const keysMatch = current.length === expectKeys.size && current.every((r) => expectKeys.has(r.lineage_key));
  if (!keysMatch) mismatches.push('actions lineage-key set');

  const pending = current.filter((r) => /^pending_adjudication:/.test(r.unverified_reason || '')).length;
  checks.pending_adjudication = { expected: plan.counts.adjudication_pending, actual: pending };
  if (pending !== plan.counts.adjudication_pending) mismatches.push('pending_adjudication');

  const actionIds = current.map((r) => r.id);
  const parts = await rest.selectIn('action_participants', 'action_id', actionIds, 'select=id');
  checks.participants = { expected: plan.counts.participants, actual: parts.length };
  if (parts.length !== plan.counts.participants) mismatches.push('participants');

  const posAttached = await rest.count('positions', `deal_id=eq.${dealId}&superseded_at=is.null&action_id=not.is.null&select=id`);
  checks.positions_attached = { expected: plan.counts.positions_attached, actual: posAttached };
  if (posAttached !== plan.counts.positions_attached) mismatches.push('positions_attached');

  const postAttached = await rest.count('postures', `deal_id=eq.${dealId}&superseded_at=is.null&action_id=not.is.null&select=id`);
  checks.postures_attached = { expected: plan.counts.postures_attached, actual: postAttached };
  if (postAttached !== plan.counts.postures_attached) mismatches.push('postures_attached');

  const linkKeys = plan.links.map((l) => l.lineage_key);
  const links = linkKeys.length
    ? await rest.selectIn('action_links', 'lineage_key', linkKeys, 'superseded_by_id=is.null&superseded_at=is.null&select=id')
    : [];
  checks.links = { expected: plan.links.length, actual: links.length };
  if (links.length !== plan.links.length) mismatches.push('links');

  const owExpected = plan.actions.filter((a) => a.open_world).length;
  const ow = actionIds.length
    ? (await rest.selectIn('open_world_candidates', 'action_id', actionIds, 'select=action_id')).length
    : 0;
  checks.open_world = { expected: owExpected, actual: ow };
  if (ow !== owExpected) mismatches.push('open_world');

  return { ok: mismatches.length === 0, checks, mismatches };
}

module.exports = {
  SupabaseRest,
  loadDealCorpusRest,
  adaptOverrides,
  applyDealPlanRest,
  verifyDealRest,
  actionDbRow,
  actionContentEqual,
};
