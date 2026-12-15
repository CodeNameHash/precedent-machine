// WP9 method step 1+2: LLM normalizes the chronology into structured items
// and classifies each against the WP1 event_type enum. Every LLM claim is
// then re-checked deterministically against the source line (mirrors the
// WP3 extraction guard philosophy — never trust the model on provenance).

const { EVENT_TYPES } = require('../extract/constants');
const { foldPunctuation, normalizeForMatch } = require('../extract/guard');
const { renderDateStrings } = require('../extract/dates');

const PARSE_SYSTEM = `You normalize an attorney's raw deal chronology into structured JSON for a "Background of the Merger" drafting aid.

OUTPUT CONTRACT
Respond with a single JSON object and nothing else. No markdown fences, no prose. Shape:
{"items": [Item, ...]}
Item = {
  "line_no": <int — the [n] number of the chronology line this item came from. One item NEVER spans two lines.>,
  "date_start": <"YYYY-MM-DD" or null>,
  "date_end": <"YYYY-MM-DD" or null; equals date_start for a single day>,
  "date_expression": <the date phrase EXACTLY as written in that line, or null if the line is undated>,
  "actors": [<actor names exactly as written in the line>],
  "description": <one neutral sentence, your own words, of what happened>,
  "event_type": <one of the EVENT TYPES below, or null if none fits>,
  "background_relevant": <bool — false when the fact conventionally belongs in another proxy section (e.g. executive retention/compensation -> "Interests of Directors and Officers"; pure litigation updates -> litigation disclosure) or is process noise>,
  "omit_reason": <string or null — REQUIRED when background_relevant is false; say which section it belongs in or why it is out of scope>,
  "anomaly": <string or null — flag oddities: date out of sequence, undefined party name, contradiction with another line>
}

EVENT TYPES (use exactly these strings): ${EVENT_TYPES.join(', ')}

RULES
1. One item per distinct event. A single chronology line may yield several items (same line_no); a line with no event yields none.
2. Dates: date_expression is copied verbatim from the line. Never import a date from a neighboring line. Normalize months to first..last day ("early <Month>" days 1-10, "mid" 11-20, "late" 21-end).
3. Actors are copied exactly as written, including pseudonyms ("Party A"); never de-anonymize.
4. Do not invent facts, dates, actors, or amounts. If unsure of event_type, use null.`;

function buildParsePrompt(lines, dealFacts) {
  const facts = [
    `target: ${dealFacts.target || 'unknown'}`,
    `bidder: ${dealFacts.bidder || 'unknown'}`,
    `structure: ${dealFacts.structure || 'unknown'}`,
    `announce_date: ${dealFacts.announceDate || 'unknown'}`,
  ].join('\n');
  const body = lines.map((l) => `[${l.line_no}] ${l.text}`).join('\n');
  return `DEAL FACTS\n${facts}\n\nCHRONOLOGY (numbered lines)\n${body}\n\nReturn the JSON object now.`;
}

/** Defensive JSON parse (same posture as lib/extract/parse.js). */
function parseLlmObject(raw, key) {
  if (raw == null) return null;
  let s = String(raw).trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/m.exec(s);
  if (fence) s = fence[1].trim();
  const attempts = [s];
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) attempts.push(s.slice(first, last + 1));
  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed[key])) return parsed;
    } catch {
      /* try next */
    }
  }
  return null;
}

const EVENT_TYPE_SET = new Set(EVENT_TYPES);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function textContains(haystack, needle) {
  return foldPunctuation(String(haystack)).toLowerCase().includes(foldPunctuation(String(needle)).toLowerCase());
}

/**
 * Deterministic guard over parsed items. Failures are never silently dropped:
 * items with a bad line reference land in `rejected` (surfaced in the output
 * document); repairable problems (bad date, alien actor) are stripped with a
 * note in item.guard_notes.
 */
function guardParsedItems(items, byLine) {
  const kept = [];
  const rejected = [];
  for (const it of items || []) {
    const notes = [];
    const line = byLine.get(Number(it.line_no));
    if (!line) {
      rejected.push({ item: it, reason: `line ${it.line_no} does not exist in the chronology` });
      continue;
    }
    const out = {
      line_no: line.line_no,
      source_text: line.text,
      date_start: ISO_DATE_RE.test(it.date_start || '') ? it.date_start : null,
      date_end: ISO_DATE_RE.test(it.date_end || '') ? it.date_end : null,
      date_expression: it.date_expression ? String(it.date_expression) : null,
      actors: [],
      description: String(it.description || '').trim(),
      event_type: EVENT_TYPE_SET.has(it.event_type) ? it.event_type : null,
      background_relevant: it.background_relevant !== false,
      omit_reason: it.omit_reason ? String(it.omit_reason) : null,
      anomaly: it.anomaly ? String(it.anomaly) : null,
      guard_notes: notes,
    };
    // Date-in-line check (guard part 1 analog): the claimed date phrase must
    // exist in the cited line; a normalized date must be traceable to it.
    if (out.date_expression && !textContains(line.text, out.date_expression)) {
      notes.push(`date_expression ${JSON.stringify(out.date_expression)} not found in line — dates dropped`);
      out.date_expression = null;
      out.date_start = null;
      out.date_end = null;
    }
    if (out.date_start && !out.date_expression) {
      const renderings = renderDateStrings(out.date_start);
      const inLine = renderings.some((r) => textContains(line.text, r)) || textContains(line.text, out.date_start);
      if (!inLine) {
        notes.push(`date ${out.date_start} not traceable to line — dates dropped`);
        out.date_start = null;
        out.date_end = null;
      }
    }
    if (out.date_end && !out.date_start) out.date_end = null;
    // Actor-in-line check (guard part 2 analog).
    for (const a of Array.isArray(it.actors) ? it.actors : []) {
      const name = String(a || '').trim();
      if (!name) continue;
      if (textContains(line.text, name)) out.actors.push(name);
      else notes.push(`actor ${JSON.stringify(name)} not found in line — dropped`);
    }
    if (!out.description) {
      rejected.push({ item: it, reason: 'empty description' });
      continue;
    }
    kept.push(out);
  }
  return { items: kept, rejected };
}

async function parseChronology({ backend, lines, dealFacts }) {
  const raw = await backend.complete({
    system: PARSE_SYSTEM,
    prompt: buildParsePrompt(lines, dealFacts),
  });
  const parsed = parseLlmObject(raw, 'items');
  if (!parsed) throw new Error('chronology parse: model returned unparseable JSON');
  return parsed.items;
}

module.exports = {
  PARSE_SYSTEM,
  buildParsePrompt,
  parseLlmObject,
  guardParsedItems,
  parseChronology,
  textContains,
  normalizeForMatch,
};
