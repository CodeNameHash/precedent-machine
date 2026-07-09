// Zone 4 — intentional-omissions log. Deterministic reconciliation: every
// input chronology line ends up accounted for exactly once —
//   cited in the draft | omitted with a rationale | privilege-flagged |
//   omitted WITHOUT rationale (surfaced as needs-review; never silent).

const CANNED_RATIONALES = [
  { re: /\b(retention|severance|employment agreement|equity rollover|post.closing (role|compensation)|bonus)\b/i,
    reason: 'Compensation / retention discussions are conventionally disclosed under "Interests of Directors and Officers", not Background.' },
  { re: /\b(280g|golden parachute)\b/i,
    reason: 'Section 280G / golden parachute matters belong in "Interests of Directors and Officers" and the compensation tables.' },
  { re: /\b(litigation|complaint filed|lawsuit)\b/i,
    reason: 'Litigation updates are disclosed in the litigation section, not Background.' },
];

function cannedRationale(text) {
  for (const c of CANNED_RATIONALES) if (c.re.test(text)) return c.reason;
  return null;
}

/**
 * Reconcile input lines against the draft. opts.items = guarded parsed
 * items; opts.citedSet = line numbers cited by guard-passing sentences;
 * opts.drafterOmissions = [{line_no, reason}] from the draft model;
 * opts.flaggedLines = privilege-flagged lines.
 */
function buildOmissionsLog({ items, citedSet, drafterOmissions, flaggedLines }) {
  const byLine = new Map();
  for (const it of items) if (!byLine.has(it.line_no)) byLine.set(it.line_no, it);
  const drafterReasons = new Map();
  for (const o of drafterOmissions || []) if (!drafterReasons.has(o.line_no)) drafterReasons.set(o.line_no, o.reason);

  const omissions = [];
  for (const [lineNo, it] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
    if (citedSet.has(lineNo)) continue;
    const reason =
      drafterReasons.get(lineNo) ||
      (!it.background_relevant ? it.omit_reason : null) ||
      cannedRationale(it.source_text);
    omissions.push({
      line_no: lineNo,
      text: it.source_text,
      reason: reason || null,
      needs_review: !reason,
      source: drafterReasons.has(lineNo) ? 'drafter' : reason ? 'rule' : 'unaccounted',
    });
  }
  for (const fl of flaggedLines || []) {
    omissions.push({
      line_no: fl.line_no,
      text: fl.text,
      reason: `Excluded before drafting by the privilege scanner (${fl.matches.join('; ')}). See "Flagged for legal review".`,
      needs_review: true,
      source: 'privilege',
    });
  }
  omissions.sort((a, b) => a.line_no - b.line_no);
  return omissions;
}

module.exports = { buildOmissionsLog, cannedRationale };
