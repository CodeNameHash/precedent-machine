// WP10 draft-chronology parser (docs/spec/wp/WP10-chronology-reviewer.md,
// "Method" step 1). Three input paths, in priority order:
//
//   1. structured  — a JSON array export ({date, event_type, actors, text}
//      per item). Fully deterministic; this is the path the gate-9 fixture
//      and the WP6 self-audit deep link use.
//   2. llm         — free-form text normalized by the LLM backend
//      (lib/extract/llm.js). The LLM only classifies; every item's `text`
//      is copied back from the numbered source line it points at, so the
//      review never quotes model output as if it were the draft.
//   3. heuristic   — deterministic regex fallback when no backend is
//      available (or it fails). Dates + keyword event typing only; the
//      review renders a caveat when this mode was used.

const { EVENT_TYPES, ACTOR_ROLES } = require('../ui/constants');

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

/** Split free text into 1-based numbered, non-empty lines. */
function splitLines(text) {
  return String(text)
    .split(/\r?\n/)
    .map((raw, i) => ({ line: i + 1, text: raw.trim() }))
    .filter((l) => l.text.length > 0);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** First date expression in a line -> ISO date, or null. Month-only
 * expressions resolve to the 1st (same convention as the WP3 extractor). */
function extractDate(text) {
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const monthRe = new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'i');
  const m = text.match(monthRe);
  if (m) return `${m[3]}-${pad2(MONTHS.indexOf(m[1].toLowerCase()) + 1)}-${pad2(Number(m[2]))}`;
  const monthYear = text.match(new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{4})\\b`, 'i'));
  if (monthYear) return `${monthYear[2]}-${pad2(MONTHS.indexOf(monthYear[1].toLowerCase()) + 1)}-01`;
  return null;
}

// Keyword -> event_type map for the heuristic parser. First match wins;
// specific phrases before generic ones. No firm or party names here
// (PLAN.md: names never live in code).
/** @type {Array<[RegExp, string]>} */
const TYPE_PATTERNS = [
  [/confidentiality agreement|non-?disclosure agreement|\bnda\b/i, 'nda_signed'],
  [/(executed|signed|entered into) the (definitive )?merger agreement|merger agreement was (executed|signed)/i, 'agreement_signed'],
  [/fairness opinion/i, 'fairness_opinion_delivered'],
  [/(delivered|provided|furnished).{0,60}projections|projections (were )?(delivered|provided)/i, 'management_projections_delivered'],
  [/indication of interest|proposal to acquire|offer letter|non-?binding (offer|proposal)/i, 'indication_received'],
  [/formed a special committee|special committee was (formed|established)/i, 'special_committee_formed'],
  [/special committee (met|meeting|held)/i, 'special_committee_meeting'],
  [/exclusivity (period|agreement) (was )?(granted|executed|signed)|granted exclusivity/i, 'exclusivity_granted'],
  [/board (of directors )?(met|meeting|held|discussed|convened)/i, 'board_meeting'],
  [/(retained|engaged) .{0,80}financial advis[oe]r/i, 'financial_advisor_engaged'],
  [/(retained|engaged) .{0,80}(legal counsel|as counsel)/i, 'legal_counsel_engaged'],
  [/(publicly )?announc/i, 'announcement'],
  [/litigation|complaint was filed|lawsuit/i, 'litigation_filed'],
  [/(met|meeting|call|spoke|discussion|negotiat)/i, 'negotiation_meeting'],
  [/(contacted|reached out|approached)/i, 'outreach_by_bidder'],
];

function guessEventType(text) {
  for (const [re, type] of TYPE_PATTERNS) if (re.test(text)) return type;
  return null;
}

function normalizeActor(a) {
  if (!a) return null;
  if (typeof a === 'string') return { name: a, role: 'other' };
  const name = String(a.name || '').trim();
  if (!name) return null;
  const role = ACTOR_ROLES.includes(a.role) ? a.role : 'other';
  return { name, role };
}

/** Validate/normalize one item against the shared draft-item shape. */
function normalizeItem(raw, index, lineCount) {
  const line = Number.isInteger(raw.line) && raw.line >= 1 && (!lineCount || raw.line <= lineCount)
    ? raw.line
    : index + 1;
  const date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null;
  const event_type = EVENT_TYPES.includes(raw.event_type) ? raw.event_type : null;
  const actors = (Array.isArray(raw.actors) ? raw.actors : []).map(normalizeActor).filter(Boolean);
  return { line, date, event_type, actors, text: String(raw.text || '').trim() };
}

/** Structured path: array (or JSON string encoding an array) of items. */
function parseStructured(input) {
  let arr = input;
  if (typeof input === 'string') {
    try {
      arr = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(arr) || arr.length === 0) return null;
  if (!arr.every((it) => it && typeof it === 'object' && typeof it.text === 'string')) return null;
  const items = arr.map((raw, i) => normalizeItem(raw, i, 0)).filter((it) => it.text.length > 0);
  return items.length ? { mode: 'structured', items } : null;
}

/** Heuristic path: dates by regex, event types by keyword, actors from
 * deal facts only. Deterministic; used when no LLM backend is available. */
function parseHeuristic(text, dealFacts = {}) {
  const lines = splitLines(text);
  const knownActors = [
    dealFacts.target ? { name: dealFacts.target, role: 'target' } : null,
    dealFacts.acquirer ? { name: dealFacts.acquirer, role: 'bidder' } : null,
  ].filter(Boolean);
  const items = lines.map((l) => {
    const actors = knownActors
      .filter((a) => {
        const head = a.name.split(/[\s,]+/)[0];
        return head.length >= 4 && l.text.toLowerCase().includes(head.toLowerCase());
      })
      .map((a) => ({ ...a }));
    return { line: l.line, date: extractDate(l.text), event_type: guessEventType(l.text), actors, text: l.text };
  });
  return { mode: 'heuristic', items };
}

const LLM_SYSTEM = `You normalize a draft M&A Background-section chronology into structured events.
Reply with ONLY a JSON array. One object per substantive chronology line:
{"line": <1-based source line number>, "date": "YYYY-MM-DD" or null,
 "event_type": <one of the allowed types, or null>, "actors": [{"name": "...", "role": "<allowed role>"}]}
Rules:
- "line" must point at the numbered source line the event came from.
- Only use dates that appear in the line itself; never infer one.
- Allowed event types: ${EVENT_TYPES.join(', ')}.
- Allowed actor roles: ${ACTOR_ROLES.join(', ')}.
- Skip headings and non-event lines. No prose, no markdown fences.`;

/** LLM path: classify numbered lines; item text always comes from the
 * source line, never from the model reply. */
async function parseWithLlm(text, backend) {
  const lines = splitLines(text);
  const numbered = lines.map((l) => `${l.line}: ${l.text}`).join('\n');
  const reply = await backend.complete({ system: LLM_SYSTEM, prompt: numbered });
  const jsonText = String(reply).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  let arr;
  try {
    arr = JSON.parse(jsonText);
  } catch {
    throw new Error('llm draft parse returned non-JSON');
  }
  if (!Array.isArray(arr)) throw new Error('llm draft parse returned non-array');
  const byLine = new Map(lines.map((l) => [l.line, l.text]));
  const items = arr
    .map((raw, i) => normalizeItem(raw, i, lines.length))
    .filter((it) => byLine.has(it.line))
    .map((it) => ({ ...it, text: byLine.get(it.line) }));
  if (items.length === 0) throw new Error('llm draft parse matched no source lines');
  return { mode: 'llm', items };
}

/**
 * Parse any accepted draft input into {mode, items, caveat?}.
 * Order: structured JSON -> LLM (if backend given) -> heuristic fallback.
 */
async function parseDraft(input, { dealFacts = {}, backend = null } = {}) {
  const structured = parseStructured(input);
  if (structured) return structured;
  const text = String(input || '');
  if (!text.trim()) throw new Error('empty draft');
  if (backend) {
    try {
      return await parseWithLlm(text, backend);
    } catch (err) {
      const fallback = parseHeuristic(text, dealFacts);
      fallback.caveat = `LLM parse unavailable (${err.message}); fell back to keyword parsing — event typing is approximate.`;
      return fallback;
    }
  }
  const out = parseHeuristic(text, dealFacts);
  out.caveat = 'Parsed without an LLM backend; event typing is keyword-based and approximate.';
  return out;
}

module.exports = { parseDraft, parseStructured, parseHeuristic, parseWithLlm, splitLines, extractDate, guessEventType };
