const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider, modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { CLARIFIED_PROCESS_PROFILE } = require('../lib/storylines/phase2-clarified-profile');
const { PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
  PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
  OMISSION_EXISTING_CANDIDATE_PROJECTION_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
  buildCandidateSourceAuditBundle, planCandidateSourceAuditBatches,
  projectCandidateSourceAuditIssues, validateCandidateSourceAuditOutput }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { renderCandidateSourceAuditPrompt }
  = require('../lib/storylines/candidate-source-audit-prompt');
const { PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { createFileCandidateSourceAuditStore, createMemoryCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { SOURCE_AUDIT_PROMPT, candidateSourceAuditRenderedPromptByteCount,
  readCandidateSourceAuditResult, runCandidateSourceAudit }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function fixture() {
  const texts = [
    'Party A stated that it could not continue to pursue the proposed transaction.',
    'The Board then determined to renew discussions with Party B.',
    'Representatives of the Company then began discussions with Party B.'
  ];
  let offset = 0;
  const sourceUnits = texts.map((text, index) => {
    const start = offset;
    offset += Buffer.byteLength(text, 'utf8') + 1;
    return { source_unit_id: `source-unit:${index + 1}`, document_id: 'document:one',
      start_byte: start, end_byte: offset - 1, text, text_sha256: sha256(text) };
  });
  const source = sourceUnits[1];
  const evidenceBody = { document_id: source.document_id, source_unit_id: source.source_unit_id,
    start_byte: source.start_byte, end_byte: source.end_byte, quotation: source.text,
    quotation_sha256: source.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const value = { decision_date: null, relative_time: 'then', decision_body: 'The Board',
    decision_action: 'Renew discussions with Party B', subject: 'Party B discussions', conditions: [],
    related_event_references: [] };
  const identity = { concept_id: 'governance.decision', value, document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
    producer_model_run_id: 'model-run:one', extraction_profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
    extraction_profile_version: DISCLOSURE_PROCESS_PROFILE.version,
    field_evidence: Object.fromEntries(Object.keys(value).map(key =>
      [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  const candidate = { candidate_id: contentId('candidate', identity), ...identity,
    supporting_evidence: [], supporting_evidence_span_ids: [] };
  const body = { status: 'completed', extraction_profile: DISCLOSURE_PROCESS_PROFILE,
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: sourceUnits.map(row => row.source_unit_id),
      failed_source_unit_ids: [], source_gaps: [] },
    section_manifest: { section_manifest_id: 'section-manifest:one',
      units: sourceUnits.map(({ text, ...row }, sequence_index) => ({ ...row, sequence_index })) },
    source_units: sourceUnits, candidates: [candidate] };
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function responseFor(batch) {
  const candidate = batch.candidates[0];
  const decisionCitation = { source_unit_id: 'source-unit:2',
    quotation: 'The Board then determined to renew discussions with Party B.' };
  const executionCitation = { source_unit_id: 'source-unit:3',
    quotation: 'Representatives of the Company then began discussions with Party B.' };
  const priorCitation = { source_unit_id: 'source-unit:1',
    quotation: 'Party A stated that it could not continue to pursue the proposed transaction.' };
  return { audit_batch_id: batch.audit_batch_id,
    target_process_profile_binding: batch.target_process_profile_binding,
    findings: candidate ? [{ candidate_id: candidate.candidate_id,
      field_support: ['/relative_time', '/decision_body', '/decision_action', '/subject'].map(json_pointer =>
        ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations: [decisionCitation] })),
      source_findings: [], concept_fit: { state: 'SUPPORTED', reason: 'The source states a Board decision.',
        citations: [decisionCitation] } }] : [],
    audit_proposals: [],
    omission_assessments: [{ target_source_unit_id: 'source-unit:1',
      state: 'NO_ADDITIONAL_MATERIAL_CANDIDATE_PROPOSED',
      reason: 'No separate additional candidate is proposed for this unit.', citations: [priorCitation],
      candidate_proposals: [] }, { target_source_unit_id: 'source-unit:2',
      state: 'NO_ADDITIONAL_MATERIAL_CANDIDATE_PROPOSED',
      reason: 'A direction to change paths is not execution of the new path.', citations: [decisionCitation],
      candidate_proposals: [] }, { target_source_unit_id: 'source-unit:3',
      state: 'ADDITIONAL_CANDIDATES_PROPOSED',
      reason: 'The ordered sequence supports a separate executed transaction-path change proposal.',
      citations: [priorCitation, decisionCitation, executionCitation], candidate_proposals: [{ proposal_ref: 'proposal:jump',
        concept_id: 'process.deal_jump', primary_source_unit_id: 'source-unit:3',
        quotation: executionCitation.quotation,
        value: { jump_date: null, relative_time: 'then', actor: 'Representatives of the Company',
          from_subject: 'the proposed transaction with Party A', to_subject: 'discussions with Party B',
          disclosed_reason: null, conditions: [], related_event_references: [] },
        field_support: [{ json_pointer: '/relative_time', origin: 'CANDIDATE_QUOTATION',
          citations: [executionCitation] }, { json_pointer: '/actor', origin: 'CANDIDATE_QUOTATION',
          citations: [executionCitation] }, { json_pointer: '/from_subject', origin: 'OTHER_UNIT_CONTEXT',
          citations: [priorCitation] }, { json_pointer: '/to_subject', origin: 'CANDIDATE_QUOTATION',
          citations: [executionCitation] }] }] }]
      .filter(row => (batch.omission_target_source_unit_ids || []).includes(row.target_source_unit_id)) };
}

function proposalAssessment(output) {
  return output.omission_assessments.find(row => row.candidate_proposals.length > 0);
}

function producerIds(batches, suffix = 'one') {
  return Object.fromEntries(batches.map((batch, index) =>
    [batch.audit_batch_id, `candidate-source-audit-model-run:${suffix}-${index}`]));
}

function addCandidate(snapshot, sourceUnitId, subject) {
  const source = snapshot.source_units.find(row => row.source_unit_id === sourceUnitId);
  const evidenceBody = { document_id: source.document_id, source_unit_id: source.source_unit_id,
    start_byte: source.start_byte, end_byte: source.end_byte, quotation: source.text,
    quotation_sha256: source.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const value = { decision_date: null, relative_time: 'then', decision_body: 'The Board',
    decision_action: 'Renew discussions with Party B', subject, conditions: [],
    related_event_references: [] };
  const identity = { concept_id: 'governance.decision', value, document_id: source.document_id,
    source_unit_id: source.source_unit_id,
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
    producer_model_run_id: `model-run:${subject}`, extraction_profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
    extraction_profile_version: DISCLOSURE_PROCESS_PROFILE.version,
    field_evidence: Object.fromEntries(Object.keys(value).map(key =>
      [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  snapshot.candidates.push({ candidate_id: contentId('candidate', identity), ...identity,
    supporting_evidence: [], supporting_evidence_span_ids: [] });
}

function reidentify(snapshot) {
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  return snapshot;
}

test('2.2 checks every source unit and keeps a supported omission as a separate machine proposal', async () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.flatMap(row => row.omission_target_source_unit_ids),
    ['source-unit:1', 'source-unit:2', 'source-unit:3']);
  const outputs = batches.map(responseFor);
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) });
  assert.equal(bundle.whole_section_omission_coverage.state, 'COMPLETE_FOR_PROCESSING_OUTCOMES');
  assert.equal(bundle.whole_section_omission_coverage.meaning,
    'PROCESSING_OUTCOMES_ONLY_NOT_FACTUAL_COMPLETENESS_OR_ABSENCE');
  assert.equal(bundle.omission_proposals.length, 1);
  assert.equal(bundle.omission_proposals[0].proposal_state, 'MACHINE_PROPOSED');
  assert.equal(bundle.omission_proposals[0].concept_id, 'process.deal_jump');
  assert.equal(bundle.omission_proposals[0].primary_evidence.source_unit_id, 'source-unit:3');
  assert.equal(bundle.omission_proposals[0].value.disclosed_reason, null);
  assert.equal(snapshot.candidates.length, 1);
  assert.equal(snapshot.candidates[0].concept_id, 'governance.decision');

  const store = createMemoryCandidateSourceAuditStore();
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => responseFor(request) });
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider, store,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:one' });
  assert.equal(result.status, 'ready');
  assert.equal(provider.callCount, 2);
  assert.equal(result.audit.omission_proposals.length, 1);
});

test('2.3 binds a closed compact existing-candidate inventory and preserves duplicate detection', () => {
  const snapshot = fixture();
  const profile = PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile, rendered_prompt_byte_count: size });
  const inventoryBatch = batches.find(batch => batch.omission_existing_candidate_inventory.length > 0);
  assert.equal(inventoryBatch.omission_existing_candidate_projection_version,
    OMISSION_EXISTING_CANDIDATE_PROJECTION_VERSION);
  assert.equal(Object.hasOwn(inventoryBatch, 'omission_existing_candidates'), false);
  assert.equal(Object.hasOwn(inventoryBatch, 'omission_existing_candidate_ids'), false);
  assert.deepEqual(Object.keys(inventoryBatch.omission_existing_candidate_inventory[0]).sort(),
    ['candidate_id', 'concept_id', 'disposition', 'disposition_reason', 'evidence',
      'source_unit_id', 'supporting_evidence', 'value']);
  assert.deepEqual(Object.keys(inventoryBatch.omission_existing_candidate_inventory[0].evidence).sort(),
    ['evidence_span_id', 'quotation', 'source_unit_id', 'verification_state']);
  assert.deepEqual(inventoryBatch.omission_existing_candidate_inventory[0], {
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
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: batches.map(responseFor), profile, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches, 'compact') });
  assert.equal(bundle.schema, profile.contract_version);
  assert.deepEqual(bundle.omission_proposals[0].validation_errors, []);

  const duplicateOutputs = batches.map(responseFor);
  const existing = snapshot.candidates[0];
  const assessment = duplicateOutputs.flatMap(row => row.omission_assessments)
    .find(row => row.target_source_unit_id === existing.source_unit_id);
  assessment.state = 'ADDITIONAL_CANDIDATES_PROPOSED';
  assessment.candidate_proposals = [{ proposal_ref: 'proposal:existing',
    concept_id: existing.concept_id, value: structuredClone(existing.value),
    primary_source_unit_id: existing.source_unit_id, quotation: existing.evidence.quotation,
    field_support: ['/relative_time', '/decision_body', '/decision_action', '/subject'].map(json_pointer =>
      ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations: [{
        source_unit_id: existing.source_unit_id, quotation: existing.evidence.quotation }] })) }];
  const duplicateBundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: duplicateOutputs, profile, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches, 'compact-duplicate') });
  assert.deepEqual(duplicateBundle.omission_proposals.find(row => row.proposal_ref === 'proposal:existing')
    .validation_errors, ['SOURCE_AUDIT_OMISSION_PROPOSAL_ALREADY_REPRESENTED']);
});

test('2.3 refuses changed compact inventory even with a recomputed batch identity', () => {
  const snapshot = fixture();
  const profile = PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile, batch });
  const batch = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: size }).find(row => row.omission_existing_candidate_inventory.length > 0);
  const changed = structuredClone(batch);
  changed.omission_existing_candidate_inventory[0].attacker = true;
  delete changed.audit_batch_id;
  changed.audit_batch_id = contentId('candidate-source-audit-batch', changed);
  const output = responseFor(changed);
  assert.throws(() => validateCandidateSourceAuditOutput({ batch: changed, output }),
    /SOURCE_AUDIT_COMPACT_OMISSION_INVENTORY_INVALID/);
  const changedProfile = { ...profile, unbound_limit: true };
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile: changedProfile }),
  /SOURCE_AUDIT_PROFILE_VERSION_UNSUPPORTED/);
});

test('2.3 assembly rejects re-signed compact identities and values against the unchanged snapshot', () => {
  const snapshot = fixture();
  const profile = PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile, batch });
  const original = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: size });
  for (const mutation of ['candidate', 'evidence', 'value']) {
    const batches = structuredClone(original);
    const changed = batches.find(batch => batch.omission_existing_candidate_inventory.length > 0);
    const row = changed.omission_existing_candidate_inventory[0];
    if (mutation === 'candidate') row.candidate_id = `candidate:${'0'.repeat(64)}`;
    else if (mutation === 'evidence') row.evidence.evidence_span_id = `evidence-span:${'1'.repeat(64)}`;
    else row.value.subject = 'A different counterparty';
    delete changed.audit_batch_id;
    changed.audit_batch_id = contentId('candidate-source-audit-batch', changed);
    assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
      outputs: batches.map(responseFor), profile, rendered_prompt_byte_count: size,
      producer_model_run_ids_by_batch: producerIds(batches, mutation) }),
    /SOURCE_AUDIT_BATCH_PLAN_MISMATCH/);
  }
});

test('Codex CLI accepts only the closed 2.3 compact request and retains output 1.5', () => {
  const snapshot = fixture();
  const profile = PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile, batch });
  const batch = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: size }).find(row => row.omission_existing_candidate_inventory.length > 0);
  const request = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
    source_audit_profile: profile, prompt: SOURCE_AUDIT_PROMPT,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: profile.target_scope, ...structuredClone(batch) };
  request.request_digest = modelRequestDigest(request);
  const provider = createCodexCliModelProvider();
  const described = provider.describeRequestIdentity(request);
  assert.equal(described.request_digest,
    '42cad439c01c9c71ddc3cf4107a7a80dbe40d35c206630e016b17cc0210a37cf');
  assert.equal(described.provider_invocation.output_contract_version,
    PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION);

  const changedBatch = structuredClone(batch);
  changedBatch.omission_existing_candidate_inventory[0].attacker = true;
  delete changedBatch.audit_batch_id;
  changedBatch.audit_batch_id = contentId('candidate-source-audit-batch', changedBatch);
  const added = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
    source_audit_profile: profile, prompt: SOURCE_AUDIT_PROMPT,
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: profile.target_scope, ...changedBatch };
  added.request_digest = modelRequestDigest(added);
  assert.throws(() => provider.describeRequestIdentity(added),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
  const repeated = structuredClone(request);
  const evidence = repeated.omission_existing_candidate_inventory[0].evidence;
  repeated.source_units.find(row => row.source_unit_id === evidence.source_unit_id).text
    += ` ${evidence.quotation}`;
  assert.throws(() => provider.describeRequestIdentity(repeated),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
});

test('ready 2.3 audit cold-reopens byte-identically without another provider call', async () => {
  const snapshot = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'compact-omission-cold-')));
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => responseFor(request) });
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider,
    store: createFileCandidateSourceAuditStore({ directory }),
    profile: PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:compact-cold' });
  assert.equal(first.status, 'ready', JSON.stringify(first));
  const file = path.join(directory, 'candidate-source-audit.json');
  const before = fs.readFileSync(file);
  const noCall = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async () => { throw new Error('PROVIDER_MUST_NOT_RUN'); } });
  const second = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: noCall,
    store: createFileCandidateSourceAuditStore({ directory }),
    profile: PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:compact-cold' });
  assert.equal(second.status, 'ready');
  assert.equal(second.audit.candidate_source_audit_id, first.audit.candidate_source_audit_id);
  assert.equal(noCall.callCount, 0);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('2.2 rejects unsupported proposals and reports missing processing outcomes as partial', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const outputs = batches.map(responseFor);
  outputs.find(row => row.omission_assessments.length).omission_assessments = outputs
    .find(row => row.omission_assessments.length).omission_assessments
    .filter(row => row.target_source_unit_id !== 'source-unit:1');
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) });
  assert.equal(bundle.whole_section_omission_coverage.state, 'PARTIAL');
  const altered = batches.map(responseFor);
  proposalAssessment(altered.find(row => row.omission_assessments.length))
    .candidate_proposals[0].field_support[2].citations[0].quotation = 'not supplied';
  assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: altered, profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) }), /SOURCE_AUDIT_CITATION_NOT_EXACT_UNIQUE/);
});

test('CLI provider binds the omission request to only the 1.5 contract without transport', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batch = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size })
    .find(row => row.omission_target_source_unit_ids.length > 0);
  const request = { purpose: 'candidate-source-audit',
    contract_version: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    prompt: { prompt_id: 'storylines-candidate-source-audit', version: '1.0.0' },
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: 'ORIGINAL_CANDIDATES_AND_WHOLE_SECTION_OMISSIONS', ...batch };
  const identity = createCodexCliModelProvider().describeRequestIdentity(request).provider_invocation;
  assert.equal(identity.output_contract_version, PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION);
  assert.equal(identity.output_contract_digest, PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST);
});

test('only the 1.5 prompt requires target-unit evidence for every omission outcome', () => {
  const configuration = { request: {}, output_contract_version: 'test', output_contract: {},
    field_support_json_pointers: {}, target_value_schemas: {}, target_concept_semantics: {},
    process_concept_catalogue: [], value_schema_guidance: 'Use the supplied schema.' };
  const omissionPrompt = renderCandidateSourceAuditPrompt({ ...configuration,
    source_audit_mode: 'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK' });
  const priorPrompt = renderCandidateSourceAuditPrompt({ ...configuration,
    source_audit_mode: 'PHASE2_CONCEPT_FIT' });
  assert.equal(Buffer.byteLength(priorPrompt), 1384);
  assert.equal(sha256(priorPrompt), 'b791fa47b881d91274547569ffdbfb100cf362ad604b0d52fbe815cfb42c33f1');
  assert.match(omissionPrompt,
    /Every omission assessment must include at least one exact non-empty citation from its own target_source_unit_id/);
  assert.match(omissionPrompt,
    /A process\.deal_jump is one expressly disclosed change from one transaction path or counterparty to another/);
  assert.doesNotMatch(priorPrompt, /Every omission assessment must include/);
  assert.doesNotMatch(priorPrompt,
    /A process\.deal_jump is one expressly disclosed change from one transaction path or counterparty to another/);
});

test('2.2 checks source units even when the original snapshot has no candidates', async () => {
  const snapshot = fixture();
  snapshot.candidates = [];
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  const store = createMemoryCandidateSourceAuditStore();
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => ({ audit_batch_id: request.audit_batch_id,
    target_process_profile_binding: request.target_process_profile_binding,
    findings: [], audit_proposals: [], omission_assessments: request.omission_target_source_unit_ids.map(id => ({
      target_source_unit_id: id, state: 'NO_ADDITIONAL_MATERIAL_CANDIDATE_PROPOSED',
      reason: 'No additional candidate is proposed by this bounded check.',
      citations: [{ source_unit_id: id,
        quotation: request.source_units.find(row => row.source_unit_id === id).text }],
      candidate_proposals: [] })) }) });
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider, store,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:empty' });
  assert.equal(result.status, 'ready');
  assert.equal(provider.callCount, 1);
  assert.equal(result.audit.whole_section_omission_coverage.state, 'COMPLETE_FOR_PROCESSING_OUTCOMES');
  assert.equal(result.audit.coverage.state, 'COMPLETE_FOR_CHECKED_SOURCE_UNITS');
});

test('omission ownership carries the complete source-unit inventory and refuses an oversized inventory', () => {
  const snapshot = fixture();
  addCandidate(snapshot, 'source-unit:1', 'A second source-unit fact');
  reidentify(snapshot);
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id],
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const owner = batches.find(batch => batch.omission_target_source_unit_ids.includes('source-unit:1'));
  assert.deepEqual(owner.omission_existing_candidate_ids.filter(id => snapshot.candidates
    .find(row => row.candidate_id === id).source_unit_id === 'source-unit:1'),
  snapshot.candidates.filter(row => row.source_unit_id === 'source-unit:1').map(row => row.candidate_id));

  for (let index = 0; index < PHASE2_OMISSION_SOURCE_AUDIT_PROFILE.limits.max_candidates_per_batch; index += 1) {
    addCandidate(snapshot, 'source-unit:1', `Dense fact ${index}`);
  }
  reidentify(snapshot);
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id],
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch }) }),
  /SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
});

test('omission output fails closed on added identity fields and duplicate response-local proposal refs', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const extra = batches.map(responseFor);
  extra.find(row => row.omission_assessments.length).omission_assessments[0].review_state = 'ACCEPTED';
  assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: extra, profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: size, producer_model_run_ids_by_batch: producerIds(batches) }),
  /SOURCE_AUDIT_REVIEW_STATE_FORBIDDEN/);

  const sameAssessment = batches.map(responseFor);
  const sameOutput = sameAssessment.find(row => row.omission_assessments.length);
  const sameProposalAssessment = proposalAssessment(sameOutput);
  sameProposalAssessment.candidate_proposals.push(
    structuredClone(sameProposalAssessment.candidate_proposals[0]));
  assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: sameAssessment, profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: size, producer_model_run_ids_by_batch: producerIds(batches) }),
  /SOURCE_AUDIT_OMISSION_PROPOSAL_DUPLICATE/);

  const duplicate = batches.map(responseFor);
  const omissionOutput = duplicate.find(row => row.omission_assessments.length);
  const copied = structuredClone(proposalAssessment(omissionOutput).candidate_proposals[0]);
  copied.primary_source_unit_id = 'source-unit:1';
  copied.quotation = omissionOutput.omission_assessments[0].citations[0].quotation;
  omissionOutput.omission_assessments[0].state = 'ADDITIONAL_CANDIDATES_PROPOSED';
  omissionOutput.omission_assessments[0].candidate_proposals = [copied];
  assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches,
    outputs: duplicate, profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: size, producer_model_run_ids_by_batch: producerIds(batches) }),
  /SOURCE_AUDIT_OMISSION_PROPOSAL_DUPLICATE/);
});

test('invalid omission semantics remain machine proposals but make processing coverage partial', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const unknown = batches.map(responseFor);
  const omissionOutput = unknown.find(row => row.omission_assessments.length);
  const unknownProposal = proposalAssessment(omissionOutput).candidate_proposals[0];
  unknownProposal.concept_id = 'unknown.concept';
  unknownProposal.field_support[0].origin = 'UNSUPPORTED';
  unknownProposal.field_support[0].citations = [];
  unknownProposal.value.disclosed_reason = 'Because the source says so';
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: unknown,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) });
  assert.equal(bundle.whole_section_omission_coverage.state, 'PARTIAL');
  assert.deepEqual(bundle.omission_proposals[0].validation_errors,
    ['FIELD_SUPPORT_INCOMPLETE', 'SOURCE_AUDIT_OMISSION_PROPOSAL_VALUE_INVALID']);
  assert.deepEqual(bundle.omission_proposals[0].semantic_warnings,
    ['OPEN_WORLD_CONCEPT_REQUIRES_TAXONOMY', 'SEMANTIC_ATTRIBUTION_REQUIRES_POLICY']);
  assert.equal(bundle.omission_proposals[0].proposal_state, 'MACHINE_PROPOSED');
  assert.equal(bundle.omission_proposals[0].producer_model_run_id,
    producerIds(batches)[omissionOutput.audit_batch_id]);
});

test('ready omission audit cold-reopens byte-identically without another provider call', async () => {
  const snapshot = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'omission-audit-cold-')));
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => responseFor(request) });
  const first = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider,
    store: createFileCandidateSourceAuditStore({ directory }),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:cold' });
  const file = path.join(directory, 'candidate-source-audit.json');
  const before = fs.readFileSync(file);
  assert.equal(first.audit.candidate_source_audit_id, contentId('candidate-source-audit',
    Object.fromEntries(Object.entries(first.audit).filter(([key]) => key !== 'candidate_source_audit_id'))));
  const noCall = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async () => { throw new Error('PROVIDER_MUST_NOT_RUN'); } });
  const second = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider: noCall,
    store: createFileCandidateSourceAuditStore({ directory }),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:cold' });
  assert.equal(second.audit.candidate_source_audit_id, first.audit.candidate_source_audit_id);
  assert.deepEqual(projectCandidateSourceAuditIssues(second.audit), second.audit.issue_projection);
  assert.equal(noCall.callCount, 0);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('ready omission read refuses missing, rebound and ambiguous producing model records', async () => {
  const snapshot = fixture();
  const store = createMemoryCandidateSourceAuditStore();
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => responseFor(request) });
  const ready = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider, store,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, idempotency_key: 'omission:producer' });
  const records = store.listModelRuns(ready.audit_run_id);
  const withRecords = rows => ({ ...store, listModelRuns: () => structuredClone(rows) });
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords([]), profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_PRODUCER_MODEL_RUN_INVALID/);
  const rebound = structuredClone(records);
  rebound.find(row => row.status === 'COMPLETED').model_run_id = 'candidate-source-audit-model-run:wrong';
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords(rebound), profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_RECOVERY_MODEL_RECORD_INVALID/);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords([...records, structuredClone(records.find(row => row.status === 'COMPLETED'))]),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_PRODUCER_MODEL_RUN_INVALID/);
  const wrongRequest = structuredClone(records);
  const requestRecord = wrongRequest.find(row => row.status === 'COMPLETED');
  requestRecord.request.target_scope = 'WRONG_SCOPE';
  requestRecord.request.request_digest = modelRequestDigest(requestRecord.request);
  requestRecord.request_digest = requestRecord.request.request_digest;
  delete requestRecord.model_run_id;
  requestRecord.model_run_id = contentId('candidate-source-audit-model-run', requestRecord);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords(wrongRequest), profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_PRODUCER_MODEL_RUN_INVALID/);
  const wrongParameters = structuredClone(records);
  const parameterRecord = wrongParameters.find(row => row.status === 'COMPLETED');
  parameterRecord.raw_response.parameters.output_contract_digest = '0'.repeat(64);
  parameterRecord.response_digest = contentId('model-response', parameterRecord.raw_response);
  delete parameterRecord.model_run_id;
  parameterRecord.model_run_id = contentId('candidate-source-audit-model-run', parameterRecord);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords(wrongParameters), profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID/);
  const validWrongContract = structuredClone(records);
  const contractRecord = validWrongContract.find(row => row.status === 'COMPLETED');
  for (const parameters of [contractRecord.parameters, contractRecord.raw_response.parameters]) {
    parameters.output_contract_version = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION;
    parameters.output_contract_digest = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST;
  }
  contractRecord.response_digest = contentId('model-response', contractRecord.raw_response);
  delete contractRecord.model_run_id;
  contractRecord.model_run_id = contentId('candidate-source-audit-model-run', contractRecord);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords(validWrongContract), profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID/);
  const wrongResponseDigest = structuredClone(records);
  const digestRecord = wrongResponseDigest.find(row => row.status === 'COMPLETED');
  digestRecord.response_digest = contentId('wrong-model-response', digestRecord.raw_response);
  delete digestRecord.model_run_id;
  digestRecord.model_run_id = contentId('candidate-source-audit-model-run', digestRecord);
  assert.throws(() => readCandidateSourceAuditResult({ analysis_snapshot: snapshot,
    store: withRecords(wrongResponseDigest), profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:producer' }), /SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID/);
});

test('omission inventory carries mandatory supporting evidence beyond its adjacent window', () => {
  const snapshot = fixture();
  let offset = snapshot.source_units.at(-1).end_byte + 1;
  for (let number = 4; number <= 7; number += 1) {
    const text = `Distant source paragraph ${number}.`;
    const source = { source_unit_id: `source-unit:${number}`, document_id: 'document:one',
      start_byte: offset, end_byte: offset + Buffer.byteLength(text), text, text_sha256: sha256(text) };
    offset = source.end_byte + 1;
    snapshot.source_units.push(source);
    snapshot.section_manifest.units.push({ ...source, text: undefined, sequence_index: number - 1 });
    delete snapshot.section_manifest.units.at(-1).text;
  }
  const distant = snapshot.source_units.at(-1);
  const evidenceBody = { document_id: distant.document_id, source_unit_id: distant.source_unit_id,
    start_byte: distant.start_byte, end_byte: distant.end_byte, quotation: distant.text,
    quotation_sha256: distant.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const evidence = { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody };
  snapshot.candidates[0].supporting_evidence = [evidence];
  snapshot.candidates[0].supporting_evidence_span_ids = [evidence.evidence_span_id];
  reidentify(snapshot);
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const owner = batches.find(batch => batch.omission_target_source_unit_ids.includes('source-unit:2'));
  assert.ok(owner.source_units.some(row => row.source_unit_id === distant.source_unit_id));
  const supportingOwner = batches.find(batch => batch.omission_target_source_unit_ids
    .includes(distant.source_unit_id));
  assert.ok(supportingOwner.omission_existing_candidate_ids.includes(snapshot.candidates[0].candidate_id));
  assert.ok(supportingOwner.source_units.some(row => row.source_unit_id === 'source-unit:2'));
  assert.ok(supportingOwner.source_units.some(row => row.source_unit_id === distant.source_unit_id));
  const compactProfile = PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const compactBatches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile: compactProfile,
    rendered_prompt_byte_count: batch => candidateSourceAuditRenderedPromptByteCount({
      analysis_snapshot: snapshot, profile: compactProfile, batch }) });
  const compactSupportingOwner = compactBatches.find(batch => batch.omission_target_source_unit_ids
    .includes(distant.source_unit_id));
  assert.ok(compactSupportingOwner.omission_existing_candidate_inventory
    .some(row => row.candidate_id === snapshot.candidates[0].candidate_id));
  assert.ok(compactSupportingOwner.source_units.some(row => row.source_unit_id === 'source-unit:2'));
  assert.ok(compactSupportingOwner.source_units.some(row => row.source_unit_id === distant.source_unit_id));
  const request = { purpose: 'candidate-source-audit',
    contract_version: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    prompt: { prompt_id: 'storylines-candidate-source-audit', version: '1.0.0' },
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    target_scope: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE.target_scope, ...supportingOwner };
  assert.doesNotThrow(() => createCodexCliModelProvider().describeRequestIdentity(request));
  const outputs = batches.map(responseFor);
  const output = outputs.find(row => row.audit_batch_id === supportingOwner.audit_batch_id);
  output.omission_assessments.push({ target_source_unit_id: distant.source_unit_id,
    state: 'ADDITIONAL_CANDIDATES_PROPOSED', reason: 'A candidate is proposed.',
    citations: [{ source_unit_id: distant.source_unit_id, quotation: distant.text }],
    candidate_proposals: [{ proposal_ref: 'proposal:supporting-duplicate',
      concept_id: snapshot.candidates[0].concept_id, value: structuredClone(snapshot.candidates[0].value),
      primary_source_unit_id: distant.source_unit_id, quotation: distant.text,
      field_support: ['/relative_time', '/decision_body', '/decision_action', '/subject'].map(json_pointer =>
        ({ json_pointer, origin: 'OTHER_UNIT_CONTEXT', citations: [{
          source_unit_id: distant.source_unit_id, quotation: distant.text }] })) }] });
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) });
  const duplicate = bundle.omission_proposals.find(row => row.proposal_ref === 'proposal:supporting-duplicate');
  assert.ok(duplicate.validation_errors.includes('SOURCE_AUDIT_OMISSION_PROPOSAL_ALREADY_REPRESENTED'));
  assert.equal(bundle.whole_section_omission_coverage.state, 'PARTIAL');
});

test('legacy 2.1 cannot acquire a target scope that changes its cold-reopen identity', () => {
  const snapshot = fixture();
  const altered = { ...PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    target_scope: 'ORIGINAL_CANDIDATES_AND_WHOLE_SECTION_OMISSIONS' };
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile: altered }),
  /SOURCE_AUDIT_PROFILE_VERSION_UNSUPPORTED/);
});

test('legacy bundle scope ignores an unrelated profile target-scope property', () => {
  const snapshot = fixture();
  const profile = { ...PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, target_scope: 'UNTRUSTED_NEW_SCOPE' };
  const size = () => 0;
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile,
    rendered_prompt_byte_count: size });
  const outputs = batches.map(batch => {
    const output = responseFor(batch);
    delete output.omission_assessments;
    return output;
  });
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile, rendered_prompt_byte_count: size });
  assert.equal(bundle.target_scope, 'ORIGINAL_CANDIDATE_PROPOSALS');
});

test('an exact existing candidate cannot return as a valid omission proposal', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const outputs = batches.map(responseFor);
  const omission = outputs.find(row => row.omission_assessments
    .some(assessment => assessment.target_source_unit_id === 'source-unit:2'));
  const assessment = omission.omission_assessments
    .find(row => row.target_source_unit_id === 'source-unit:2');
  const existing = snapshot.candidates[0];
  assessment.candidate_proposals = [{ proposal_ref: 'proposal:represented',
    concept_id: existing.concept_id, value: structuredClone(existing.value),
    primary_source_unit_id: existing.source_unit_id, quotation: existing.evidence.quotation,
    field_support: ['/relative_time', '/decision_body', '/decision_action', '/subject'].map(json_pointer =>
      ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations: [{
        source_unit_id: existing.source_unit_id, quotation: existing.evidence.quotation }] })) }];
  assessment.state = 'ADDITIONAL_CANDIDATES_PROPOSED';
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) });
  assert.deepEqual(bundle.omission_proposals[0].validation_errors,
    ['SOURCE_AUDIT_OMISSION_PROPOSAL_ALREADY_REPRESENTED']);
});

test('equivalent reordered omission evidence produces one content proposal', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  const outputs = batches.map(responseFor);
  const omission = outputs.find(row => row.omission_assessments.length);
  const proposals = proposalAssessment(omission).candidate_proposals;
  const duplicate = structuredClone(proposals[0]);
  duplicate.proposal_ref = 'proposal:jump-reordered';
  duplicate.field_support.reverse();
  duplicate.field_support[0].citations.reverse();
  proposals.push(duplicate);
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
    producer_model_run_ids_by_batch: producerIds(batches) });
  assert.equal(bundle.omission_proposals.length, 1);
});

test('every omission outcome requires exact evidence from its own target unit', () => {
  const snapshot = fixture();
  const size = batch => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, batch });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size });
  for (const mode of ['empty', 'wrong-unit']) {
    const outputs = batches.map(responseFor);
    const omission = outputs.find(row => row.omission_assessments.length);
    omission.omission_assessments[0].citations = mode === 'empty' ? []
      : structuredClone(proposalAssessment(omission).citations.slice(-1));
    assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs,
      profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE, rendered_prompt_byte_count: size,
      producer_model_run_ids_by_batch: producerIds(batches) }),
    /SOURCE_AUDIT_OMISSION_TARGET_CITATION_REQUIRED/);
  }
});

test('clarified-profile snapshots reach the 2.2 public runner', async () => {
  const snapshot = fixture();
  snapshot.extraction_profile = CLARIFIED_PROCESS_PROFILE;
  snapshot.candidates = snapshot.candidates.map(candidate => {
    const next = { ...candidate, extraction_profile_id: CLARIFIED_PROCESS_PROFILE.profile_id,
      extraction_profile_version: CLARIFIED_PROCESS_PROFILE.version };
    delete next.candidate_id;
    const identity = { concept_id: next.concept_id, value: next.value, document_id: next.document_id,
      source_unit_id: next.source_unit_id, evidence: next.evidence,
      producer_model_run_id: next.producer_model_run_id,
      extraction_profile_id: next.extraction_profile_id,
      extraction_profile_version: next.extraction_profile_version, field_evidence: next.field_evidence };
    return { candidate_id: contentId('candidate', identity), ...next };
  });
  reidentify(snapshot);
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture', parameters: {
    output_contract_version: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_OMISSION_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => responseFor(request) });
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, provider,
    store: createMemoryCandidateSourceAuditStore(),
    profile: PHASE2_OMISSION_SOURCE_AUDIT_PROFILE,
    idempotency_key: 'omission:clarified' });
  assert.equal(result.status, 'ready');
  assert.equal(provider.callCount, 2);
});
