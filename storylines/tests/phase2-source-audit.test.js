const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createMemoryCandidateSourceAuditStore, createFileCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { runCandidateSourceAudit, readCandidateSourceAuditResult }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { candidateSourceAuditRenderedPromptByteCount }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

const binding = {
  profile_id: PHASE2_PROCESS_PROFILE.profile_id,
  version: PHASE2_PROCESS_PROFILE.version,
  process_contract_version: PHASE2_PROCESS_PROFILE.process_contract_version,
  occurrence_identity_version: PHASE2_PROCESS_PROFILE.occurrence_identity_version,
  concepts_digest: crypto.createHash('sha256')
    .update(JSON.stringify(stable(PHASE2_PROCESS_PROFILE.concepts))).digest('hex')
};

function batch(conceptId, value, phase2 = true) {
  return {
    audit_batch_id: 'audit-batch:test',
    contract_version: phase2 ? audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION
      : audit.SOURCE_AUDIT_CONTRACT_VERSION,
    source_units: [],
    target_candidate_ids: ['candidate:test'],
    candidates: [{ candidate_id: 'candidate:test', concept_id: conceptId, value,
      evidence: { evidence_span_id: 'evidence:test' } }],
    ...(phase2 ? { target_process_profile_binding: binding } : {})
  };
}

function validateProposal(inputBatch, proposedValue) {
  return audit.validateCandidateSourceAuditOutput({ batch: inputBatch, output: {
    audit_batch_id: inputBatch.audit_batch_id,
    ...(inputBatch.target_process_profile_binding
      ? { target_process_profile_binding: inputBatch.target_process_profile_binding } : {}),
    findings: [],
    audit_proposals: [{ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: 'candidate:test', proposed_value: proposedValue,
      field_support: [], consideration_components: [] }]
  } }).audit_proposals[0];
}

test('Phase 2 schema guidance is opt-in and legacy output contract identities stay frozen', () => {
  const candidate = { candidate_id: 'candidate:test', concept_id: 'contact.event', value: {} };
  assert.equal(format.targetValueSchemaGuidance([candidate])['candidate:test'].schema_status,
    'UNKNOWN_CONCEPT_NO_SCHEMA');
  const guidance = format.targetValueSchemaGuidance([candidate], PHASE2_PROCESS_PROFILE)['candidate:test'];
  assert.equal(guidance.schema_status, 'KNOWN_PROCESS_CONCEPT');
  assert.deepEqual(guidance.value_schema, PHASE2_PROCESS_PROFILE.concepts['contact.event'].value_schema);
  assert.equal(format.SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    'storylines-codex-cli-candidate-source-audit-output/1.2.0');
  assert.equal(format.SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
    'b0b55070f68c7373034e4ab8fe7e3ebde15071e4e55dc1d98a8abd22824fa41c');
  assert.equal(format.PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    'storylines-codex-cli-candidate-source-audit-output/1.3.0');
});

test('Phase 2 rejects malformed and incomplete new-concept normalisations', () => {
  const malformed = validateProposal(batch('contact.event', {}), { invented: true });
  assert.ok(malformed.validation_errors.includes('SOURCE_AUDIT_PROPOSAL_VALUE_INVALID'));

  const calculation = { calculation_kind: 'PREMIUM', subject: 'reported premium', inputs: [],
    formula: '((offer - comparison) / comparison) × 100', result_amount: '50',
    result_unit: 'PERCENT', result_currency: null, result_basis: null,
    conversion_inputs: [], conversion_formula: null, result_origin: 'SOURCE_REPORTED',
    related_event_references: [] };
  const partial = validateProposal(batch('process.consideration_calculation', calculation), calculation);
  assert.ok(partial.validation_errors.includes('SOURCE_AUDIT_PROPOSAL_VALUE_INVALID'));
});

test('read-only opinion diagnostics distinguish incomplete values without changing historical validation or IDs', () => {
  const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-dedicated-meeting-owner-profile');
  const value = { opinion_date: '2020-10-28', relative_time: null, adviser: 'Adviser', recipient: 'Board',
    subject: 'Merger consideration', disclosed_conclusion: 'Fair from a financial point of view',
    opinion_form: 'ORAL_CONFIRMED_IN_WRITING', written_opinion_date: null,
    delivery_state: 'EXPRESSLY_DELIVERED', qualifications: [], advice_reference: null };
  const input = batch('adviser.opinion', value);
  input.target_process_profile_binding = { profile_id: profile.profile_id, version: profile.version,
    process_contract_version: profile.process_contract_version, occurrence_identity_version: profile.occurrence_identity_version,
    concepts_digest: crypto.createHash('sha256').update(JSON.stringify(stable(profile.concepts))).digest('hex') };
  for (const [proposed, expected] of [[value, 'INCOMPLETE'],
    [{ ...value, opinion_form: 'INVENTED' }, 'MALFORMED']]) {
    const before = structuredClone(proposed);
    const proposal = validateProposal(input, proposed);
    assert.deepEqual(proposal.proposed_value, before);
    assert.equal(proposal.proposal_state, 'MACHINE_PROPOSED');
    assert.deepEqual(proposal.validation_errors, ['FIELD_SUPPORT_INCOMPLETE', 'SOURCE_AUDIT_PROPOSAL_VALUE_INVALID']);
    const savedProposal = structuredClone(proposal);
    const savedIdentity = contentId('candidate-source-audit', { audit_proposals: [proposal] });
    assert.deepEqual(audit.describeSourceAuditProposalValue({ concept_id: 'adviser.opinion',
      proposed_value: proposed, target_process_profile_binding: input.target_process_profile_binding }),
    { schema: 'source-audit-proposal-value-diagnostic/1', state: expected,
      source_support: 'NOT_ASSESSED', acceptance: 'NOT_ASSESSED' });
    assert.deepEqual(proposal, savedProposal);
    assert.deepEqual(proposed, before);
    assert.deepEqual(validateProposal(input, proposed), savedProposal);
    assert.equal(contentId('candidate-source-audit', { audit_proposals: [proposal] }), savedIdentity);
    const projection = audit.projectCandidateSourceAuditIssues({ candidates: input.candidates,
      audit_proposals: [proposal], field_support_assessments: [] });
    assert(projection.candidate_issues[0].issue_codes.includes('SOURCE_AUDIT_PROPOSAL_INVALID'));
  }
  assert.equal(audit.describeSourceAuditProposalValue({ concept_id: 'adviser.opinion',
    proposed_value: { ...value, written_opinion_date: '2020-10-29' },
    target_process_profile_binding: input.target_process_profile_binding }).state, 'COMPLETE');
  assert.throws(() => audit.describeSourceAuditProposalValue({ concept_id: 'adviser.opinion',
    proposed_value: value, target_process_profile_binding: { ...input.target_process_profile_binding,
      concepts_digest: '0'.repeat(64) } }), /SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
});

test('unbound legacy batches do not reinterpret Phase 2 concept names as known', () => {
  const proposal = validateProposal(batch('contact.event', {}, false), { invented: true });
  assert.equal(proposal.validation_errors.includes('SOURCE_AUDIT_PROPOSAL_VALUE_INVALID'), false);
});

test('Phase 2 batch profile binding mismatch fails before output validation', () => {
  const changed = batch('contact.event', {});
  changed.target_process_profile_binding = { ...binding, occurrence_identity_version: '3.0.0' };
  assert.throws(() => validateProposal(changed, {}),
    /SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
});

test('Phase 2 batch contract and binding cannot be downgraded independently', () => {
  const missing = batch('contact.event', {});
  delete missing.target_process_profile_binding;
  assert.throws(() => validateProposal(missing, {}),
    /SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
  const injected = batch('contact.event', {}, false);
  injected.target_process_profile_binding = binding;
  assert.throws(() => validateProposal(injected, {}),
    /SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
});

test('Phase 2 audit profile is explicit and does not alter legacy profiles', () => {
  assert.equal(audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version,
    audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION);
  assert.equal(audit.CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version,
    'storylines-candidate-source-audit/1.0.0');
  assert.equal(audit.CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE.contract_version,
    'storylines-candidate-source-audit/1.1.0');
});

test('Phase 2 output must retain its profile binding and cannot use legacy output provenance', () => {
  const inputBatch = batch('contact.event', {});
  const output = { audit_batch_id: inputBatch.audit_batch_id, findings: [], audit_proposals: [] };
  assert.throws(() => audit.validateCandidateSourceAuditOutput({ batch: inputBatch, output }),
    /SOURCE_AUDIT_OUTPUT_PROFILE_BINDING_INVALID/);
  output.target_process_profile_binding = { ...binding, concepts_digest: 'changed' };
  assert.throws(() => audit.validateCandidateSourceAuditOutput({ batch: inputBatch, output }),
    /SOURCE_AUDIT_OUTPUT_PROFILE_BINDING_INVALID/);
  output.target_process_profile_binding = binding;
  assert.throws(() => format.deriveCandidateSourceAuditOutput({ batch: inputBatch, raw_output: output,
    output_contract_version: format.SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: format.SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }),
  /SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID/);
  assert.doesNotThrow(() => format.deriveCandidateSourceAuditOutput({ batch: inputBatch, raw_output: output,
    output_contract_version: format.PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: format.PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }));
});

function emptySnapshot(profile = PHASE2_PROCESS_PROFILE) {
  const body = { status: 'completed', extraction_profile: profile,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:empty', units: [] },
    source_units: [], candidates: [] };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

test('empty Phase 2 audit refuses legacy selection before any store access or model call', async () => {
  const snapshot = emptySnapshot();
  let accesses = 0;
  const store = { findRunByIdempotencyKey() { accesses += 1; throw new Error('UNEXPECTED_STORE_READ'); } };
  const provider = { complete() { throw new Error('UNEXPECTED_MODEL_CALL'); } };
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: snapshot, store, provider,
    idempotency_key: 'phase2:empty' }), /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot, store,
    idempotency_key: 'phase2:empty' }), /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  assert.equal(accesses, 0);
});

test('empty Phase 2 audit saves and cold-reopens with exact profile and no model calls', async t => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-empty-audit-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const snapshot = emptySnapshot();
  const profile = audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE;
  let calls = 0;
  const provider = { complete() { calls += 1; throw new Error('UNEXPECTED_MODEL_CALL'); } };
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, profile,
    store: createFileCandidateSourceAuditStore({ directory }), provider,
    idempotency_key: 'phase2:empty', max_model_calls: 0 });
  assert.equal(result.status, 'ready');
  assert.equal(result.audit.schema, audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION);
  assert.equal(result.audit.coverage.state, 'NO_CANDIDATES');
  const reopened = readCandidateSourceAuditResult({ analysis_snapshot: snapshot, profile,
    store: createFileCandidateSourceAuditStore({ directory, readOnly: true }),
    idempotency_key: 'phase2:empty' });
  assert.deepEqual(reopened.audit, result.audit);
  assert.equal(calls, 0);
});

test('empty Phase 2 audit refuses altered extraction definitions', async () => {
  const altered = structuredClone(PHASE2_PROCESS_PROFILE);
  altered.concepts['contact.event'].semantics = 'changed';
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: emptySnapshot(altered),
    profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    store: createMemoryCandidateSourceAuditStore(),
    provider: { complete() { throw new Error('UNEXPECTED_MODEL_CALL'); } },
    idempotency_key: 'phase2:changed' }), /PROCESS_PROFILE_UNSUPPORTED/);
});

function phase2BatchingSnapshot(candidateCount, conditions = []) {
  const quotations = Array.from({ length: candidateCount }, (_, index) =>
    `Calculation ${String(index).padStart(2, '0')}.`);
  const text = `${quotations.join(' ')} ${'source context '.repeat(700)}`;
  const source = { source_unit_id: 'source-unit:phase2-batching', document_id: 'document:phase2-batching',
    start_byte: 0, end_byte: Buffer.byteLength(text), text, text_sha256: crypto.createHash('sha256')
      .update(Buffer.from(text)).digest('hex') };
  const candidates = quotations.map((quotation, index) => {
    const startByte = Buffer.byteLength(text.slice(0, text.indexOf(quotation)));
    const evidenceBody = { document_id: source.document_id, source_unit_id: source.source_unit_id,
      start_byte: startByte, end_byte: startByte + Buffer.byteLength(quotation), quotation,
      quotation_sha256: crypto.createHash('sha256').update(Buffer.from(quotation)).digest('hex'),
      verification_state: 'EXACT_UNIQUE_MATCH' };
    const value = conditions.length > 0 ? { contact_date: null, relative_time: 'during the source passage',
      actors: ['Target'], contact_form: null, subject: 'calculation', conditions,
      related_event_references: [] } : { calculation_kind: 'PRICE', subject: 'reported price', inputs: [],
      formula: null, result_amount: null, result_unit: 'MONEY', result_currency: null,
      result_basis: null, conversion_inputs: [], conversion_formula: null,
      result_origin: 'SOURCE_REPORTED', related_event_references: [] };
    const candidateBody = { concept_id: conditions.length > 0 ? 'contact.event'
      : 'process.consideration_calculation', value, document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
    producer_model_run_id: `model-run:phase2-batching-${index}`,
    extraction_profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    extraction_profile_version: PHASE2_PROCESS_PROFILE.version };
    return { candidate_id: contentId('candidate', candidateBody), ...candidateBody,
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  });
  const body = { status: 'completed', extraction_profile: PHASE2_PROCESS_PROFILE,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [source.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:phase2-batching',
      units: [{ ...source, text: undefined, sequence_index: 0 }] },
    source_units: [source], candidates };
  delete body.section_manifest.units[0].text;
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function planPhase2(snapshot) {
  const profile = audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE;
  return audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile, batch }) });
}

test('Phase 2 batching uses the exact rendered prompt bound and is deterministic', () => {
  const snapshot = phase2BatchingSnapshot(32);
  assert.throws(() => audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }),
  /SOURCE_AUDIT_RENDERED_PROMPT_SIZER_REQUIRED/);
  assert.throws(() => audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => Number.NaN }),
  /SOURCE_AUDIT_RENDERED_PROMPT_SIZE_INVALID/);
  const first = planPhase2(snapshot);
  const second = planPhase2(snapshot);
  assert.deepEqual(second, first);
  assert.ok(first.length > 1);
  assert.ok(first.every(planned => candidateSourceAuditRenderedPromptByteCount({
    analysis_snapshot: snapshot, profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    batch: planned }) <= 128 * 1024));
});

test('Phase 2 refuses one irreducible rendered prompt before any provider call', async () => {
  const snapshot = phase2BatchingSnapshot(1, Array.from({ length: 7000 }, () => 'x'));
  let calls = 0;
  await assert.rejects(runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    store: createMemoryCandidateSourceAuditStore(), idempotency_key: 'phase2:oversized',
    provider: { complete() { calls += 1; throw new Error('UNEXPECTED_MODEL_CALL'); } } }),
  /SOURCE_AUDIT_RENDERED_PROMPT_BOUND_EXCEEDED/);
  assert.equal(calls, 0);
});

test('Phase 2 split batches cold-reopen without changing IDs or making calls', async t => {
  const snapshot = phase2BatchingSnapshot(32);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'phase2-split-audit-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const responseProvider = createModelProvider({ provider: 'phase2-split-fixture', model: 'offline',
    parameters: { output_contract_version: format.PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: format.PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
          json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
            source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
        source_findings: [] })), audit_proposals: [] }) });
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory }), provider: responseProvider,
    idempotency_key: 'phase2:split' });
  assert.equal(first.status, 'ready');
  assert.ok(responseProvider.callCount > 1);
  let replayCalls = 0;
  const reopened = await runCandidateSourceAudit({ analysis_snapshot: snapshot,
    profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    store: createFileCandidateSourceAuditStore({ directory }),
    provider: { complete() { replayCalls += 1; throw new Error('UNEXPECTED_MODEL_CALL'); } },
    idempotency_key: 'phase2:split' });
  assert.equal(reopened.audit.candidate_source_audit_id, first.audit.candidate_source_audit_id);
  assert.deepEqual(reopened.audit.batch_ids, first.audit.batch_ids);
  assert.equal(replayCalls, 0);
});
