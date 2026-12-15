const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DISCLOSURE_PROCESS_PROFILE, validateDisclosureProcessValue }
  = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { getProcessProfileDefinition, isSupportedProcessProfile, isProcessValueCompleteForProfile,
  validateProcessValueForProfile } = require('../lib/storylines/process-profile-runtime');
const { createCodexCliModelProvider, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION,
  DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST, PHASE2_PROCESS_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/codex-cli-model-provider');
const crypto = require('node:crypto');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION, PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { SAME_UNIT_SOURCE_ANCHOR_VERSION } = require('../lib/storylines/process-same-unit-source-anchor');

function emptyOutput() {
  return { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
}

function jsonl(output) {
  return [{ type: 'thread.started', thread_id: 'thread-fixture' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
}

test('profile support predicate returns false for unsupported anchor versions while getter explains refusal', () => {
  const unsupported = { ...DISCLOSURE_PROCESS_PROFILE,
    same_unit_source_anchor_version: 'storylines-process-same-unit-source-anchor/99.0.0' };
  assert.equal(isSupportedProcessProfile(unsupported), false);
  assert.throws(() => getProcessProfileDefinition(unsupported),
    /PROCESS_SAME_UNIT_SOURCE_ANCHOR_VERSION_UNSUPPORTED/);
  assert.equal(isSupportedProcessProfile(DISCLOSURE_PROCESS_PROFILE), true);
  assert.equal(isSupportedProcessProfile({ ...DISCLOSURE_PROCESS_PROFILE,
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION }), true);
  assert.equal(isSupportedProcessProfile(null), false);
});

test('runtime stores the exact 2.1 profile and refuses altered definitions', () => {
  assert.equal(getProcessProfileDefinition(DISCLOSURE_PROCESS_PROFILE), DISCLOSURE_PROCESS_PROFILE);
  const value = { bidder: 'Party A', target: 'Target', proposal_date: null,
    consideration: '$10 per share', proposal_label: null,
    source_binding_characterisation: 'non-binding except for confidentiality' };
  assert.deepEqual(validateProcessValueForProfile(DISCLOSURE_PROCESS_PROFILE, 'bid.proposal', value), value);
  assert.equal(isProcessValueCompleteForProfile(DISCLOSURE_PROCESS_PROFILE, 'bid.proposal', value), false);
  const altered = structuredClone(DISCLOSURE_PROCESS_PROFILE);
  altered.concepts['bid.proposal'].semantics += ' changed';
  assert.throws(() => getProcessProfileDefinition(altered), /PROCESS_PROFILE_UNSUPPORTED/);
  const alteredLimit = structuredClone(DISCLOSURE_PROCESS_PROFILE);
  alteredLimit.limits.max_context_items -= 1;
  assert.throws(() => getProcessProfileDefinition(alteredLimit), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.throws(() => getProcessProfileDefinition({ ...DISCLOSURE_PROCESS_PROFILE, undeclared: true }),
    /PROCESS_PROFILE_UNSUPPORTED/);
  assert.equal(getProcessProfileDefinition({ ...DISCLOSURE_PROCESS_PROFILE,
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION }), DISCLOSURE_PROCESS_PROFILE);
  assert.throws(() => getProcessProfileDefinition({ ...DISCLOSURE_PROCESS_PROFILE,
    same_unit_source_anchor_version: 'storylines-process-same-unit-source-anchor/99.0.0' }),
  /PROCESS_SAME_UNIT_SOURCE_ANCHOR_VERSION_UNSUPPORTED/);
  assert.equal(getProcessProfileDefinition(PHASE2_PROCESS_PROFILE), PHASE2_PROCESS_PROFILE);
});

test('provider binds a separate full 2.1 contract and refuses mismatch before transport', async () => {
  let call;
  const provider = createCodexCliModelProvider({ transport: async input => {
    call = input;
    return { exitCode: 0, stdout: jsonl(emptyOutput()), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(emptyOutput()) }) });
  const request = { purpose: 'source-unit-extraction', prompt_template: { text: 'Read source.' },
    extraction_profile: DISCLOSURE_PROCESS_PROFILE, source_unit: { text: 'Source.' } };
  const response = await provider.complete(request);
  assert.equal(response.parameters.output_contract_version, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION);
  assert.equal(response.parameters.output_contract_digest, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST);
  assert.notEqual(DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST, PHASE2_PROCESS_OUTPUT_CONTRACT_DIGEST);
  assert.match(call.stdin, /source_binding_characterisation/);
  assert.match(call.stdin, /ADVICE_REPORTED_ONLY/);
  const changed = structuredClone(request);
  changed.extraction_profile.concepts['adviser.advice'].semantics += ' changed';
  let calls = 0;
  const refusing = createCodexCliModelProvider({ transport: async () => { calls += 1; } });
  await assert.rejects(refusing.complete(changed), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.equal(calls, 0);
});

test('mechanical validity does not turn generic advice or an omitted qualifier into source proof', () => {
  const generic = Object.fromEntries(Object.keys(DISCLOSURE_PROCESS_PROFILE.concepts['adviser.advice'].value_schema)
    .map(field => [field, field.endsWith('references') || field === 'conditions' ? [] : null]));
  Object.assign(generic, { advice_date: '2025-01-01', adviser: 'Adviser', recipient: 'Board',
    subject: 'proposal', disclosed_substance: 'provided advice and analyses on the proposals',
    substance_disclosure: 'SUBSTANCE_STATED' });
  assert.deepEqual(validateDisclosureProcessValue('adviser.advice', generic), generic);
  assert.match(DISCLOSURE_PROCESS_PROFILE.concepts['adviser.advice'].semantics,
    /not the fact that advice was given or its topic/);
  const bid = { bidder: 'Party A', target: 'Target', proposal_date: '2025-01-01',
    consideration: '$10 per share', proposal_label: null, source_binding_characterisation: null };
  assert.deepEqual(validateDisclosureProcessValue('bid.proposal', bid), bid);
  assert.match(DISCLOSURE_PROCESS_PROFILE.concepts['bid.proposal'].semantics,
    /including its scope and exceptions/);
});

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

function profileBinding() {
  return { profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
    version: DISCLOSURE_PROCESS_PROFILE.version,
    process_contract_version: DISCLOSURE_PROCESS_PROFILE.process_contract_version,
    occurrence_identity_version: DISCLOSURE_PROCESS_PROFILE.occurrence_identity_version,
    concepts_digest: crypto.createHash('sha256')
      .update(JSON.stringify(stable(DISCLOSURE_PROCESS_PROFILE.concepts))).digest('hex') };
}

function evidence(unit) {
  const body = { document_id: unit.document_id, source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte, end_byte: unit.end_byte, quotation: unit.text,
    quotation_sha256: sha256(unit.text), verification_state: 'EXACT_UNIQUE_MATCH' };
  return { evidence_span_id: contentId('evidence-span', body), ...body };
}

test('source audit marks generic advice unsupported and proposes an omitted express qualifier', () => {
  const unit = { source_unit_id: 'source-unit:test', document_id: 'document:test', sequence_index: 0,
    start_byte: 0, text: 'The proposal was non-binding except that confidentiality was binding. Adviser provided advice and analyses on the proposals.' };
  unit.end_byte = Buffer.byteLength(unit.text);
  unit.text_sha256 = sha256(unit.text);
  const citation = { source_unit_id: unit.source_unit_id, quotation: unit.text };
  const generic = Object.fromEntries(Object.keys(DISCLOSURE_PROCESS_PROFILE.concepts['adviser.advice'].value_schema)
    .map(field => [field, field.endsWith('references') || field === 'conditions' ? [] : null]));
  Object.assign(generic, { advice_date: '2025-01-01', adviser: 'Adviser', recipient: 'Board',
    subject: 'proposals', disclosed_substance: 'provided advice and analyses on the proposals',
    substance_disclosure: 'SUBSTANCE_STATED' });
  const bid = { bidder: 'Party A', target: 'Target', proposal_date: '2025-01-01',
    consideration: '$10 per share', proposal_label: null, source_binding_characterisation: null };
  const candidates = [{ candidate_id: 'candidate:advice', concept_id: 'adviser.advice', value: generic },
    { candidate_id: 'candidate:bid', concept_id: 'bid.proposal', value: bid }]
    .map(row => ({ ...row, source_unit_id: unit.source_unit_id, evidence: evidence(unit) }));
  const batch = { audit_batch_id: 'audit-batch:test',
    contract_version: audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
    target_process_profile_binding: profileBinding(), source_units: [unit], candidates,
    target_candidate_ids: candidates.map(row => row.candidate_id) };
  const support = (value, unsupported = null) => audit.candidateSourceAuditValuePointers(value)
    .map(jsonPointer => ({ json_pointer: jsonPointer,
      origin: jsonPointer === unsupported ? 'UNSUPPORTED' : 'CANDIDATE_QUOTATION',
      citations: jsonPointer === unsupported ? [] : [citation] }));
  const revisedBid = { ...bid,
    source_binding_characterisation: 'non-binding except that confidentiality was binding' };
  const checked = audit.validateCandidateSourceAuditOutput({ batch, output: {
    audit_batch_id: batch.audit_batch_id,
    target_process_profile_binding: batch.target_process_profile_binding,
    findings: candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
      field_support: support(candidate.value, candidate.concept_id === 'adviser.advice'
        ? '/disclosed_substance' : null), source_findings: [] })),
    audit_proposals: [{ proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: 'candidate:bid', proposed_value: revisedBid,
      field_support: support(revisedBid), consideration_components: [] }]
  } });
  assert.equal(checked.findings.find(row => row.candidate_id === 'candidate:advice').evidence_state,
    'PARTIAL');
  assert.deepEqual(checked.audit_proposals[0].proposed_value, revisedBid);
  assert.equal(checked.audit_proposals[0].validation_errors.length, 0);
});

test('source-audit prompt binds the 2.1 schema and its semantic distinction', async () => {
  let prompt;
  const binding = profileBinding();
  const output = { audit_batch_id: 'audit-batch:test', target_process_profile_binding: binding,
    findings: [], audit_proposals: [] };
  const provider = createCodexCliModelProvider({ transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl(output), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  await provider.complete({ purpose: 'candidate-source-audit',
    contract_version: audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
    source_audit_profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    audit_batch_id: 'audit-batch:test', target_process_profile_binding: binding,
    target_candidate_ids: [], candidates: [], reference_candidate_ids: [],
    reference_candidates: [], source_units: [] });
  assert.match(prompt, /source_binding_characterisation/);
  assert.match(prompt, /fact that advice was given or its topic/);
  assert.match(prompt, new RegExp(DISCLOSURE_PROCESS_PROFILE.process_contract_version.replaceAll('.', '\\.')));
});

test('local runner keeps the 2.0 run immutable and reopens a separate 2.1 occurrence without calls', async t => {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-disclosure-runner-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const emptyProvider = label => createModelProvider({ provider: 'offline-test', model: label,
    complete: async () => emptyOutput() });
  const originalProvider = emptyProvider('process-2.0');
  const original = await runLocalStorylineAnalysis({ directory, extractionProfile: PHASE2_PROCESS_PROFILE,
    provider: originalProvider });
  assert.equal(original.status, 'ready');
  const analysisDirectory = path.join(directory, 'analysis');
  const auditPath = path.join(directory, 'analysis/candidate-source-audit.json');
  const beforeAnalysis = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true })
    .exportLegacyState();
  const beforeAudit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
  const bid = { bidder: 'Party A', target: 'Target', proposal_date: '2025-01-01',
    consideration: '$10 per share', proposal_label: null,
    source_binding_characterisation: 'non-binding except for confidentiality' };
  const disclosureProvider = createModelProvider({ provider: 'offline-test', model: 'process-2.1', parameters: {
    output_contract_version: PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => {
      if (request.purpose === 'candidate-source-audit') {
        return { audit_batch_id: request.audit_batch_id,
          target_process_profile_binding: request.target_process_profile_binding,
          findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
            field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
              json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION',
              citations: [{ source_unit_id: candidate.source_unit_id,
                quotation: candidate.evidence.quotation }] })), source_findings: [] })),
          audit_proposals: [] };
      }
      if (request.sequence_index !== 0) return emptyOutput();
      return { candidates: [{ concept_id: 'bid.proposal', value: bid,
        quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(bid).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
      unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] } };
    } });
  const disclosureExecutionProfile = { ...DISCLOSURE_PROCESS_PROFILE,
    same_unit_source_anchor_version: SAME_UNIT_SOURCE_ANCHOR_VERSION };
  const disclosure = await runLocalStorylineAnalysis({ directory,
    extractionProfile: disclosureExecutionProfile, provider: disclosureProvider });
  assert.equal(disclosure.status, 'ready', JSON.stringify(disclosure));
  assert.notEqual(disclosure.analysis_run_id, original.analysis_run_id);
  assert.notEqual(disclosure.analysis_snapshot_id, original.analysis_snapshot_id);
  assert.notEqual(disclosure.source_audit.audit_run_id, original.source_audit.audit_run_id);
  const disclosureSnapshot = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true })
    .getSnapshot(disclosure.analysis_snapshot_id);
  assert.equal(disclosureSnapshot.occurrences.length, 1);
  assert.equal(disclosureSnapshot.occurrences[0].concept_id, 'bid.proposal');
  assert.deepEqual(disclosureSnapshot.revisions.find(revision =>
    revision.occurrence_id === disclosureSnapshot.occurrences[0].occurrence_id).proposed_value, bid);
  const afterAnalysis = createFilePhase1AStore({ directory: analysisDirectory, readOnly: true })
    .exportLegacyState();
  const afterAudit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
  for (const collection of ['runs', 'snapshots', 'model_runs']) {
    for (const [id, value] of Object.entries(beforeAnalysis[collection])) {
      assert.deepEqual(afterAnalysis[collection][id], value);
    }
  }
  for (const [collection, records] of Object.entries(beforeAudit)) {
    if (!records || typeof records !== 'object' || Array.isArray(records)) continue;
    for (const [id, value] of Object.entries(records)) assert.deepEqual(afterAudit[collection][id], value);
  }
  let calls = 0;
  const reopened = await runLocalStorylineAnalysis({ directory,
    extractionProfile: disclosureExecutionProfile,
    provider: { async complete() { calls += 1; throw new Error('MODEL_MUST_NOT_RUN'); } } });
  assert.equal(reopened.analysis_run_id, disclosure.analysis_run_id);
  assert.equal(reopened.source_audit.audit_run_id, disclosure.source_audit.audit_run_id);
  assert.equal(calls, 0);
});
