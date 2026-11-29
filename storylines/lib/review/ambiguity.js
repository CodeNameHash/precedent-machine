// WP10 Section 3 — ambiguity flags. Deterministic line-level checks:
// missing dates, missing actors, vague timing phrases, collapsed actors,
// and undefined pseudonymous parties ("Party C" used but never introduced).

/** @type {Array<[RegExp, string]>} */
const VAGUE_PHRASES = [
  [/around (this|that) time/i, 'Anchor to a specific date or date range.'],
  [/at some point/i, 'Replace with the actual date; filings anchor every event.'],
  [/shortly (thereafter|before|after)/i, 'State the actual gap ("three days later") or the date.'],
  [/in or (around|about)/i, 'Corpus drafts prefer "on or about [date]" with a real date.'],
  [/(several|a few) (days|weeks|months) (later|earlier|thereafter)/i, 'Quantify: give the date or the exact interval.'],
  [/from time to time(?!,? (the parties|as))/i, 'If the events matter, date them; if not, consider cutting.'],
  [/at various times/i, 'List the dates or summarize with a bounded range.'],
];

// Pseudonymous party labels ("Party A", "Company B", "Bidder C"…).
const PSEUDONYM_RE = /\b(?:Part(?:y|ies)|Company|Bidder|Parent|Sponsor|Investor|Firm)\s+(?:[A-Z])\b/g;

/** A pseudonym counts as introduced if the draft ever presents it in
 * quotes (straight or curly) or with "referred to as" — the way filings
 * define Party A/B/C on first use. */
function definedPseudonyms(fullText) {
  const defined = new Set();
  const quoted = fullText.matchAll(/["“]\s*((?:Part(?:y|ies)|Company|Bidder|Parent|Sponsor|Investor|Firm)\s+[A-Z])\s*["”]/g);
  for (const m of quoted) defined.add(m[1].replace(/^Parties/, 'Party'));
  const referred = fullText.matchAll(/referred to (?:herein(?:after)? )?as\s+["“]?((?:Part(?:y|ies)|Company|Bidder|Parent|Sponsor|Investor|Firm)\s+[A-Z])/gi);
  for (const m of referred) defined.add(m[1].replace(/^Parties/, 'Party'));
  return defined;
}

/**
 * @param {Array} items parsed draft items
 * @returns {{flags: Array<{type: string, line: number, message: string, suggestion?: string, phrase?: string, party?: string}>}}
 */
function ambiguityFlags(items) {
  /** @type {Array<{type: string, line: number, message: string, suggestion?: string, phrase?: string, party?: string}>} */
  const flags = [];
  const fullText = items.map((it) => it.text).join('\n');
  const defined = definedPseudonyms(fullText);
  const flaggedPseudonyms = new Set();

  for (const it of items) {
    if (!it.date) {
      flags.push({
        type: 'missing_date',
        line: it.line,
        message: `Line ${it.line} has no date. Every corpus Background event is dated or bounded ("in early March 2015").`,
      });
    }
    if ((it.actors || []).length === 0) {
      flags.push({
        type: 'missing_actor',
        line: it.line,
        message: `Line ${it.line} names no actor. Who did this? Filings attribute every step.`,
      });
    }
    for (const [re, suggestion] of VAGUE_PHRASES) {
      const m = it.text.match(re);
      if (m) {
        flags.push({
          type: 'vague_phrasing',
          line: it.line,
          phrase: m[0],
          message: `Line ${it.line} uses vague timing language ("${m[0]}").`,
          suggestion,
        });
      }
    }
    if (/\brepresentatives of\b/i.test(it.text) && !/\b(Mr\.|Ms\.|Mrs\.|Dr\.)\s/.test(it.text)) {
      flags.push({
        type: 'collapsed_actors',
        line: it.line,
        message: `Line ${it.line} attributes action to unnamed "representatives". Who specifically acted?`,
      });
    }
    for (const m of it.text.matchAll(PSEUDONYM_RE)) {
      const label = m[0].replace(/^Parties/, 'Party');
      if (defined.has(label) || flaggedPseudonyms.has(label)) continue;
      flaggedPseudonyms.add(label);
      flags.push({
        type: 'undefined_party',
        line: it.line,
        party: label,
        message:
          `"${label}" is used (first at line ${it.line}) but never introduced. ` +
          `Define it on first use, e.g. 'a strategic acquirer ("${label}")'.`,
      });
    }
  }

  flags.sort((a, b) => a.line - b.line);
  return { flags };
}

module.exports = { ambiguityFlags, definedPseudonyms, VAGUE_PHRASES };
