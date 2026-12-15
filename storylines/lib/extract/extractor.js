// WP3 extraction orchestrator.
// Pipeline per filing version: load normalized text -> pull extractable
// Background paragraphs (WP2's section_paragraphs) -> batch -> LLM ->
// defensive parse (retry once) -> deterministic three-part guard -> actor
// resolution -> insert events + event_actors + side tables with provenance.
//
// Non-negotiables honored:
// - every stored row carries (filing_version_id, char_start, char_end,
//   _extractor_version, _confidence)
// - guard failures are stored flagged `unverified`, never dropped
// - schema-invalid LLM rows that CANNOT be stored (bad enum, no span) are
//   logged to ingest_log stage='extract' — visible, not silent.

const { readStoredText } = require('../storage');
const { EXTRACTABLE_CLASSES } = require('../classify-paragraphs');
const { EXTRACTOR_VERSION } = require('./constants');
const { SYSTEM_PROMPT, buildBatchPrompt, RETRY_SUFFIX } = require('./prompts');
const { parseLlmJson, validateEvent } = require('./parse');
const { runGuard, locateSpan } = require('./guard');
const { parseDateExpression } = require('./dates');
const { createActorResolver } = require('./resolve-actors');
const { withRetry } = require('./retry');
const { batchKey } = require('./ledger');

const MAX_BATCH_PARAS = 6;
const MAX_BATCH_CHARS = 7000;

/**
 * Supabase call with transient-failure retry. The supabase client surfaces
 * network failures as thrown errors (fetch failed / socket hang up) and
 * PostgREST errors in-band as {error}; only the former are retried here —
 * in-band errors are usually permanent (constraint, enum, RLS) and are
 * handled by each call site.
 */
function sb(label, fn) {
  return withRetry(fn, {
    retries: 3,
    baseMs: 800,
    onRetry: (err, attempt, waitMs) => {
      console.error(`  db retry ${attempt} (${label}) in ${waitMs}ms: ${String(err.message).slice(0, 120)}`);
    },
  });
}

/** Greedy batching of paragraphs for one LLM call. Pure. */
function planBatches(paragraphs, { maxParas = MAX_BATCH_PARAS, maxChars = MAX_BATCH_CHARS } = {}) {
  const batches = [];
  let cur = [];
  let curChars = 0;
  for (const p of paragraphs) {
    const len = p.text.length;
    if (cur.length > 0 && (cur.length >= maxParas || curChars + len > maxChars)) {
      batches.push(cur);
      cur = [];
      curChars = 0;
    }
    cur.push(p);
    curChars += len;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** Normalize dates deterministically from the verbatim date_expression. */
function normalizeDates(event) {
  const parsed = parseDateExpression(event.date_expression);
  if (!parsed) return event;
  const out = { ...event };
  // A parseable expression is authoritative; the LLM's ISO values only
  // survive when they agree with (fall inside) the parsed range.
  const inRange = (d) => d && d >= parsed.start && d <= parsed.end;
  out.date_start = inRange(event.date_start) ? event.date_start : parsed.start;
  out.date_end = inRange(event.date_end) && (!out.date_start || event.date_end >= out.date_start)
    ? event.date_end
    : parsed.end;
  return out;
}

/**
 * Turn one parsed+validated LLM batch response into insertable row plans.
 * Pure — no DB, no LLM. Exported for fixture tests.
 * @param {Array<{char_start:number, char_end:number, text:string}>} batch
 * @param {{events: object[]}} parsed raw parse of the LLM response
 * @returns {{plans: object[], rejects: {reason:string, raw:object}[]}}
 */
function processBatchOutput(batch, parsed) {
  const plans = [];
  const rejects = [];
  for (const raw of parsed.events || []) {
    const v = validateEvent(raw, batch.length);
    if (!v.ok) {
      rejects.push({ reason: v.reason, raw });
      continue;
    }
    // v0.4.0: ungrounded positions/postures sub-rows (value not verbatim in
    // the span) were dropped by validateEvent — log them, never silently.
    for (const sr of v.side_rejects || []) {
      rejects.push({ reason: `${sr.kind}_${sr.reason}`, raw: sr.raw });
    }
    let event = normalizeDates(v.event);

    // Locate the cited span; the LLM's offsets are never trusted (we compute
    // our own from the immutable normalized text).
    const order = event.paragraph_index != null
      ? [batch[event.paragraph_index], ...batch.filter((_, i) => i !== event.paragraph_index)]
      : batch;
    let loc = null;
    for (const para of order) {
      loc = locateSpan(para.text, para.char_start, event.verbatim_span);
      if (loc) break;
    }

    const guard = runGuard(event);
    const reasons = [...guard.reasons];
    let charStart;
    let charEnd;
    if (loc) {
      charStart = loc.char_start;
      charEnd = loc.char_end;
    } else {
      // Cited text not found in source — a hallucinated quote. Pin provenance
      // to the paragraph it claimed and flag; never drop.
      const para = event.paragraph_index != null ? batch[event.paragraph_index] : batch[0];
      charStart = para.char_start;
      charEnd = para.char_end;
      reasons.unshift('span_not_found_in_source');
    }

    plans.push({
      event,
      char_start: charStart,
      char_end: charEnd,
      passed: reasons.length === 0,
      unverified_reason: reasons.length ? reasons.join(';') : null,
    });
  }
  return { plans, rejects };
}

async function logExtract(client, filingVersionId, status, payload) {
  const { error } = await client.from('ingest_log').insert({
    stage: 'extract',
    status,
    reason: typeof payload === 'string' ? payload : JSON.stringify(payload).slice(0, 4000),
    filing_version_id: filingVersionId,
  });
  if (error) console.error(`ingest_log write failed: ${error.message}`);
}

async function callLlm(backend, ctx, batch) {
  const prompt = buildBatchPrompt(ctx, batch);
  let raw = await backend.complete({ system: SYSTEM_PROMPT, prompt });
  let parsed = parseLlmJson(raw);
  if (!parsed) {
    raw = await backend.complete({ system: SYSTEM_PROMPT, prompt: prompt + RETRY_SUFFIX });
    parsed = parseLlmJson(raw);
  }
  return parsed; // null after one retry -> caller logs parse_failure
}

/** Merge-upsert price_terms: only fill columns that are currently null. */
async function upsertPriceTerms(client, dealId, pt, sourceEventId, confidence) {
  const { data: existing, error: selErr } = await client
    .from('price_terms').select('*').eq('deal_id', dealId).maybeSingle();
  if (selErr) throw new Error(`price_terms select failed: ${selErr.message}`);
  const payload = {
    per_share_cash: pt.per_share_cash,
    per_share_stock_ratio: pt.per_share_stock_ratio,
    cvr_present: pt.cvr_present,
    cvr_max_value: pt.cvr_max_value,
    implied_value_incl_cvr: pt.implied_value_incl_cvr,
    collar_present: pt.collar_present,
    structure_notes: pt.structure_notes ? { notes: pt.structure_notes } : null,
    _source_event_id: sourceEventId,
    _extractor_version: EXTRACTOR_VERSION,
    _confidence: confidence,
  };
  if (!existing) {
    const { error } = await client.from('price_terms').insert({ deal_id: dealId, ...payload });
    if (error) throw new Error(`price_terms insert failed: ${error.message}`);
    return 'inserted';
  }
  const patch = {};
  for (const [k, val] of Object.entries(payload)) {
    if (val == null || val === false) continue;
    if (existing[k] == null || existing[k] === false) patch[k] = val;
  }
  if (Object.keys(patch).length === 0) return 'unchanged';
  patch._extractor_version = EXTRACTOR_VERSION;
  const { error } = await client.from('price_terms').update(patch).eq('deal_id', dealId);
  if (error) throw new Error(`price_terms update failed: ${error.message}`);
  return 'updated';
}

/**
 * Apply one batch's parsed LLM output to the DB. Idempotent: events go
 * through upsert/ignoreDuplicates on the (filing_version_id, char_start,
 * char_end, event_type, _extractor_version) unique constraint; child rows are
 * only written for newly inserted events, so replaying a batch never
 * duplicates rows. The key is scoped per extractor version (WP7): a
 * re-extraction under a bumped version inserts fresh rows, and
 * lib/feedback/reextract.js supersedes the old version's rows afterwards.
 * Throws on permanent DB errors — the caller quarantines the batch.
 */
async function applyBatch({ client, ctx, filingVersionId, batch, parsed, resolver, stats }) {
  const { plans, rejects } = processBatchOutput(batch, parsed);
  for (const rej of rejects) {
    stats.rejects += 1;
    stats.reject_reasons[rej.reason] = (stats.reject_reasons[rej.reason] || 0) + 1;
    await logExtract(client, filingVersionId, 'reject', { reason: rej.reason, raw: rej.raw });
  }
  if (plans.length === 0) return;

  // Bulk upsert all events for this batch in one round trip. With
  // ignoreDuplicates, only newly inserted rows come back.
  const eventRows = plans.map((plan) => ({
    deal_id: ctx.dealId,
    filing_version_id: filingVersionId,
    char_start: plan.char_start,
    char_end: plan.char_end,
    event_type: plan.event.event_type,
    date_start: plan.event.date_start,
    date_end: plan.event.date_end,
    date_expression: plan.event.date_expression,
    verbatim_span: plan.event.verbatim_span,
    narrative_summary: plan.event.narrative_summary,
    price_per_share: plan.event.price_per_share,
    price_total_usd: plan.event.price_total_usd,
    price_note: plan.event.price_note,
    channel: plan.event.channel,
    agreement_type: plan.event.agreement_type,
    mention_kind: plan.event.is_background_statement ? 'background_statement' : 'narration',
    hallucination_check_passed: plan.passed,
    unverified_reason: plan.unverified_reason,
    _extractor_version: EXTRACTOR_VERSION,
    _confidence: plan.event.confidence,
  }));
  const inserted = await sb('events upsert', () => client
    .from('events')
    .upsert(eventRows, { onConflict: 'filing_version_id,char_start,char_end,event_type,_extractor_version', ignoreDuplicates: true })
    .select('id, char_start, char_end, event_type'));
  if (inserted.error) throw new Error(`events insert failed: ${inserted.error.message}`);
  const planKey = (r) => `${r.char_start}|${r.char_end}|${r.event_type}`;
  const newIds = new Map((inserted.data || []).map((r) => [planKey(r), r.id]));

  const eaRows = [];
  const relRows = [];
  const tfRows = [];
  const caRows = [];
  for (const plan of plans) {
    const e = plan.event;
    const key = planKey({ char_start: plan.char_start, char_end: plan.char_end, event_type: e.event_type });
    const eventId = newIds.get(key);
    if (!eventId) {
      stats.events_duplicate += 1; // idempotent re-run or in-batch duplicate
      continue;
    }
    newIds.delete(key);
    stats.events_stored += 1;
    stats.event_types[e.event_type] = (stats.event_types[e.event_type] || 0) + 1;
    if (plan.passed) stats.verified += 1;
    else {
      stats.unverified += 1;
      for (const r of plan.unverified_reason.split(';')) {
        stats.unverified_reasons[r] = (stats.unverified_reasons[r] || 0) + 1;
      }
    }

    const actorIds = new Map();
    for (const a of e.actors) {
      const res = await resolver.resolve(a.name, a.role);
      if (res.created) stats.actors_created += 1;
      if (res.pseudonym) stats.pseudonyms_resolved += 1;
      actorIds.set(a.name, res.actorId);
      eaRows.push({
        event_id: eventId,
        actor_id: res.actorId,
        role: a.role,
        direction: a.direction,
        is_related_party: a.is_related_party,
        related_party_type: a.related_party_type,
        role_notes: a.role_notes,
      });
    }

    // v0.4.0 positions/postures staging: resolve payload actor names, then
    // stash the guarded payloads on the mention row (L1). The R4 resolver
    // materializes the L2 positions/postures tables from these.
    if (e.positions.length || e.postures.length) {
      const resolveName = async (name) => {
        if (!name) return null;
        if (actorIds.has(name)) return actorIds.get(name);
        const res = await resolver.resolve(name, null);
        return res.actorId;
      };
      const positionsPayload = [];
      for (const p of e.positions) {
        positionsPayload.push({
          ...p,
          counterparty_actor_id: await resolveName(p.counterparty),
          proposed_by_actor_id: await resolveName(p.proposed_by),
          directed_at_actor_id: await resolveName(p.directed_at),
        });
      }
      const posturesPayload = [];
      for (const p of e.postures) {
        posturesPayload.push({
          ...p,
          actor_id: await resolveName(p.actor),
          directed_at_actor_id: await resolveName(p.directed_at),
        });
      }
      const { error: plErr } = await sb('positions payload update', () => client
        .from('events')
        .update({
          positions_payload: positionsPayload.length ? positionsPayload : null,
          postures_payload: posturesPayload.length ? posturesPayload : null,
        })
        .eq('id', eventId));
      if (plErr) throw new Error(`positions payload update failed: ${plErr.message}`);
      stats.position_rows += positionsPayload.length;
      stats.posture_rows += posturesPayload.length;
    }

    for (const rel of e.actor_relationships) {
      const aRes = actorIds.has(rel.actor_a)
        ? { actorId: actorIds.get(rel.actor_a) } : await resolver.resolve(rel.actor_a, null);
      const bRes = actorIds.has(rel.actor_b)
        ? { actorId: actorIds.get(rel.actor_b) } : await resolver.resolve(rel.actor_b, null);
      relRows.push({
        deal_id: ctx.dealId,
        actor_a_id: aRes.actorId,
        actor_b_id: bRes.actorId,
        relationship_type: rel.relationship_type,
        disclosed_status: rel.disclosed_status,
        cleared_by: rel.cleared_by,
        source_event_id: eventId,
        disclosed_date_start: e.date_start,
        disclosed_date_end: e.date_end,
        verbatim_span: e.verbatim_span,
        _extractor_version: EXTRACTOR_VERSION,
        _confidence: e.confidence,
      });
    }

    for (const tf of e.termination_fees) {
      tfRows.push({
        deal_id: ctx.dealId,
        direction: tf.direction,
        tier: tf.tier,
        amount_usd: tf.amount_usd,
        amount_pct_of_equity: tf.amount_pct_of_equity,
        trigger_description: tf.trigger_description,
        window_days: tf.window_days,
        source_event_id: eventId,
        verbatim_span: e.verbatim_span,
      });
    }

    for (const ca of e.contingent_arrangements) {
      const counterparty = ca.counterparty ? await resolver.resolve(ca.counterparty, null) : null;
      const beneficiary = ca.beneficiary ? await resolver.resolve(ca.beneficiary, null) : null;
      caRows.push({
        deal_id: ctx.dealId,
        arrangement_type: ca.arrangement_type,
        counterparty_actor_id: counterparty ? counterparty.actorId : null,
        beneficiary_actor_id: beneficiary ? beneficiary.actorId : null,
        signed_date_start: e.date_start,
        signed_date_end: e.date_end,
        payout_trigger: ca.payout_trigger,
        amount_usd: ca.amount_usd,
        disclosed_in_event_id: eventId,
        verbatim_span: e.verbatim_span,
        _extractor_version: EXTRACTOR_VERSION,
        _confidence: e.confidence,
      });
    }

    if (e.price_terms) {
      const result = await upsertPriceTerms(client, ctx.dealId, e.price_terms, eventId, e.confidence);
      if (result !== 'unchanged') stats.price_terms_writes += 1;
    }
  }

  // Child rows in one round trip per table (instead of one per row).
  const bulkInserts = [
    { table: 'event_actors', rows: eaRows, statKey: 'event_actor_rows' },
    { table: 'actor_relationships', rows: relRows, statKey: 'relationship_rows' },
    { table: 'termination_fees', rows: tfRows, statKey: 'termination_fee_rows' },
    { table: 'contingent_arrangements', rows: caRows, statKey: 'contingent_arrangement_rows' },
  ];
  for (const ins of bulkInserts) {
    if (ins.rows.length === 0) continue;
    const { error } = await sb(`${ins.table} insert`, () => client.from(ins.table).insert(ins.rows));
    if (error) throw new Error(`${ins.table} insert failed: ${error.message}`);
    stats[ins.statKey] += ins.rows.length;
  }
}

/**
 * Extract one filing version's Background section end-to-end.
 * @param {object} p
 * @param {object} p.client Supabase service-role client
 * @param {{name:string, model:string, complete:Function, concurrency?:number, batching?:{maxParas?:number, maxChars?:number}}} p.backend LLM backend
 * @param {string} p.filingVersionId
 * @param {{dealId:string, formType:string, filingDate:string, targetName?:string, acquirerName?:string}} p.ctx
 * @param {(msg:string)=>void} [p.onProgress]
 * @param {object} [p.ledger] run ledger from createRunLedger() — enables
 *   per-batch checkpoint/resume, progress reporting, and batch quarantine.
 *   Without it, behavior is a single-shot run (tests, ad-hoc extractions).
 */
async function extractFilingVersion({ client, backend, filingVersionId, ctx, onProgress = () => {}, ledger = null }) {
  const wallStart = Date.now();
  const stats = {
    filing_version_id: filingVersionId,
    deal_id: ctx.dealId,
    paragraphs: 0,
    batches: 0,
    batches_skipped: 0,
    batches_quarantined: 0,
    llm_calls: 0,
    parse_failures: 0,
    events_stored: 0,
    events_duplicate: 0,
    verified: 0,
    unverified: 0,
    unverified_reasons: {},
    rejects: 0,
    reject_reasons: {},
    event_types: {},
    actors_created: 0,
    pseudonyms_resolved: 0,
    event_actor_rows: 0,
    relationship_rows: 0,
    termination_fee_rows: 0,
    contingent_arrangement_rows: 0,
    position_rows: 0,
    posture_rows: 0,
    price_terms_writes: 0,
    llm_ms: 0,
    db_ms: 0,
    wall_ms: 0,
  };

  const { data: fv, error: fvErr } = await sb('filing_versions load', () => client
    .from('filing_versions')
    .select('id, normalized_text_url, section_map')
    .eq('id', filingVersionId)
    .single());
  if (fvErr) throw new Error(`filing_versions load failed: ${fvErr.message}`);
  if (!fv.section_map || !fv.section_map.background) {
    await logExtract(client, filingVersionId, 'skipped', 'no background section located');
    return stats;
  }

  const { data: paraRows, error: pErr } = await sb('section_paragraphs load', () => client
    .from('section_paragraphs')
    .select('para_index, char_start, char_end, classification')
    .eq('filing_version_id', filingVersionId)
    .eq('section_name', 'background')
    .order('para_index'));
  if (pErr) throw new Error(`section_paragraphs load failed: ${pErr.message}`);

  const normalizedText = await sb('normalized text download', () => readStoredText(client, fv.normalized_text_url));
  const paragraphs = (paraRows || [])
    .filter((r) => EXTRACTABLE_CLASSES.has(r.classification))
    .map((r) => ({
      char_start: r.char_start,
      char_end: r.char_end,
      text: normalizedText.slice(r.char_start, r.char_end),
    }));
  stats.paragraphs = paragraphs.length;

  const resolver = createActorResolver({
    client,
    dealId: ctx.dealId,
    log: (payload) => logExtract(client, filingVersionId, 'fuzzy_actor_match', payload),
  });

  const batches = planBatches(paragraphs, backend.batching || {});
  stats.batches = batches.length;
  const dealKey = ctx.targetName || ctx.dealId;
  const guardRate = () => (stats.events_stored ? Number((stats.verified / stats.events_stored).toFixed(3)) : null);

  const updateLedger = (extra = {}) => {
    if (!ledger) return;
    const done = stats.batches_skipped + stats._batches_applied;
    const elapsedS = (Date.now() - wallStart) / 1000;
    const remaining = stats.batches - done - stats.batches_quarantined;
    const rate = stats._batches_applied > 0 ? elapsedS / stats._batches_applied : null;
    ledger.updateDeal(dealKey, {
      deal_id: ctx.dealId,
      filing_version_id: filingVersionId,
      batches_total: stats.batches,
      batches_done: done,
      batches_quarantined: stats.batches_quarantined,
      events_stored: stats.events_stored,
      events_duplicate: stats.events_duplicate,
      verified: stats.verified,
      unverified: stats.unverified,
      guard_pass_rate: guardRate(),
      eta_s: rate != null && remaining > 0 ? Math.round(rate * remaining) : 0,
      ...extra,
    });
  };
  stats._batches_applied = 0;
  updateLedger({ status: 'running', started_at: new Date().toISOString() });

  // Fire LLM calls eagerly (the backend limiter enforces concurrency), then
  // apply results sequentially IN ORDER so actor resolution stays consistent
  // and each batch is checkpointed the moment its rows are durably written.
  const inFlight = batches.map((batch) => {
    const key = batchKey(batch);
    if (ledger && ledger.isBatchDone(filingVersionId, key)) {
      stats.batches_skipped += 1;
      return { batch, key, skipped: true, parsed: null, error: null, llm_ms: 0 };
    }
    stats.llm_calls += 1;
    const t0 = Date.now();
    return callLlm(backend, ctx, batch)
      .then((parsed) => ({ batch, key, skipped: false, parsed, error: null, llm_ms: Date.now() - t0 }))
      .catch((error) => ({ batch, key, skipped: false, parsed: null, error, llm_ms: Date.now() - t0 }));
  });

  for (const pending of inFlight) {
    const settled = await pending;
    if (settled.skipped) continue;
    const { batch, key, parsed, error, llm_ms } = settled;
    stats.llm_ms += llm_ms;
    if (error) {
      stats.parse_failures += 1;
      stats.batches_quarantined += 1;
      await logExtract(client, filingVersionId, 'llm_error', { message: String(error.message).slice(0, 500), batch_start: batch[0].char_start });
      if (ledger) ledger.quarantine({ kind: 'llm_error', deal: dealKey, filing_version_id: filingVersionId, batch_key: key, batch_start: batch[0].char_start, batch_paras: batch.length, error: String(error.message).slice(0, 500) });
      updateLedger();
      continue;
    }
    if (!parsed) {
      stats.parse_failures += 1;
      stats.batches_quarantined += 1;
      await logExtract(client, filingVersionId, 'parse_failure', { batch_start: batch[0].char_start, batch_paras: batch.length });
      if (ledger) ledger.quarantine({ kind: 'parse_failure', deal: dealKey, filing_version_id: filingVersionId, batch_key: key, batch_start: batch[0].char_start, batch_paras: batch.length });
      updateLedger();
      continue;
    }

    const tDb = Date.now();
    try {
      await applyBatch({ client, ctx, filingVersionId, batch, parsed, resolver, stats });
      stats.db_ms += Date.now() - tDb;
      stats._batches_applied += 1;
      if (ledger) ledger.markBatchDone(filingVersionId, key, { events: stats.events_stored, llm_ms });
      updateLedger();
      onProgress(`batch @${batch[0].char_start}: done (${Math.round(llm_ms / 1000)}s llm)`);
    } catch (err) {
      // Transient retries are exhausted by now — quarantine the batch and keep
      // the run alive. A re-run retries it (the checkpoint has no done mark).
      stats.db_ms += Date.now() - tDb;
      stats.batches_quarantined += 1;
      await logExtract(client, filingVersionId, 'batch_quarantined', { batch_start: batch[0].char_start, message: String(err.message).slice(0, 500) });
      if (ledger) ledger.quarantine({ kind: 'db_error', deal: dealKey, filing_version_id: filingVersionId, batch_key: key, batch_start: batch[0].char_start, batch_paras: batch.length, error: String(err.message).slice(0, 500) });
      updateLedger();
      onProgress(`batch @${batch[0].char_start}: QUARANTINED (${String(err.message).slice(0, 120)})`);
    }
  }

  stats.wall_ms = Date.now() - wallStart;
  updateLedger({ status: stats.batches_quarantined ? 'done_with_quarantine' : 'done', eta_s: 0 });
  delete stats._batches_applied;

  await logExtract(client, filingVersionId, 'ok', {
    extractor_version: EXTRACTOR_VERSION,
    backend: backend.name,
    model: backend.model,
    events_stored: stats.events_stored,
    verified: stats.verified,
    unverified: stats.unverified,
    rejects: stats.rejects,
    parse_failures: stats.parse_failures,
    batches_skipped: stats.batches_skipped,
    batches_quarantined: stats.batches_quarantined,
    llm_ms: stats.llm_ms,
    db_ms: stats.db_ms,
    wall_ms: stats.wall_ms,
  });
  return stats;
}

module.exports = {
  extractFilingVersion,
  processBatchOutput,
  planBatches,
  normalizeDates,
  MAX_BATCH_PARAS,
  MAX_BATCH_CHARS,
};
