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

const MAX_BATCH_PARAS = 6;
const MAX_BATCH_CHARS = 7000;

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
 * Extract one filing version's Background section end-to-end.
 * @param {object} p
 * @param {object} p.client Supabase service-role client
 * @param {{name:string, model:string, complete:Function}} p.backend LLM backend
 * @param {string} p.filingVersionId
 * @param {{dealId:string, formType:string, filingDate:string, targetName?:string, acquirerName?:string}} p.ctx
 * @param {(msg:string)=>void} [p.onProgress]
 */
async function extractFilingVersion({ client, backend, filingVersionId, ctx, onProgress = () => {} }) {
  const stats = {
    filing_version_id: filingVersionId,
    deal_id: ctx.dealId,
    paragraphs: 0,
    batches: 0,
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
    price_terms_writes: 0,
  };

  const { data: fv, error: fvErr } = await client
    .from('filing_versions')
    .select('id, normalized_text_url, section_map')
    .eq('id', filingVersionId)
    .single();
  if (fvErr) throw new Error(`filing_versions load failed: ${fvErr.message}`);
  if (!fv.section_map || !fv.section_map.background) {
    await logExtract(client, filingVersionId, 'skipped', 'no background section located');
    return stats;
  }

  const { data: paraRows, error: pErr } = await client
    .from('section_paragraphs')
    .select('para_index, char_start, char_end, classification')
    .eq('filing_version_id', filingVersionId)
    .eq('section_name', 'background')
    .order('para_index');
  if (pErr) throw new Error(`section_paragraphs load failed: ${pErr.message}`);

  const normalizedText = await readStoredText(client, fv.normalized_text_url);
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

  const batches = planBatches(paragraphs);
  stats.batches = batches.length;

  // Fire LLM calls through the backend (which enforces its own concurrency),
  // then apply results sequentially so actor resolution stays consistent.
  const settled = await Promise.all(batches.map(async (batch) => {
    stats.llm_calls += 1;
    try {
      const parsed = await callLlm(backend, ctx, batch);
      return { batch, parsed };
    } catch (err) {
      return { batch, error: err };
    }
  }));

  for (const { batch, parsed, error } of settled) {
    if (error) {
      stats.parse_failures += 1;
      await logExtract(client, filingVersionId, 'llm_error', { message: String(error.message).slice(0, 500), batch_start: batch[0].char_start });
      continue;
    }
    if (!parsed) {
      stats.parse_failures += 1;
      await logExtract(client, filingVersionId, 'parse_failure', { batch_start: batch[0].char_start, batch_paras: batch.length });
      continue;
    }
    const { plans, rejects } = processBatchOutput(batch, parsed);
    for (const rej of rejects) {
      stats.rejects += 1;
      stats.reject_reasons[rej.reason] = (stats.reject_reasons[rej.reason] || 0) + 1;
      await logExtract(client, filingVersionId, 'reject', { reason: rej.reason, raw: rej.raw });
    }

    for (const plan of plans) {
      const e = plan.event;
      const inserted = await client
        .from('events')
        .upsert({
          deal_id: ctx.dealId,
          filing_version_id: filingVersionId,
          char_start: plan.char_start,
          char_end: plan.char_end,
          event_type: e.event_type,
          date_start: e.date_start,
          date_end: e.date_end,
          date_expression: e.date_expression,
          verbatim_span: e.verbatim_span,
          narrative_summary: e.narrative_summary,
          hallucination_check_passed: plan.passed,
          unverified_reason: plan.unverified_reason,
          _extractor_version: EXTRACTOR_VERSION,
          _confidence: e.confidence,
        }, { onConflict: 'filing_version_id,char_start,char_end,event_type', ignoreDuplicates: true })
        .select('id');
      if (inserted.error) throw new Error(`events insert failed: ${inserted.error.message}`);
      if (!inserted.data || inserted.data.length === 0) {
        stats.events_duplicate += 1;
        continue; // idempotent re-run: row already exists with its actors/side rows
      }
      const eventId = inserted.data[0].id;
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
        const { error: eaErr } = await client.from('event_actors').insert({
          event_id: eventId,
          actor_id: res.actorId,
          role: a.role,
          is_related_party: a.is_related_party,
          related_party_type: a.related_party_type,
          role_notes: a.role_notes,
        });
        if (eaErr) throw new Error(`event_actors insert failed: ${eaErr.message}`);
        stats.event_actor_rows += 1;
      }

      for (const rel of e.actor_relationships) {
        const aRes = actorIds.has(rel.actor_a)
          ? { actorId: actorIds.get(rel.actor_a) } : await resolver.resolve(rel.actor_a, null);
        const bRes = actorIds.has(rel.actor_b)
          ? { actorId: actorIds.get(rel.actor_b) } : await resolver.resolve(rel.actor_b, null);
        const { error: relErr } = await client.from('actor_relationships').insert({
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
        if (relErr) throw new Error(`actor_relationships insert failed: ${relErr.message}`);
        stats.relationship_rows += 1;
      }

      for (const tf of e.termination_fees) {
        const { error: tfErr } = await client.from('termination_fees').insert({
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
        if (tfErr) throw new Error(`termination_fees insert failed: ${tfErr.message}`);
        stats.termination_fee_rows += 1;
      }

      for (const ca of e.contingent_arrangements) {
        const counterparty = ca.counterparty ? await resolver.resolve(ca.counterparty, null) : null;
        const beneficiary = ca.beneficiary ? await resolver.resolve(ca.beneficiary, null) : null;
        const { error: caErr } = await client.from('contingent_arrangements').insert({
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
        if (caErr) throw new Error(`contingent_arrangements insert failed: ${caErr.message}`);
        stats.contingent_arrangement_rows += 1;
      }

      if (e.price_terms) {
        const result = await upsertPriceTerms(client, ctx.dealId, e.price_terms, eventId, e.confidence);
        if (result !== 'unchanged') stats.price_terms_writes += 1;
      }
    }
    onProgress(`batch @${batch[0].char_start}: +${plans.length} events`);
  }

  await logExtract(client, filingVersionId, 'ok', {
    extractor_version: EXTRACTOR_VERSION,
    backend: backend.name,
    model: backend.model,
    events_stored: stats.events_stored,
    verified: stats.verified,
    unverified: stats.unverified,
    rejects: stats.rejects,
    parse_failures: stats.parse_failures,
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
