'use strict';

const IDS = Object.freeze({
  job: /^ordinary-analysis-job:[a-f0-9]{64}$/,
  run: /^analysis-run:[a-f0-9]{64}$/,
  snapshot: /^analysis-snapshot:[a-f0-9]{64}$/,
  audit: /^candidate-source-audit:[a-f0-9]{64}$/,
  candidate: /^candidate:[a-f0-9]{64}$/,
  revision: /^revision:[a-f0-9]{64}$/,
  occurrence: /^occurrence:[a-f0-9]{64}$/,
  evidence: /^(?:evidence-span|candidate-source-audit-evidence):[a-f0-9]{64}$/,
  source: /^source-unit:[a-f0-9]{64}$/
});
const SCHEMA = 'storylines-ordinary-inspection-issue-detail/1.0.0';
const SOURCE_METADATA_SCHEMA = 'storylines-ordinary-source-metadata/1.0.0';

function validId(kind, value) {
  return typeof value === 'string' && IDS[kind].test(value);
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function invalid() { throw new Error('ORDINARY_INSPECTION_ISSUE_DETAIL_UNAVAILABLE'); }
function stringArray(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0);
}
function validEvidence(row) {
  return exactKeys(row, ['evidence_span_id', 'source_unit_id', 'quotation', 'verification_state'])
    && validId('evidence', row.evidence_span_id || '') && validId('source', row.source_unit_id || '')
    && typeof row.quotation === 'string' && row.quotation.trim()
    && row.verification_state === 'EXACT_UNIQUE_MATCH';
}
function privateKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(privateKey);
  const blocked = new Set(['prompt', 'request', 'response', 'raw_response', 'model_runs',
    'producer_model_run_id', 'receipt', 'receipt_id', 'binding', 'directory', 'reviewer_id']);
  return Object.entries(value).some(([key, item]) => blocked.has(key) || privateKey(item));
}

function validLocatedEvidence(row) {
  return exactKeys(row, ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
    'end_byte', 'quotation', 'quotation_sha256', 'verification_state'])
    && /^candidate-source-audit-evidence:[a-f0-9]{64}$/.test(row.evidence_span_id || '')
    && /^[a-f0-9]{64}$/.test(row.document_id || '')
    && validId('source', row.source_unit_id || '')
    && Number.isSafeInteger(row.start_byte) && row.start_byte >= 0
    && Number.isSafeInteger(row.end_byte) && row.end_byte > row.start_byte
    && typeof row.quotation === 'string' && row.quotation.length > 0
    && new TextEncoder().encode(row.quotation).byteLength === row.end_byte - row.start_byte
    && /^[a-f0-9]{64}$/.test(row.quotation_sha256 || '')
    && row.verification_state === 'EXACT_UNIQUE_MATCH';
}

function decodeOrdinarySourceMetadata(status, body, expected) {
  const result = body?.result;
  if (status !== 200 || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expected.jobId
    || body.analysis_run_id !== expected.analysisRunId
    || body.analysis_snapshot_id !== expected.analysisSnapshotId
    || !exactKeys(result, ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id',
      'candidate_id', 'revision_id', 'occurrence_id', 'primary_evidence_span_id',
      'selected_value_scope', 'field_support'])
    || result.schema !== SOURCE_METADATA_SCHEMA
    || result.analysis_snapshot_id !== expected.analysisSnapshotId
    || !validId('audit', result.candidate_source_audit_id || '')
    || result.candidate_id !== expected.candidateId || result.revision_id !== expected.revisionId
    || result.occurrence_id !== expected.occurrenceId
    || !/^evidence-span:[a-f0-9]{64}$/.test(result.primary_evidence_span_id || '')
    || result.selected_value_scope !== 'ORIGINAL_AUDITED'
    || !Array.isArray(result.field_support) || result.field_support.some(row =>
      !exactKeys(row, ['json_pointer', 'origin', 'evidence_items'])
      || typeof row.json_pointer !== 'string' || !row.json_pointer.startsWith('/')
      || typeof row.origin !== 'string' || !row.origin
      || !Array.isArray(row.evidence_items) || !row.evidence_items.every(validLocatedEvidence))
    || privateKey(result)) throw new Error('ORDINARY_SOURCE_METADATA_UNAVAILABLE');
  return structuredClone(result);
}

async function quotationHash(value, cryptoProvider) {
  if (!cryptoProvider?.subtle?.digest) throw new Error('ORDINARY_SOURCE_METADATA_UNAVAILABLE');
  const digest = await cryptoProvider.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function loadOrdinarySourceMetadata({ jobId, analysisRunId, analysisSnapshotId,
  candidateId, revisionId, occurrenceId, fetcher = fetch, cryptoProvider = globalThis.crypto }) {
  const expected = { jobId, analysisRunId, analysisSnapshotId, candidateId, revisionId,
    occurrenceId };
  if (!validId('job', jobId || '') || !validId('run', analysisRunId || '')
    || !validId('snapshot', analysisSnapshotId || '') || !validId('candidate', candidateId || '')
    || !validId('revision', revisionId || '') || !validId('occurrence', occurrenceId || '')
    || typeof fetcher !== 'function') throw new Error('ORDINARY_SOURCE_METADATA_UNAVAILABLE');
  const query = new URLSearchParams({ job_id: jobId, source_metadata: '1',
    analysis_snapshot_id: analysisSnapshotId, candidate_id: candidateId,
    revision_id: revisionId, occurrence_id: occurrenceId });
  let response; let body; let result;
  try {
    response = await fetcher(`/api/storylines/analysis-result?${query}`,
      { credentials: 'same-origin' });
    body = await response.json();
    result = decodeOrdinarySourceMetadata(response.status, body, expected);
    const checked = new Map();
    for (const item of result.field_support.flatMap(row => row.evidence_items)) {
      const prior = checked.get(item.evidence_span_id);
      if (prior && JSON.stringify(prior) !== JSON.stringify(item)) {
        throw new Error('ORDINARY_SOURCE_METADATA_UNAVAILABLE');
      }
      if (!prior && await quotationHash(item.quotation, cryptoProvider) !== item.quotation_sha256) {
        throw new Error('ORDINARY_SOURCE_METADATA_UNAVAILABLE');
      }
      checked.set(item.evidence_span_id, item);
    }
  } catch {
    throw new Error('ORDINARY_SOURCE_METADATA_UNAVAILABLE');
  }
  return result;
}

function decodeOrdinaryInspectionIssueDetail(status, body, expected) {
  const detail = body?.result;
  const sourceAudit = detail?.source_audit;
  const conceptFit = sourceAudit?.concept_fit;
  if (status !== 200 || !exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== expected.jobId
    || body.analysis_run_id !== expected.analysisRunId
    || body.analysis_snapshot_id !== expected.analysisSnapshotId
    || !exactKeys(detail, ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id',
      'candidate_id', 'revision_id', 'occurrence_id', 'concept_id', 'extraction', 'source_audit'])
    || detail.schema !== SCHEMA || detail.analysis_snapshot_id !== expected.analysisSnapshotId
    || detail.candidate_source_audit_id !== expected.candidateSourceAuditId
    || detail.candidate_id !== expected.candidateId || detail.revision_id !== expected.revisionId
    || detail.occurrence_id !== expected.occurrenceId || typeof detail.concept_id !== 'string'
    || !detail.concept_id || !exactKeys(detail.extraction, ['disposition', 'disposition_reason'])
    || typeof detail.extraction.disposition !== 'string'
    || (detail.extraction.disposition_reason !== null
      && typeof detail.extraction.disposition_reason !== 'string')
    || !exactKeys(sourceAudit, ['selected_value_scope', 'field_support_state', 'field_support',
      'validation_errors', 'concept_fit', 'concept_fit_validation_errors', 'source_findings',
      'issue_codes', 'normalisation_summaries', 'dependency_issues', 'derived_warnings'])
    || typeof sourceAudit.selected_value_scope !== 'string'
    || typeof sourceAudit.field_support_state !== 'string'
    || !stringArray(sourceAudit.validation_errors)
    || !stringArray(sourceAudit.concept_fit_validation_errors)
    || !stringArray(sourceAudit.issue_codes)
    || !Array.isArray(sourceAudit.field_support)
    || !Array.isArray(sourceAudit.source_findings)
    || !Array.isArray(sourceAudit.normalisation_summaries)
    || !Array.isArray(sourceAudit.dependency_issues)
    || !Array.isArray(sourceAudit.derived_warnings)
    || !exactKeys(conceptFit, ['state', 'reason', 'evidence_items'])
    || typeof conceptFit.state !== 'string'
    || (conceptFit.reason !== null && typeof conceptFit.reason !== 'string')
    || !Array.isArray(conceptFit.evidence_items) || !conceptFit.evidence_items.every(validEvidence)
    || sourceAudit.field_support.some(row => !exactKeys(row,
      ['json_pointer', 'origin', 'evidence_items']) || typeof row.json_pointer !== 'string'
      || typeof row.origin !== 'string' || !Array.isArray(row.evidence_items)
      || !row.evidence_items.every(validEvidence))
    || sourceAudit.source_findings.some(row => {
      const keys = ['kind', 'value', ...(row?.attribution === undefined ? [] : ['attribution']),
        ...(row?.temporal_wording === undefined ? [] : ['temporal_wording']), 'evidence_items'];
      return !exactKeys(row, keys) || typeof row.kind !== 'string' || typeof row.value !== 'string'
        || (row.attribution !== undefined && typeof row.attribution !== 'string')
        || (row.temporal_wording !== undefined && typeof row.temporal_wording !== 'string')
        || !Array.isArray(row.evidence_items) || !row.evidence_items.every(validEvidence);
    }) || sourceAudit.normalisation_summaries.some(row =>
      !exactKeys(row, ['proposal_state', 'validation_errors'])
      || typeof row.proposal_state !== 'string' || !stringArray(row.validation_errors))
    || sourceAudit.dependency_issues.some(row =>
      !exactKeys(row, ['depends_on_candidate_id', 'issue_codes'])
      || !validId('candidate', row.depends_on_candidate_id || '') || !stringArray(row.issue_codes))
    || sourceAudit.derived_warnings.some(row => {
      if (row?.code === 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE') {
        return !exactKeys(row, ['code', 'referenced_candidate_id', 'referenced_issue_codes'])
          || !validId('candidate', row.referenced_candidate_id || '')
          || !stringArray(row.referenced_issue_codes);
      }
      if (row?.code === 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE') {
        return !exactKeys(row, ['code', 'json_pointer', 'overlapping_candidate_id',
          'overlapping_issue_codes']) || typeof row.json_pointer !== 'string'
          || !validId('candidate', row.overlapping_candidate_id || '')
          || !stringArray(row.overlapping_issue_codes);
      }
      return true;
    }) || privateKey(detail)) invalid();
  return structuredClone(detail);
}

async function loadOrdinaryInspectionIssueDetail({ jobId, analysisRunId, analysisSnapshotId,
  candidateSourceAuditId, candidateId, revisionId, occurrenceId, fetcher = fetch }) {
  const expected = { jobId, analysisRunId, analysisSnapshotId, candidateSourceAuditId, candidateId,
    revisionId, occurrenceId };
  if (!validId('job', jobId || '') || !validId('run', analysisRunId || '')
    || !validId('snapshot', analysisSnapshotId || '')
    || !validId('audit', candidateSourceAuditId || '') || !validId('candidate', candidateId || '')
    || !validId('revision', revisionId || '') || !validId('occurrence', occurrenceId || '')
    || typeof fetcher !== 'function') invalid();
  const query = new URLSearchParams({ job_id: jobId, issue_detail: '1',
    analysis_snapshot_id: analysisSnapshotId, candidate_source_audit_id: candidateSourceAuditId,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId });
  let response; let body;
  try {
    response = await fetcher(`/api/storylines/analysis-result?${query}`,
      { credentials: 'same-origin' });
    body = await response.json();
  } catch { invalid(); }
  return decodeOrdinaryInspectionIssueDetail(response.status, body, expected);
}

module.exports = { SCHEMA, SOURCE_METADATA_SCHEMA, decodeOrdinaryInspectionIssueDetail,
  decodeOrdinarySourceMetadata, loadOrdinaryInspectionIssueDetail,
  loadOrdinarySourceMetadata };
