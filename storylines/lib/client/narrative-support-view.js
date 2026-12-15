'use strict';

function fail() { throw new Error('NARRATIVE_SUPPORT_VIEW_INVALID'); }
function keys(value, names) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('|') === [...names].sort().join('|');
}
function id(value, prefix) { return typeof value === 'string' && new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value); }
function text(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 12000; }
function unique(rows, field) { return rows.every(row => row && typeof row === 'object')
  && new Set(rows.map(row => row[field])).size === rows.length; }
function ids(rows, prefix, allowEmpty = false) {
  return Array.isArray(rows) && (allowEmpty || rows.length > 0)
    && rows.every(value => id(value, prefix)) && new Set(rows).size === rows.length;
}
function assertNarrativeSupportView(value, { storyline_release_id, narrative_revision_id }) {
  if (!keys(value, ['schema', 'storyline_release_id', 'narrative_revision_id', 'is_current_head', 'source_scope', 'assessments'])
    || value.schema !== 'storylines-narrative-support-view/1.0.0'
    || value.storyline_release_id !== storyline_release_id || !id(storyline_release_id, 'storyline-release')
    || value.narrative_revision_id !== narrative_revision_id || !id(narrative_revision_id, 'narrative-revision')
    || typeof value.is_current_head !== 'boolean' || value.source_scope !== 'SUPPLIED_ELIGIBLE_FACTS_ONLY'
    || !Array.isArray(value.assessments) || !unique(value.assessments, 'assessment_id')) fail();
  for (const row of value.assessments) {
    if (!keys(row, ['assessment_id', 'reviewed_at', 'outcome', 'assertion_checks', 'fact_coverage'])
      || !id(row.assessment_id, 'narrative-support-assessment')
      || typeof row.reviewed_at !== 'string' || !Number.isFinite(Date.parse(row.reviewed_at))
      || new Date(row.reviewed_at).toISOString() !== row.reviewed_at
      || !['ISSUES_FOUND', 'UNCERTAIN', 'SUPPORTED_WITHIN_ELIGIBLE_INPUT'].includes(row.outcome)
      || !Array.isArray(row.assertion_checks) || !row.assertion_checks.length || !unique(row.assertion_checks, 'assertion_id')
      || !Array.isArray(row.fact_coverage) || !row.fact_coverage.length || !unique(row.fact_coverage, 'occurrence_id')) fail();
    for (const check of row.assertion_checks) {
      if (!keys(check, ['assertion_id', 'outcome', 'explanation', 'references'])
        || !id(check.assertion_id, 'narrative-assertion') || !text(check.explanation)
        || !['SUPPORTED', 'UNSUPPORTED', 'UNCERTAIN'].includes(check.outcome)
        || !Array.isArray(check.references) || !check.references.length
        || !unique(check.references, 'occurrence_id')) fail();
      for (const ref of check.references) {
        if (!keys(ref, ['occurrence_id', 'revision_id', 'evidence_span_ids'])
          || !id(ref.occurrence_id, 'occurrence') || !id(ref.revision_id, '(?:revision|reviewed-revision|lawyer-authored-revision)')
          || !ids(ref.evidence_span_ids, 'evidence-span')) fail();
      }
    }
    for (const coverage of row.fact_coverage) {
      if (!keys(coverage, ['occurrence_id', 'revision_id', 'outcome', 'assertion_ids', 'evidence_span_ids', 'explanation'])
        || !id(coverage.occurrence_id, 'occurrence') || !id(coverage.revision_id, '(?:revision|reviewed-revision|lawyer-authored-revision)')
        || !['COVERED', 'OMITTED', 'NOT_MATERIAL_TO_SUMMARY', 'UNCERTAIN'].includes(coverage.outcome)
        || !text(coverage.explanation)
        || !ids(coverage.assertion_ids, 'narrative-assertion', coverage.outcome !== 'COVERED')
        || !ids(coverage.evidence_span_ids, 'evidence-span')
        || (['OMITTED', 'NOT_MATERIAL_TO_SUMMARY'].includes(coverage.outcome)
          && coverage.assertion_ids.length !== 0)) fail();
      for (const assertionId of coverage.assertion_ids) {
        const assertion = row.assertion_checks.find(check => check.assertion_id === assertionId);
        if (!assertion || !assertion.references.some(ref => ref.occurrence_id === coverage.occurrence_id
          && ref.revision_id === coverage.revision_id)
          || (coverage.outcome === 'COVERED' && assertion.outcome !== 'SUPPORTED')) fail();
      }
    }
    const derived = row.assertion_checks.some(check => check.outcome === 'UNSUPPORTED')
      || row.fact_coverage.some(check => check.outcome === 'OMITTED') ? 'ISSUES_FOUND'
      : row.assertion_checks.some(check => check.outcome === 'UNCERTAIN')
        || row.fact_coverage.some(check => check.outcome === 'UNCERTAIN') ? 'UNCERTAIN'
          : 'SUPPORTED_WITHIN_ELIGIBLE_INPUT';
    if (row.outcome !== derived) fail();
  }
  return value;
}
module.exports = { assertNarrativeSupportView };
