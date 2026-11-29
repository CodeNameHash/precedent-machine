// WP10 Section 4 — privilege risk scan. RED / YELLOW / GREEN per line, with
// a rewrite suggestion for every RED and YELLOW line.
//
// SCOPE NOTE: this is the WP10-level heuristic (regex rules, local-only, no
// LLM, nothing outbound) specced in WP10-chronology-reviewer.md §4. The
// hardened privilege scanner — named-individual detection, board-quote
// detection, firm-sample fixture sets — is ENTERPRISE-CLAUDE.md §7 scope
// (packages/privilege-scan/) and gates go-live; this module does not claim
// to replace it.

const QUOTE_RE = /["“][^"”]{3,}["”]/;
const COUNSEL_RE = /\b(counsel|attorneys?|lawyers?|law firm|LLP)\b/i;

// Each RED rule: [pattern, reason]. Ordered roughly by specificity.
/** @type {Array<[RegExp, string]>} */
const RED_RULES = [
  [/attorney[-\s]client/i, 'explicit attorney-client reference'],
  [/work[-\s]product/i, 'explicit work-product reference'],
  [/\bprivileged?\b/i, 'explicit privilege marker'],
  [/\b(counsel|attorneys?|lawyers?)\b[^.;]{0,120}\b(advised|advises|recommended|cautioned|warned|instructed|opined|concluded)\b/i,
    'quotes or characterizes legal advice'],
  [/\b(advised|recommended|cautioned|warned|instructed|opined)\b[^.;]{0,60}\bby\b[^.;]{0,60}\b(counsel|attorneys?|lawyers?)\b/i,
    'quotes or characterizes legal advice'],
  [/advice of (outside |legal )?counsel/i, 'invokes advice of counsel'],
  [/should not (be )?disclos/i, 'records a decision to withhold disclosure'],
  [/for counsel('s)? (eyes|review) only/i, 'explicit privilege marker'],
  [/strateg\w*[^.;]{0,60}\b(opposing|plaintiffs?'?|litigation) counsel\b/i, 'litigation strategy against counsel'],
];

/** @type {Array<[RegExp, string]>} */
const YELLOW_RULES = [
  [COUNSEL_RE, 'bare mention of counsel involvement — safe only if it stays a process fact'],
  [/\blegal (analysis|assessment|exposure|risk)\b/i, 'characterizes legal analysis'],
  [/\bboard deliberat/i, 'board deliberation detail'],
];

const RED_REWRITE =
  'Delete this line, or restate it as a bare process fact that omits the substance of counsel\'s input ' +
  '(e.g. "The board met with its legal advisors to discuss the draft merger agreement.").';
const YELLOW_REWRITE =
  'Keep it to who met and when; do not characterize what counsel said or thought.';

/** True when the parsed line's actors include a legal advisor — lets the
 * scanner recognize a law firm by role without embedding firm names. */
function hasCounselActor(actors) {
  return (actors || []).some((a) => /counsel/i.test(a.role || ''));
}

/** Classify one line. Returns {level, reasons, rewrite}. */
function classifyLine(text, { counselActor = false } = {}) {
  const reasons = [];
  for (const [re, reason] of RED_RULES) {
    if (re.test(text) && !reasons.includes(reason)) reasons.push(reason);
  }
  // A direct quotation in a line that involves counsel (by keyword or by
  // actor role) is a quoted legal communication even without an advice verb.
  if (reasons.length === 0 && QUOTE_RE.test(text) && (COUNSEL_RE.test(text) || counselActor)) {
    reasons.push('direct quotation in a line involving counsel');
  }
  if (reasons.length > 0) return { level: 'RED', reasons, rewrite: RED_REWRITE };

  for (const [re, reason] of YELLOW_RULES) {
    if (re.test(text)) return { level: 'YELLOW', reasons: [reason], rewrite: YELLOW_REWRITE };
  }
  if (counselActor) {
    return {
      level: 'YELLOW',
      reasons: ['line involves a legal advisor (by actor role) — safe only if it stays a process fact'],
      rewrite: YELLOW_REWRITE,
    };
  }
  return { level: 'GREEN', reasons: [], rewrite: null };
}

/**
 * @param {Array} items parsed draft items
 * @returns {{lines: Array<{line, level, reasons, rewrite, text}>, counts: {RED, YELLOW, GREEN}}}
 */
function privilegeScan(items) {
  const lines = items.map((it) => ({
    line: it.line,
    text: it.text,
    ...classifyLine(it.text, { counselActor: hasCounselActor(it.actors) }),
  }));
  const counts = { RED: 0, YELLOW: 0, GREEN: 0 };
  for (const l of lines) counts[l.level] += 1;
  return { lines, counts };
}

module.exports = { privilegeScan, classifyLine, hasCounselActor };
