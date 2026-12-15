'use strict';
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { createCompletedModelRunRecord } = require('./phase1a-analysis');
const { validateCandidateSourceAuditOutput, assertCandidateSourceAuditSnapshotProfile } = require('./phase1c-candidate-source-audit');

const SCHEMA = 'source-observation-audit-comparison/1';
const hash = text => createHash('sha256').update(text).digest('hex');
function requireThat(condition, code) {
  if (!condition) throw new Error(`SOURCE_OBSERVATION_COMPARISON_${code}`);
}
function identifier(value, prefix) {
  requireThat(typeof value === 'string' && new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value), 'ID_INVALID');
}
function index(rows, key, prefix) {
  requireThat(Array.isArray(rows), 'INPUT_INVALID');
  const result = new Map();
  for (const row of rows) {
    identifier(row?.[key], prefix);
    requireThat(!result.has(row[key]), 'IDENTITY_AMBIGUOUS');
    result.set(row[key], row);
  }
  return result;
}
function compareSourceObservationsToAudit({ observations, snapshot, sourceUnits, modelRuns,
  auditResults, auditProfile, referencePointerMode }) {
  requireThat(['independent-source-observations/1', 'independent-pre-audit-source-observations/1']
    .includes(observations?.schema), 'OBSERVATION_SCHEMA_UNSUPPORTED');
  identifier(snapshot?.analysis_run_id, 'analysis-run');
  identifier(snapshot?.analysis_snapshot_id, 'analysis-snapshot');
  const { analysis_snapshot_id: snapshotId, ...snapshotBody } = snapshot;
  requireThat(snapshotId === contentId('analysis-snapshot', snapshotBody), 'SNAPSHOT_CHANGED');
  requireThat(auditProfile, 'PROFILE_REQUIRED');
  assertCandidateSourceAuditSnapshotProfile(snapshot, auditProfile);
  requireThat(observations.analysis_run_id === snapshot.analysis_run_id, 'RUN_MISMATCH');
  requireThat(['atomic', 'structural'].includes(referencePointerMode), 'POINTER_MODE_REQUIRED');
  requireThat(Array.isArray(observations.observations) && Array.isArray(auditResults), 'INPUT_INVALID');
  const candidates = index(snapshot.candidates, 'candidate_id', 'candidate');
  const sources = index(sourceUnits, 'source_unit_id', 'source-unit');
  const snapshotSources = index(snapshot.source_units, 'source_unit_id', 'source-unit');
  for (const source of sources.values()) {
    const saved = snapshotSources.get(source.source_unit_id);
    requireThat(saved && ['document_id', 'start_byte', 'end_byte', 'text']
      .every(key => isDeepStrictEqual(source[key], saved[key])), 'SOURCE_MISMATCH');
  }
  const models = index(modelRuns, 'model_run_id', 'model-run');
  const findings = [];
  const savedResults = [];
  for (const { batch, output } of auditResults) {
    const { audit_batch_id: batchId, ...body } = batch;
    requireThat(batchId === contentId('candidate-source-audit-batch', body), 'BATCH_CHANGED');
    requireThat(batch.analysis_snapshot_id === snapshotId
      && batch.contract_version === auditProfile.contract_version
      && batch.profile_id === auditProfile.profile_id
      && batch.profile_version === auditProfile.version, 'BATCH_BINDING_MISMATCH');
    index(batch.candidates, 'candidate_id', 'candidate');
    index(batch.source_units, 'source_unit_id', 'source-unit');
    for (const candidate of batch.candidates) {
      requireThat(isDeepStrictEqual(candidate, candidates.get(candidate.candidate_id)), 'CANDIDATE_MISMATCH');
    }
    for (const source of batch.source_units) {
      const original = sources.get(source.source_unit_id);
      requireThat(original && ['document_id', 'start_byte', 'end_byte', 'text']
        .every(key => isDeepStrictEqual(source[key], original[key])), 'SOURCE_MISMATCH');
    }
    for (const candidate of batch.reference_candidates || []) {
      requireThat(isDeepStrictEqual(candidate, candidates.get(candidate.candidate_id)), 'CANDIDATE_MISMATCH');
    }
    const checked = validateCandidateSourceAuditOutput({
      batch, output, reference_pointer_mode: referencePointerMode
    });
    savedResults.push({ batch_id: batchId, original_output: structuredClone(output),
      validated_output: structuredClone(checked) });
    for (const finding of checked.findings) findings.push({ batch_id: batchId, finding });
  }
  const used = new Set();
  const rows = observations.observations.map((observation, observationIndex) => {
    identifier(observation?.candidate_id, 'candidate');
    identifier(observation.source_unit_id, 'source-unit');
    for (const id of observation.related_candidate_ids || []) identifier(id, 'candidate');
    const pointers = observations.schema === 'independent-source-observations/1'
      ? [observation.field_pointer] : observation.json_pointers;
    requireThat(Array.isArray(pointers) && pointers.length > 0 && pointers.every(pointer =>
      typeof pointer === 'string' && pointer.startsWith('/') && !/~(?:[^01]|$)/.test(pointer)), 'POINTER_INVALID');
    const candidate = candidates.get(observation.candidate_id);
    const source = sources.get(observation.source_unit_id);
    requireThat(source, 'SOURCE_MISMATCH');
    if (candidate) requireThat(candidate.source_unit_id === observation.source_unit_id, 'SOURCE_MISMATCH');
    if (Object.hasOwn(observation, 'quotation_sha256')) {
      requireThat(/^[a-f0-9]{64}$/.test(observation.quotation_sha256), 'HASH_INVALID');
      if (candidate) requireThat(hash(candidate.evidence.quotation) === observation.quotation_sha256, 'QUOTATION_MISMATCH');
    }
    if (observations.schema === 'independent-pre-audit-source-observations/1') {
      const manifestUnit = snapshot.section_manifest?.units?.find(row => row.source_unit_id === source.source_unit_id);
      requireThat(observation.source_sha256 === hash(source.text)
        && observation.sequence_index === manifestUnit?.sequence_index, 'SOURCE_MISMATCH');
      identifier(observation.producer_model_run_id, 'model-run');
      identifier(observation.request_digest, 'model-request');
      identifier(observation.response_digest, 'model-response');
      const model = models.get(observation.producer_model_run_id);
      requireThat(model && model.analysis_run_id === snapshot.analysis_run_id
        && model.request_digest === observation.request_digest
        && model.response_digest === observation.response_digest, 'PRODUCER_MISMATCH');
      const rebuilt = createCompletedModelRunRecord({
        analysis_run_id: model.analysis_run_id, purpose: model.purpose, request: model.request,
        response: model.response, prompt_template_digest: model.prompt_template_digest,
        extraction_profile_version: model.extraction_profile_version, source_unit_digest: model.source_unit_digest,
        started_at_ms: model.started_at_ms, completed_at_ms: model.completed_at_ms
      });
      requireThat(model.status === 'COMPLETED' && rebuilt.model_run_id === model.model_run_id
        && rebuilt.request_digest === model.request_digest && rebuilt.response_digest === model.response_digest,
      'PRODUCER_MISMATCH');
      if (candidate) requireThat(candidate.producer_model_run_id === observation.producer_model_run_id, 'PRODUCER_MISMATCH');
    }
    const matches = findings.map((row, i) => ({ ...row, index: i }))
      .filter(row => row.finding.candidate_id === observation.candidate_id);
    matches.forEach(row => used.add(row.index));
    return { observation_index: observationIndex, observation: structuredClone(observation),
      candidate_state: candidate ? 'PRESENT' : 'ORPHAN_OBSERVATION',
      review_state: 'NEEDS_REVIEW', semantic_equivalence: 'NOT_ASSESSED',
      findings: matches.map(({ index: ignored, ...row }) => structuredClone(row)),
      pointers: pointers.map(pointer => {
        const exact = matches.flatMap(row => row.finding.field_support
          .filter(field => field.json_pointer === pointer)
          .map(field => ({ batch_id: row.batch_id, field_support: structuredClone(field) })));
        return { json_pointer: pointer, identity_match: exact.length === 0 ? 'UNMATCHED'
          : exact.length === 1 && matches.length === 1 ? 'EXACT' : 'AMBIGUOUS', matches: exact };
      }) };
  });
  return { schema: SCHEMA, analysis_run_id: snapshot.analysis_run_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    scope: 'IDENTITY_AND_EXACT_POINTER_ONLY', rows, saved_results: savedResults,
    input_verification: 'SAVED_CONTENT_IDENTITIES_AND_AUDIT_OUTPUT_VALIDATION_NOT_NATIVE_TRANSPORT_OR_SOURCE_ENTAILMENT',
    orphan_findings: findings.filter((row, i) => !used.has(i)).map(row => structuredClone(row)),
    semantic_equivalence: 'NOT_ASSESSED', acceptance_effect: 'NONE', automatic_changes: false };
}
module.exports = { SCHEMA, compareSourceObservationsToAudit };
