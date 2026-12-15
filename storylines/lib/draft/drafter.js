// WP9 method step 4: assemble the Background draft. The LLM writes prose but
// is forced to emit sentence-level citations to chronology line numbers (or
// deal-fact keys); provenance.js then re-checks every sentence
// deterministically. The model never sees privilege-flagged lines — they are
// excluded upstream in the pipeline.

const { SECTION_ORDER } = require('./norms');
const { parseLlmObject } = require('./parse');

const DEAL_FACT_KEYS = ['target', 'bidder', 'structure', 'announceDate'];

const DRAFT_SYSTEM = `You draft the "Background of the Merger" section of an SEC merger proxy from an attorney's chronology. You write in the canonical register of DEFM14A Background sections: past tense, third person, dated, factual, no advocacy.

OUTPUT CONTRACT
Respond with a single JSON object and nothing else. No markdown fences, no prose outside JSON. Shape:
{
  "paragraphs": [ { "sentences": [ { "text": <one sentence>, "cites": [<citation>, ...] } ] } ],
  "omissions": [ { "line_no": <int>, "reason": <why this chronology line was left out of the draft> } ]
}
A <citation> is EITHER an integer chronology line number [n] OR one of these deal-fact keys: ${DEAL_FACT_KEYS.map((k) => `"deal_facts.${k}"`).join(', ')}.

HARD RULES
1. EVERY sentence must carry at least one citation. A sentence states only facts present in its cited lines / deal facts. If you must bridge two facts with an inference, cite BOTH lines and keep the inference minimal.
2. Never invent dates, names, prices, or events. Never import facts from your general knowledge of the deal — only the chronology and deal facts.
3. Use the parties' names as given. Keep pseudonyms ("Party A") exactly; never de-anonymize.
4. Canonical section order: ${SECTION_ORDER.join(' -> ')}. Follow it to the extent the chronology supports it; skip empty sections silently.
5. Numbered-paragraph style: each paragraph covers one beat of the story (a meeting, a bid round, an engagement). Typical Background paragraphs run 1-4 sentences.
6. Items marked background_relevant=false in the input are candidates for omission — if you omit any input line (relevant or not), list it under "omissions" with a reason (e.g. "retention discussions are disclosed under Interests of Directors and Officers, not Background").
7. Do not include anything that looks like legal advice or privileged content, even if present in the input.`;

function buildDraftPrompt({ items, dealFacts, cohortInfo, styleHints }) {
  const facts = DEAL_FACT_KEYS.map((k) => `deal_facts.${k}: ${dealFacts[k] || 'unknown'}`).join('\n');
  const lines = items
    .map((it) => {
      const bits = [
        `[${it.line_no}]`,
        it.date_start ? `(${it.date_start}${it.date_end && it.date_end !== it.date_start ? `..${it.date_end}` : ''})` : '(undated)',
        it.event_type ? `<${it.event_type}>` : '<unclassified>',
        it.source_text,
      ];
      if (!it.background_relevant) bits.push(`{omit-candidate: ${it.omit_reason || 'out of Background scope'}}`);
      return bits.join(' ');
    })
    .join('\n');
  const order = (cohortInfo && cohortInfo.cohort && cohortInfo.cohort.typical_sections_in_order) || SECTION_ORDER;
  const style = styleHints ? `\nSTYLE HINTS FROM THE ATTORNEY\n${styleHints}\n` : '';
  return `DEAL FACTS\n${facts}\n\nCORPUS-TYPICAL SECTION ORDER (cohort ${cohortInfo ? cohortInfo.key : 'default'})\n${order.join(' -> ')}\n${style}\nCHRONOLOGY ITEMS (cite by [line number])\n${lines}\n\nDraft the Background now. Return the JSON object only.`;
}

/** Defensive parse + shape normalization of the draft response. */
function parseDraftResponse(raw) {
  const parsed = parseLlmObject(raw, 'paragraphs');
  if (!parsed) return null;
  const paragraphs = [];
  for (const p of parsed.paragraphs) {
    if (!p || !Array.isArray(p.sentences)) continue;
    const sentences = [];
    for (const s of p.sentences) {
      const text = String((s && s.text) || '').trim();
      if (!text) continue;
      const cites = [];
      for (const c of Array.isArray(s.cites) ? s.cites : []) {
        if (Number.isInteger(c)) cites.push(c);
        else if (typeof c === 'string' && /^\d+$/.test(c)) cites.push(Number(c));
        else if (typeof c === 'string' && c.startsWith('deal_facts.')) cites.push(c);
      }
      sentences.push({ text, cites });
    }
    if (sentences.length) paragraphs.push({ sentences });
  }
  const omissions = [];
  for (const o of Array.isArray(parsed.omissions) ? parsed.omissions : []) {
    const lineNo = Number(o && o.line_no);
    if (Number.isInteger(lineNo)) omissions.push({ line_no: lineNo, reason: String((o && o.reason) || '').trim() || null });
  }
  return { paragraphs, omissions };
}

async function draftBackgroundSection({ backend, items, dealFacts, cohortInfo, styleHints }) {
  const raw = await backend.complete({
    system: DRAFT_SYSTEM,
    prompt: buildDraftPrompt({ items, dealFacts, cohortInfo, styleHints }),
  });
  const parsed = parseDraftResponse(raw);
  if (!parsed || !parsed.paragraphs.length) throw new Error('draft: model returned unparseable or empty draft');
  return parsed;
}

module.exports = { DRAFT_SYSTEM, DEAL_FACT_KEYS, buildDraftPrompt, parseDraftResponse, draftBackgroundSection };
