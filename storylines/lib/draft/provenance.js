// Zone 2 — provenance map + the WP9 citation guard (MVP gate 8).
// Deterministic post-check in code, never delegated to the LLM (mirrors the
// WP3 three-part hallucination guard). For every draft sentence:
//   part 1 — citation present: >= 1 cite, every cite resolves to a real,
//            non-privileged chronology line or a known deal-fact key;
//   part 2 — date-in-source: every explicit date in the sentence appears in
//            the union of cited sources (or deal facts);
//   part 3 — grounding: content-token overlap between sentence and cited
//            sources classifies verbatim / paraphrase / inferred and floors
//            the confidence.
// Failures are never silently dropped: the sentence stays in the draft,
// annotated UNVERIFIED, and the failure is listed in the provenance zone.

const { foldPunctuation, normalizeForMatch } = require('../extract/guard');
const { DEAL_FACT_KEYS } = require('./drafter');

const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const SENTENCE_DATE_RE = new RegExp(`${MONTH}\\s+\\d{1,2},\\s+\\d{4}|${MONTH}\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}`, 'g');

const STOPWORDS = new Set(
  ('a an and are as at be but by for from had has have in into is it its of on or that the their then ' +
    'there these this to was were which with would he she his her mr ms dr mrs representatives representative ' +
    'company companies corp corporation inc llc llp plc board directors director meeting met').split(' ')
);

function contentTokens(text) {
  return normalizeForMatch(text)
    .split(' ')
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function textContains(haystack, needle) {
  return foldPunctuation(String(haystack)).toLowerCase().includes(foldPunctuation(String(needle)).toLowerCase());
}

/** Extract explicit date strings from a draft sentence. */
function sentenceDates(text) {
  return String(text || '').match(SENTENCE_DATE_RE) || [];
}

/**
 * Classify grounding of one sentence against the union of its cited texts.
 * Returns { basis, overlap } with basis in verbatim|paraphrase|inferred.
 */
function classifyGrounding(sentence, citedText) {
  const norm = normalizeForMatch(sentence);
  if (norm && normalizeForMatch(citedText).includes(norm)) return { basis: 'verbatim', overlap: 1 };
  const toks = contentTokens(sentence);
  if (!toks.length) return { basis: 'paraphrase', overlap: 1 };
  const citedToks = new Set(contentTokens(citedText));
  const hit = toks.filter((t) => citedToks.has(t)).length;
  const overlap = hit / toks.length;
  if (overlap >= 0.85) return { basis: 'verbatim', overlap };
  if (overlap >= 0.4) return { basis: 'paraphrase', overlap };
  return { basis: 'inferred', overlap };
}

/**
 * Run the citation guard over the parsed draft.
 *
 * opts.draft      = { paragraphs: [{ sentences: [{text, cites}] }] }
 * opts.byLine     = Map line_no -> chronology line ({ text })
 * opts.flaggedSet = Set of line_nos excluded by the privilege scanner
 * opts.dealFacts  = { target, bidder, structure, announceDate }
 *
 * Returns { footnotes, sentencesChecked, sentencesCited, sentencesFlagged };
 * footnotes[k] = { n, paragraph, sentence, cites, sources, basis, overlap,
 *                  confidence, guard_passed, guard_reasons }
 */
function runCitationGuard({ draft, byLine, flaggedSet, dealFacts }) {
  const footnotes = [];
  let n = 0;
  for (let pi = 0; pi < draft.paragraphs.length; pi += 1) {
    for (const s of draft.paragraphs[pi].sentences) {
      n += 1;
      const reasons = [];
      const sources = [];
      const citedTexts = [];
      // Part 1 — citation present and resolvable.
      if (!s.cites.length) reasons.push('no citation on sentence');
      for (const c of s.cites) {
        if (typeof c === 'number') {
          const line = byLine.get(c);
          if (!line) {
            reasons.push(`cite [${c}] does not resolve to a chronology line`);
          } else if (flaggedSet && flaggedSet.has(c)) {
            reasons.push(`cite [${c}] refers to a privilege-flagged line`);
          } else {
            sources.push({ kind: 'chronology_line', line_no: c, text: line.text });
            citedTexts.push(line.text);
          }
        } else {
          const key = c.replace(/^deal_facts\./, '');
          if (!DEAL_FACT_KEYS.includes(key)) {
            reasons.push(`cite ${JSON.stringify(c)} is not a known deal-fact key`);
          } else {
            const value = dealFacts[key] == null ? '' : String(dealFacts[key]);
            sources.push({ kind: 'deal_fact', key, text: value });
            citedTexts.push(`${key} ${value}`);
          }
        }
      }
      if (s.cites.length && !citedTexts.length) reasons.push('no cite resolved to usable source text');
      // Part 2 — every explicit date in the sentence appears in cited sources.
      const citedUnion = citedTexts.join('\n');
      for (const d of sentenceDates(s.text)) {
        if (!textContains(citedUnion, d)) reasons.push(`date ${JSON.stringify(d)} not found in cited sources`);
      }
      // Part 3 — grounding classification.
      const { basis, overlap } = citedTexts.length
        ? classifyGrounding(s.text, citedUnion)
        : { basis: 'inferred', overlap: 0 };
      const guardPassed = reasons.length === 0;
      const confidence = !guardPassed ? 'LOW' : basis === 'verbatim' ? 'HIGH' : basis === 'paraphrase' ? 'HIGH' : 'LOW';
      footnotes.push({
        n,
        paragraph: pi + 1,
        sentence: s.text,
        cites: s.cites,
        sources,
        basis,
        overlap: Math.round(overlap * 100) / 100,
        confidence: basis === 'paraphrase' && overlap < 0.6 && guardPassed ? 'MEDIUM' : confidence,
        guard_passed: guardPassed,
        guard_reasons: reasons,
      });
    }
  }
  const flaggedCount = footnotes.filter((f) => !f.guard_passed).length;
  return {
    footnotes,
    sentencesChecked: footnotes.length,
    sentencesCited: footnotes.length - flaggedCount,
    sentencesFlagged: flaggedCount,
  };
}

/** Line numbers actually cited by guard-passing sentences (for omissions). */
function citedLineNumbers(footnotes) {
  const set = new Set();
  for (const f of footnotes) {
    for (const src of f.sources) if (src.kind === 'chronology_line') set.add(src.line_no);
  }
  return set;
}

module.exports = {
  runCitationGuard,
  citedLineNumbers,
  classifyGrounding,
  sentenceDates,
  contentTokens,
};
