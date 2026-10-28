'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { assertOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { assertOrdinarySourceIntakeJob, createOrdinarySourceIntakeJob }
  = require('../lib/storylines/ordinary-source-intake-job');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinarySourceIntakeCompletion }
  = require('../lib/server/ordinary-source-intake-completion');

const CREATED = '2026-09-06T12:00:00.000Z';
const CLAIMED = '2026-09-06T12:01:00.000Z';
const EXPIRES = '2026-09-06T12:11:00.000Z';
const NOW = '2026-09-06T12:02:00.000Z';
const CLAIM_TOKEN = '11111111-1111-4111-8111-111111111111';

function clone(value) { return structuredClone(value); }

function request(options = {}) {
  return createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: options.sourceSelectionKey || 'source',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/proxy.htm',
    request_nonce: '22222222-2222-4222-8222-222222222222'
  }, catalogue: { resolve: () => ({ transaction_input: { target_identity: '0000000001',
    transaction_anchor: { issuer_cik: '0000000001',
      accession_number: '0000000001-26-000002', document_role: 'MERGER_AGREEMENT' },
    announced_transaction_ordinal: 0 }, source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'execution', version: '2.1.0', digest: 'b'.repeat(64) }
  }) } });
}

function reservedJob(options = {}) {
  const queued = createOrdinarySourceIntakeJob({ intake_request: request(options), host_id: 'host',
    clock: () => CREATED });
  return assertOrdinarySourceIntakeJob({ ...clone(queued), status: 'FETCH_RESERVED', version: 1,
    updated_at: CLAIMED, claim: { claim_token: CLAIM_TOKEN, worker_id: 'worker', host_id: 'host',
      claimed_at: CLAIMED, lease_expires_at: EXPIRES } });
}

function intakeStore(initial, options = {}) {
  let current = clone(initial);
  let threw = false;
  const finishCalls = [];
  return {
    async readJob() { return clone(current); },
    async finish(input) {
      finishCalls.push(clone(input));
      assert.equal(input.ordinary_source_intake_id, current.ordinary_source_intake_id);
      assert.equal(input.claim_token, current.claim.claim_token);
      assert.equal(input.expected_version, current.version);
      current = { ...current, status: input.status, version: current.version + 1,
        updated_at: input.updated_at, outcome: clone(input.outcome) };
      if (input.status === 'ANALYSIS_ENQUEUED') current.analysis_job_id = input.analysis_job_id;
      if (!threw && options.throwAfterStatus === input.status) {
        threw = true;
        throw new Error('LOST_INTAKE_FINISH_RESPONSE');
      }
      return clone(assertOrdinarySourceIntakeJob(current));
    },
    current: () => clone(current), replace(value) { current = clone(value); },
    finishCalls
  };
}

function journalSummary(journalId, state) {
  const admissionId = '2'.repeat(64);
  return { ordinary_source_package_journal_id: journalId, state,
    version: state === 'ADMISSION_CONFIRMED' ? 1 : 0,
    transaction_id: '1'.repeat(64), admission_set_id: admissionId,
    document_ids: ['3'.repeat(64)], package_digest: '4'.repeat(64),
    confirmation: state === 'ADMISSION_CONFIRMED'
      ? { basis: 'SAVED_PACKAGE_REGISTRY_REPLAY', admission_set_id: admissionId } : null };
}

function savedPackageFields() {
  return { transaction_id: '1'.repeat(64), admission_set_id: '2'.repeat(64),
    document_ids: ['3'.repeat(64)], package_digest: '4'.repeat(64) };
}

function preparedBundle() {
  const fields = savedPackageFields();
  return { bundle_id: `local-source-bundle:${'c'.repeat(64)}`,
    transaction_id: fields.transaction_id, admission_set_id: fields.admission_set_id,
    package_document: { document_id: fields.document_ids[0] } };
}

function recoveryJob(job = reservedJob(), code = 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN',
  updatedAt = NOW) {
  return assertOrdinarySourceIntakeJob({ ...clone(job), status: 'RECOVERY_REQUIRED', version: 2,
    updated_at: updatedAt, outcome: { code } });
}

function analysisBinding(bundleId = `local-source-bundle:${'c'.repeat(64)}`) {
  return { host_id: 'host', source_bundle_id: bundleId,
    extraction_profile_identity: { profile_id: 'phase2-disclosure', version: '2.1.0',
      contract_version: 'storylines-process-extraction/2.1.0', digest: 'd'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'phase2-concept-fit', version: '2.1.0',
      contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'e'.repeat(64) },
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: 'f'.repeat(64) };
}

function completionFixture(options = {}) {
  const claimed = options.initial || reservedJob();
  const intakes = intakeStore(claimed,
    { throwAfterStatus: options.throwAfterIntakeStatus });
  const bundle = preparedBundle();
  const binding = analysisBinding(bundle.bundle_id);
  const selectionKey = `intake/${claimed.ordinary_source_intake_id.split(':')[1]}`;
  const journalId = contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: claimed.ordinary_source_intake_id
  });
  const calls = [];
  const savedState = Object.hasOwn(options, 'savedState') ? options.savedState : 'PACKAGE_SAVED';
  const journal = {
    async readState() {
      calls.push('read-state');
      if (options.readStateError) throw options.readStateError;
      if (Object.hasOwn(options, 'savedStateValue')) {
        return typeof options.savedStateValue === 'function'
          ? options.savedStateValue(journalId) : options.savedStateValue;
      }
      return savedState === null ? null : journalSummary(journalId, savedState);
    },
    async replaySavedPackage() {
      calls.push('replay');
      if (options.replayError) throw options.replayError;
      const summary = journalSummary(journalId, 'ADMISSION_CONFIRMED');
      if (options.replayIdentityDrift) summary.transaction_id = '9'.repeat(64);
      return summary;
    }
  };
  const fullRecord = { saved: 'full-record', ...savedPackageFields() };
  const journalStore = { async get(id) { calls.push(`record:${id}`);
    if (options.missingRecord) return null;
    const record = clone(fullRecord);
    if (options.fullRecordIdentityDrift) record.package_digest = '9'.repeat(64);
    return record;
  } };
  const coreStore = { sentinel: true };
  let savedAnalysis = null;
  let ensureThrew = false;
  const analysisStore = {
    async ensureJob(job) {
      calls.push('enqueue');
      assertOrdinaryAnalysisJob(job);
      if (options.throwBeforeAnalysisSave) throw new Error('ANALYSIS_ENSURE_UNCERTAIN');
      savedAnalysis ||= clone(job);
      if (options.analysisBindingDrift) savedAnalysis.request.binding.provider_settings_digest
        = '0'.repeat(64);
      if (options.throwAfterAnalysisEnsure && !ensureThrew) {
        ensureThrew = true;
        throw new Error('LOST_ANALYSIS_ENSURE_RESPONSE');
      }
      return clone(savedAnalysis);
    },
    async readJob(id) { calls.push('analysis-read');
      return savedAnalysis?.ordinary_analysis_job_id === id ? clone(savedAnalysis) : null; }
  };
  const executionRegistry = {
    install(input) {
      calls.push('install');
      if (options.registryError) throw options.registryError;
      assert.equal(input.source_package_journal_id, journalId);
      return { selection_key: options.installSelectionKey || selectionKey,
        binding: clone(options.installBinding || binding) };
    },
    resolve(key) {
      calls.push('resolve');
      return key === selectionKey ? { binding: clone(options.resolveBinding || binding),
        execution: { directory: '/private/source' } } : null;
    }
  };
  const sourceContextFactory = input => {
    calls.push('context');
    assert.equal(input.requested_at, claimed.created_at);
    assert.deepEqual(input.claim, claimed.claim);
    if (options.contextError) throw options.contextError;
    return { journal, journalStore, coreStore };
  };
  const prepareBundle = async input => {
    calls.push('prepare');
    if (options.prepareError) throw options.prepareError;
    assert.deepEqual(input.journal_record, fullRecord);
    const outputBundle = options.preparedIdentityDrift
      ? { ...bundle, admission_set_id: '9'.repeat(64) } : bundle;
    return { bundle: outputBundle, scope: { status: 'SOURCE_SCOPE_SATISFIED' } };
  };
  const completion = createOrdinarySourceIntakeCompletion({ intakeStore: intakes,
    analysisStore, executionRegistry, sourceContextFactory, prepareBundle,
    clock: options.clock || (() => NOW) });
  return { claimed, intakes, bundle, binding, selectionKey, journalId, calls,
    analysisStore, executionRegistry, completion, savedAnalysis: () => clone(savedAnalysis) };
}

test('completion preserves explicitly selected extraction instructions in the queued job', async () => {
  const binding = { ...analysisBinding(), assessment_partition: 'DEVELOPMENT',
    extraction_prompt_version: '1.2.0' };
  const fixture = completionFixture({ installBinding: binding, resolveBinding: binding });
  await fixture.completion.completeSaved(fixture.claimed);
  const saved = fixture.savedAnalysis();
  assert.equal(saved.schema, 'storylines-ordinary-analysis-job/1.4.0');
  assert.deepEqual(saved.request.binding, binding);
});

test('an unsupported instruction/source combination ends intake without enqueue or retry', async () => {
  const fixture = completionFixture({ registryError: new Error(
    'ORDINARY_SOURCE_EXECUTION_REGISTRY_PROMPT_SOURCE_UNSUPPORTED') });
  await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(fixture.intakes.current().status, 'SOURCE_UNSUPPORTED');
  assert.equal(fixture.savedAnalysis(), null);
  assert.equal(fixture.calls.includes('enqueue'), false);
});

test('saved pending package is confirmed, prepared, installed and enqueued with the same nonce', async () => {
  const claimed = reservedJob();
  const intakes = intakeStore(claimed);
  const fullRecord = { saved: 'full-record', ...savedPackageFields() };
  const bundle = preparedBundle();
  const binding = { host_id: 'host', source_bundle_id: bundle.bundle_id,
    extraction_profile_identity: { profile_id: 'phase2-disclosure', version: '2.1.0',
      contract_version: 'storylines-process-extraction/2.1.0', digest: 'd'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'phase2-concept-fit', version: '2.1.0',
      contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'e'.repeat(64) },
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: 'f'.repeat(64) };
  const selectionKey = `intake/${claimed.ordinary_source_intake_id.split(':')[1]}`;
  const journalId = contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: claimed.ordinary_source_intake_id
  });
  const calls = [];
  const journal = { async readState() { calls.push('read-state');
    return journalSummary(journalId, 'PACKAGE_SAVED'); },
  async replaySavedPackage() { calls.push('replay');
    return journalSummary(journalId, 'ADMISSION_CONFIRMED'); } };
  const journalStore = { async get(id) { calls.push(`record:${id}`); return clone(fullRecord); } };
  const coreStore = { sentinel: true };
  let savedAnalysis = null;
  const analysisStore = { async ensureJob(job) {
    calls.push('enqueue');
    assertOrdinaryAnalysisJob(job);
    savedAnalysis ||= clone(job);
    return clone(savedAnalysis);
  }, async readJob(id) { return savedAnalysis?.ordinary_analysis_job_id === id
    ? clone(savedAnalysis) : null; } };
  const executionRegistry = { install(input) {
    calls.push('install');
    assert.equal(input.intake_request.request_digest, claimed.intake_request.request_digest);
    assert.equal(input.source_package_journal_id, journalId);
    assert.equal(input.source_bundle, bundle);
    return { selection_key: selectionKey, binding: clone(binding) };
  }, resolve(key) { return key === selectionKey
    ? { binding: clone(binding), execution: { directory: '/private/source' } } : null; } };
  const completion = createOrdinarySourceIntakeCompletion({ intakeStore: intakes,
    analysisStore, executionRegistry, clock: () => NOW,
    sourceContextFactory(input) {
      assert.equal(input.intake_job.ordinary_source_intake_id,
        claimed.ordinary_source_intake_id);
      assert.equal(input.requested_at, CREATED);
      assert.deepEqual(input.claim, claimed.claim);
      return { journal, journalStore, coreStore };
    },
    prepareBundle: async input => {
      calls.push('prepare');
      assert.equal(input.intake_request.request_digest, claimed.intake_request.request_digest);
      assert.equal(input.requested_at, CREATED);
      assert.deepEqual(input.journal_record, fullRecord);
      assert.equal(input.core_store, coreStore);
      return { bundle, scope: { status: 'SOURCE_SCOPE_SATISFIED' } };
    } });
  const result = await completion.completeSaved(claimed);
  assert.equal(result.status, 'ANALYSIS_ENQUEUED', JSON.stringify({ result, calls }));
  assert.equal(result.selection_key, selectionKey);
  assert.equal(result.analysis_job_id, savedAnalysis.ordinary_analysis_job_id);
  assert.deepEqual(Reflect.ownKeys(result).sort(),
    ['analysis_job_id', 'ordinary_source_intake_id', 'outcome', 'selection_key', 'status']);
  assert.equal(savedAnalysis.request.public.request_nonce, claimed.intake_request.public.request_nonce);
  assert.ok(isDeepStrictEqual(savedAnalysis.request.binding, binding));
  assert.deepEqual(calls, ['read-state', 'replay', `record:${journalId}`, 'prepare',
    'install', 'enqueue']);
  assert.equal(intakes.current().status, 'ANALYSIS_ENQUEUED');
});

test('missing saved package creates recovery without bundle, analysis or model work', async () => {
  const fixture = completionFixture({ savedState: null });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.deepEqual(result, { ordinary_source_intake_id: fixture.claimed.ordinary_source_intake_id,
    status: 'RECOVERY_REQUIRED', analysis_job_id: null, selection_key: null,
    outcome: { code: 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN' } });
  assert.deepEqual(fixture.calls, ['context', 'read-state']);
  assert.equal(fixture.intakes.finishCalls.length, 1);
});

test('expired missing package retains lease-expired recovery instead of fetch uncertainty',
  async () => {
    const fixture = completionFixture({ savedState: null,
      clock: () => '2026-09-06T12:12:00.000Z' });
    const result = await fixture.completion.completeSaved(fixture.claimed);
    assert.equal(result.status, 'RECOVERY_REQUIRED');
    assert.deepEqual(result.outcome, { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' });
    assert.deepEqual(fixture.calls, ['context', 'read-state']);
    assert.equal(fixture.intakes.finishCalls.length, 1);
  });

test('missing package preserves an existing recovery state without another write', async () => {
  const recovered = recoveryJob();
  const fixture = completionFixture({ initial: recovered, savedState: null });
  const result = await fixture.completion.completeSaved(recovered);
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(result.outcome, recovered.outcome);
  assert.equal(fixture.intakes.finishCalls.length, 0);
  assert.deepEqual(fixture.calls, ['context', 'read-state']);
});

test('an already confirmed package is still proved before analysis enqueue', async () => {
  const fixture = completionFixture({ savedState: 'ADMISSION_CONFIRMED' });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'ANALYSIS_ENQUEUED');
  assert.ok(fixture.calls.includes('replay'));
  assert.ok(fixture.calls.includes('prepare'));
});

test('expired ownership becomes recovery before saved work completes at version three', async () => {
  const afterExpiry = '2026-09-06T12:12:00.000Z';
  const fixture = completionFixture({ clock: () => afterExpiry });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'ANALYSIS_ENQUEUED');
  assert.equal(fixture.intakes.current().version, 3);
  assert.equal(fixture.intakes.finishCalls[0].status, 'RECOVERY_REQUIRED');
  assert.deepEqual(fixture.intakes.finishCalls[0].outcome,
    { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' });
  assert.equal(fixture.intakes.finishCalls[1].status, 'ANALYSIS_ENQUEUED');
});

test('lease crossing at the final link still records recovery before version three', async () => {
  const afterExpiry = '2026-09-06T12:12:00.000Z';
  let calls = 0;
  const fixture = completionFixture({ clock: () => {
    calls += 1;
    return calls < 6 ? NOW : afterExpiry;
  } });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'ANALYSIS_ENQUEUED');
  assert.equal(fixture.intakes.current().version, 3);
  assert.deepEqual(fixture.intakes.finishCalls.map(input => input.status),
    ['RECOVERY_REQUIRED', 'ANALYSIS_ENQUEUED']);
});

test('lost enqueue and link responses recover exact saved identities and repeat without a new nonce',
  async () => {
    const fixture = completionFixture({ throwAfterAnalysisEnsure: true,
      throwAfterIntakeStatus: 'ANALYSIS_ENQUEUED' });
    const first = await fixture.completion.completeSaved(fixture.claimed);
    assert.equal(first.status, 'ANALYSIS_ENQUEUED');
    assert.equal(fixture.calls.filter(call => call === 'enqueue').length, 1);
    assert.equal(fixture.calls.filter(call => call === 'analysis-read').length, 1);
    const second = await fixture.completion.completeSaved(fixture.claimed);
    assert.deepEqual(second, first);
    assert.equal(fixture.calls.filter(call => call === 'enqueue').length, 1);
    assert.equal(fixture.savedAnalysis().request.public.request_nonce,
      fixture.claimed.intake_request.public.request_nonce);
  });

test('uncertain enqueue with no exact readback preserves recovery', async () => {
  const fixture = completionFixture({ throwBeforeAnalysisSave: true });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(result.outcome,
    { code: 'ORDINARY_SOURCE_INTAKE_SAVED_STATE_UNCERTAIN' });
  assert.equal(fixture.calls.filter(call => call === 'enqueue').length, 1);
  assert.equal(fixture.calls.filter(call => call === 'analysis-read').length, 1);
});

test('an exact existing recovery can finish from the saved package without a new fetch', async () => {
  const recovered = recoveryJob();
  const fixture = completionFixture({ initial: recovered });
  const result = await fixture.completion.completeSaved(recovered);
  assert.equal(result.status, 'ANALYSIS_ENQUEUED');
  assert.equal(fixture.intakes.current().version, 3);
  assert.equal(fixture.calls.includes('replay'), true);
  assert.equal(fixture.intakes.finishCalls.length, 1);
});

test('changed current request under the same intake identity fails before source context', async () => {
  const supplied = reservedJob();
  const changed = reservedJob({ sourceSelectionKey: 'changed-source' });
  assert.equal(changed.ordinary_source_intake_id, supplied.ordinary_source_intake_id);
  const fixture = completionFixture({ initial: changed });
  await assert.rejects(fixture.completion.completeSaved(supplied),
    /ORDINARY_SOURCE_INTAKE_COMPLETION_BINDING_DRIFT/);
  assert.deepEqual(fixture.calls, []);
  assert.equal(fixture.intakes.finishCalls.length, 0);
});

test('changed claim fails before source context or any write', async () => {
  const supplied = reservedJob();
  const changed = clone(supplied);
  changed.claim.worker_id = 'other-worker';
  assertOrdinarySourceIntakeJob(changed);
  const fixture = completionFixture({ initial: changed });
  await assert.rejects(fixture.completion.completeSaved(supplied),
    /ORDINARY_SOURCE_INTAKE_COMPLETION_BINDING_DRIFT/);
  assert.deepEqual(fixture.calls, []);
  assert.equal(fixture.intakes.finishCalls.length, 0);
});

test('registry binding drift becomes a fixed failed intake without analysis enqueue', async () => {
  const fixture = completionFixture({ registryError:
    new Error('ORDINARY_SOURCE_EXECUTION_REGISTRY_BUNDLE_BINDING_MISMATCH') });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'FAILED');
  assert.deepEqual(result.outcome, { code: 'ORDINARY_SOURCE_INTAKE_BINDING_DRIFT' });
  assert.equal(fixture.calls.includes('enqueue'), false);
});

for (const registryOptions of [
  { installSelectionKey: `intake/${'9'.repeat(64)}` },
  { installBinding: { ...analysisBinding(), host_id: 'other-host' } }
]) {
  test('registry cannot redirect an intake to a different selection or host', async () => {
    const fixture = completionFixture(registryOptions);
    const result = await fixture.completion.completeSaved(fixture.claimed);
    assert.equal(result.status, 'FAILED');
    assert.deepEqual(result.outcome, { code: 'ORDINARY_SOURCE_INTAKE_BINDING_DRIFT' });
    assert.equal(fixture.calls.includes('enqueue'), false);
  });
}

test('analysis readback binding drift fails the intake without linking it', async () => {
  const fixture = completionFixture({ analysisBindingDrift: true });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'FAILED');
  assert.deepEqual(result.outcome, { code: 'ORDINARY_SOURCE_INTAKE_BINDING_DRIFT' });
  assert.equal(result.analysis_job_id, null);
});

for (const preparationCode of ['ORDINARY_SOURCE_BUNDLE_PREPARER_SOURCE_GAPS',
  'ORDINARY_SOURCE_BUNDLE_PREPARER_STRUCTURAL_PROFILE_UNSUPPORTED']) {
  test(`${preparationCode} becomes source unsupported without installing a selection`, async () => {
    const fixture = completionFixture({ prepareError: new Error(preparationCode) });
    const result = await fixture.completion.completeSaved(fixture.claimed);
    assert.equal(result.status, 'SOURCE_UNSUPPORTED');
    assert.deepEqual(result.outcome, { code: 'ORDINARY_SOURCE_INTAKE_SOURCE_UNSUPPORTED' });
    assert.equal(fixture.calls.includes('install'), false);
    assert.equal(fixture.calls.includes('enqueue'), false);
  });
}

test('saved-state uncertainty remains recovery and never falls back to capture', async () => {
  const fixture = completionFixture({ replayError: new Error('JOURNAL_READ_FAILED') });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.deepEqual(result.outcome,
    { code: 'ORDINARY_SOURCE_INTAKE_SAVED_STATE_UNCERTAIN' });
  assert.deepEqual(fixture.calls, ['context', 'read-state', 'replay']);
});

for (const drift of ['replayIdentityDrift', 'fullRecordIdentityDrift',
  'preparedIdentityDrift']) {
  test(`${drift} blocks selection installation and analysis enqueue`, async () => {
    const fixture = completionFixture({ [drift]: true });
    const result = await fixture.completion.completeSaved(fixture.claimed);
    assert.equal(result.status, 'RECOVERY_REQUIRED');
    assert.equal(fixture.calls.includes('install'), false);
    assert.equal(fixture.calls.includes('enqueue'), false);
  });
}

test('hostile saved-state scalar coercion is refused without execution', async () => {
  let coercionCalls = 0;
  const fixture = completionFixture({ savedStateValue: journalId => {
    const hostile = journalSummary(journalId, 'PACKAGE_SAVED');
    hostile.transaction_id = { [Symbol.toPrimitive]() {
      coercionCalls += 1;
      return '1'.repeat(64);
    } };
    return hostile;
  } });
  const result = await fixture.completion.completeSaved(fixture.claimed);
  assert.equal(result.status, 'RECOVERY_REQUIRED');
  assert.equal(coercionCalls, 0);
  assert.equal(fixture.calls.includes('replay'), false);
});
