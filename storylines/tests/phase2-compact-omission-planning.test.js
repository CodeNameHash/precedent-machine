'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
  PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
  planCandidateSourceAuditBatches, validateCandidateSourceAuditOutput }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { SOURCE_AUDIT_PROMPT, candidateSourceAuditRenderedPromptByteCount }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');

const recordedRoot = process.env.STORYLINES_RECORDED_RUN_ROOT
  ? path.resolve(process.env.STORYLINES_RECORDED_RUN_ROOT)
  : path.resolve(__dirname, '..');

const CASES = [{
  name: 'Metsera',
  analysisDirectory: '.extract-runs/ordinary-service-development/execution-registry/intake/be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521/source/analysis',
  snapshotId: 'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348',
  sourceUnits: 229,
  candidates: 533,
  stock: { error: 'SOURCE_AUDIT_BATCH_BOUND_EXCEEDED' },
  compact: { batches: 72, targetBatches: 41, omissionBatches: 31,
    maxOmissionRequestBytes: 87936, maxOmissionPromptBytes: 130997 }
}, {
  name: 'served SecureWorks',
  analysisDirectory: '.extract-runs/secureworks-phase2-disclosure-2_1-board-ranges/analysis',
  snapshotId: 'analysis-snapshot:d84611f30a07f757028dcb60976819ee0d235c86726f80fbe0f085df9e7d02a0',
  sourceUnits: 312,
  candidates: 510,
  stock: { batches: 84 },
  compact: { batches: 82, targetBatches: 43, omissionBatches: 39,
    maxOmissionRequestBytes: 59020, maxOmissionPromptBytes: 102081 }
}];

function boundedSnapshot() {
  const quotations = Array.from({ length: 12 }, (_, index) =>
    `The Board made disclosed decision number ${index + 1} about Party ${index + 1}.`);
  const text = quotations.join(' ');
  const sourceUnit = { source_unit_id: 'source-unit:bounded', document_id: 'document:bounded',
    start_byte: 0, end_byte: Buffer.byteLength(text), text,
    text_sha256: crypto.createHash('sha256').update(text).digest('hex') };
  const candidates = quotations.map((quotation, index) => {
    const startByte = Buffer.byteLength(`${quotations.slice(0, index).join(' ')}${index ? ' ' : ''}`);
    const evidenceBody = { document_id: sourceUnit.document_id, source_unit_id: sourceUnit.source_unit_id,
      start_byte: startByte, end_byte: startByte + Buffer.byteLength(quotation), quotation,
      quotation_sha256: crypto.createHash('sha256').update(quotation).digest('hex'),
      verification_state: 'EXACT_UNIQUE_MATCH' };
    const value = { decision_date: null, relative_time: null, decision_body: 'The Board',
      decision_action: `Decision ${index + 1}`, subject: `Party ${index + 1}`, conditions: [],
      related_event_references: [] };
    const identity = { concept_id: 'governance.decision', value, document_id: sourceUnit.document_id,
      source_unit_id: sourceUnit.source_unit_id,
      evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
      producer_model_run_id: `model-run:${index}`, extraction_profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
      extraction_profile_version: DISCLOSURE_PROCESS_PROFILE.version, field_evidence: {} };
    return { candidate_id: contentId('candidate', identity), ...identity,
      route_provenance: { bounded_non_semantic_padding: 'x'.repeat(8192) },
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  });
  const body = { status: 'completed', extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [sourceUnit.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:bounded', units: [{
      ...sourceUnit, text: undefined, sequence_index: 0 }] },
    source_units: [sourceUnit], candidates };
  delete body.section_manifest.units[0].text;
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function nonExactSnapshot() {
  const snapshot = boundedSnapshot();
  const source = snapshot.source_units[0];
  const quotation = snapshot.candidates[0].evidence.quotation;
  source.text += ` ${quotation}`;
  source.end_byte = source.start_byte + Buffer.byteLength(source.text);
  source.text_sha256 = crypto.createHash('sha256').update(source.text).digest('hex');
  Object.assign(snapshot.section_manifest.units[0], {
    end_byte: source.end_byte,
    text_sha256: source.text_sha256
  });
  const candidate = snapshot.candidates[0];
  candidate.evidence = { evidence_span_id: null, verification_state: 'AMBIGUOUS_MATCH', quotation };
  candidate.disposition = 'review_queue';
  candidate.disposition_reason = 'KNOWN_CONCEPT_INADEQUATE_PROOF';
  const { candidate_id: oldCandidateId, ...candidateBody } = candidate;
  candidate.candidate_id = contentId('candidate', {
    concept_id: candidateBody.concept_id,
    value: candidateBody.value,
    document_id: candidateBody.document_id,
    source_unit_id: candidateBody.source_unit_id,
    evidence: candidateBody.evidence,
    producer_model_run_id: candidateBody.producer_model_run_id,
    extraction_profile_id: candidateBody.extraction_profile_id,
    extraction_profile_version: candidateBody.extraction_profile_version,
    field_evidence: candidateBody.field_evidence
  });
  assert.notEqual(candidate.candidate_id, oldCandidateId);
  const { analysis_snapshot_id: oldSnapshotId, ...snapshotBody } = snapshot;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshotBody);
  assert.notEqual(snapshot.analysis_snapshot_id, oldSnapshotId);
  return snapshot;
}

function providerRequest(snapshot, profile, batch) {
  const request = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
    source_audit_profile: profile, prompt: SOURCE_AUDIT_PROMPT,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: profile.target_scope, ...structuredClone(batch) };
  request.request_digest = modelRequestDigest(request);
  return request;
}

test('2.3 compacts a committed metadata-heavy inventory without weakening evidence', () => {
  const snapshot = boundedSnapshot();
  const plan = profile => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile, batch }) });
  assert.throws(() => plan(PHASE2_OMISSION_SOURCE_AUDIT_PROFILE),
    /SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
  const batches = plan(PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE);
  const omissionBatch = batches.find(batch => batch.omission_target_source_unit_ids.length > 0);
  assert.equal(omissionBatch.omission_existing_candidate_inventory.length, snapshot.candidates.length);
  assert.deepEqual(omissionBatch.omission_existing_candidate_inventory.map(row => row.candidate_id),
    snapshot.candidates.map(row => row.candidate_id));
  const inventory = omissionBatch.omission_existing_candidate_inventory[0];
  assert.deepEqual(inventory, {
    candidate_id: snapshot.candidates[0].candidate_id,
    concept_id: snapshot.candidates[0].concept_id,
    value: snapshot.candidates[0].value,
    source_unit_id: snapshot.candidates[0].source_unit_id,
    disposition: null,
    disposition_reason: null,
    evidence: {
      evidence_span_id: snapshot.candidates[0].evidence.evidence_span_id,
      source_unit_id: snapshot.candidates[0].evidence.source_unit_id,
      quotation: snapshot.candidates[0].evidence.quotation,
      verification_state: 'EXACT_UNIQUE_MATCH'
    },
    supporting_evidence: []
  });
  assert.ok(batches.every(batch => Buffer.byteLength(JSON.stringify(batch))
    <= PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE.limits.max_batch_bytes));
  assert.ok(batches.every(batch => candidateSourceAuditRenderedPromptByteCount({
    analysis_snapshot: snapshot, profile: PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE, batch })
    <= 128 * 1024));
});

test('2.3 retains ambiguous primary evidence as an unproved represented candidate', () => {
  const snapshot = nonExactSnapshot();
  const profile = PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile, batch }) });
  const candidate = snapshot.candidates[0];
  const row = batches.flatMap(batch => batch.omission_existing_candidate_inventory)
    .find(item => item.candidate_id === candidate.candidate_id);
  assert.deepEqual(row.evidence, { evidence_span_id: null,
    source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation,
    verification_state: 'AMBIGUOUS_MATCH' });
  assert.equal(row.disposition, 'review_queue');
  assert.equal(row.disposition_reason, 'KNOWN_CONCEPT_INADEQUATE_PROOF');
  const provider = createCodexCliModelProvider();
  assert.doesNotThrow(() => batches.forEach(batch =>
    provider.describeRequestIdentity(providerRequest(snapshot, profile, batch))));
  const malformed = structuredClone(batches.find(batch =>
    batch.omission_existing_candidate_inventory.some(item => item.candidate_id === candidate.candidate_id)));
  malformed.omission_existing_candidate_inventory.find(item => item.candidate_id === candidate.candidate_id)
    .disposition_reason = 'UNKNOWN_CONCEPT_INADEQUATE_PROOF';
  delete malformed.audit_batch_id;
  malformed.audit_batch_id = contentId('candidate-source-audit-batch', malformed);
  assert.throws(() => validateCandidateSourceAuditOutput({ batch: malformed,
    output: { audit_batch_id: malformed.audit_batch_id, findings: [], audit_proposals: [] } }),
  /SOURCE_AUDIT_COMPACT_OMISSION_INVENTORY_INVALID/);
  assert.throws(() => provider.describeRequestIdentity(providerRequest(snapshot, profile, malformed)),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
  const malformedEvidence = structuredClone(malformed);
  const malformedRow = malformedEvidence.omission_existing_candidate_inventory
    .find(item => item.candidate_id === candidate.candidate_id);
  malformedRow.disposition_reason = 'KNOWN_CONCEPT_INADEQUATE_PROOF';
  malformedRow.evidence.verification_state = 'NO_MATCH';
  malformedRow.evidence.quotation = null;
  delete malformedEvidence.audit_batch_id;
  malformedEvidence.audit_batch_id = contentId('candidate-source-audit-batch', malformedEvidence);
  assert.throws(() => validateCandidateSourceAuditOutput({ batch: malformedEvidence,
    output: { audit_batch_id: malformedEvidence.audit_batch_id, findings: [], audit_proposals: [] } }),
  /SOURCE_AUDIT_COMPACT_OMISSION_INVENTORY_INVALID/);
  assert.throws(() => provider.describeRequestIdentity(
    providerRequest(snapshot, profile, malformedEvidence)),
  /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
});

for (const fixture of CASES) {
  const directory = path.join(recordedRoot, fixture.analysisDirectory);
  test(`optional recorded-store 2.3 measurement bounds the exact completed ${fixture.name} snapshot`,
    { skip: !fs.existsSync(path.join(directory, 'phase1a-analysis.json')) }, () => {
      const snapshot = createFilePhase1AStore({ directory, readOnly: true })
        .getSnapshot(fixture.snapshotId);
      assert.equal(snapshot.status, 'completed');
      assert.equal(snapshot.source_units.length, fixture.sourceUnits);
      assert.equal(snapshot.candidates.length, fixture.candidates);
      const plan = profile => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
        target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
        rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
          analysis_snapshot: snapshot, profile, batch }) });
      if (fixture.stock.error) {
        assert.throws(() => plan(PHASE2_OMISSION_SOURCE_AUDIT_PROFILE),
          new RegExp(fixture.stock.error));
      } else {
        assert.equal(plan(PHASE2_OMISSION_SOURCE_AUDIT_PROFILE).length, fixture.stock.batches);
      }
      const batches = plan(PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE);
      const targetBatches = batches.filter(batch => batch.target_candidate_ids.length > 0);
      const omissionBatches = batches.filter(batch => batch.target_candidate_ids.length === 0);
      const requestBytes = omissionBatches.map(batch => Buffer.byteLength(JSON.stringify(batch)));
      const promptBytes = omissionBatches.map(batch => candidateSourceAuditRenderedPromptByteCount({
        analysis_snapshot: snapshot, profile: PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE, batch }));
      const provider = createCodexCliModelProvider();
      assert.doesNotThrow(() => batches.forEach(batch => provider.describeRequestIdentity(
        providerRequest(snapshot, PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE, batch))));
      assert.equal(batches.length, fixture.compact.batches);
      assert.equal(targetBatches.length, fixture.compact.targetBatches);
      assert.equal(omissionBatches.length, fixture.compact.omissionBatches);
      assert.equal(Math.max(...requestBytes), fixture.compact.maxOmissionRequestBytes);
      assert.equal(Math.max(...promptBytes), fixture.compact.maxOmissionPromptBytes);
      assert.ok(promptBytes.every(bytes => bytes <= 128 * 1024));
      assert.equal(omissionBatches.flatMap(batch => batch.omission_target_source_unit_ids).length,
        fixture.sourceUnits);
    });
}
