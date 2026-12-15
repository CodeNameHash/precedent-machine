// WP10 Section 2 — sequence issues. All checks here are deterministic code
// (no LLM): date-inversion detection is a hard MVP gate (PLAN.md gate 9) and
// must not depend on model behavior. Motif comparison reuses WP5 Level 2
// machinery against cohort norms.

const MOTIF_SUPPORT_FLOOR = 0.6;

function isSubsequence(small, big) {
  let i = 0;
  for (const t of big) if (t === small[i]) i += 1;
  return i === small.length;
}

/** Draft narrative order of event types, consecutive duplicates collapsed
 * (same convention as WP5 buildSequence). */
function draftTypeOrder(items) {
  const order = [];
  for (const it of items) {
    if (!it.event_type) continue;
    if (order.length && order[order.length - 1] === it.event_type) continue;
    order.push(it.event_type);
  }
  return order;
}

/**
 * @param {Array} items parsed draft items (line order)
 * @param {object} norms from buildNorms
 * @returns {{issues: Array}}
 */
function sequenceIssues(items, norms) {
  const issues = [];

  // 1. Date inversions: a dated line whose date precedes the latest date
  //    seen so far in narrative order. Deterministic by construction.
  let prev = null; // latest-dated earlier item
  for (const it of items) {
    if (!it.date) continue;
    if (prev && it.date < prev.date) {
      issues.push({
        type: 'date_inversion',
        line: it.line,
        prior_line: prev.line,
        date: it.date,
        prior_date: prev.date,
        message:
          `Line ${it.line} (${it.date}) comes before line ${prev.line} (${prev.date}) chronologically, ` +
          `but appears after it in the draft. Likely a typo or a misplaced entry.`,
      });
    }
    if (!prev || it.date >= prev.date) prev = it;
  }

  // 2. Motif deviations: cohort motifs with high support whose event types
  //    all appear in the draft but in a different narrative order.
  const order = draftTypeOrder(items);
  const present = new Set(order);
  for (const motif of norms.motifs || []) {
    if (motif.support < MOTIF_SUPPORT_FLOOR) continue;
    if (!motif.pattern.every((t) => present.has(t))) continue; // absence is a coverage question, not a sequence one
    if (isSubsequence(motif.pattern, order)) continue;
    issues.push({
      type: 'order_deviation',
      pattern: motif.pattern,
      support: motif.support,
      message:
        `The draft contains ${motif.pattern.join(' → ')} but not in that order; ` +
        `${Math.round(motif.support * 100)}% of cohort deals follow this sequence. ` +
        `Check whether the ordering is deliberate.`,
    });
  }

  // 3. Compression: indication -> signing with far fewer negotiation
  //    events than the cohort median suggests.
  const firstIndication = items.find((it) => it.event_type === 'indication_received');
  const signing = items.find((it) => it.event_type === 'agreement_signed');
  if (firstIndication && signing && signing.line > firstIndication.line && norms.negotiation_median >= 2) {
    const between = items.filter(
      (it) => it.event_type === 'negotiation_meeting' && it.line > firstIndication.line && it.line < signing.line
    ).length;
    if (between < norms.negotiation_median / 2) {
      issues.push({
        type: 'compression',
        found: between,
        corpus_median: norms.negotiation_median,
        message:
          `The draft moves from indication_received (line ${firstIndication.line}) to agreement_signed ` +
          `(line ${signing.line}) with ${between} negotiation event${between === 1 ? '' : 's'} between them; ` +
          `cohort median is ${norms.negotiation_median}. Consider whether this compression is deliberate.`,
      });
    }
  }

  return { issues };
}

module.exports = { sequenceIssues, draftTypeOrder, MOTIF_SUPPORT_FLOOR };
