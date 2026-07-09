// Zone 3 — gap report (WP9 spec). Deterministic diff of the parsed
// chronology against cohort norms. No LLM involved: presence is judged on
// classified event types, thresholds on corpus presence rates, and every
// entry cites a corpus exemplar carrying filing_version_id + char span.

const { SUGGESTED_QUESTIONS } = require('./norms');
const { eventTypeLabel } = require('../ui/constants');

// Event types whose absence only matters conditionally, with the condition
// tested against the chronology itself (spec: "may be required if
// related-party conflicts exist").
const CONFLICT_EVENT_TYPES = new Set([
  'director_conflict_disclosed',
  'director_ownership_disclosed',
  'family_member_relationship_disclosed',
  'related_party_agreement_disclosed',
  'management_side_agreement_signed',
]);
const CONFLICT_LINE_RE = /\b(conflict|related.part(?:y|ies)|affiliat\w+|interested director|ownership interest)\b/i;

const DEFAULT_PRESENCE_THRESHOLD = 0.5;

/**
 * Diff the chronology against cohort norms.
 * opts.items = guarded parsed chronology items; opts.cohortInfo = { key,
 * cohort } from selectCohort; opts.lines = all chronology lines (for
 * conditional triggers).
 */
function buildGapReport({ items, cohortInfo, lines, presenceThreshold = DEFAULT_PRESENCE_THRESHOLD }) {
  const present = new Set(items.map((i) => i.event_type).filter(Boolean));
  const conflictLines = (lines || []).filter((l) => CONFLICT_LINE_RE.test(l.text));
  const conflictItems = items.filter((i) => CONFLICT_EVENT_TYPES.has(i.event_type));
  const gaps = [];

  for (const norm of cohortInfo.cohort.typical_events_present || []) {
    const et = norm.event_type;
    if (present.has(et)) continue;
    const freq = `present in ${norm.deals_present} of ${norm.deals_total} corpus deals`;
    const base = {
      event_type: et,
      missing_element: eventTypeLabel(et),
      presence_rate: norm.presence_rate,
      corpus_frequency: freq,
      suggested_question: SUGGESTED_QUESTIONS[et] || `Should the Background address "${eventTypeLabel(et)}"? ${freq}.`,
      example: norm.example || null,
      conditional: false,
      condition_note: null,
    };
    if (et === 'special_committee_formed' || et === 'special_committee_meeting') {
      // Conditional: flag when the chronology itself shows conflict signals,
      // regardless of base rate.
      const signals = conflictLines.length + conflictItems.length;
      if (signals > 0) {
        gaps.push({
          ...base,
          conditional: true,
          condition_note: `Related-party / conflict signals appear in ${conflictLines.length} chronology line(s); a special committee may be required.`,
        });
      } else if (norm.presence_rate >= presenceThreshold) {
        gaps.push(base);
      }
      continue;
    }
    if (norm.presence_rate >= presenceThreshold) gaps.push(base);
  }

  gaps.sort((a, b) => (b.presence_rate || 0) - (a.presence_rate || 0));
  return {
    cohort_key: cohortInfo.key,
    cohort_n: cohortInfo.cohort.n,
    attempted_cohorts: cohortInfo.attempted || [],
    presence_threshold: presenceThreshold,
    gaps,
  };
}

module.exports = { buildGapReport, CONFLICT_EVENT_TYPES, CONFLICT_LINE_RE };
