'use strict';

const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { analyseRevisionLineage } = require('./revision-lineage');
const { createRevisionId } = require('./phase1a-analysis');
const { DISCLOSURE_PROCESS_PROFILE } = require('./phase2-disclosure-profile');
const { assertCandidateSourceAuditSnapshot }
  = require('./phase1c-candidate-source-audit');
const { projectOrdinaryDraftDiagnostics, assertDevelopmentRoleSnapshot } = require('./ordinary-draft-diagnostics');
const { assertOrdinaryAnalysisJob } = require('./ordinary-analysis-job');
const { validateOrdinaryAnalysisResultReceipt }
  = require('../server/ordinary-analysis-result-package');

const SCHEMA = 'storylines-ordinary-selected-review-batch/1.0.0';
const ROLE_SCHEMA = 'storylines-ordinary-selected-review-batch/1.1.0';
const OCCURRENCE_SCHEMA = 'storylines-ordinary-selected-review-batch/1.2.0';
const PROCESSING_SCHEMA = 'storylines-ordinary-selected-review-batch/1.3.0';
const RECENT_SCHEMA = 'storylines-ordinary-selected-review-batch/1.4.0';
const OWNER_CONTEXT_SCHEMA = 'storylines-ordinary-selected-review-batch/1.5.0';
const PROSE_SUPPORT_SCHEMA = 'storylines-ordinary-selected-review-batch/1.6.0';
const PROCESSING = { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' };
const INPUT_KEYS = ['snapshot', 'job', 'receipt', 'audit', 'draft', 'mode',
  'assessment_partition', 'selected_candidate_ids', 'request_id', 'reviewer_id', 'created_at'];
const BATCH_KEYS = ['selected_review_batch_id', 'schema', 'mode', 'assessment_partition',
  'qualification_effect', 'request_id', 'request_fingerprint', 'ordinary_analysis_job_id',
  'result_package_receipt_id', 'source_bundle_id', 'analysis_run_id', 'analysis_snapshot_id',
  'candidate_source_audit_id', 'reviewer_id', 'created_at', 'items'];
const ITEM_KEYS = ['candidate_id', 'selected_revision_id', 'selected_value_id', 'evidence_span_ids'];
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const IDS = {
  job: /^ordinary-analysis-job:[a-f0-9]{64}$/,
  receipt: /^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/,
  bundle: /^local-source-bundle:[a-f0-9]{64}$/,
  run: /^analysis-run:[a-f0-9]{64}$/,
  snapshot: /^analysis-snapshot:[a-f0-9]{64}$/,
  audit: /^candidate-source-audit:[a-f0-9]{64}$/,
  batch: /^ordinary-selected-review-batch:[a-f0-9]{64}$/,
  evidence: /^evidence-span:[a-f0-9]{64}$/
};

function invalid() { throw new Error('ORDINARY_SELECTED_REVIEW_BATCH_INVALID'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function assertPlainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) invalid();
    return;
  }
  if (typeof value !== 'object' || seen.has(value)) invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) invalid();
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => typeof key !== 'string'
    || descriptors[key].get || descriptors[key].set
    || (descriptors[key].enumerable !== true && !(Array.isArray(value) && key === 'length')))) invalid();
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length
      || keys.some((key, index) => key !== String(index))) invalid();
  }
  for (const descriptor of Object.values(descriptors)) {
    if (descriptor.enumerable) assertPlainData(descriptor.value, seen);
  }
  seen.delete(value);
}

function assertTimestamp(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))
    || new Date(value).toISOString() !== value) invalid();
}

function evidenceRecords(snapshot, evidenceSpanId) {
  const rows = snapshot.candidates.flatMap(candidate => [candidate.evidence,
    ...(candidate.supporting_evidence || [])]).filter(row => row?.evidence_span_id === evidenceSpanId);
  return [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
}

function assertEvidenceExact(snapshot, candidate, evidenceSpanId) {
  const records = evidenceRecords(snapshot, evidenceSpanId);
  if (records.length !== 1) invalid();
  const evidence = records[0];
  const sourceUnitId = evidence.source_unit_id
    || (candidate.evidence?.evidence_span_id === evidenceSpanId ? candidate.source_unit_id : null);
  const unit = snapshot.source_units.find(row => row.source_unit_id === sourceUnitId);
  if (!unit || evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
    || !IDS.evidence.test(evidenceSpanId) || typeof evidence.quotation !== 'string'
    || evidence.quotation.length === 0 || evidence.document_id !== unit.document_id
    || candidate.document_id !== unit.document_id
    || evidence.quotation_sha256 !== sha256(evidence.quotation)) invalid();
  const evidenceBody = { document_id: evidence.document_id, source_unit_id: evidence.source_unit_id,
    start_byte: evidence.start_byte, end_byte: evidence.end_byte, quotation: evidence.quotation,
    quotation_sha256: evidence.quotation_sha256, verification_state: evidence.verification_state };
  const unitBytes = Buffer.from(unit.text, 'utf8');
  const quotationBytes = Buffer.from(evidence.quotation, 'utf8');
  const first = unitBytes.indexOf(quotationBytes);
  if (evidence.evidence_span_id !== contentId('evidence-span', evidenceBody)
    || evidence.end_byte - evidence.start_byte !== quotationBytes.length
    || first < 0 || unitBytes.indexOf(quotationBytes, first + 1) >= 0
    || unit.start_byte + first !== evidence.start_byte
    || unit.start_byte + first + quotationBytes.length !== evidence.end_byte) invalid();
}

function candidateItem(snapshot, candidate) {
  const candidateBody = {
    concept_id: candidate.concept_id, value: clone(candidate.value),
    document_id: candidate.document_id, source_unit_id: candidate.source_unit_id,
    evidence: clone(candidate.evidence), producer_model_run_id: candidate.producer_model_run_id,
    extraction_profile_id: candidate.extraction_profile_id,
    extraction_profile_version: candidate.extraction_profile_version,
    ...(Object.hasOwn(candidate, 'field_evidence')
      ? { field_evidence: clone(candidate.field_evidence) } : {})
  };
  const revisions = snapshot.revisions.filter(row => row.candidate_id === candidate.candidate_id);
  let lineage;
  try { lineage = analyseRevisionLineage(revisions, candidate.candidate_id); } catch { invalid(); }
  const base = lineage.bases[0];
  if (candidate.review_state !== 'PROPOSED' || !base
    || base.review_state !== 'PROPOSED'
    || candidate.candidate_id !== contentId('candidate', candidateBody)
    || !isDeepStrictEqual(base.proposed_value, candidate.value)
    || base.revision_id !== createRevisionId(candidate, base.occurrence_id)
    || base.revision_id !== contentId('revision', Object.fromEntries(Object.entries(base)
      .filter(([key]) => !['revision_id', 'candidate_id'].includes(key))))) invalid();
  if (!Array.isArray(candidate.supporting_evidence)
    || !Array.isArray(candidate.supporting_evidence_span_ids)
    || candidate.supporting_evidence_span_ids.length !== candidate.supporting_evidence.length
    || candidate.supporting_evidence_span_ids.some((id, index) =>
      id !== candidate.supporting_evidence[index].evidence_span_id)) invalid();
  const evidenceSpanIds = [...new Set([
    base.evidence_span_id,
    ...(base.evidence_span_ids || []),
    candidate.evidence?.evidence_span_id,
    ...(candidate.supporting_evidence || []).map(row => row.evidence_span_id)
  ].filter(Boolean))].sort();
  if (evidenceSpanIds.length === 0) invalid();
  for (const evidenceSpanId of evidenceSpanIds) assertEvidenceExact(snapshot, candidate, evidenceSpanId);
  return { candidate_id: candidate.candidate_id, selected_revision_id: base.revision_id,
    selected_value_id: contentId('ordinary-draft-value', candidate.value), evidence_span_ids: evidenceSpanIds };
}

function fingerprintBody(batch) {
  return { schema: batch.schema, mode: batch.mode,
    assessment_partition: batch.assessment_partition,
    qualification_effect: batch.qualification_effect, request_id: batch.request_id,
    ordinary_analysis_job_id: batch.ordinary_analysis_job_id,
    result_package_receipt_id: batch.result_package_receipt_id,
    source_bundle_id: batch.source_bundle_id, analysis_run_id: batch.analysis_run_id,
    analysis_snapshot_id: batch.analysis_snapshot_id,
    candidate_source_audit_id: batch.candidate_source_audit_id,
    reviewer_id: batch.reviewer_id, items: clone(batch.items),
    ...([ROLE_SCHEMA, OCCURRENCE_SCHEMA, PROCESSING_SCHEMA, RECENT_SCHEMA, OWNER_CONTEXT_SCHEMA, PROSE_SUPPORT_SCHEMA].includes(batch.schema) ? { role_source_selection: clone(batch.role_source_selection) } : {}),
    ...([PROCESSING_SCHEMA, RECENT_SCHEMA, OWNER_CONTEXT_SCHEMA, PROSE_SUPPORT_SCHEMA].includes(batch.schema) ? { candidate_proof_processing: clone(batch.candidate_proof_processing) } : {}) };
}

function assertSelectedReviewBatch(batch, snapshot) {
  assertPlainData(batch);
  assertPlainData(snapshot);
  const processing = [PROCESSING_SCHEMA, RECENT_SCHEMA, OWNER_CONTEXT_SCHEMA, PROSE_SUPPORT_SCHEMA].includes(batch.schema);
  const role = [ROLE_SCHEMA, OCCURRENCE_SCHEMA, PROCESSING_SCHEMA, RECENT_SCHEMA, OWNER_CONTEXT_SCHEMA, PROSE_SUPPORT_SCHEMA].includes(batch.schema);
  if (!exactKeys(batch, [...BATCH_KEYS, ...(role ? ['role_source_selection'] : []),
    ...(processing ? ['candidate_proof_processing'] : [])])
    || ![SCHEMA, ROLE_SCHEMA, OCCURRENCE_SCHEMA, PROCESSING_SCHEMA, RECENT_SCHEMA, OWNER_CONTEXT_SCHEMA, PROSE_SUPPORT_SCHEMA].includes(batch.schema)
    || !['CALIBRATION', 'EXCEPTION'].includes(batch.mode)
    || !['DEVELOPMENT', 'EVALUATION'].includes(batch.assessment_partition)
    || batch.qualification_effect !== 'NONE' || !UUID.test(batch.request_id || '')
    || typeof batch.reviewer_id !== 'string' || batch.reviewer_id.trim().length === 0
    || batch.reviewer_id.length > 200
    || !IDS.job.test(batch.ordinary_analysis_job_id || '')
    || !IDS.receipt.test(batch.result_package_receipt_id || '')
    || !IDS.bundle.test(batch.source_bundle_id || '') || !IDS.run.test(batch.analysis_run_id || '')
    || !IDS.snapshot.test(batch.analysis_snapshot_id || '')
    || !IDS.audit.test(batch.candidate_source_audit_id || '')
    || !IDS.batch.test(batch.selected_review_batch_id || '')
    || !Array.isArray(batch.items) || batch.items.length < 1 || batch.items.length > 100) invalid();
  assertTimestamp(batch.created_at);
  try { assertCandidateSourceAuditSnapshot(snapshot); } catch { invalid(); }
  if (processing ? (!isDeepStrictEqual(batch.candidate_proof_processing, PROCESSING)
    || !isDeepStrictEqual(snapshot.candidate_proof_processing, PROCESSING))
    : Object.hasOwn(snapshot, 'candidate_proof_processing')) invalid();
  if (role) assertDevelopmentRoleSnapshot(snapshot, batch.assessment_partition, batch.role_source_selection,
    [OWNER_CONTEXT_SCHEMA, PROSE_SUPPORT_SCHEMA].includes(batch.schema) ? '2.14.0' : batch.schema === RECENT_SCHEMA ? '2.13.0'
      : [OCCURRENCE_SCHEMA, PROCESSING_SCHEMA].includes(batch.schema) ? '2.10.0' : '2.9.0');
  if ((!role && !isDeepStrictEqual(snapshot.extraction_profile, DISCLOSURE_PROCESS_PROFILE))
    || !Array.isArray(snapshot.revisions)
    || batch.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || batch.analysis_run_id !== snapshot.analysis_run_id) invalid();
  const selected = new Set();
  let priorIndex = -1;
  for (const item of batch.items) {
    if (!exactKeys(item, ITEM_KEYS) || selected.has(item.candidate_id)
      || !Array.isArray(item.evidence_span_ids) || item.evidence_span_ids.length < 1
      || item.evidence_span_ids.some((id, index) => !IDS.evidence.test(id)
        || (index > 0 && item.evidence_span_ids[index - 1] >= id))) invalid();
    const index = snapshot.candidates.findIndex(row => row.candidate_id === item.candidate_id);
    if (index <= priorIndex || index < 0
      || !isDeepStrictEqual(item, candidateItem(snapshot, snapshot.candidates[index]))) invalid();
    priorIndex = index;
    selected.add(item.candidate_id);
  }
  if (batch.request_fingerprint !== contentId('ordinary-selected-review-request',
    fingerprintBody(batch))) invalid();
  const { selected_review_batch_id: batchId, ...body } = batch;
  if (batchId !== contentId('ordinary-selected-review-batch', body)) invalid();
  return clone(batch);
}

function prepareSelectedReviewBatch(input) {
  assertPlainData(input);
  if (!exactKeys(input, INPUT_KEYS) || !['CALIBRATION', 'EXCEPTION'].includes(input.mode)
    || !['DEVELOPMENT', 'EVALUATION'].includes(input.assessment_partition)
    || !UUID.test(input.request_id || '') || typeof input.reviewer_id !== 'string'
    || input.reviewer_id.trim().length === 0 || input.reviewer_id.length > 200
    || !Array.isArray(input.selected_candidate_ids)
    || input.selected_candidate_ids.length < 1 || input.selected_candidate_ids.length > 100
    || new Set(input.selected_candidate_ids).size !== input.selected_candidate_ids.length) invalid();
  assertTimestamp(input.created_at);
  let receipt;
  let diagnostics;
  const proseSupport = input.job?.schema === 'storylines-ordinary-analysis-job/1.10.0';
  const ownerContext = proseSupport || input.job?.schema === 'storylines-ordinary-analysis-job/1.9.0';
  const recent = input.job?.schema === 'storylines-ordinary-analysis-job/1.8.0';
  const processing = ownerContext || recent || input.job?.schema === 'storylines-ordinary-analysis-job/1.7.0';
  const occurrence = processing || input.job?.schema === 'storylines-ordinary-analysis-job/1.6.0';
  const role = occurrence || input.job?.schema === 'storylines-ordinary-analysis-job/1.5.0';
  try {
    assertOrdinaryAnalysisJob(input.job);
    if (role && input.assessment_partition !== input.job.request.binding.assessment_partition) invalid();
    receipt = validateOrdinaryAnalysisResultReceipt({ job: input.job, receipt: input.receipt,
      extractionProfile: input.snapshot.extraction_profile,
      sourceAuditProfile: input.audit.audit_profile });
    diagnostics = projectOrdinaryDraftDiagnostics({ snapshot: input.snapshot,
      audit: input.audit, draft: input.draft, sourceAuditProfile: input.audit.audit_profile,
      ...(role ? { assessmentPartition: input.assessment_partition,
        roleSourceSelection: input.job.request.binding.role_source_selection,
        ...(occurrence ? { developmentProfileVersion: ownerContext ? '2.14.0' : recent ? '2.13.0' : '2.10.0' } : {}) } : {}) });
  } catch { invalid(); }
  if (input.job.outcome.analysis_run_id !== input.snapshot.analysis_run_id
    || input.job.outcome.analysis_snapshot_id !== input.snapshot.analysis_snapshot_id
    || input.job.outcome.candidate_source_audit_id !== input.audit.candidate_source_audit_id
    || receipt.request_binding.source_bundle_id !== input.job.request.binding.source_bundle_id
    || receipt.ready_outcome.analysis_run_id !== input.snapshot.analysis_run_id
    || receipt.ready_outcome.analysis_snapshot_id !== input.snapshot.analysis_snapshot_id
    || receipt.ready_outcome.candidate_source_audit_id !== input.audit.candidate_source_audit_id
    || diagnostics.analysis_snapshot_id !== input.snapshot.analysis_snapshot_id
    || diagnostics.candidate_source_audit_id !== input.audit.candidate_source_audit_id) invalid();
  const selectedIds = new Set(input.selected_candidate_ids);
  const candidates = input.snapshot.candidates.filter(row => selectedIds.has(row.candidate_id));
  if (candidates.length !== selectedIds.size) invalid();
  if (input.mode === 'EXCEPTION' && candidates.some(candidate => diagnostics.items
    .find(row => row.candidate_id === candidate.candidate_id)?.exception_state !== 'FLAGGED')) invalid();
  const body = {
    schema: proseSupport ? PROSE_SUPPORT_SCHEMA : ownerContext ? OWNER_CONTEXT_SCHEMA : recent ? RECENT_SCHEMA : processing ? PROCESSING_SCHEMA : occurrence ? OCCURRENCE_SCHEMA : role ? ROLE_SCHEMA : SCHEMA, mode: input.mode, assessment_partition: input.assessment_partition,
    ...(role ? { role_source_selection: clone(input.job.request.binding.role_source_selection) } : {}),
    ...(processing ? { candidate_proof_processing: clone(input.job.request.binding.candidate_proof_processing) } : {}),
    qualification_effect: 'NONE', request_id: input.request_id,
    request_fingerprint: null, ordinary_analysis_job_id: input.job.ordinary_analysis_job_id,
    result_package_receipt_id: receipt.receipt_id,
    source_bundle_id: input.job.request.binding.source_bundle_id,
    analysis_run_id: input.snapshot.analysis_run_id,
    analysis_snapshot_id: input.snapshot.analysis_snapshot_id,
    candidate_source_audit_id: input.audit.candidate_source_audit_id,
    reviewer_id: input.reviewer_id, created_at: input.created_at,
    items: candidates.map(candidate => candidateItem(input.snapshot, candidate))
  };
  body.request_fingerprint = contentId('ordinary-selected-review-request', fingerprintBody(body));
  const batch = { selected_review_batch_id: contentId('ordinary-selected-review-batch', body), ...body };
  return assertSelectedReviewBatch(batch, input.snapshot);
}

module.exports = { assertSelectedReviewBatch, prepareSelectedReviewBatch };
