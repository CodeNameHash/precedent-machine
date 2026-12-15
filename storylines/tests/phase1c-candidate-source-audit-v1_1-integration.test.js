const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createMemoryCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { readCandidateSourceAuditResult, runCandidateSourceAudit }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function evidence(source) {
  const body = { document_id: source.document_id, source_unit_id: source.source_unit_id,
    start_byte: source.start_byte, end_byte: source.end_byte, quotation: source.text,
    quotation_sha256: source.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  return { evidence_span_id: contentId('evidence-span', body), ...body };
}

function candidate(source, value, fieldEvidence, runId) {
  const body = { concept_id: 'process.observation', value, document_id: source.document_id,
    source_unit_id: source.source_unit_id, evidence: evidence(source), producer_model_run_id: runId,
    extraction_profile_id: 'storylines-process-extraction', extraction_profile_version: '1.0.0',
    field_evidence: fieldEvidence };
  return { candidate_id: contentId('candidate', body), ...body,
    supporting_evidence: [], supporting_evidence_span_ids: [] };
}

function referenceSnapshot() {
  let offset = 0;
  const sourceUnits = Array.from({ length: 7 }, (_, index) => {
    const text = index === 0 ? 'Alpha was proposed.'
      : index === 6 ? 'Beta increased the Alpha proposal.' : `Context paragraph ${index}.`;
    const startByte = offset;
    offset += Buffer.byteLength(text, 'utf8') + 1;
    return { source_unit_id: `source-unit:${index}`, document_id: 'document:one',
      start_byte: startByte, end_byte: offset - 1, text, text_sha256: sha256(text) };
  });
  const prior = candidate(sourceUnits[0], { label: 'Alpha' },
    { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }, 'model-run:prior');
  const endpoint = { candidate_id: prior.candidate_id, concept_id: prior.concept_id,
    evidence_span_id: prior.evidence.evidence_span_id, kind: 'CANDIDATE' };
  const dependent = candidate(sourceUnits[6], { label: 'Beta', proposal_reference: endpoint }, {
    label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
    proposal_reference: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
  }, 'model-run:dependent');
  const body = { status: 'completed',
    execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: sourceUnits.map(row => row.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:one',
      units: sourceUnits.map(({ text, ...row }, sequenceIndex) => ({ ...row, sequence_index: sequenceIndex })) },
    source_units: sourceUnits, candidates: [prior, dependent] };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function outputFor(request, includeReferenceFinding = false) {
  const findings = request.candidates.map(candidateRow => ({ candidate_id: candidateRow.candidate_id,
    field_support: Object.keys(candidateRow.value).map(key => {
      if (key === 'proposal_reference' && !request.reference_candidates) {
        return { json_pointer: `/${key}`, origin: 'UNSUPPORTED', citations: [] };
      }
      const cited = key === 'proposal_reference' ? request.reference_candidates[0] : candidateRow;
      return { json_pointer: `/${key}`,
        origin: key === 'proposal_reference' ? 'OTHER_UNIT_CONTEXT' : 'CANDIDATE_QUOTATION',
        citations: [{ source_unit_id: cited.source_unit_id, quotation: cited.evidence.quotation }] };
    }),
    source_findings: [] }));
  if (includeReferenceFinding && request.reference_candidates.length > 0) {
    const reference = request.reference_candidates[0];
    findings.push({ candidate_id: reference.candidate_id, field_support: [{ json_pointer: '/label',
      origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: reference.source_unit_id,
        quotation: reference.evidence.quotation }] }], source_findings: [] });
  }
  return { audit_batch_id: request.audit_batch_id, findings, audit_proposals: [] };
}

function providerFixture({ extraReferenceFinding = false } = {}) {
  const requests = [];
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-audit', parameters: {
    live: false, output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    requests.push(structuredClone(request));
    return outputFor(request, extraReferenceFinding);
  } });
  return { provider, requests };
}

function jsonl(output) {
  return [
    { type: 'thread.started', thread_id: 'thread-fixture' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } }
  ].map(JSON.stringify).join('\n');
}

function cliProvider(options) {
  return createCodexCliModelProvider({ ...options,
    nativeFinalReader: async (_path, _maximum, result) => {
      const messages = result.stdout.split(/\r?\n/).filter(Boolean).map(JSON.parse)
        .filter(event => event.type === 'item.completed' && event.item?.type === 'agent_message');
      return { state: 'PRESENT', text: messages.at(-1).item.text };
    } });
}

test('explicit 1.1 runner binding separates direct references and reopens without model calls', async () => {
  const snapshot = referenceSnapshot();
  const store = createMemoryCandidateSourceAuditStore();
  const fixture = providerFixture();
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: fixture.provider, store,
    idempotency_key: 'audit:v1.1', profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE });
  assert.equal(result.status, 'ready');
  assert.equal(result.audit.schema, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE.contract_version);
  assert.deepEqual(result.audit.audit_profile, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE);
  assert.equal(fixture.requests.length, 2);
  const referencedRequest = fixture.requests.find(request => request.reference_candidate_ids.length > 0);
  assert.deepEqual(referencedRequest.target_candidate_ids, [snapshot.candidates[1].candidate_id]);
  assert.deepEqual(referencedRequest.candidates.map(row => row.candidate_id),
    referencedRequest.target_candidate_ids);
  assert.deepEqual(referencedRequest.reference_candidate_ids, [snapshot.candidates[0].candidate_id]);
  assert.deepEqual(referencedRequest.reference_candidates.map(row => row.candidate_id),
    referencedRequest.reference_candidate_ids);
  assert.equal(referencedRequest.contract_version, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE.contract_version);
  assert.equal(result.audit.candidates.length, snapshot.candidates.length);

  const never = providerFixture();
  const reopened = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider, store,
    idempotency_key: 'audit:v1.1', profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE });
  assert.deepEqual(reopened.audit, result.audit);
  assert.equal(never.provider.callCount, 0);
  assert.deepEqual(readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store,
    idempotency_key: 'audit:v1.1', profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE }).audit, result.audit);
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: never.provider, store,
    idempotency_key: 'audit:v1.1' }), /SOURCE_AUDIT_RUN_IDEMPOTENCY_CONFLICT/);
});

test('default 1.0 remains unchanged and a reference candidate can never become an output target', async () => {
  const snapshot = referenceSnapshot();
  const store = createMemoryCandidateSourceAuditStore();
  const legacy = providerFixture();
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: legacy.provider, store,
    idempotency_key: 'audit:v1.0' });
  const saved = JSON.stringify(result.audit);
  assert.equal(result.audit.schema, CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version);
  assert.ok(legacy.requests.every(request => !Object.hasOwn(request, 'reference_candidates')));
  assert.equal(JSON.stringify(readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store,
    idempotency_key: 'audit:v1.0' }).audit), saved);

  const invalidStore = createMemoryCandidateSourceAuditStore();
  const invalid = providerFixture({ extraReferenceFinding: true });
  const rejected = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: invalid.provider,
    store: invalidStore, idempotency_key: 'audit:v1.1-extra',
    profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE });
  assert.equal(rejected.status, 'failed');
  assert.equal(rejected.failure.code, 'SOURCE_AUDIT_FINDING_TARGET_INVALID');
});

test('1.1 provider prompt binds the version and treats reference candidates as context only', async () => {
  const snapshot = referenceSnapshot();
  const fixture = providerFixture();
  await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: fixture.provider,
    store: createMemoryCandidateSourceAuditStore(), idempotency_key: 'audit:request-fixture',
    profile: CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE });
  const request = fixture.requests.find(row => row.reference_candidate_ids.length > 0);
  let prompt;
  let calls = 0;
  const provider = cliProvider({ transport: async input => {
    calls += 1;
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl({ audit_batch_id: request.audit_batch_id,
      findings: [], audit_proposals: [] }), stderr: '' };
  } });
  const response = await provider.complete(request);
  assert.equal(calls, 1);
  assert.equal(response.parameters.output_contract_version, SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION);
  assert.match(prompt, /reference_candidates are source context only/);
  assert.match(prompt, /every and only candidate ID in REQUEST_JSON.target_candidate_ids/);
  assert.match(prompt, /Never audit or propose a change to a reference candidate/);

  const mismatched = structuredClone(request);
  mismatched.contract_version = CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version;
  await assert.rejects(provider.complete(mismatched), /CODEX_CLI_SOURCE_AUDIT_CONTRACT_UNSUPPORTED/);
  assert.equal(calls, 1);
});
