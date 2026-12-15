const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { CLARIFIED_PROCESS_PROFILE, validateClarifiedProcessValue,
  isClarifiedProcessValueComplete } = require('../lib/storylines/phase2-clarified-profile');
const { createCodexCliModelProvider, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION,
  DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/codex-cli-model-provider');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createOccurrenceId } = require('../lib/storylines/phase1a-analysis');
const { processOccurrenceDiscriminatorForProfile } = require('../lib/storylines/process-profile-runtime');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');

function blank(conceptId) {
  return Object.fromEntries(Object.entries(CLARIFIED_PROCESS_PROFILE.concepts[conceptId].value_schema)
    .map(([field, definition]) => [field, definition.type.endsWith('_array') ? [] : null]));
}

function fileInventory(directory) {
  const rows = [];
  const visit = relative => {
    const absolute = path.join(directory, relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error('FIXTURE_INVENTORY_SYMLINK_REFUSED');
    rows.push({ relative, type: stat.isDirectory() ? 'directory' : 'file',
      sha256: stat.isFile() ? crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex') : null });
    if (stat.isDirectory()) fs.readdirSync(absolute).sort().forEach(name => visit(path.join(relative, name)));
  };
  fs.readdirSync(directory).sort().forEach(name => visit(name));
  return rows;
}

function clarifiedBinding() {
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  };
  return { profile_id: CLARIFIED_PROCESS_PROFILE.profile_id,
    version: CLARIFIED_PROCESS_PROFILE.version,
    process_contract_version: CLARIFIED_PROCESS_PROFILE.process_contract_version,
    occurrence_identity_version: CLARIFIED_PROCESS_PROFILE.occurrence_identity_version,
    concepts_digest: crypto.createHash('sha256')
      .update(JSON.stringify(canonical(CLARIFIED_PROCESS_PROFILE.concepts))).digest('hex') };
}

test('2.2 distinguishes recurring advice and exact joint attribution without changing 2.1', () => {
  assert.equal(CLARIFIED_PROCESS_PROFILE.version, '2.2.0');
  assert.equal(DISCLOSURE_PROCESS_PROFILE.version, '2.1.0');
  assert.equal(Object.hasOwn(DISCLOSURE_PROCESS_PROFILE.concepts['adviser.advice'].value_schema,
    'occurrence_scope'), false);

  const recurring = { ...blank('adviser.advice'), relative_time: 'thereafter',
    adviser: 'Goldman Sachs', recipient: 'Metsera', subject: 'various proposals',
    substance_disclosure: 'ADVICE_REPORTED_ONLY', occurrence_scope: 'RECURRING_ACTIVITY',
    attribution_mode: 'ADVISER_ONLY' };
  assert.deepEqual(validateClarifiedProcessValue('adviser.advice', recurring), recurring);
  assert.equal(isClarifiedProcessValueComplete('adviser.advice', recurring), false);

  const joint = { ...recurring, advice_date: '2025-09-14', relative_time: null,
    occurrence_scope: 'INDIVIDUAL_EVENT', attribution_mode: 'JOINT_ATTRIBUTION',
    joint_attributors: ['Metsera management', 'the Board'],
    disclosed_substance: 'The Pfizer proposal was preferable',
    substance_disclosure: 'SUBSTANCE_STATED' };
  assert.deepEqual(validateClarifiedProcessValue('adviser.advice', joint), joint);
  assert.equal(isClarifiedProcessValueComplete('adviser.advice', joint), true);

  assert.throws(() => validateClarifiedProcessValue('adviser.advice', {
    ...joint, attribution_mode: 'ADVISER_ONLY'
  }), /CLARIFIED_PROCESS_VALUE_INVALID/);

  const labelledCases = [
    { source: 'Thereafter, Goldman Sachs regularly briefed management on the sale process.',
      value: { ...recurring, recipient: 'Metsera management', subject: 'sale process' }, valid: true },
    { source: 'Thereafter, Goldman Sachs regularly briefed management on the sale process.',
      value: { ...recurring, advice_date: '2025-09-14' }, valid: false },
    { source: 'Management and Goldman Sachs advised the Board that the proposal was preferable.',
      value: { ...joint, joint_attributors: ['Metsera management'] }, valid: true },
    { source: 'Management and Goldman Sachs advised the Board that the proposal was preferable.',
      value: { ...joint, adviser: 'management', joint_attributors: ['Goldman Sachs'] },
      valid: false },
    { source: 'Management and Example Asset Management advised the Board.',
      value: { ...joint, adviser: 'Example Asset Management',
        joint_attributors: ['Metsera management'] }, valid: true },
    { source: 'The Board briefed the Board on the proposal.',
      value: { ...joint, adviser: 'the Board', recipient: 'the Board',
        joint_attributors: ['Goldman Sachs'] }, valid: false }
  ];
  for (const row of labelledCases) {
    const run = () => validateClarifiedProcessValue('adviser.advice', row.value);
    if (row.valid) assert.doesNotThrow(run, row.source);
    else assert.throws(run, /CLARIFIED_PROCESS_VALUE_INVALID/, row.source);
  }
});

test('2.2 separates component contingency from literal payment time and keeps qualifiers', () => {
  const calculation = { ...blank('process.consideration_calculation'),
    calculation_kind: 'CONSIDERATION', subject: 'September 14 proposal',
    inputs: [
      { label: '$45 cash', input_role: 'CONSIDERATION_COMPONENT', amount: '45.00',
        currency: 'USD', amount_basis: 'PER_SHARE', contingency_state: 'FIXED',
        payment_time_text: null, disclosed_qualifiers: [] },
      { label: 'CVR up to $20', input_role: 'CONSIDERATION_COMPONENT', amount: '20.00',
        currency: 'USD', amount_basis: 'PER_SHARE', contingency_state: 'CONTINGENT',
        payment_time_text: null, disclosed_qualifiers: [
          '$5 upon first phase 3 dosing by December 31, 2027',
          '$7 upon monthly GLP-1 approval by June 30, 2029',
          '$8 upon monthly GLP-1/Amylin approval by September 30, 2030'
        ] }
    ], formula: '$45 plus up to $20', result_amount: '65.00', result_unit: 'MONEY',
    result_currency: 'USD', result_basis: 'PER_SHARE', result_origin: 'SOURCE_REPORTED' };
  assert.deepEqual(validateClarifiedProcessValue('process.consideration_calculation', calculation),
    calculation);
  assert.equal(isClarifiedProcessValueComplete('process.consideration_calculation', calculation), true);

  const unknown = structuredClone(calculation);
  unknown.inputs[0].contingency_state = null;
  assert.deepEqual(validateClarifiedProcessValue('process.consideration_calculation', unknown), unknown);
  assert.equal(isClarifiedProcessValueComplete('process.consideration_calculation', unknown), false);

  const atClosing = structuredClone(calculation);
  atClosing.inputs[0].payment_time_text = 'payable at closing';
  assert.deepEqual(validateClarifiedProcessValue('process.consideration_calculation', atClosing), atClosing);
  assert.throws(() => validateClarifiedProcessValue('process.consideration_calculation', {
    ...calculation, inputs: [{ ...calculation.inputs[0], payment_timing: 'UPFRONT' }]
  }), /CLARIFIED_PROCESS_VALUE_INVALID/);
});

test('2.2 keeps an exclusivity duration separate from an exact scheduled end', () => {
  const request = { ...blank('exclusivity.request'), request_date: '2025-09-08',
    requester: 'Party 1', counterparty: 'Metsera', scheduled_duration: 'seven days' };
  assert.equal(request.scheduled_end_at, null);
  assert.deepEqual(validateClarifiedProcessValue('exclusivity.request', request), request);

  const entered = { ...blank('exclusivity.entered'), entered_date: '2025-09-09',
    parties: ['Metsera', 'Party 1'], scheduled_duration: 'seven days',
    scheduled_end_at: 'September 16, 2025 at 9:00 a.m. Eastern' };
  assert.deepEqual(validateClarifiedProcessValue('exclusivity.entered', entered), entered);

  const schemas = CLARIFIED_PROCESS_PROFILE.concepts;
  assert.ok(schemas['exclusivity.conditional_authorisation'].value_schema.scheduled_duration);
  assert.ok(schemas['exclusivity.proposed_term_change'].value_schema.proposed_scheduled_duration);
  assert.ok(schemas['exclusivity.extension'].value_schema.prior_scheduled_duration);
  assert.ok(schemas['exclusivity.extension'].value_schema.scheduled_duration);
  assert.ok(schemas['exclusivity.termination'].value_schema.prior_scheduled_duration);
  assert.equal(Object.hasOwn(DISCLOSURE_PROCESS_PROFILE.concepts['exclusivity.request'].value_schema,
    'scheduled_duration'), false);
});

test('provider selects 2.2 explicitly while retaining the pinned 2.1 output protocol', async () => {
  let call;
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const provider = createCodexCliModelProvider({ transport: async input => {
    call = input;
    return { exitCode: 0, stdout: [
      { type: 'thread.started', thread_id: 'thread-2.2' }, { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }
    ].map(JSON.stringify).join('\n'), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  const response = await provider.complete({ purpose: 'source-unit-extraction',
    extraction_profile: CLARIFIED_PROCESS_PROFILE,
    prompt_template: { text: 'Read source.' }, source_unit: { text: 'Source.' } });
  assert.equal(response.parameters.output_contract_version, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION);
  assert.equal(response.parameters.output_contract_digest, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST);
  assert.match(call.stdin, /RECURRING_ACTIVITY/);
  assert.match(call.stdin, /contingency_state/);
  assert.match(call.stdin, /scheduled_duration/);
  assert.match(call.stdin, /one source-disclosed recurring advisory activity/);
  assert.match(call.stdin, /Do not invent an advice_date for recurring activity/);
  assert.match(call.stdin, /Board or management as the professional adviser/);
  assert.match(call.stdin, /Professional briefings may be ADVICE_REPORTED_ONLY/);

  let calls = 0;
  const altered = structuredClone(CLARIFIED_PROCESS_PROFILE);
  altered.concepts['adviser.advice'].semantics += ' changed';
  const refusing = createCodexCliModelProvider({ transport: async () => { calls += 1; } });
  await assert.rejects(refusing.complete({ purpose: 'source-unit-extraction',
    extraction_profile: altered, source_unit: { text: 'Source.' } }), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.equal(calls, 0);
});

test('2.2 source audit requires concept-fit 2.1 and refuses the older direct audit before transport', async () => {
  const binding = clarifiedBinding();
  assert.throws(() => audit.assertCandidateSourceAuditSnapshotProfile({
    extraction_profile: CLARIFIED_PROCESS_PROFILE
  }, audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE),
  /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  assert.throws(() => audit.validateCandidateSourceAuditOutput({ batch: {
    audit_batch_id: 'audit-batch:clarified-old',
    contract_version: audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
    target_process_profile_binding: binding, target_candidate_ids: [], candidates: [],
    reference_candidate_ids: [], reference_candidates: [], source_units: []
  }, output: { audit_batch_id: 'audit-batch:clarified-old',
    target_process_profile_binding: binding, findings: [], audit_proposals: [] } }),
  /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  let calls = 0;
  const provider = createCodexCliModelProvider({ transport: async () => { calls += 1; } });
  await assert.rejects(provider.complete({ purpose: 'candidate-source-audit',
    contract_version: audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
    source_audit_profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    audit_batch_id: 'audit-batch:clarified-old', target_process_profile_binding: binding,
    target_candidate_ids: [], candidates: [], reference_candidate_ids: [],
    reference_candidates: [], source_units: [] }),
  /CODEX_CLI_SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
  assert.equal(calls, 0);
});

test('2.2 concept-fit provider requires matching extraction metadata on targets and references', async () => {
  const binding = clarifiedBinding();
  const target = { candidate_id: 'candidate:clarified-target', concept_id: 'meeting.occurrence',
    extraction_profile_id: CLARIFIED_PROCESS_PROFILE.profile_id,
    extraction_profile_version: CLARIFIED_PROCESS_PROFILE.version,
    value: { meeting_date: '2025-09-14', meeting_label: 'Board meeting' } };
  const reference = { candidate_id: 'candidate:clarified-reference', concept_id: 'bid.proposal',
    extraction_profile_id: CLARIFIED_PROCESS_PROFILE.profile_id,
    extraction_profile_version: CLARIFIED_PROCESS_PROFILE.version,
    value: { bidder: 'Party A', target: 'Target', proposal_date: '2025-09-14',
      consideration: '$10 per share', proposal_label: null,
      source_binding_characterisation: null } };
  const output = { audit_batch_id: 'audit-batch:clarified-direct',
    target_process_profile_binding: binding, findings: [], audit_proposals: [] };
  let calls = 0;
  const provider = createCodexCliModelProvider({ transport: async () => {
    calls += 1;
    return { exitCode: 0, stdout: [
      { type: 'thread.started', thread_id: 'thread-clarified-direct' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }
    ].map(JSON.stringify).join('\n'), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  const request = { purpose: 'candidate-source-audit',
    contract_version: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION,
    source_audit_profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    audit_batch_id: output.audit_batch_id, target_process_profile_binding: binding,
    target_candidate_ids: [target.candidate_id], candidates: [target],
    reference_candidate_ids: [reference.candidate_id], reference_candidates: [reference],
    source_units: [] };
  const response = await provider.complete(request);
  assert.equal(response.parameters.output_contract_version,
    PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION);
  assert.equal(calls, 1);
  await assert.rejects(provider.complete({ ...request,
    candidates: [{ ...target, extraction_profile_version: DISCLOSURE_PROCESS_PROFILE.version }] }),
  /CODEX_CLI_SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
  assert.equal(calls, 1);
  const missingReferenceVersion = { ...reference };
  delete missingReferenceVersion.extraction_profile_version;
  await assert.rejects(provider.complete({ ...request, reference_candidates: [missingReferenceVersion] }),
    /CODEX_CLI_SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
  assert.equal(calls, 1);
});

test('full extraction accepts a non-empty 2.2 result and cold resume makes no call', async t => {
  const html = `<!doctype html><html><body>
<p><b><a href="#background">Background of the Merger</a></b></p>
<p style="margin-top:18pt"><b><a name="background"></a>Background of the Merger</b></p>
<p>On September 14, 2025, Goldman Sachs advised the Board that the proposal was preferable.</p>
<p style="margin-top:18pt"><b><i>Recommendation of the Board</i></b></p>
</body></html>`;
  const fixture = await createBackgroundSourceFixture({ html });
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-clarified-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const value = { ...blank('adviser.advice'), advice_date: '2025-09-14',
    adviser: 'Goldman Sachs', recipient: 'the Board', subject: 'the proposal',
    disclosed_substance: 'the proposal was preferable', substance_disclosure: 'SUBSTANCE_STATED',
    occurrence_scope: 'INDIVIDUAL_EVENT', attribution_mode: 'ADVISER_ONLY' };
  const provider = createModelProvider({ provider: 'offline-test', model: 'process-2.2', parameters: {
    output_contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    if (request.purpose === 'candidate-source-audit') {
      return { audit_batch_id: request.audit_batch_id,
        target_process_profile_binding: request.target_process_profile_binding,
        findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
          field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(json_pointer => ({
            json_pointer, origin: 'CANDIDATE_QUOTATION', citations: [{
              source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
          source_findings: [], concept_fit: { state: 'SUPPORTED',
            reason: 'The passage states one advice event.', citations: [{
              source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] }
        })), audit_proposals: [] };
    }
    if (request.sequence_index !== 0) return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    return { candidates: [{ concept_id: 'adviser.advice', value,
      quotation: request.source_unit.text,
      field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
        { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: ['adviser.advice'] } };
  } });
  const completed = await runLocalStorylineAnalysis({ directory,
    extractionProfile: CLARIFIED_PROCESS_PROFILE,
    sourceAuditProfile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, provider });
  assert.equal(completed.status, 'ready', JSON.stringify(completed));
  assert.equal(completed.source_audit.status, 'ready');
  const analysisPath = path.join(directory, 'analysis/phase1a-analysis.json');
  const auditPath = path.join(directory, 'analysis/candidate-source-audit.json');
  const beforeAnalysis = fs.readFileSync(analysisPath);
  const beforeAudit = fs.readFileSync(auditPath);
  const beforeFiles = fileInventory(directory);
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(completed.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length, 1);
  assert.deepEqual(snapshot.candidates[0].value, value);
  assert.equal(snapshot.occurrences.length, 1);

  let calls = 0;
  const reopened = await runLocalStorylineAnalysis({ directory,
    extractionProfile: CLARIFIED_PROCESS_PROFILE,
    sourceAuditProfile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    provider: { async complete() { calls += 1; throw new Error('MODEL_MUST_NOT_RUN'); } } });
  assert.equal(reopened.analysis_run_id, completed.analysis_run_id);
  assert.equal(reopened.analysis_snapshot_id, completed.analysis_snapshot_id);
  assert.equal(reopened.source_audit.audit_run_id, completed.source_audit.audit_run_id);
  assert.equal(calls, 0);
  assert.deepEqual(fs.readFileSync(analysisPath), beforeAnalysis);
  assert.deepEqual(fs.readFileSync(auditPath), beforeAudit);
  assert.deepEqual(fileInventory(directory), beforeFiles);
});

test('empty 2.2 extraction cold-reopens exactly and refuses a changed audit selection', async t => {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-clarified-empty-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const empty = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const provider = createModelProvider({ provider: 'offline-test', model: 'process-2.2-empty',
    parameters: { output_contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async () => empty });
  const completed = await runLocalStorylineAnalysis({ directory,
    extractionProfile: CLARIFIED_PROCESS_PROFILE,
    sourceAuditProfile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, provider });
  assert.equal(completed.status, 'ready');
  assert.equal(completed.source_audit.total_batches, 0);
  const analysisPath = path.join(directory, 'analysis/phase1a-analysis.json');
  const auditPath = path.join(directory, 'analysis/candidate-source-audit.json');
  const beforeAnalysis = fs.readFileSync(analysisPath);
  const beforeAudit = fs.readFileSync(auditPath);
  const beforeFiles = fileInventory(directory);
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  assert.deepEqual(store.getSnapshot(completed.analysis_snapshot_id).extraction_profile,
    CLARIFIED_PROCESS_PROFILE);
  let calls = 0;
  const refusing = { async complete() { calls += 1; throw new Error('MODEL_MUST_NOT_RUN'); } };
  const reopened = await runLocalStorylineAnalysis({ directory,
    extractionProfile: CLARIFIED_PROCESS_PROFILE,
    sourceAuditProfile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, provider: refusing });
  assert.equal(reopened.analysis_snapshot_id, completed.analysis_snapshot_id);
  assert.equal(reopened.source_audit.audit_run_id, completed.source_audit.audit_run_id);
  assert.equal(calls, 0);
  assert.deepEqual(fs.readFileSync(analysisPath), beforeAnalysis);
  assert.deepEqual(fs.readFileSync(auditPath), beforeAudit);
  assert.deepEqual(fileInventory(directory), beforeFiles);
  await assert.rejects(runLocalStorylineAnalysis({ directory,
    extractionProfile: CLARIFIED_PROCESS_PROFILE,
    sourceAuditProfile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, provider: refusing }),
  /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  assert.equal(calls, 0);
  assert.deepEqual(fs.readFileSync(analysisPath), beforeAnalysis);
  assert.deepEqual(fs.readFileSync(auditPath), beforeAudit);
  assert.deepEqual(fileInventory(directory), beforeFiles);
});

test('2.0 and 2.1 extraction requests keep their rendered prompt bytes and identities', async () => {
  const expected = {
    '2.0.0': { bytes: 30904,
      sha256: '288615e06729ad01fb33c45840090060a68d7857e3042a2796fd3e00ebe71b46',
      request_digest: 'model-request:c5cf1b239a747dede7be0df3fcc9f5f5594473e7dcc2f8324cf06e825b4b6b79' },
    '2.1.0': { bytes: 32474,
      sha256: '65e7e9c8884d8a7683d421e97052f544b2cc3d20371fc54094d49fc4c54fcdaa',
      request_digest: 'model-request:300ebab7186745a1ccfaa6ae2fece2b5847fb9e9eca98be46e7220c6cd17ee51' }
  };
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const stdout = [{ type: 'thread.started', thread_id: 'thread-pin' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    .map(JSON.stringify).join('\n');
  for (const profile of [PHASE2_PROCESS_PROFILE, DISCLOSURE_PROCESS_PROFILE]) {
    let call;
    const provider = createCodexCliModelProvider({ transport: async input => {
      call = input;
      return { exitCode: 0, stdout, stderr: '' };
    }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
    const request = { purpose: 'source-unit-extraction', prompt_template: { text: 'Read source.' },
      extraction_profile: profile, source_unit: { text: 'Source.' } };
    await provider.complete(request);
    assert.deepEqual({ bytes: Buffer.byteLength(call.stdin),
      sha256: crypto.createHash('sha256').update(call.stdin).digest('hex'),
      request_digest: modelRequestDigest(request) }, expected[profile.version]);
  }
});

test('2.0 and 2.1 adviser occurrence identities remain pinned', () => {
  const candidate = { concept_id: 'adviser.advice', document_id: 'document:test',
    source_unit_id: 'source-unit:test', evidence: { verification_state: 'EXACT_UNIQUE_MATCH',
      evidence_span_id: 'evidence-span:advice' }, value: { advice_date: null,
      relative_time: 'thereafter', adviser: 'Goldman Sachs', recipient: 'Metsera Board',
      subject: 'various proposals', disclosed_substance: 'reviewed the proposals',
      meeting_reference: null } };
  const expected = 'occurrence:cf480c987372d1e5b175d96a8abcc7813028cdc34c330ad85904325e4b97740f';
  assert.equal(createOccurrenceId(candidate, '4.0.0', PHASE2_PROCESS_PROFILE), expected);
  assert.equal(createOccurrenceId({ ...candidate, value: { ...candidate.value,
    substance_disclosure: 'SUBSTANCE_STATED' } }, '4.0.0', DISCLOSURE_PROCESS_PROFILE), expected);
  const expectedDiscriminator = { advice_date: null, relative_time: 'thereafter',
    adviser: 'Goldman Sachs', recipient: 'Metsera Board', subject: 'various proposals',
    meeting_reference: null };
  assert.deepEqual(processOccurrenceDiscriminatorForProfile(PHASE2_PROCESS_PROFILE, candidate),
    expectedDiscriminator);
  assert.deepEqual(processOccurrenceDiscriminatorForProfile(DISCLOSURE_PROCESS_PROFILE,
    { ...candidate, value: { ...candidate.value, substance_disclosure: 'SUBSTANCE_STATED' } }),
  expectedDiscriminator);
});
