'use strict';

const COMPARISON_QUALIFICATION = 'Only reviewed facts in this saved set are compared. No match does not mean the event did not happen. This result does not show whether a feature is common or unusual.';

function comparisonMemberFields(member) {
  return member?.member_kind === 'SAVED_RELEASE'
    ? ['member_kind', 'saved_release_member_id'] : ['ordinary_analysis_job_id'];
}
function validComparisonMemberIdentity(member) {
  return member?.member_kind === 'SAVED_RELEASE'
    ? /^saved-release-comparison-member:[a-f0-9]{64}$/.test(member.saved_release_member_id || '')
    : member?.member_kind === undefined
      && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(member?.ordinary_analysis_job_id || '');
}
function comparisonMemberKey(member) {
  return member.member_kind === 'SAVED_RELEASE'
    ? member.saved_release_member_id : member.ordinary_analysis_job_id;
}
function savedComparisonHref(member, occurrenceId, recordId = null, evidenceId = null) {
  return `/api/storylines/analysis-comparison?${new URLSearchParams({
    mode: evidenceId === null ? 'event' : 'evidence',
    member: member.saved_release_member_id, release: member.storyline_release_id,
    snapshot: member.analysis_snapshot_id, occurrence: occurrenceId,
    ...(evidenceId === null ? {} : { record: recordId, evidence: evidenceId })
  })}`;
}
function validSavedComparisonEvidence(value) {
  const keys = ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte', 'end_byte', 'quotation'];
  return value && Object.keys(value).sort().join(',') === keys.sort().join(',')
    && /^evidence-span:[a-f0-9]{64}$/.test(value.evidence_span_id || '')
    && /^(?:document:)?[a-f0-9]{64}$/.test(value.document_id || '')
    && /^source-unit:[a-f0-9]{64}$/.test(value.source_unit_id || '')
    && Number.isSafeInteger(value.start_byte) && value.start_byte >= 0
    && Number.isSafeInteger(value.end_byte) && value.end_byte > value.start_byte
    && typeof value.quotation === 'string'
    && new TextEncoder().encode(value.quotation).length === value.end_byte - value.start_byte;
}
function validSavedComparisonSource(link, member, fact) {
  return link && Object.keys(link).sort().join(',') === 'evidence,evidence_span_id,href'
    && validSavedComparisonEvidence(link.evidence)
    && link.evidence_span_id === link.evidence.evidence_span_id
    && link.href === savedComparisonHref(member, fact.occurrence_id, fact.record_id,
      link.evidence_span_id);
}

module.exports = { COMPARISON_QUALIFICATION, comparisonMemberFields,
  validComparisonMemberIdentity, comparisonMemberKey, savedComparisonHref,
  validSavedComparisonEvidence, validSavedComparisonSource };
