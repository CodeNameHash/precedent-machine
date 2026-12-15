'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { createCompletedModelRunRecord } = require('../lib/storylines/phase1a-analysis');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const { retainedRunCallMeasurement } = require('../lib/storylines/retained-run-call-measurement');

function historicalFixture(t) {
  const input = fixture(t);
  const row = input.journalRecords[0];
  row.provider_invocation.binary_file_identity.device += 100;
  row.provider_invocation.binary_file_identity.inode += 100;
  const hash = value => crypto.createHash('sha256').update(JSON.stringify(value,
    (_key, item) => item && !Array.isArray(item) && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)).digest('hex');
  row.provider_invocation_digest = hash(row.provider_invocation);
  row.attempt_id = 'codex-cli-attempt:' + hash({ request_digest: row.request_digest,
    provider_invocation: row.provider_invocation });
  input.journalRecords[0] = sealJournal(row);
  const { output_contract_version, output_contract_digest, ...base } = row.provider_invocation;
  input.historicalInvocationBase = structuredClone(base);
  return input;
}

test('historical measurement preserves original device and inode without stat or dispatch', t => {
  const input = historicalFixture(t);
  const before = structuredClone(input);
  const stat = fs.statSync;
  fs.statSync = () => { throw Error('HISTORICAL_STAT_FORBIDDEN'); };
  try {
    const result = retainedRunCallMeasurement(input);
    assert.equal(result.calls.completed, 1);
    assert.deepEqual(input, before);
  } finally { fs.statSync = stat; }
  delete input.historicalInvocationBase;
  assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
});

for (const [label, change] of [
  ['device', input => { input.historicalInvocationBase.binary_file_identity.device++; }],
  ['inode', input => { input.historicalInvocationBase.binary_file_identity.inode++; }],
  ['missing identity', input => { delete input.historicalInvocationBase.binary_file_identity.inode; }],
  ['extra invocation field', input => { input.historicalInvocationBase.extra = true; }],
  ['model option', input => { input.providerOptions.model = 'changed'; }],
  ['auth option', input => { input.providerOptions.parentEnv.CODEX_HOME += '-changed'; }],
  ['request', input => { input.modelRuns[0].request.source_unit.text += 'changed'; }],
  ['prompt', input => { input.modelRuns[0].request.prompt_template.text += 'changed'; }],
  ['transport', input => { input.providerOptions.transport = () => { throw Error('DISPATCH'); }; }]
]) test(`historical measurement refuses altered ${label}`, t => {
  const input = historicalFixture(t);
  change(input);
  assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
});

test('pure description shares live prompt identity and has no execution methods', t => {
  const input = fixture(t);
  const { output_contract_version, output_contract_digest, ...base } = input.journalRecords[0].provider_invocation;
  const { describeCodexCliRequest } = require('../lib/storylines/codex-cli-model-provider');
  const description = describeCodexCliRequest(input.modelRuns[0].request, { providerInvocationBase: base });
  assert.equal(description.requestIdentity, input.journalRecords[0].request_digest);
  assert.equal(description.requestIdentity, crypto.createHash('sha256').update(description.prompt).digest('hex'));
  assert.deepEqual(description.providerInvocation, input.journalRecords[0].provider_invocation);
  assert.equal(description.complete, undefined);
  assert.equal(description.transport, undefined);
});

for (const field of ['prompt', 'source']) test(`historical measurement refuses resealed changed ${field}`, t => {
  const input = historicalFixture(t);
  const record = input.modelRuns[0];
  if (field === 'prompt') record.request.prompt_template.text += 'changed';
  else record.request.source_unit.text += 'changed';
  record.request_digest = record.request.request_digest = modelRequestDigest(record.request);
  record.model_run_id = contentId('model-run', Object.fromEntries([
    'analysis_run_id', 'purpose', 'request_digest', 'prompt_template_digest',
    'extraction_profile_version', 'source_unit_digest', 'status', 'response_digest', 'response'
  ].map(key => [key, record[key]])));
  assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
});

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-call-measurement-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const providerOptions = { binaryPath: process.execPath, model: 'requested-test-model',
    reasoningEffort: 'medium', parentEnv: { CODEX_HOME: directory } };
  const provider = createCodexCliModelProvider({ ...providerOptions,
    transport: async () => { throw Error('NO_DISPATCH'); } });
  const request = { purpose: 'source-unit-extraction',
    prompt_template: { text: 'Read only the source.' },
    extraction_profile: { mode: 'ordered-section-v1', concepts: {} },
    source_unit: { source_unit_id: 'source', text: 'An exact source.' } };
  request.request_digest = modelRequestDigest(request);
  const output = { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const usage = { input_tokens: 120, cached_input_tokens: 20, cache_write_input_tokens: 0,
    output_tokens: 35, reasoning_output_tokens: 5 };
  const native = [
    { type: 'thread.started', thread_id: 'test-thread' }, { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage }
  ].map(JSON.stringify).join('\n');
  const journal = createFileCodexCliResponseJournal({ directory });
  const identity = provider.describeRequestIdentity(request);
  const prepared = journal.prepareAttempt(identity);
  journal.recordReceived({ attempt_id: prepared.attempt_id, stdout: native,
    final_response: JSON.stringify(output), final_response_state: 'PRESENT',
    exit_code: 0, exit_signal: null, exit_classification: null });
  journal.recordValidation({ attempt_id: prepared.attempt_id,
    parser_version: 'storylines-codex-cli-jsonl/1.2.0', state: 'ACCEPTED', result_code: 'ACCEPTED' });
  const record = createCompletedModelRunRecord({ analysis_run_id: 'run', purpose: request.purpose,
    request, response: { provider: 'codex-cli', model: provider.model, parameters: provider.parameters,
      output, usage: { ...usage, cost_usd: null, cost_basis: 'NOT_REPORTED_BY_CLI' } },
    prompt_template_digest: 'prompt', extraction_profile_version: 'test', source_unit_digest: 'source',
    started_at_ms: 100, completed_at_ms: 350 });
  const pauseRequest = structuredClone(request); pauseRequest.source_unit.source_unit_id = 'next';
  pauseRequest.request_digest = modelRequestDigest(pauseRequest);
  const pauseBody = { analysis_run_id: 'run', purpose: request.purpose,
    request_digest: pauseRequest.request_digest, prompt_template_digest: 'prompt',
    extraction_profile_version: 'test', source_unit_digest: 'next', status: 'FAILED',
    error: 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL', attempt: 2 };
  const pause = { model_run_id: contentId('model-run', pauseBody), ...pauseBody,
    request: pauseRequest, provider: 'unknown', model: 'unknown', parameters: {},
    started_at_ms: 350, completed_at_ms: 351, elapsed_ms: 1, cost_usd: 0 };
  const candidates = ['resolved', 'review_queue'].map((disposition, index) => ({
    candidate_id: 'candidate-' + index, source_unit_id: 'source', disposition,
    disposition_reason: index ? 'KNOWN_CONCEPT_INADEQUATE_PROOF' : 'KNOWN_CONCEPT_EXACT_PROOF',
    evidence: { source_unit_id: 'source', verification_state: 'EXACT_UNIQUE_MATCH' }
  }));
  return { providerOptions, modelRuns: [record, pause],
    journalRecords: [JSON.parse(fs.readFileSync(path.join(directory, prepared.attempt_id.split(':')[1] + '.json')))],
    run: { analysis_run_id: 'run', analysis_snapshot_id: 'snapshot', status: 'partial',
      completed_source_unit_ids: ['source'], unit_results: { source: { candidates } },
      metrics: { analysis_processing_elapsed_ms: 5000, model_cost_usd: null, model_cost_basis: 'NOT_REPORTED_BY_CLI' } },
    snapshot: { analysis_run_id: 'run', analysis_snapshot_id: 'snapshot', candidates,
      source_units: [{ source_unit_id: 'source' }, { source_unit_id: 'next' }] } };
}

test('native usage and call time stay separate from pauses, wall time and semantic errors', t => {
  const input = fixture(t), before = structuredClone(input);
  const result = retainedRunCallMeasurement(input);
  assert.equal(result.calls.completed, 1);
  assert.equal(result.calls.planned_zero_dispatch_pauses, 1);
  assert.equal(result.calls.native_attempts, 1);
  assert.deepEqual(result.tokens.reported, { input_tokens: 120, cached_input_tokens: 20,
    cache_write_input_tokens: 0, output_tokens: 35, reasoning_output_tokens: 5 });
  assert.equal(result.timings.completed_model_operation_ms, 250);
  assert.equal(result.timings.run_elapsed_ms_including_pauses, 5000);
  assert.equal(result.extraction_dispositions.review_queue, 1);
  assert.equal(result.extraction_dispositions.total_candidates, 2);
  assert.equal(result.semantic_error_rate.rate, null);
  assert.equal(result.costs.dollar_cost, null);
  assert.equal(result.models.actual_model, null);
  assert.deepEqual(input, before);
});

for (const [label, alter] of [
  ['duplicate model records', input => input.modelRuns.push(input.modelRuns[0])],
  ['duplicate native attempts', input => input.journalRecords.push(input.journalRecords[0])],
  ['missing native attempt', input => { input.journalRecords = []; }],
  ['changed native output', input => { input.journalRecords[0].response.stdout += 'changed'; }],
  ['changed stored response', input => { input.modelRuns[0].response.output.candidates.push({}); }],
  ['different requested model', input => { input.providerOptions.model = 'another-model'; }],
  ['injected transport', input => { input.providerOptions.transport = async () => ({}); }],
  ['invalid elapsed time', input => { input.modelRuns[0].elapsed_ms++; }],
  ['non-zero pause cost', input => { input.modelRuns[1].cost_usd = 1; }]
]) {
  test(`measurement refuses ${label}`, t => {
    const input = fixture(t);
    alter(input);
    assert.throws(() => retainedRunCallMeasurement(input),
      /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
  });
}

test('unknown concepts remain separate from inadequate-proof review items', t => {
  const input = fixture(t);
  input.run.unit_results.source.candidates[1].disposition = 'open_world';
  input.run.unit_results.source.candidates[1].disposition_reason = 'SUPPORTED_UNKNOWN_CONCEPT';
  const result = retainedRunCallMeasurement(input);
  assert.equal(result.extraction_dispositions.open_world, 1);
  assert.equal(result.extraction_dispositions.review_queue, 0);
  assert.equal(result.extraction_dispositions.other, 0);
});

function sealJournal(record) {
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    return value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  }
  const { record_sha256, ...body } = record;
  return { ...body, record_sha256: crypto.createHash('sha256')
    .update(JSON.stringify(stable(body))).digest('hex') };
}

function failedTransportFixture(t) {
  const input = fixture(t);
  const completed = input.modelRuns[0];
  const directory = path.join(input.providerOptions.parentEnv.CODEX_HOME, 'failure');
  const journal = createFileCodexCliResponseJournal({ directory });
  const provider = createCodexCliModelProvider(input.providerOptions);
  const prepared = journal.prepareAttempt(provider.describeRequestIdentity(completed.request));
  journal.recordTransportFailure({ attempt_id: prepared.attempt_id,
    failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM' });
  input.journalRecords = [JSON.parse(fs.readFileSync(path.join(directory,
    prepared.attempt_id.split(':')[1] + '.json')))];
  const body = Object.fromEntries(['analysis_run_id', 'purpose', 'request_digest',
    'prompt_template_digest', 'extraction_profile_version', 'source_unit_digest']
    .map(key => [key, completed[key]]));
  Object.assign(body, { status: 'FAILED', error: 'CODEX_CLI_TIMEOUT', attempt: 1 });
  input.modelRuns[0] = { ...body, model_run_id: contentId('model-run', body),
    request: completed.request, started_at_ms: 100, completed_at_ms: 350, elapsed_ms: 250 };
  return input;
}

test('a real transport failure has unknown usage and is distinct from a planned pause', t => {
  const result = retainedRunCallMeasurement(failedTransportFixture(t));
  assert.equal(result.calls.native_attempts, 1);
  assert.equal(result.calls.failed_model_rows, 1);
  assert.equal(result.calls.transport_failed_attempts, 1);
  assert.equal(result.calls.planned_zero_dispatch_pauses, 1);
  assert.equal(result.tokens.unknown_attempts, 1);
  assert.equal(result.tokens.measured_attempts, 0);
  assert.equal(result.timings.failed_model_operation_ms, 250);
});

for (const [label, alter] of [
  ['invalid failure code', row => { row.transport_failure.failure_code = 'invented'; }],
  ['missing final with present state', row => { row.transport_failure.final_response_state = 'PRESENT'; }],
  ['missing final with hash', row => { row.transport_failure.final_response_sha256 = 'a'.repeat(64); }],
  ['missing stdout with hash', row => { row.transport_failure.stdout_sha256 = 'a'.repeat(64); }],
  ['invalid signal', row => { row.transport_failure.exit_signal = 'invented'; }]
]) {
  test(`measurement refuses resealed transport ${label}`, t => {
    const input = failedTransportFixture(t);
    alter(input.journalRecords[0]);
    input.journalRecords[0] = sealJournal(input.journalRecords[0]);
    assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
  });
}

async function auditFixture(t) {
  const input = fixture(t);
  const directory = path.join(input.providerOptions.parentEnv.CODEX_HOME, 'audit');
  const journal = createFileCodexCliResponseJournal({ directory });
  const request = { purpose: 'candidate-source-audit',
    source_audit_profile: { contract_version: 'storylines-candidate-source-audit/1.0.0' },
    audit_batch_id: 'batch', target_candidate_ids: [], source_units: [], candidates: [] };
  request.request_digest = modelRequestDigest(request);
  const output = { audit_batch_id: 'batch', findings: [], audit_proposals: [] };
  const provider = createCodexCliModelProvider({ ...input.providerOptions, journal,
    nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }),
    transport: async () => ({ stdout: [
      { type: 'thread.started', thread_id: 'audit' }, { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
      { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 2,
        cache_write_input_tokens: 0, output_tokens: 3, reasoning_output_tokens: 1 } }
    ].map(JSON.stringify).join('\n'), exitCode: 0, stderr: '' }) });
  const response = await provider.complete(request);
  const body = { audit_run_id: 'audit', audit_batch_id: 'batch',
    request_digest: request.request_digest, request, status: 'COMPLETED', raw_response: response,
    response_digest: contentId('model-response', response), provider: response.provider,
    model: response.model, parameters: response.parameters, usage: response.usage,
    started_at: new Date(400).toISOString(), ended_at: new Date(500).toISOString() };
  input.auditModelRuns = [{ model_run_id: contentId('candidate-source-audit-model-run', body), ...body }];
  input.sourceAuditRun = { audit_run_id: 'audit', base_analysis_snapshot_id: 'snapshot',
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', input.snapshot),
    batch_ids: ['batch'], completed_batch_ids: ['batch'], batch_outputs: { batch: output } };
  input.journalRecords.push(...fs.readdirSync(directory).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(fs.readFileSync(path.join(directory, name)))));
  return input;
}

test('audit calls reconcile their native usage without claiming semantic accuracy', async t => {
  const result = retainedRunCallMeasurement(await auditFixture(t));
  assert.equal(result.calls.completed, 2);
  assert.equal(result.tokens.reported.input_tokens, 130);
  assert.equal(result.timings.completed_model_operation_ms, 350);
  assert.equal(result.timings.per_call[1].stage, 'SOURCE_AUDIT');
  assert.equal(result.source_checks.completed, 1);
  assert.equal(result.semantic_error_rate.rate, null);
});

test('measurement refuses a resealed audit request digest', async t => {
  const input = await auditFixture(t);
  const row = input.auditModelRuns[0];
  row.request_digest = row.request.request_digest = 'wrong';
  const { model_run_id, ...body } = row;
  row.model_run_id = contentId('candidate-source-audit-model-run', body);
  assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
});

test('measurement refuses a resealed invalid audit timestamp', async t => {
  const input = await auditFixture(t);
  const { model_run_id, ...body } = input.auditModelRuns[0];
  body.ended_at = 'not-a-timestamp';
  input.auditModelRuns[0] = { model_run_id: contentId('candidate-source-audit-model-run', body), ...body };
  assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
});

test('a rejected audit result retains paid usage but does not complete source review', async t => {
  const input = await auditFixture(t);
  const { model_run_id, ...body } = input.auditModelRuns[0];
  body.status = 'FAILED';
  body.error_code = 'SOURCE_AUDIT_RESPONSE_INVALID';
  input.auditModelRuns[0] = { model_run_id: contentId('candidate-source-audit-model-run', body), ...body };
  input.sourceAuditRun.completed_batch_ids = [];
  input.sourceAuditRun.batch_outputs = {};
  const result = retainedRunCallMeasurement(input);
  assert.equal(result.calls.completed, 1);
  assert.equal(result.calls.failed_model_rows, 1);
  assert.equal(result.calls.transport_failed_attempts, 0);
  assert.equal(result.tokens.measured_attempts, 2);
  assert.equal(result.tokens.reported.input_tokens, 130);
  assert.equal(result.timings.failed_model_operation_ms, 100);
  assert.equal(result.source_checks.completed, 0);
  assert.equal(result.semantic_error_rate.rate, null);
});

test('measurement refuses an extraction call relabelled as an audit record', t => {
  const input = fixture(t), extraction = input.modelRuns.shift();
  const request = extraction.request;
  request.audit_batch_id = 'batch';
  request.request_digest = modelRequestDigest(request);
  // Match the changed request to a real journal entry before changing only the record family.
  const provider = createCodexCliModelProvider(input.providerOptions);
  const journal = input.journalRecords[0];
  const identity = provider.describeRequestIdentity(request);
  journal.request_digest = identity.request_digest;
  journal.attempt_id = 'codex-cli-attempt:' + crypto.createHash('sha256').update(JSON.stringify(
    { provider_invocation: journal.provider_invocation, request_digest: identity.request_digest },
    function (key, value) {
      return value && !Array.isArray(value) && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value;
    })).digest('hex');
  input.journalRecords[0] = sealJournal(journal);
  const body = { audit_run_id: 'audit', audit_batch_id: 'batch', request,
    request_digest: request.request_digest, status: 'COMPLETED', raw_response: extraction.response,
    response_digest: extraction.response_digest, started_at: 100, ended_at: 350 };
  input.auditModelRuns = [{ model_run_id: contentId('candidate-source-audit-model-run', body), ...body }];
  input.sourceAuditRun = { audit_run_id: 'audit', base_analysis_snapshot_id: 'snapshot',
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', input.snapshot),
    batch_ids: ['batch'], completed_batch_ids: [], batch_outputs: {} };
  assert.throws(() => retainedRunCallMeasurement(input), /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
});
