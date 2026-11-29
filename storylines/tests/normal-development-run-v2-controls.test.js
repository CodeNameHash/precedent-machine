'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { createHash } = require('node:crypto');
const { assertControls, openBatch, reserveRequest, prepare, verify } = require('../scripts/experiments/run-normal-development-run-v2.cjs');
const sha = value => createHash('sha256').update(value).digest('hex');
function temporary(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'normal-development-controls-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
const controls = { schema: 'normal-development-run/2', maximum_calls_per_batch: 4, retries: 0, prompt: '1.5.0',
  processing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' },
  response_parser: 'storylines-codex-cli-jsonl/1.2.0', profile_version: '2.13.0',
  context_selector: 'ordered-section-context/3.2.0', imported_responses: 0,
  settings: { model: 'gpt-6-astra', reasoningEffort: 'medium', maxInputBytes: 262144 },
  start_sequence_index: 0, synthetic_prefix: false, reconciliation: true, source_audit: true };
test('2.13 offline size and source-only capture keep exact new role binding and label empty prefix limits', async t => {
  const directory = temporary(t);
  const helper = require('./helpers/background-section-structure-fixture');
  const source = await helper.createBackgroundSourceFixture({ html: helper.defaultHtml().replace(
    '<p>The board met and discussed several paths.</p>',
    '<p>Jane was the chief executive officer of Buyer.</p><p>The offer represented (a 22% premium to closing price and a 20.5% premium to VWAP) and included a dividend.</p>') });
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const bundleApi = require('../lib/storylines/local-source-bundle');
  const bundle = bundleApi.createLocalSourceBundle({ transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0], sourceUnits: section.source_units, orderedSection: section.ordered_section });
  bundleApi.saveLocalSourceBundle({ directory, bundle });
  const before = sha(fs.readFileSync(path.join(directory, 'local-source-bundle.json')));
  const api = require('../scripts/experiments/preflight-recent-meeting-development.cjs');
  const measured = await api.measure({ sourceDirectory: directory });
  assert.equal(measured.first_refusal, null);
  assert.equal(measured.status, 'LOWER_BOUND_MEASURED');
  assert.equal(measured.planned_requests, section.source_units.length);
  assert.equal(measured.mode, 'SYNTHETIC_EMPTY_PREFIX_LOWER_BOUND');
  assert(measured.maximum_request_json_bytes <= 131072);
  assert(measured.maximum_encoded_request_bytes <= 262144);
  const index = section.source_units.findIndex(unit => unit.text.startsWith('The offer represented'));
  const captured = await api.measure({ sourceDirectory: directory, sourceSequenceIndex: index });
  assert.equal(captured.first_refusal, null);
  assert.equal(captured.status, 'REQUEST_CAPTURED');
  assert.equal(captured.mode, 'SOURCE_ONLY_SYNTHETIC_EMPTY_PREFIX_DIAGNOSTIC');
  assert.equal(captured.request.source_unit.source_unit_id, section.source_units[index].source_unit_id);
  assert.deepEqual(captured.request.section_context.candidates, []);
  assert.equal(captured.synthetic_empty_prefix_units, index);
  assert.equal(captured.simulated_empty_responses, index);
  assert.equal(captured.native_model_calls, 0); assert.equal(captured.frozen_execution_authority, false);
  assert.equal(captured.request.extraction_profile.version, '2.13.0');
  assert.equal(captured.request.prompt_template.version, '1.5.0');
  assert.deepEqual(captured.role_selection, measured.role_selection);
  assert(captured.request.section_context.prior_source_evidence.sources.some(row => row.evidence.quotation.includes('chief executive officer')));
  assert.equal(sha(fs.readFileSync(path.join(directory, 'local-source-bundle.json'))), before);
  assert(!fs.existsSync(path.join(directory, 'analysis')));
  const successSummary = await api.preflight({ sourceDirectory: directory, sourceSequenceIndex: index,
    destination: path.join(directory, 'capture-receipt.json') });
  assert.equal(successSummary.status, 'REQUEST_CAPTURED');
  assert.equal(successSummary.first_refusal, null);
  assert.equal(successSummary.frozen_execution_authority, false);
  fs.writeFileSync(path.join(directory, bundleApi.COMBINED_BUNDLE_FILENAME), '{}');
  const refused = await api.measure({ sourceDirectory: directory });
  assert.equal(refused.status, 'REFUSED');
  assert.deepEqual(refused.first_refusal, { stage: 'AUTOMATIC_SELECTION', reason: 'ORDINARY_ROLE_SOURCE_COMBINED_UNSUPPORTED' });
  assert.equal(refused.extraction_profile_version, '2.13.0');
  assert.equal(refused.extraction_prompt_version, '1.5.0');
  assert.equal(refused.role_selection, null);
  assert.equal(refused.native_model_calls, 0);
  assert.equal(refused.imported_responses, 0);
  assert.equal(refused.frozen_execution_authority, false);
  assert.match(refused.limitation, /synthetic empty responses/);
  const refusedSummary = await api.preflight({ sourceDirectory: directory,
    destination: path.join(directory, 'refused-receipt.json') });
  assert.equal(refusedSummary.status, 'REFUSED');
  assert.deepEqual(refusedSummary.first_refusal, refused.first_refusal);
  assert.equal(refusedSummary.planned_requests, 0);
  assert.equal(JSON.parse(fs.readFileSync(refusedSummary.destination)).status, 'REFUSED');
});
test('provider wrapper reads live counters after calls rather than copying their initial values', async () => {
  let live = 0, replayed = 0;
  const native = { get liveCallCount() { return live; }, get replayCallCount() { return replayed; },
    get callCount() { return live + replayed; } };
  const wrapped = require('../scripts/experiments/run-normal-development-run-v2.cjs').withLiveCounters(native,
    async replay => { if (replay) replayed++; else live++; return 'response'; });
  assert.equal(wrapped.liveCallCount, 0);
  await wrapped.complete(false); await wrapped.complete(false); await wrapped.complete(true);
  assert.equal(wrapped.liveCallCount, 2); assert.equal(wrapped.replayCallCount, 1); assert.equal(wrapped.callCount, 3);
});
test('normal development controls refuse synthetic windows, retries, changed tuple and unbounded calls', () => {
  assertControls(controls);
  for (const [key, value] of Object.entries({ maximum_calls_per_batch: 5, retries: 1, prompt: '1.3.0',
    response_parser: 'storylines-codex-cli-jsonl/1.1.0', profile_version: '2.12.0', context_selector: 'ordered-section-context/2.0.0', imported_responses: 1, settings: {},
    start_sequence_index: 40, synthetic_prefix: true, reconciliation: false, source_audit: false, processing: null }))
    assert.throws(() => assertControls({ ...controls, [key]: value }));
});
test('durable request reservations preserve raw requests and cap restart at four unique calls', t => {
  const dir = temporary(t), hash = 'a'.repeat(64), batch = openBatch(dir, 1, hash);
  const first = { purpose: 'source-unit-extraction', sequence_index: 0, source_unit: { text: 'Exact source.' } };
  const id = reserveRequest(batch, first);
  assert.equal(reserveRequest(batch, structuredClone(first)), id);
  for (let index = 1; index < 4; index++) reserveRequest(batch, { ...first, sequence_index: index });
  assert.throws(() => openBatch(dir, 1, hash), /INCOMPLETE_BATCH_EXPLICIT_RECOVERY_REQUIRED/);
  assert.equal(reserveRequest(batch, first), id);
  assert.throws(() => reserveRequest(batch, { ...first, sequence_index: 4 }), /LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(batch, `${id}.request.json`))), first);
  assert.throws(() => openBatch(dir, 1, 'b'.repeat(64)));
});
test('next batch requires exact reviewed previous result and refuses actual or uncertain failures', t => {
  const dir = temporary(t), hash = 'a'.repeat(64), batch = openBatch(dir, 1, hash), file = path.join(batch, 'result.json');
  const result = { frozen_sha256: hash, saved_state: {},
    batch_artifacts: require('../scripts/experiments/run-normal-development-run-v2.cjs').batchArtifacts(batch),
    result: { paused: true, failure: { message: 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL' } } };
  fs.writeFileSync(file, JSON.stringify(result));
  assert.throws(() => openBatch(dir, 1, hash), /BATCH_ALREADY_FINISHED/);
  assert.throws(() => openBatch(dir, 2, hash, 'b'.repeat(64)), /PRIOR_RESULT_REVIEW_REQUIRED/);
  for (const change of [{ paused: false }, { interrupted_call_requires_recovery: true }, { failure: { message: 'INVALID_OUTPUT' } }, { source_audit: { failure: {} } }]) {
    fs.writeFileSync(file, JSON.stringify({ ...result, result: { ...result.result, ...change } }));
    assert.throws(() => openBatch(dir, 2, hash, sha(fs.readFileSync(file))));
  }
  fs.writeFileSync(file, JSON.stringify(result));
  fs.mkdirSync(path.join(dir, 'work'));
  fs.writeFileSync(path.join(dir, 'work', 'foreign-state.json'), '{}');
  assert.throws(() => openBatch(dir, 2, hash, sha(fs.readFileSync(file))), /SAVED_RUN_STATE_CHANGED/);
  fs.unlinkSync(path.join(dir, 'work', 'foreign-state.json'));
  fs.writeFileSync(path.join(batch, 'foreign-response.json'), '{}');
  assert.throws(() => openBatch(dir, 2, hash, sha(fs.readFileSync(file))), /PRIOR_BATCH_ARTIFACT_CHANGED/);
  fs.unlinkSync(path.join(batch, 'foreign-response.json'));
  openBatch(dir, 2, hash, sha(fs.readFileSync(file)));
  assert.throws(() => openBatch(dir, 1, hash));
});
test('first batch refuses imported analysis or existing journal', t => {
  for (const name of ['work/analysis', 'journal', 'dispatches']) {
    const dir = temporary(t); fs.mkdirSync(path.join(dir, name), { recursive: true });
    assert.throws(() => openBatch(dir, 1, 'a'.repeat(64)), /CLEAN_INITIAL_STORE_REQUIRED/);
  }
});
test('preparation captures actual source zero without model calls and freezes a clean normal store', async t => {
  const dir = temporary(t), sourceDirectory = path.join(dir, 'source'), directory = path.join(dir, 'prepared');
  const source = await require('./helpers/background-section-structure-fixture').createBackgroundSourceFixture();
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const bundle = require('../lib/storylines/local-source-bundle').createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  require('../lib/storylines/local-source-bundle').saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const baselineFile = path.join(dir, 'baseline.json');
  fs.writeFileSync(baselineFile, JSON.stringify({ binary: process.execPath, settings: { model: 'gpt-6-astra', reasoningEffort: 'medium',
    timeoutMs: 900000, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 131072 } }));
  const receipt = await prepare({ sourceDirectory, directory, baselineFile });
  assert.equal(receipt.provider_calls, 0);
  assert(!fs.existsSync(path.join(directory, 'work', 'analysis')));
  assert(!fs.existsSync(path.join(directory, 'journal')));
  const request = JSON.parse(fs.readFileSync(path.join(directory, 'first-request.json')));
  assert.equal(request.sequence_index, 0); assert.equal(request.source_unit.source_unit_id, section.ordered_section.source_unit_ids[0]);
  assert.deepEqual(request.section_context.candidates, []);
  verify(directory, receipt.frozen_sha256);
  fs.appendFileSync(path.join(directory, 'profile.json'), ' ');
  assert.throws(() => verify(directory, receipt.frozen_sha256));
});
for (const mixedTransition of [false, true]) test(`normal runner carries populated history and pauses audit before the fifth call${mixedTransition ? ' across extraction and audit' : ''}`, async t => {
  const directory = temporary(t);
  const fixture = require('./helpers/background-section-structure-fixture');
  const source = await fixture.createBackgroundSourceFixture({ html: fixture.defaultHtml().replace(
    '<p>The board met and discussed several paths.</p>', Array.from({ length: 30 }, (_, i) => `<p>Party ${i} discussed the transaction.</p>`).join('')) });
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const bundle = require('../lib/storylines/local-source-bundle').createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId, packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  require('../lib/storylines/local-source-bundle').saveLocalSourceBundle({ directory, bundle });
  const profile = require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE;
  const selection = require('../lib/storylines/ordinary-role-source-selection').deriveOrdinaryRoleSourceSelection({ directory,
    extractionProfile: profile, extractionPromptVersion: '1.5.0', assessmentPartition: 'DEVELOPMENT', selectionVersion: 'ordinary-role-source-selection/2' });
  const requests = [];
  const auditFormat = require('../lib/storylines/phase1c-candidate-source-audit-format');
  const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({ provider: 'OFFLINE_TEST', model: 'NO_MODEL',
    parameters: { output_contract_version: auditFormat.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: auditFormat.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => {
      requests.push(request);
      if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
      if (request.purpose === 'candidate-source-audit') return { audit_batch_id: request.audit_batch_id,
        target_process_profile_binding: request.target_process_profile_binding,
        findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
          field_support: require('../lib/storylines/phase1c-candidate-source-audit').candidateSourceAuditValuePointers(candidate.value)
            .map(json_pointer => ({ json_pointer, origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
          source_findings: [], concept_fit: { state: 'UNCERTAIN', reason: 'Offline control test only.',
            citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })), audit_proposals: [] };
      const value = { contact_date: null, relative_time: request.source_unit.text, actors: ['Party'], contact_form: null,
        subject: request.source_unit.text, conditions: [], related_event_references: [] };
      return { candidates: [{ concept_id: 'contact.event', value, quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(value).map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['contact.event'] } };
    } });
  const run = require('../lib/storylines/local-analysis-runner').runLocalStorylineAnalysis;
  const opts = require('../scripts/experiments/run-normal-development-run-v2.cjs').options(directory, selection);
  const firstBudget = mixedTransition ? section.source_units.length - 2 : 4;
  const first = await run({ ...opts, provider, maxModelCalls: firstBudget });
  assert.equal(first.completed_source_units, firstBudget); assert(first.paused);
  assert.equal(first.failure.message, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
  if (!mixedTransition) {
    const extracted = await run({ ...opts, provider, stopBeforeSourceAudit: true });
    assert.equal(extracted.analysis_status, 'ready', JSON.stringify(extracted.failure));
  }
  assert(requests.some(request => request.sequence_index > 0 && request.section_context.candidates.length > 0));
  const before = requests.length;
  const paused = await run({ ...opts, provider, maxModelCalls: 4 });
  assert.equal(requests.length - before, 4, JSON.stringify(paused));
  assert(paused.paused); assert.equal(paused.source_audit.failure, null);
  if (mixedTransition) {
    assert.equal(requests.slice(before).filter(request => request.purpose === 'source-unit-extraction').length, 2);
    assert.equal(requests.slice(before).filter(request => request.purpose === 'candidate-source-audit').length, 2);
  }
  const finished = await run({ ...opts, provider, maxModelCalls: 4 });
  assert.equal(finished.status, 'ready', JSON.stringify(finished));
  assert.equal(requests.filter(request => request.purpose === 'source-unit-extraction').length, section.source_units.length);
  assert.equal(new Set(requests.filter(request => request.purpose === 'candidate-source-audit')
    .map(request => request.request_digest)).size, requests.filter(request => request.purpose === 'candidate-source-audit').length);
});
