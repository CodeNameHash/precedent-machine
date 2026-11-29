'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/phase2-recorded-metsera-deal-jump-omission.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, planCandidateSourceAuditBatches }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { SOURCE_AUDIT_PROMPT, candidateSourceAuditRenderedPromptByteCount }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');

const CANDIDATE_FIELDS = [
  'candidate_id', 'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
  'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
  'field_evidence', 'supporting_evidence', 'supporting_evidence_span_ids'
];

function projectCandidate(row, producerRecord) {
  const candidate = Object.fromEntries(CANDIDATE_FIELDS.map(key => [key, structuredClone(row[key])]));
  candidate.document_id = row.evidence.document_id;
  candidate.producer_model_run_id = producerRecord.model_run_id;
  candidate.extraction_profile_id = producerRecord.request.extraction_profile.profile_id;
  candidate.extraction_profile_version = producerRecord.request.extraction_profile.version;
  candidate.supporting_evidence_span_ids = candidate.supporting_evidence
    .map(evidence => evidence.evidence_span_id);
  const identity = Object.fromEntries(CANDIDATE_FIELDS.slice(1, 10)
    .map(key => [key, candidate[key]]));
  assert.equal(contentId('candidate', identity), candidate.candidate_id, candidate.concept_id);
  return candidate;
}

function finalRecordedCandidate() {
  const record = fixture.extraction_model_records[2];
  const source = fixture.source_units[2];
  const proposal = record.response.output.candidates[0];
  const sourceBytes = Buffer.from(source.text);
  const quotationBytes = Buffer.from(proposal.quotation);
  const relativeStart = sourceBytes.indexOf(quotationBytes);
  assert.ok(relativeStart >= 0);
  assert.equal(sourceBytes.indexOf(quotationBytes, relativeStart + quotationBytes.length), -1);
  const evidenceBody = {
    document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    start_byte: source.start_byte + relativeStart,
    end_byte: source.start_byte + relativeStart + Buffer.byteLength(proposal.quotation),
    quotation: proposal.quotation,
    quotation_sha256: sha256(proposal.quotation),
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  const identity = {
    concept_id: proposal.concept_id,
    value: structuredClone(proposal.value),
    document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
    producer_model_run_id: record.model_run_id,
    extraction_profile_id: record.request.extraction_profile.profile_id,
    extraction_profile_version: record.request.extraction_profile.version,
    field_evidence: structuredClone(proposal.field_evidence)
  };
  const candidate = { candidate_id: contentId('candidate', identity), ...identity,
    supporting_evidence: [], supporting_evidence_span_ids: [] };
  assert.equal(candidate.candidate_id,
    'candidate:fa58811d4e3f8888334702445f75a965adbcd268be015528ca120f0af76313dc');
  return candidate;
}

function recordedInput() {
  const candidates = [
    ...fixture.extraction_model_records[1].request.section_context.candidates
      .map(row => projectCandidate(row, fixture.extraction_model_records[0])),
    ...fixture.extraction_model_records[2].request.section_context.candidates
      .map(row => projectCandidate(row, fixture.extraction_model_records[1])),
    finalRecordedCandidate()
  ];
  const units = fixture.source_units.map((unit, index) => ({
    source_unit_id: unit.source_unit_id,
    document_id: unit.document_id,
    start_byte: unit.start_byte,
    end_byte: unit.end_byte,
    text_sha256: unit.text_sha256,
    sequence_index: 42 + index
  }));
  const body = {
    status: 'completed',
    extraction_profile: structuredClone(fixture.extraction_model_records[0].request.extraction_profile),
    execution_coverage: {
      status: 'COMPLETE',
      processed_source_unit_ids: fixture.source_units.map(row => row.source_unit_id),
      failed_source_unit_ids: [],
      source_gaps: []
    },
    section_manifest: {
      section_manifest_id: contentId('recorded-deal-jump-section-manifest', units),
      units
    },
    source_units: structuredClone(fixture.source_units),
    candidates
  };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function profile() {
  const value = structuredClone(PHASE2_OMISSION_SOURCE_AUDIT_PROFILE);
  value.limits.preceding_source_units = 2;
  value.limits.following_source_units = 1;
  return value;
}

function preparedRequest() {
  const snapshot = recordedInput();
  const auditProfile = profile();
  const renderedSize = batch => candidateSourceAuditRenderedPromptByteCount({
    analysis_snapshot: snapshot, profile: auditProfile, batch
  });
  const batches = planCandidateSourceAuditBatches({
    analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: auditProfile,
    rendered_prompt_byte_count: renderedSize
  });
  const batch = batches.find(row => row.omission_target_source_unit_ids.length > 0);
  const request = {
    purpose: 'candidate-source-audit',
    contract_version: auditProfile.contract_version,
    source_audit_profile: auditProfile,
    prompt: structuredClone(SOURCE_AUDIT_PROMPT),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: auditProfile.target_scope,
    ...structuredClone(batch)
  };
  request.request_digest = modelRequestDigest(request);
  return { snapshot, batches, batch, request, renderedSize: renderedSize(batch) };
}

test('recorded Metsera inputs prepare one bounded executed-path omission request without a response', () => {
  const prepared = preparedRequest();
  assert.deepEqual({
    profile_id: prepared.request.source_audit_profile.profile_id,
    version: prepared.request.source_audit_profile.version,
    contract_version: prepared.request.source_audit_profile.contract_version,
    target_scope: prepared.request.target_scope
  }, {
    profile_id: 'storylines-candidate-source-audit',
    version: '2.2.0',
    contract_version: 'storylines-candidate-source-audit/2.2.0',
    target_scope: 'ORIGINAL_CANDIDATES_AND_WHOLE_SECTION_OMISSIONS'
  });
  assert.deepEqual(prepared.batch.target_process_profile_binding, {
    profile_id: 'storylines-process-extraction',
    version: '2.1.0',
    process_contract_version: 'storylines-process-extraction/2.1.0',
    occurrence_identity_version: '4.0.0',
    concepts_digest: '83d81f526d8bac60fd5991cd935cedc50bed67edbf51839cb413f6bfcea033de'
  });
  assert.equal(prepared.snapshot.analysis_snapshot_id,
    'analysis-snapshot:02c647063597fe15eb0f687fa1835ec7832e7d0c4a6d3e3a4ad6d9acd271fe7e');
  assert.equal(prepared.snapshot.candidates.length, 12);
  assert.equal(prepared.snapshot.candidates.some(row => row.concept_id === 'process.deal_jump'), false);
  assert.equal(prepared.batches.length, 2);
  assert.deepEqual(prepared.batch.source_units.map(row => row.sequence_index), [42, 43, 44]);
  assert.deepEqual(prepared.batch.omission_target_source_unit_ids,
    fixture.source_units.map(row => row.source_unit_id));
  assert.deepEqual(prepared.batch.omission_existing_candidate_ids,
    prepared.snapshot.candidates.map(row => row.candidate_id));
  assert.equal(prepared.batch.audit_batch_id,
    'candidate-source-audit-batch:5e5aa42de7826ab35a4f21ef3225eef8e8fb21827e72c48fa14a1b8e2858a1ef');
  assert.equal(prepared.request.request_digest,
    'model-request:4eb693651d3512693e6165868bb7fb41a8fbceaa5603f99384b7adf3f8f59754');
  assert.equal(Buffer.byteLength(JSON.stringify(prepared.request)), 33946);
  assert.equal(prepared.renderedSize, 75164);
  assert.equal(Object.hasOwn(prepared, 'response'), false);
  const described = createCodexCliModelProvider().describeRequestIdentity(prepared.request);
  assert.equal(described.request_digest,
    'db82a4f7734842b61e1edf5a4f9239a9fe9c7cf229c5e5f29f339378b6f88d89');
  assert.equal(described.provider_invocation.output_contract_version,
  'storylines-codex-cli-candidate-source-audit-output/1.5.0');
});
