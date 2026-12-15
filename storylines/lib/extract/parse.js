// Defensive parsing + validation of LLM extractor output.

const {
  EVENT_TYPES, ACTOR_ROLES, RELATIONSHIP_TYPES, ARRANGEMENT_TYPES,
  TERMINATION_FEE_DIRECTIONS, TERMINATION_FEE_TIERS,
  CHANNELS, ACTOR_DIRECTIONS, AGREEMENT_TYPES, VALUE_UNITS,
} = require('./constants');
const { TERM_KEYS, POSTURE_TYPES } = require('../resolve/taxonomy');
const { foldPunctuation } = require('./guard');

const EVENT_TYPE_SET = new Set(EVENT_TYPES);
const ACTOR_ROLE_SET = new Set(ACTOR_ROLES);
const RELATIONSHIP_SET = new Set(RELATIONSHIP_TYPES);
const ARRANGEMENT_SET = new Set(ARRANGEMENT_TYPES);
const CHANNEL_SET = new Set(CHANNELS);
const DIRECTION_SET = new Set(ACTOR_DIRECTIONS);
const AGREEMENT_TYPE_SET = new Set(AGREEMENT_TYPES);
const VALUE_UNIT_SET = new Set(VALUE_UNITS);
const TERM_KEY_SET = new Set(TERM_KEYS);
const POSTURE_TYPE_SET = new Set(POSTURE_TYPES);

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

/**
 * Deterministic grounding for extractor-emitted bid amounts (provenance
 * non-negotiable: if we can't find the number in the cited span, we don't
 * store it). Accepts the filing's usual renderings of `value`:
 *   90.68        -> "90.68" / "90.68 per share"
 *   10500000000  -> "10.5 billion" / "10,500,000,000" / "10500000000"
 *   500000000    -> "500 million" / "$500,000,000"
 * Returns true when any rendering appears in the span.
 */
function amountInSpan(span, value) {
  if (value == null) return false;
  const s = String(span || '');
  const candidates = new Set();
  const plain = String(value);
  candidates.add(plain);
  // Grouped thousands: 10500000000 -> 10,500,000,000
  if (Number.isInteger(value)) {
    candidates.add(value.toLocaleString('en-US'));
  }
  // Scaled renderings: "$10.5 billion", "$500 million", "$1.2 trillion".
  const scales = [
    { unit: 'trillion', factor: 1e12 },
    { unit: 'billion', factor: 1e9 },
    { unit: 'million', factor: 1e6 },
    { unit: 'thousand', factor: 1e3 },
  ];
  for (const { unit, factor } of scales) {
    const scaled = value / factor;
    if (scaled >= 1 && scaled < 100000) {
      // up to 3 decimals covers "10.5", "2.25", "7.375"
      for (const digits of [0, 1, 2, 3]) {
        const r = Number(scaled.toFixed(digits));
        if (r * factor === value) candidates.add(`${r} ${unit}`);
      }
    }
  }
  // Trailing-zero variants: 90.5 also appears as "90.50"; 90 as "90.00".
  if (!Number.isInteger(value)) candidates.add(value.toFixed(2));
  else candidates.add(value.toFixed(2));
  for (const cand of candidates) {
    if (s.includes(cand)) return true;
  }
  return false;
}

/**
 * Verbatim containment for positions.value_text / postures.description
 * (v0.4.0 guard): the quoted text must appear inside the cited span. Same
 * tolerance as span location — typographic punctuation folded, whitespace
 * collapsed — nothing looser. A paraphrase fails.
 */
function textInSpan(span, text) {
  if (!text) return false;
  const norm = (s) => foldPunctuation(String(s)).replace(/\s+/g, ' ').trim();
  const t = norm(text);
  return t.length > 0 && norm(span).includes(t);
}

// Spelled-out small integers, for period-style position values ("five
// business days", "fourteen days"). Deliberately small: only exact integer
// word forms 1-30 plus round tens.
const WORD_NUMBERS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, 'twenty-one': 21, 'twenty-five': 25, thirty: 30,
  forty: 40, forty_five: 45, 'forty-five': 45, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
function wordNumberInText(text, value) {
  if (!Number.isInteger(value)) return false;
  const lower = String(text || '').toLowerCase();
  for (const [word, n] of Object.entries(WORD_NUMBERS)) {
    if (n === value && new RegExp(`\\b${word}\\b`).test(lower)) return true;
  }
  return false;
}

/** Clean a positive finite bid amount; anything else -> null. */
function cleanAmount(v) {
  const n = cleanNum(v);
  return n != null && n > 0 ? n : null;
}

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
      direction: DIRECTION_SET.has(a.direction) ? a.direction : null,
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
      implied_value_incl_cvr: cleanNum(p.implied_value_incl_cvr),
      collar_present: p.collar_present === true,
      structure_notes: cleanStr(p.structure_notes),
    };
    const meaningful = priceTerms.per_share_cash != null || priceTerms.per_share_stock_ratio != null
      || priceTerms.cvr_present || priceTerms.collar_present
      || priceTerms.implied_value_incl_cvr != null;
    if (!meaningful) priceTerms = null;
  }

  // Per-event bid pricing (v0.3.0). Deterministic in-span grounding: an
  // amount that cannot be located in the cited span is dropped (null), never
  // stored — the model may not import prices from other paragraphs or derive
  // them from outside knowledge. Derived per-share values are only accepted
  // when price_note declares the derivation.
  let pricePerShare = cleanAmount(raw.price_per_share);
  let priceTotalUsd = cleanAmount(raw.price_total_usd);
  const priceNote = cleanStr(raw.price_note);
  const derived = priceNote != null && /deriv/i.test(priceNote);
  if (pricePerShare != null && !amountInSpan(span, pricePerShare) && !derived) pricePerShare = null;
  if (priceTotalUsd != null && !amountInSpan(span, priceTotalUsd)) priceTotalUsd = null;
  // A "per-share" amount in the millions is a misplaced total.
  if (pricePerShare != null && pricePerShare >= 100000) {
    if (priceTotalUsd == null) priceTotalUsd = amountInSpan(span, pricePerShare) ? pricePerShare : null;
    pricePerShare = null;
  }

  // v0.4.0 positions/postures with the verbatim-in-span guard. Ungrounded
  // rows are dropped AND surfaced via side_rejects (callers log them —
  // no silent drops, PLAN.md non-negotiable #5 philosophy).
  const sideRejects = [];
  const positions = [];
  for (const p of Array.isArray(raw.positions) ? raw.positions : []) {
    if (!p || typeof p !== 'object') continue;
    const valueText = cleanStr(p.value_text);
    const termKey = cleanStr(p.term_key);
    const proposedLabel = cleanStr(p.proposed_label);
    if (!valueText || !termKey) {
      sideRejects.push({ kind: 'position', reason: 'missing_term_key_or_value_text', raw: p });
      continue;
    }
    if (!textInSpan(span, valueText)) {
      sideRejects.push({ kind: 'position', reason: 'value_text_not_in_span', raw: p });
      continue;
    }
    const known = TERM_KEY_SET.has(termKey);
    // Numeric grounding: value_numeric must be locatable in the (already
    // span-grounded) value_text — digits, scaled renderings, or a spelled-out
    // small integer ("five business days"). Otherwise the number is dropped,
    // the qualitative position survives.
    let valueNumeric = cleanNum(p.value_numeric);
    if (valueNumeric != null && !amountInSpan(valueText, valueNumeric) && !wordNumberInText(valueText, valueNumeric)) {
      valueNumeric = null;
    }
    positions.push({
      // Unknown key with no label: carry the model's key as the proposed
      // label (escape-valve contract: 'other' always names its candidate).
      term_key: known ? termKey : 'other',
      proposed_label: known ? null : (proposedLabel || termKey),
      value_text: valueText,
      value_numeric: valueNumeric,
      value_unit: VALUE_UNIT_SET.has(p.value_unit) ? p.value_unit : null,
      counterparty: cleanStr(p.counterparty),
      proposed_by: cleanStr(p.proposed_by),
      directed_at: cleanStr(p.directed_at),
      is_final: p.is_final === true,
    });
  }

  const postures = [];
  for (const p of Array.isArray(raw.postures) ? raw.postures : []) {
    if (!p || typeof p !== 'object') continue;
    const description = cleanStr(p.description);
    const postureType = cleanStr(p.posture_type);
    const proposedLabel = cleanStr(p.proposed_label);
    if (!description || !postureType) {
      sideRejects.push({ kind: 'posture', reason: 'missing_type_or_description', raw: p });
      continue;
    }
    if (!textInSpan(span, description)) {
      sideRejects.push({ kind: 'posture', reason: 'description_not_in_span', raw: p });
      continue;
    }
    const key = POSTURE_TYPE_SET.has(postureType) ? postureType : 'other';
    postures.push({
      posture_type: key,
      proposed_label: key === 'other' ? (proposedLabel || postureType) : null,
      description,
      actor: cleanStr(p.actor),
      directed_at: cleanStr(p.directed_at),
    });
  }

  let confidence = cleanNum(raw.confidence);
  if (confidence == null || confidence < 0 || confidence > 1) confidence = null;

  return {
    ok: true,
    side_rejects: sideRejects,
    event: {
      paragraph_index: paragraphIndex,
      event_type: eventType,
      date_start: cleanDate(raw.date_start),
      date_end: cleanDate(raw.date_end),
      date_expression: cleanStr(raw.date_expression),
      verbatim_span: span,
      narrative_summary: cleanStr(raw.narrative_summary),
      price_per_share: pricePerShare,
      price_total_usd: priceTotalUsd,
      price_note: priceNote,
      channel: CHANNEL_SET.has(raw.channel) ? raw.channel : null,
      agreement_type:
        AGREEMENT_TYPE_SET.has(raw.agreement_type) &&
        ['draft_shared', 'comments_shared', 'document_agreed', 'agreement_signed'].includes(eventType)
          ? raw.agreement_type
          : null,
      is_background_statement: raw.is_background_statement === true,
      confidence,
      actors,
      actor_relationships: relationships,
      termination_fees: terminationFees,
      contingent_arrangements: arrangements,
      price_terms: priceTerms,
      positions,
      postures,
    },
  };
}

module.exports = { parseLlmJson, validateEvent, amountInSpan, textInSpan };
