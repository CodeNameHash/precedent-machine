'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const engine = require('./phase1a-analysis');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const processing = Object.freeze({ version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' });
function modelProjection(record, run) {
  return { ...Object.fromEntries(['model_run_id', 'purpose', 'request_digest', 'response_digest',
    'prompt_template_digest', 'extraction_profile_version', 'source_unit_digest', 'cost_usd']
    .map(key => [key, record[key]])), ...Object.fromEntries(['provider', 'model', 'parameters', 'usage']
    .map(key => [key, record.response[key]])), ...(run.persistent_source_evidence !== undefined
      && record.request?.purpose === 'source-unit-extraction' ? {
      audit_extraction_context_version: require('./source-audit-extraction-context').VERSION,
      audit_extraction_selection_id: contentId('persistent-source-evidence-option', run.persistent_source_evidence)
    } : {}) };
}

function verifyCandidateProofProcessingUncached({ run, snapshot, modelRuns, sourceUnits, canonicalBytes, documents, sourceGaps }) {
  assert.deepEqual(run?.candidate_proof_processing, processing, 'CANDIDATE_PROOF_PROCESSING_REQUIRED');
  assert.deepEqual(run.extraction_prompt_start_input?.candidate_proof_processing, processing);
  assert.deepEqual(snapshot?.candidate_proof_processing, processing);
  assert(['1.4.0', '1.5.0'].includes(run.extraction_prompt_version));
  assert(['2.10.0', '2.11.0', '2.12.0', '2.13.0', '2.14.0', '2.16.0'].includes(run.extraction_profile.version));
  for (const [key, value] of Object.entries(run.extraction_prompt_start_input)) assert.deepEqual(run[key], value);
  assert.equal(run.analysis_run_id, contentId('analysis-run', {
    contract_version: engine.PHASE1A_CONTRACT_VERSION, ...run.extraction_prompt_start_input,
    extraction_profile_version: run.extraction_profile.version,
    extraction_profile_digest: contentId('extraction-profile', run.extraction_profile),
    occurrence_identity_version: run.occurrence_identity_version,
    section_manifest_id: run.section_manifest.section_manifest_id
  }), 'CANDIDATE_PROOF_RUN_CHANGED');
  const { analysis_snapshot_id: snapshotId, ...snapshotBody } = snapshot;
  assert.equal(snapshotId, contentId('analysis-snapshot', snapshotBody));
  assert.equal(snapshot.analysis_run_id, run.analysis_run_id);
  for (const key of ['transaction_id', 'admission_set_id', 'extraction_profile',
    'occurrence_identity_version', 'section_manifest', 'context_checkpoints']) {
    assert.deepEqual(snapshot[key], run[key], 'CANDIDATE_PROOF_SNAPSHOT_ACCOUNT_CHANGED');
  }
  assert.equal(snapshotId, run.analysis_snapshot_id);
  assert.equal(run.status, 'ready'); assert.equal(snapshot.status, 'completed');
  assert(Buffer.isBuffer(canonicalBytes) && Array.isArray(sourceUnits) && Array.isArray(modelRuns));
  assert.deepEqual(snapshot.model_runs.map(row => row.model_run_id).sort(), modelRuns.filter(record =>
    record.analysis_run_id === run.analysis_run_id && record.status === 'COMPLETED')
    .map(record => record.model_run_id).sort(), 'CANDIDATE_PROOF_SNAPSHOT_MODEL_INVENTORY_CHANGED');
  for (const record of modelRuns.filter(row => row.analysis_run_id === run.analysis_run_id && row.status === 'COMPLETED')) {
    assert(record.response?.provider !== 'REPLAY_DERIVED'
      && record.response?.model !== 'recorded-source-prefix'
      && record.response?.parameters?.kind !== 'REPLAY_DERIVED'
      && !/^source-(?:prefix-replay|capacity-recovery)\//.test(record.response?.parameters?.schema || ''),
    'CANDIDATE_PROOF_REPLAY_VERIFICATION_REQUIRED');
    assert(['source-unit-extraction', 'section-reconciliation'].includes(record.purpose),
      'CANDIDATE_PROOF_MODEL_PURPOSE_INVALID');
    assert.deepEqual(record, engine.createCompletedModelRunRecord(record), 'CANDIDATE_PROOF_MODEL_CHANGED');
    assert.deepEqual(snapshot.model_runs.filter(row => row.model_run_id === record.model_run_id),
      [modelProjection(record, run)], 'CANDIDATE_PROOF_SNAPSHOT_MODEL_CHANGED');
  }
  sourceUnits = sourceUnits.map(unit => ({ ...Object.fromEntries(
    ['source_unit_id', 'document_id', 'start_byte', 'end_byte', 'text_sha256'].map(key => [key, unit[key]])),
    text: unit.text ?? canonicalBytes.subarray(unit.start_byte, unit.end_byte).toString('utf8') }));
  assert.deepEqual(sourceUnits, snapshot.source_units, 'CANDIDATE_PROOF_SOURCE_UNITS_CHANGED');
  const ids = run.section_manifest.units.map(row => row.source_unit_id);
  assert.deepEqual(ids, sourceUnits.map(unit => unit.source_unit_id), 'CANDIDATE_PROOF_SOURCE_SCOPE_CHANGED');
  assert.deepEqual(modelRuns.filter(record => record.analysis_run_id === run.analysis_run_id
    && record.status === 'COMPLETED' && record.purpose === 'source-unit-extraction')
    .map(record => record.request?.source_unit?.source_unit_id).sort(), [...ids].sort(),
  'CANDIDATE_PROOF_MODEL_INVENTORY_CHANGED');
  assert.deepEqual(run.completed_source_unit_ids, ids);
  assert.deepEqual(run.failed_source_unit_ids, []);
  assert.deepEqual(Object.keys(run.unit_results).sort(), [...ids].sort());
  assert(Array.isArray(documents), 'CANDIDATE_PROOF_ADMITTED_DOCUMENTS_REQUIRED');
  assert.deepEqual(sourceGaps, [], 'CANDIDATE_PROOF_COMPLETE_SOURCE_REQUIRED');
  assert.deepEqual(snapshot.documents, documents, 'CANDIDATE_PROOF_ADMITTED_DOCUMENTS_CHANGED');
  assert.equal(documents.length, 1, 'CANDIDATE_PROOF_SINGLE_DOCUMENT_REQUIRED');
  assert.equal(documents[0].canonical_sha256, sha(canonicalBytes));
  for (const unit of sourceUnits) {
    assert.equal(unit.document_id, documents[0].document_id);
    assert(Number.isSafeInteger(unit.start_byte) && Number.isSafeInteger(unit.end_byte)
      && unit.start_byte >= 0 && unit.end_byte > unit.start_byte && unit.end_byte <= canonicalBytes.length);
    const bytes = canonicalBytes.subarray(unit.start_byte, unit.end_byte);
    assert.equal(bytes.toString(), unit.text); assert.equal(sha(bytes), unit.text_sha256);
  }
  const admission = { documents, sourceUnits, sourceGaps,
    documentBytes: new Map([[documents[0].document_id, canonicalBytes]]) };
  const planner = engine.createPhase1AAnalysis({ sourceCore: { state: 'READY' },
    provider: { complete() { throw new Error('CANDIDATE_PROOF_REPLAY_MUST_NOT_CALL_PROVIDER'); } },
    extractionProfile: run.extraction_profile });
  const prefix = {}, originals = [], decisions = [], holds = [];
  const checkpoints = {};
  const units = ids.map(id => sourceUnits.find(unit => unit.source_unit_id === id));
  assert(units.every(Boolean));
  const background = { start_byte: Math.min(...units.map(unit => unit.start_byte)),
    end_byte: Math.max(...units.map(unit => unit.end_byte)),
    units: units.map(({ source_unit_id, start_byte, end_byte, text_sha256 }) =>
      ({ source_unit_id, start_byte, end_byte, text_sha256 })) };
  for (const [index, unit] of units.entries()) {
    const result = run.unit_results[unit.source_unit_id];
    const matches = modelRuns.filter(record => record.status === 'COMPLETED'
      && record.analysis_run_id === run.analysis_run_id && record.purpose === 'source-unit-extraction'
      && record.request?.source_unit?.source_unit_id === unit.source_unit_id);
    assert.equal(matches.length, 1, 'CANDIDATE_PROOF_ORIGINAL_MODEL_REQUIRED');
    const record = matches[0];
    assert.equal(record.model_run_id, result.coverage_record.model_run_id);
    assert.equal(record.analysis_run_id, run.analysis_run_id);
    assert.equal(record.purpose, 'source-unit-extraction');
    assert.equal(record.source_unit_digest, unit.text_sha256);
    assert.equal(record.extraction_profile_version, run.extraction_profile.version);
    assert.equal(record.prompt_template_digest, record.request.prompt_template.digest);
    assert.deepEqual(record, engine.createCompletedModelRunRecord(record), 'CANDIDATE_PROOF_MODEL_CHANGED');
    const request = planner.rebuildSavedExtractionRequest({ run, admission, sequenceIndex: index, unitResults: prefix });
    assert.deepEqual(record.request, request, 'CANDIDATE_PROOF_REQUEST_CONTEXT_CHANGED');
    checkpoints[String(index)] = request.preceding_context_checkpoint;
    const replay = engine.validateRecordedExtractionOutput({ request, response: record.response,
      model_run_id: record.model_run_id, original_candidates: originals, source_units: sourceUnits,
      candidate_proof_processing: processing, reported_calculation_source: { canonical_bytes: canonicalBytes,
        expected_source: { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
          canonical_sha256: sha(canonicalBytes), selected_background: background } } });
    assert.deepEqual(result, replay, 'CANDIDATE_PROOF_UNIT_RESULT_CHANGED');
    prefix[unit.source_unit_id] = replay;
    originals.push(...replay.candidates);
    decisions.push(...replay.candidate_proof_decisions);
    for (const row of replay.candidate_proof_decisions) if (row.decision.state === 'PROOF_REVIEW_REQUIRED') {
      holds.push({ candidate_id: row.decision.candidate.candidate_id,
        code: row.decision.candidate.disposition_reason, state: 'UNRESOLVED', independent_of_semantic_audit: true });
    }
  }
  checkpoints[String(ids.length)] = require('./phase1a-section-context').reconstructSectionContext({
    manifest: run.section_manifest, unitResults: prefix, nextSequenceIndex: ids.length,
    limits: run.extraction_profile.limits, selectorVersion: checkpoints['0'].reducer_version,
    ...(checkpoints['0'].reducer_version === 'ordered-section-context/3.2.0' ? { sourceUnits: units } : {}),
    referenceEligibilityVersion: run.extraction_profile.proposal_response_reference_version,
    currentUnit: undefined }).checkpoint;
  assert.deepEqual(run.context_checkpoints, checkpoints, 'CANDIDATE_PROOF_CHECKPOINTS_CHANGED');
  assert.deepEqual(snapshot.candidates, originals, 'CANDIDATE_PROOF_SNAPSHOT_CANDIDATES_CHANGED');
  assert.deepEqual(snapshot.candidate_proof_decisions, decisions, 'CANDIDATE_PROOF_SNAPSHOT_DECISIONS_CHANGED');
  const baseRevisions = [];
  for (const candidate of originals) {
    const occurrenceId = engine.createOccurrenceId(candidate, run.occurrence_identity_version, run.extraction_profile);
    const revisionId = engine.createRevisionId(candidate, occurrenceId);
    const base = snapshot.revisions.filter(row => row.revision_id === revisionId);
    assert.deepEqual(base, [{ revision_id: revisionId, occurrence_id: occurrenceId,
      candidate_id: candidate.candidate_id, proposed_value: candidate.value,
      evidence_span_id: candidate.evidence.evidence_span_id,
      producer_model_run_id: candidate.route_provenance.model_run_id,
      disposition: candidate.disposition, disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state }], 'CANDIDATE_PROOF_BASE_REVISION_CHANGED');
    baseRevisions.push(base[0]);
  }
  const unresolved = ids.flatMap(id => prefix[id].unresolved_references);
  const batches = require('./phase1a-section-context').buildReconciliationBatches({ manifest: run.section_manifest,
    unresolvedReferences: unresolved, overflowRecords: [], limits: { ...run.extraction_profile.limits,
      max_reconciliation_batch_items: Math.min(8, run.extraction_profile.limits.max_reconciliation_batch_items) } });
  assert.deepEqual(run.reconciliation_batches, batches);
  assert.deepEqual(snapshot.reconciliation_batches, batches);
  assert.deepEqual(Object.keys(run.reconciliation_results).sort(), batches.map(row => row.reconciliation_batch_id).sort());
  const reconciliations = [];
  assert.deepEqual(modelRuns.filter(record => record.analysis_run_id === run.analysis_run_id
    && record.status === 'COMPLETED' && record.purpose === 'section-reconciliation')
    .map(record => record.request?.reconciliation_batch_id).sort(),
  batches.map(row => row.reconciliation_batch_id).sort(), 'CANDIDATE_PROOF_RECONCILIATION_INVENTORY_CHANGED');
  for (const batch of batches) {
    const matches = modelRuns.filter(record => record.analysis_run_id === run.analysis_run_id
      && record.status === 'COMPLETED' && record.purpose === 'section-reconciliation'
      && record.request?.reconciliation_batch_id === batch.reconciliation_batch_id);
    assert.equal(matches.length, 1, 'CANDIDATE_PROOF_RECONCILIATION_MODEL_REQUIRED');
    const record = matches[0];
    assert.deepEqual(record, engine.createCompletedModelRunRecord(record));
    assert.equal(record.extraction_profile_version, run.extraction_profile.version);
    assert.equal(record.prompt_template_digest, record.request.prompt_template.digest);
    assert.equal(record.source_unit_digest, contentId('section-reconciliation-source', {
      section_manifest_id: record.request.section_manifest_id,
      reconciliation_batch_id: batch.reconciliation_batch_id,
      evidence_span_ids: record.request.evidence_index.map(row => row.evidence_span_id) }));
    const result = planner.validateSavedReconciliation({ run, batch, candidates: originals, record });
    assert.deepEqual(run.reconciliation_results[batch.reconciliation_batch_id], result);
    reconciliations.push(result);
  }
  assert.deepEqual(snapshot.revisions, [...baseRevisions, ...reconciliations.flatMap(row => row.clarification_revisions)],
    'CANDIDATE_PROOF_REVISION_INVENTORY_CHANGED');
  const resolved = new Set(reconciliations.flatMap(row => row.resolved_reference_ids));
  assert.deepEqual(snapshot.unresolved_references, unresolved.map(row => ({ ...row,
    state: resolved.has(row.unresolved_reference_id) ? 'RESOLVED' : 'UNRESOLVED' })));
  assert.deepEqual(snapshot.links, reconciliations.flatMap(row => row.links.links));
  assert.deepEqual(snapshot.linkage_errors, reconciliations.flatMap(row => row.links.errors));
  assert.deepEqual(snapshot.reconciliation_issues, reconciliations.flatMap(row => row.reconciliation_issues || []));
  assert.deepEqual(snapshot.coverage_records, sourceUnits.flatMap(unit => prefix[unit.source_unit_id]
    ? [prefix[unit.source_unit_id].coverage_record] : []));
  assert.deepEqual(snapshot.candidate_exclusions || [], sourceUnits.flatMap(unit =>
    prefix[unit.source_unit_id]?.candidate_exclusions || []));
  const unresolvedReferences = unresolved.map(row => ({ ...row,
    state: resolved.has(row.unresolved_reference_id) ? 'RESOLVED' : 'UNRESOLVED' }));
  const rebuilt = engine.storePhase1ASnapshot({
    store: { listModelRuns: () => modelRuns.filter(row => row.analysis_run_id === run.analysis_run_id), putSnapshot() {} },
    run: { ...run, unit_results: prefix, reconciliation_results: Object.fromEntries(batches.map((batch, index) =>
      [batch.reconciliation_batch_id, reconciliations[index]])) }, admission,
    options: { candidates: originals, unresolvedReferences,
      clarificationRevisions: reconciliations.flatMap(row => row.clarification_revisions),
      links: reconciliations.flatMap(row => row.links.links),
      linkageErrors: reconciliations.flatMap(row => row.links.errors),
      contextOverflowRecords: run.context_overflow_records,
      coverageStatus: unresolvedReferences.some(row => row.state === 'UNRESOLVED')
        || run.context_overflow_records.some(row => row.state === 'UNRESOLVED') ? 'PARTIAL' : 'COMPLETE' }
  });
  assert.deepEqual(snapshot, rebuilt, 'CANDIDATE_PROOF_COMPLETE_SNAPSHOT_CHANGED');
  return { processing: structuredClone(processing), decisions: structuredClone(decisions), holds };
}

function verifyCandidateProofProcessing(input) {
  return require('./candidate-proof-verification-session').verifyInCandidateProofSession(input, verifyCandidateProofProcessingUncached);
}
module.exports = { verifyCandidateProofProcessing };
