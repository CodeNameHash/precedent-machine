'use strict';

const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { analyseRevisionLineage } = require('./revision-lineage');
const { projectCandidateSourceAuditForReview }
  = require('./phase1c-source-audit-review');

const SCHEMA = 'storylines-ordinary-inspection-issue-detail/1.0.0';
const SOURCE_METADATA_SCHEMA = 'storylines-ordinary-source-metadata/1.0.0';
const IDS = Object.freeze({
  snapshot: /^analysis-snapshot:[a-f0-9]{64}$/,
  audit: /^candidate-source-audit:[a-f0-9]{64}$/,
  candidate: /^candidate:[a-f0-9]{64}$/,
  revision: /^revision:[a-f0-9]{64}$/,
  occurrence: /^occurrence:[a-f0-9]{64}$/,
  evidence: /^(?:evidence-span|candidate-source-audit-evidence):[a-f0-9]{64}$/,
  source: /^source-unit:[a-f0-9]{64}$/
});

function invalid() { throw new Error('ORDINARY_INSPECTION_ISSUE_DETAIL_INVALID'); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function validId(kind, value) {
  return typeof value === 'string' && IDS[kind].test(value);
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function strings(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0);
}
function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function evidenceItem(item, includeLocation = false) {
  if (!item || !validId('evidence', item.evidence_span_id || '')
    || !validId('source', item.source_unit_id || '') || typeof item.quotation !== 'string'
    || !item.quotation.trim()
    || (includeLocation && (!/^[a-f0-9]{64}$/.test(item.document_id || '')
      || !Number.isSafeInteger(item.start_byte) || item.start_byte < 0
      || !Number.isSafeInteger(item.end_byte) || item.end_byte <= item.start_byte
      || item.end_byte - item.start_byte !== Buffer.byteLength(item.quotation, 'utf8')
      || !/^[a-f0-9]{64}$/.test(item.quotation_sha256 || '')
      || item.quotation_sha256 !== sha256(item.quotation)))
    || item.verification_state !== 'EXACT_UNIQUE_MATCH') invalid();
  return { evidence_span_id: item.evidence_span_id,
    ...(includeLocation ? { document_id: item.document_id } : {}),
    source_unit_id: item.source_unit_id,
    ...(includeLocation ? { start_byte: item.start_byte, end_byte: item.end_byte } : {}),
    quotation: item.quotation,
    ...(includeLocation ? { quotation_sha256: item.quotation_sha256 } : {}),
    verification_state: item.verification_state };
}

function projectOrdinaryInspectionIssueDetail({ analysis_snapshot: snapshot,
  candidate_source_audit: audit, candidate_id: candidateId, revision_id: revisionId,
  occurrence_id: occurrenceId }) {
  if (!snapshot || !audit || !validId('snapshot', snapshot.analysis_snapshot_id || '')
    || !validId('audit', audit.candidate_source_audit_id || '')
    || !validId('candidate', candidateId || '') || !validId('revision', revisionId || '')
    || !validId('occurrence', occurrenceId || '') || !Array.isArray(snapshot.candidates)
    || !Array.isArray(snapshot.revisions) || !Array.isArray(audit.field_support_assessments)
    || !Array.isArray(audit.evidence_spans) || !Array.isArray(audit.issue_projection?.candidate_issues)
    || !Array.isArray(audit.issue_projection?.dependency_issues)) invalid();
  const candidates = snapshot.candidates.filter(row => row?.candidate_id === candidateId);
  if (candidates.length !== 1) invalid();
  const candidate = candidates[0];
  let lineage;
  try { lineage = analyseRevisionLineage(snapshot.revisions, candidateId); } catch { invalid(); }
  const base = lineage.bases[0];
  if (base.revision_id !== revisionId || base.occurrence_id !== occurrenceId
    || !isDeepStrictEqual(base.proposed_value, candidate.value)) invalid();
  const assessments = audit.field_support_assessments
    .filter(row => row?.candidate_id === candidateId);
  if (assessments.length !== 1) invalid();
  const assessment = assessments[0];
  const evidence = new Map(audit.evidence_spans.map(row => [row?.evidence_span_id, row]));
  if (evidence.size !== audit.evidence_spans.length || evidence.has(undefined)) invalid();
  let review;
  try {
    review = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
      candidate_source_audit: audit, selected_proposals: [{ candidate_id: candidateId,
        revision_id: revisionId, proposed_value: base.proposed_value,
        clarification_state: 'NONE', is_original_revision: true }] });
  } catch { invalid(); }
  const diagnostic = review.item_diagnostics?.[0];
  if (!diagnostic || diagnostic.candidate_id !== candidateId
    || diagnostic.selected_revision_id !== revisionId) invalid();
  const items = ids => {
    if (!Array.isArray(ids)) invalid();
    return ids.map(id => {
      const item = evidence.get(id);
      if (!item) invalid();
      return evidenceItem(item);
    });
  };
  const fieldSupport = (assessment.field_support || []).map(row => {
    if (!row || typeof row.json_pointer !== 'string' || !row.json_pointer.startsWith('/')
      || typeof row.origin !== 'string' || !row.origin || !Array.isArray(row.evidence_span_ids)) invalid();
    return { json_pointer: row.json_pointer, origin: row.origin,
      evidence_items: items(row.evidence_span_ids) };
  });
  const sourceFindings = (assessment.source_findings || []).map(row => {
    if (!row || typeof row.kind !== 'string' || !row.kind || typeof row.value !== 'string'
      || !row.value || !Array.isArray(row.evidence_span_ids)) invalid();
    return { kind: row.kind, value: row.value,
      ...(row.attribution === undefined ? {} : { attribution: row.attribution }),
      ...(row.temporal_wording === undefined ? {} : { temporal_wording: row.temporal_wording }),
      evidence_items: items(row.evidence_span_ids) };
  });
  const conceptFit = diagnostic.original_concept_fit;
  const dependencyIssues = audit.issue_projection.dependency_issues
    .filter(row => row?.candidate_id === candidateId).map(row => {
      if (!validId('candidate', row.depends_on_candidate_id || '') || !strings(row.issue_codes)) invalid();
      return { depends_on_candidate_id: row.depends_on_candidate_id,
        issue_codes: [...row.issue_codes] };
    });
  const normalisationSummaries = diagnostic.original_normalisation_summaries.map(row => {
    if (!row || typeof row.proposal_state !== 'string' || !row.proposal_state
      || !strings(row.validation_errors)) invalid();
    return { proposal_state: row.proposal_state, validation_errors: [...row.validation_errors] };
  });
  const derivedWarnings = diagnostic.derived_warnings.map(row => {
    if (!row || typeof row.code !== 'string' || !row.code) invalid();
    if (row.code === 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE') {
      if (!validId('candidate', row.referenced_candidate_id || '')
        || !strings(row.referenced_issue_codes)) invalid();
      return { code: row.code, referenced_candidate_id: row.referenced_candidate_id,
        referenced_issue_codes: [...row.referenced_issue_codes] };
    }
    if (row.code === 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE') {
      if (!validId('candidate', row.overlapping_candidate_id || '')
        || !strings(row.overlapping_issue_codes) || typeof row.json_pointer !== 'string') invalid();
      return { code: row.code, json_pointer: row.json_pointer,
        overlapping_candidate_id: row.overlapping_candidate_id,
        overlapping_issue_codes: [...row.overlapping_issue_codes] };
    }
    invalid();
  });
  const result = {
    schema: SCHEMA,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: audit.candidate_source_audit_id,
    candidate_id: candidateId,
    revision_id: revisionId,
    occurrence_id: occurrenceId,
    concept_id: candidate.concept_id,
    extraction: { disposition: base.disposition,
      disposition_reason: base.disposition_reason ?? null },
    source_audit: {
      selected_value_scope: diagnostic.selected_value_scope,
      field_support_state: diagnostic.original_candidate_evidence_state,
      field_support: fieldSupport,
      validation_errors: clone(assessment.validation_errors || []),
      concept_fit: { state: conceptFit.state, reason: conceptFit.reason,
        evidence_items: (conceptFit.evidence_items || []).map(item => evidenceItem(item)) },
      concept_fit_validation_errors: clone(assessment.concept_fit_validation_errors || []),
      source_findings: sourceFindings,
      issue_codes: clone(diagnostic.original_candidate_issue_codes),
      normalisation_summaries: normalisationSummaries,
      dependency_issues: dependencyIssues,
      derived_warnings: derivedWarnings
    }
  };
  return assertOrdinaryInspectionIssueDetail(result);
}

function projectOrdinarySourceMetadata(input) {
  const detail = projectOrdinaryInspectionIssueDetail(input);
  const snapshot = input?.analysis_snapshot;
  const candidate = snapshot?.candidates?.find(row => row?.candidate_id === detail.candidate_id);
  const primary = candidate?.evidence;
  if (!candidate || snapshot.candidates.filter(row => row?.candidate_id === detail.candidate_id).length !== 1
    || !/^evidence-span:[a-f0-9]{64}$/.test(primary?.evidence_span_id || '')
    || primary.document_id !== candidate.document_id
    || primary.source_unit_id !== candidate.source_unit_id
    || primary.verification_state !== 'EXACT_UNIQUE_MATCH'
    || !Number.isSafeInteger(primary.start_byte) || primary.start_byte < 0
    || !Number.isSafeInteger(primary.end_byte) || primary.end_byte <= primary.start_byte
    || typeof primary.quotation !== 'string' || !primary.quotation
    || primary.end_byte - primary.start_byte !== Buffer.byteLength(primary.quotation, 'utf8')
    || primary.quotation_sha256 !== sha256(primary.quotation)) invalid();
  const assessment = input.candidate_source_audit.field_support_assessments
    .find(row => row?.candidate_id === detail.candidate_id);
  const evidence = new Map(input.candidate_source_audit.evidence_spans
    .map(row => [row?.evidence_span_id, row]));
  const fieldSupport = (assessment.field_support || []).map(row => ({
    json_pointer: row.json_pointer, origin: row.origin,
    evidence_items: row.evidence_span_ids.map(id => evidenceItem(evidence.get(id), true))
  }));
  return assertOrdinarySourceMetadata({ schema: SOURCE_METADATA_SCHEMA,
    analysis_snapshot_id: detail.analysis_snapshot_id,
    candidate_source_audit_id: detail.candidate_source_audit_id,
    candidate_id: detail.candidate_id, revision_id: detail.revision_id,
    occurrence_id: detail.occurrence_id,
    primary_evidence_span_id: primary.evidence_span_id,
    selected_value_scope: detail.source_audit.selected_value_scope,
    field_support: fieldSupport });
}

function assertOrdinarySourceMetadata(value) {
  if (!exactKeys(value, ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id',
    'candidate_id', 'revision_id', 'occurrence_id', 'primary_evidence_span_id',
    'selected_value_scope', 'field_support']) || value.schema !== SOURCE_METADATA_SCHEMA
    || !validId('snapshot', value.analysis_snapshot_id || '')
    || !validId('audit', value.candidate_source_audit_id || '')
    || !validId('candidate', value.candidate_id || '')
    || !validId('revision', value.revision_id || '')
    || !validId('occurrence', value.occurrence_id || '')
    || !/^evidence-span:[a-f0-9]{64}$/.test(value.primary_evidence_span_id || '')
    || value.selected_value_scope !== 'ORIGINAL_AUDITED'
    || !Array.isArray(value.field_support)) invalid();
  for (const row of value.field_support) {
    if (!exactKeys(row, ['json_pointer', 'origin', 'evidence_items'])
      || typeof row.json_pointer !== 'string' || !row.json_pointer.startsWith('/')
      || typeof row.origin !== 'string' || !row.origin || !Array.isArray(row.evidence_items)) invalid();
    row.evidence_items.forEach(item => {
      if (!exactKeys(item, ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
        'end_byte', 'quotation', 'quotation_sha256', 'verification_state'])) invalid();
      evidenceItem(item, true);
    });
  }
  return clone(value);
}

function assertOrdinaryInspectionIssueDetail(value) {
  const topKeys = ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id', 'candidate_id',
    'revision_id', 'occurrence_id', 'concept_id', 'extraction', 'source_audit'];
  const auditKeys = ['selected_value_scope', 'field_support_state', 'field_support',
    'validation_errors', 'concept_fit', 'concept_fit_validation_errors', 'source_findings',
    'issue_codes', 'normalisation_summaries', 'dependency_issues', 'derived_warnings'];
  if (!exactKeys(value, topKeys) || value.schema !== SCHEMA
    || !validId('snapshot', value.analysis_snapshot_id || '')
    || !validId('audit', value.candidate_source_audit_id || '')
    || !validId('candidate', value.candidate_id || '') || !validId('revision', value.revision_id || '')
    || !validId('occurrence', value.occurrence_id || '') || typeof value.concept_id !== 'string'
    || !value.concept_id || !exactKeys(value.extraction, ['disposition', 'disposition_reason'])
    || typeof value.extraction.disposition !== 'string' || !value.extraction.disposition
    || (value.extraction.disposition_reason !== null
      && (typeof value.extraction.disposition_reason !== 'string'
        || !value.extraction.disposition_reason))
    || !exactKeys(value.source_audit, auditKeys)
    || typeof value.source_audit.selected_value_scope !== 'string'
    || typeof value.source_audit.field_support_state !== 'string'
    || !strings(value.source_audit.validation_errors)
    || !strings(value.source_audit.concept_fit_validation_errors)
    || !strings(value.source_audit.issue_codes)
    || !Array.isArray(value.source_audit.field_support)
    || !Array.isArray(value.source_audit.source_findings)
    || !Array.isArray(value.source_audit.normalisation_summaries)
    || !Array.isArray(value.source_audit.dependency_issues)
    || !Array.isArray(value.source_audit.derived_warnings)) invalid();
  const fit = value.source_audit.concept_fit;
  if (!exactKeys(fit, ['state', 'reason', 'evidence_items'])
    || typeof fit.state !== 'string' || (fit.reason !== null
      && (typeof fit.reason !== 'string' || !fit.reason.trim()))
    || !Array.isArray(fit.evidence_items)) invalid();
  for (const row of value.source_audit.field_support) {
    if (!exactKeys(row, ['json_pointer', 'origin', 'evidence_items'])
      || typeof row.json_pointer !== 'string' || typeof row.origin !== 'string'
      || !Array.isArray(row.evidence_items)) invalid();
    row.evidence_items.forEach(item => evidenceItem(item));
  }
  for (const row of value.source_audit.source_findings) {
    const keys = ['kind', 'value', ...(row?.attribution === undefined ? [] : ['attribution']),
      ...(row?.temporal_wording === undefined ? [] : ['temporal_wording']), 'evidence_items'];
    if (!exactKeys(row, keys) || typeof row.kind !== 'string' || typeof row.value !== 'string'
      || (row.attribution !== undefined && typeof row.attribution !== 'string')
      || (row.temporal_wording !== undefined && typeof row.temporal_wording !== 'string')
      || !Array.isArray(row.evidence_items)) invalid();
    row.evidence_items.forEach(item => evidenceItem(item));
  }
  for (const row of value.source_audit.normalisation_summaries) {
    if (!exactKeys(row, ['proposal_state', 'validation_errors'])
      || typeof row.proposal_state !== 'string' || !row.proposal_state
      || !strings(row.validation_errors)) invalid();
  }
  for (const row of value.source_audit.dependency_issues) {
    if (!exactKeys(row, ['depends_on_candidate_id', 'issue_codes'])
      || !validId('candidate', row.depends_on_candidate_id || '')
      || !strings(row.issue_codes)) invalid();
  }
  for (const row of value.source_audit.derived_warnings) {
    if (row?.code === 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE') {
      if (!exactKeys(row, ['code', 'referenced_candidate_id', 'referenced_issue_codes'])
        || !validId('candidate', row.referenced_candidate_id || '')
        || !strings(row.referenced_issue_codes)) invalid();
    } else if (row?.code === 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE') {
      if (!exactKeys(row, ['code', 'json_pointer', 'overlapping_candidate_id',
        'overlapping_issue_codes']) || typeof row.json_pointer !== 'string'
        || !validId('candidate', row.overlapping_candidate_id || '')
        || !strings(row.overlapping_issue_codes)) invalid();
    } else invalid();
  }
  fit.evidence_items.forEach(item => evidenceItem(item));
  return clone(value);
}

module.exports = { SCHEMA, SOURCE_METADATA_SCHEMA, assertOrdinaryInspectionIssueDetail,
  assertOrdinarySourceMetadata, projectOrdinaryInspectionIssueDetail,
  projectOrdinarySourceMetadata };
