'use strict';

const { isDeepStrictEqual } = require('node:util');
const { assertOrdinaryNarrativeState } = require('./ordinary-narrative-revision');
const { assertNarrativeSupportReview } = require('./narrative-support-review');

const FIELD = 'narrative_support_assessments';
function fail(code) { throw new Error(`NARRATIVE_SUPPORT_STORE_${code}`); }
function collection(state) {
  assertOrdinaryNarrativeState(state);
  const rows = state[FIELD] === undefined ? {} : state[FIELD];
  if (!rows || typeof rows !== 'object' || Array.isArray(rows)) fail('STATE_INVALID');
  for (const [id, assessment] of Object.entries(rows)) {
    const checked = assertNarrativeSupportReview({ state, assessment });
    if (id !== checked.assessment_id) fail('STATE_INVALID');
  }
  return rows;
}
function readNarrativeSupportAssessments({ state, storyline_release_id, narrative_revision_id }) {
  const rows = collection(state);
  const revision = Object.hasOwn(state.narrative_revisions || {}, narrative_revision_id)
    && state.narrative_revisions[narrative_revision_id];
  if (!revision || revision.storyline_release_id !== storyline_release_id) fail('REVISION_MISMATCH');
  return { storyline_release_id, narrative_revision_id,
    is_current_head: state.narrative_heads?.[storyline_release_id] === narrative_revision_id,
    source_scope: 'SUPPLIED_ELIGIBLE_FACTS_ONLY',
    assessments: Object.values(rows).filter(row => row.request.narrative_revision_id === narrative_revision_id)
      .sort((a, b) => a.reviewed_at.localeCompare(b.reviewed_at) || a.assessment_id.localeCompare(b.assessment_id))
      .map(row => structuredClone(row)) };
}
function appendNarrativeSupportAssessment({ state, storyline_release_id, assessment }) {
  const rows = collection(state), checked = assertNarrativeSupportReview({ state, assessment });
  if (checked.request.storyline_release_id !== storyline_release_id) fail('RELEASE_MISMATCH');
  const existing = rows[checked.assessment_id];
  if (existing) {
    if (!isDeepStrictEqual(existing, checked)) fail('RECORD_CONFLICT');
    return { state: structuredClone(state), assessment: structuredClone(existing), replayed: true };
  }
  if (state.narrative_heads?.[storyline_release_id] !== checked.request.narrative_revision_id) fail('STALE_HEAD');
  return { state: { ...structuredClone(state), [FIELD]: { ...structuredClone(rows),
    [checked.assessment_id]: structuredClone(checked) } }, assessment: structuredClone(checked), replayed: false };
}
module.exports = { readNarrativeSupportAssessments, appendNarrativeSupportAssessment };
