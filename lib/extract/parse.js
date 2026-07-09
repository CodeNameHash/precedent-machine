// Defensive parsing + validation of LLM extractor output.

const {
  EVENT_TYPES, ACTOR_ROLES, RELATIONSHIP_TYPES, ARRANGEMENT_TYPES,
  TERMINATION_FEE_DIRECTIONS, TERMINATION_FEE_TIERS,
} = require('./constants');

const EVENT_TYPE_SET = new Set(EVENT_TYPES);
const ACTOR_ROLE_SET = new Set(ACTOR_ROLES);
const RELATIONSHIP_SET = new Set(RELATIONSHIP_TYPES);
const ARRANGEMENT_SET = new Set(ARRANGEMENT_TYPES);

/** Parse model text into {events: []}. Returns null when unparseable. */
function parseLlmJson(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  // Strip markdown fences the model sometimes adds despite instructions.
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/m.exec(s);
  if (fence) s = fence[1].trim();
  const attempts = [s];
  // Fall back to the outermost braces.
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) attempts.push(s.slice(first, last + 1));
  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed)) return { events: parsed };
        if (Array.isArray(parsed.events)) return parsed;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(v) {
  return typeof v === 'string' && ISO_DATE_RE.test(v) ? v : null;
}

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function cleanNum(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Validate one raw event object. Returns {ok:true, event} with a normalized
 * shape, or {ok:false, reason} — callers must LOG rejects (no silent drops).
 */
function validateEvent(raw, paragraphCount) {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'not_an_object' };
  const eventType = cleanStr(raw.event_type);
  if (!eventType || !EVENT_TYPE_SET.has(eventType)) {
    return { ok: false, reason: `invalid_event_type:${eventType || 'missing'}` };
  }
  const span = cleanStr(raw.verbatim_span);
  if (!span) return { ok: false, reason: 'missing_verbatim_span' };

  let paragraphIndex = Number.isInteger(raw.paragraph_index) ? raw.paragraph_index : null;
  if (paragraphIndex != null && (paragraphIndex < 0 || paragraphIndex >= paragraphCount)) paragraphIndex = null;

  const actors = [];
  for (const a of Array.isArray(raw.actors) ? raw.actors : []) {
    const name = cleanStr(a && a.name);
    if (!name) continue;
    actors.push({
      name,
      role: ACTOR_ROLE_SET.has(a.role) ? a.role : 'other',
      is_related_party: a.is_related_party === true,
      related_party_type: cleanStr(a.related_party_type),
      role_notes: cleanStr(a.role_notes),
    });
  }

  const relationships = [];
  for (const r of Array.isArray(raw.actor_relationships) ? raw.actor_relationships : []) {
    const actorA = cleanStr(r && r.actor_a);
    const actorB = cleanStr(r && r.actor_b);
    if (!actorA || !actorB) continue;
    relationships.push({
      actor_a: actorA,
      actor_b: actorB,
      relationship_type: RELATIONSHIP_SET.has(r.relationship_type) ? r.relationship_type : 'other',
      disclosed_status: cleanStr(r.disclosed_status),
      cleared_by: cleanStr(r.cleared_by),
    });
  }

  const terminationFees = [];
  for (const t of Array.isArray(raw.termination_fees) ? raw.termination_fees : []) {
    if (!t || !TERMINATION_FEE_DIRECTIONS.includes(t.direction)) continue;
    terminationFees.push({
      direction: t.direction,
      tier: TERMINATION_FEE_TIERS.includes(t.tier) ? t.tier : 'full',
      amount_usd: cleanNum(t.amount_usd),
      amount_pct_of_equity: cleanNum(t.amount_pct_of_equity),
      trigger_description: cleanStr(t.trigger_description),
      window_days: Number.isInteger(t.window_days) ? t.window_days : null,
    });
  }

  const arrangements = [];
  for (const c of Array.isArray(raw.contingent_arrangements) ? raw.contingent_arrangements : []) {
    if (!c) continue;
    arrangements.push({
      arrangement_type: ARRANGEMENT_SET.has(c.arrangement_type) ? c.arrangement_type : 'other',
      counterparty: cleanStr(c.counterparty),
      beneficiary: cleanStr(c.beneficiary),
      payout_trigger: cleanStr(c.payout_trigger),
      amount_usd: cleanNum(c.amount_usd),
    });
  }

  let priceTerms = null;
  if (raw.price_terms && typeof raw.price_terms === 'object') {
    const p = raw.price_terms;
    priceTerms = {
      per_share_cash: cleanNum(p.per_share_cash),
      per_share_stock_ratio: cleanNum(p.per_share_stock_ratio),
      cvr_present: p.cvr_present === true,
      cvr_max_value: cleanNum(p.cvr_max_value),
      collar_present: p.collar_present === true,
      structure_notes: cleanStr(p.structure_notes),
    };
    const meaningful = priceTerms.per_share_cash != null || priceTerms.per_share_stock_ratio != null
      || priceTerms.cvr_present || priceTerms.collar_present;
    if (!meaningful) priceTerms = null;
  }

  let confidence = cleanNum(raw.confidence);
  if (confidence == null || confidence < 0 || confidence > 1) confidence = null;

  return {
    ok: true,
    event: {
      paragraph_index: paragraphIndex,
      event_type: eventType,
      date_start: cleanDate(raw.date_start),
      date_end: cleanDate(raw.date_end),
      date_expression: cleanStr(raw.date_expression),
      verbatim_span: span,
      narrative_summary: cleanStr(raw.narrative_summary),
      confidence,
      actors,
      actor_relationships: relationships,
      termination_fees: terminationFees,
      contingent_arrangements: arrangements,
      price_terms: priceTerms,
    },
  };
}

module.exports = { parseLlmJson, validateEvent };
