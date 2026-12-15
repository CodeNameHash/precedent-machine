// WP9 privilege scanner — LOCAL ONLY (ENTERPRISE-CLAUDE.md §7).
// Pure regex/rules; no LLM call, nothing outbound. Runs BEFORE any chronology
// content is sent to the model: flagged lines are excluded from every prompt
// and surfaced in the "flagged for legal review" box instead. Advisory, but
// in WP9 we enforce exclusion mechanically rather than trusting downstream.

const PRIVILEGE_PATTERNS = [
  { id: 'explicit_marker', label: 'explicit privilege marker', re: /\b(privileged?|attorney[- ]client|work[- ]product|for counsel only)\b/i },
  { id: 'counsel_advice', label: 'attorney advice content', re: /\b(counsel|attorneys?|lawyers?|legal team)\b[^.]{0,80}\b(advis\w+|recommend\w+|cautioned|warned|opined|concluded|said|told|instructed)\b/i },
  { id: 'advice_of_counsel', label: 'attorney advice content', re: /\b(on|per|following) the advice of (counsel|attorneys?|lawyers?)\b/i },
  { id: 'legal_advice', label: 'legal advice reference', re: /\blegal (advice|analysis|opinion|assessment|memo(?:randum)?)\b/i },
  { id: 'litigation_strategy', label: 'litigation/negotiation strategy', re: /\b(litigation strategy|negotiation strategy|walk[- ]away (price|point)|reservation price|bottom line price)\b/i },
  { id: 'draft_positions', label: 'internal position not for disclosure', re: /\b(do not (disclose|share)|internal only|not for (the )?record)\b/i },
];

/**
 * Scan numbered chronology lines. Returns { flagged, clean } — both keep the
 * original line numbers so downstream citations stay stable.
 */
function scanChronologyLines(lines) {
  const flagged = [];
  const clean = [];
  for (const line of lines) {
    const matches = [];
    for (const p of PRIVILEGE_PATTERNS) {
      if (p.re.test(line.text)) matches.push(p.label);
    }
    if (matches.length) flagged.push({ ...line, matches: [...new Set(matches)] });
    else clean.push(line);
  }
  return { flagged, clean };
}

/** Post-draft re-scan: does generated text itself trip privilege patterns? */
function scanText(text) {
  const hits = [];
  for (const p of PRIVILEGE_PATTERNS) {
    const m = p.re.exec(String(text || ''));
    if (m) hits.push({ id: p.id, label: p.label, excerpt: m[0].slice(0, 120) });
  }
  return hits;
}

module.exports = { PRIVILEGE_PATTERNS, scanChronologyLines, scanText };
