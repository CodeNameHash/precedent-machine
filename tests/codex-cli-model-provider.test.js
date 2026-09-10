const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const { DEFAULT_BINARY_PATH, RESPONSE_PARSER_VERSION,
  createCodexCliModelProvider: createRawCodexCliModelProvider,
  createCodexCliTransport, parseCodexJsonLines } = require('../lib/storylines/codex-cli-model-provider');
const { createMemoryPhase1AStore, createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const { validateCandidateSourceAuditOutput } = require('../lib/storylines/phase1c-candidate-source-audit');
const { CANDIDATE_SOURCE_AUDIT_PROFILE, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE,
  PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { CONTRACT_VERSION: REFERENCE_FOLLOWUP_CONTRACT_VERSION,
  CONTRACT_VERSION_V1_1: REFERENCE_FOLLOWUP_CONTRACT_VERSION_V1_1,
  REFERENCE_FOLLOWUP_PROFILE_V1_1 }
  = require('../lib/storylines/phase1c-reference-followup');
const { createOrderedSectionFixture, createOrderedSectionProvider,
  createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');

function jsonl(output = { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }) {
  return [
    { type: 'thread.started', thread_id: 'thread-fixture' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
    { type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 20,
      cache_write_input_tokens: 0, output_tokens: 35, reasoning_output_tokens: 5 } }
  ].map(JSON.stringify).join('\n');
}

function temporaryDirectory(t, prefix) {
  const directory = require('node:fs').mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => require('node:fs').rmSync(directory, { recursive: true, force: true }));
  return directory;
}

const codeModeDisabledNotice = 'Code Mode is unavailable because code-mode host is disabled. Code mode will fail closed; enable `features.code_mode_host` and install `codex-code-mode-host`.';

function reconnectJsonl({ startupNotice = false, reconnectAttempts = [2, 3, 4, 5],
  output = { links: [] } } = {}) {
  const lines = jsonl(output).split('\n').map(JSON.parse);
  if (startupNotice) {
    lines.splice(1, 0, { type: 'item.completed',
      item: { type: 'error', message: codeModeDisabledNotice } });
  }
  const messageIndex = lines.findIndex((event) => event.type === 'item.completed'
    && event.item?.type === 'agent_message');
  lines.splice(messageIndex, 0, ...reconnectAttempts.map((attempt) => ({
    type: 'error', message: `Reconnecting... ${attempt}/5 (request timed out)`
  })));
  return lines.map(JSON.stringify).join('\n');
}

function createCodexCliModelProvider(options = {}) {
  return createRawCodexCliModelProvider({ ...options,
    nativeFinalReader: options.nativeFinalReader || (async (_path, _maximum, result) => {
      try {
        const messages = result.stdout.split(/\r?\n/).filter(Boolean).map(JSON.parse)
          .filter((event) => event.type === 'item.completed' && event.item?.type === 'agent_message');
        return messages.length === 0 ? { state: 'MISSING', text: null }
          : { state: 'PRESENT', text: messages.at(-1).item.text };
      } catch {
        return { state: 'MISSING', text: null };
      }
    })
  });
}

test('explicit runtime allowance reaches transport without changing default or request identity', async () => {
  const request = { purpose: 'source-unit-extraction',
    prompt_template: { text: 'Read only the source.' },
    extraction_profile: { mode: 'ordered-section-v1', concepts: {} },
    source_unit: { text: 'Bounded source text.' } };
  const identities = [];
  for (const timeoutMs of [undefined, 900000]) {
    let observed;
    const provider = createCodexCliModelProvider({ timeoutMs,
      transport: async input => {
        observed = input.timeoutMs;
        return { exitCode: 0, stdout: jsonl(), stderr: '' };
      } });
    identities.push(await provider.describeRequestIdentity(request));
    await provider.complete(request);
    assert.equal(observed, timeoutMs === undefined ? 120000 : 900000);
  }
  assert.deepEqual(identities[0], identities[1]);
});

test('Codex CLI provider sends bounded JSON on stdin in an isolated tool-free invocation', async () => {
  let call;
  const provider = createCodexCliModelProvider({
    transport: async (input) => {
      call = structuredClone(input);
      return { exitCode: 0, stdout: jsonl(), stderr: 'nonfatal local cache warning' };
    },
    parentEnv: {
      HOME: '/safe/home', PATH: '/usr/bin', CODEX_HOME: '/safe/codex', LANG: 'en_US.UTF-8',
      OPENAI_API_KEY: 'secret', DATABASE_URL: 'postgres://secret', CODEX_THREAD_ID: 'parent-thread'
    }
  });
  const request = { purpose: 'source-unit-extraction', prompt_template: { text: 'Read only the source.' },
    extraction_profile: { mode: 'ordered-section-v1', concepts: {} }, source_unit: { text: 'Bounded source text.' } };
  const response = await provider.complete(request);

  assert.equal(call.command, DEFAULT_BINARY_PATH);
  assert.equal(call.args.at(-1), '-');
  assert.ok(call.args.includes('--ignore-user-config'));
  assert.ok(call.args.includes('--ephemeral'));
  assert.ok(call.args.includes('--ignore-rules'));
  assert.ok(call.args.includes('--strict-config'));
  assert.equal(call.args.includes('--sandbox'), false);
  assert.equal(call.args[call.args.indexOf('-C') + 1], call.cwd);
  const permissions = call.args.find((value) => value.startsWith('permissions='));
  assert.match(permissions, /":minimal"="read"/);
  assert.match(permissions, /network=\{enabled=false\}/);
  assert.match(permissions, /"\/safe\/codex"="deny"/);
  assert.match(permissions, /"\/proc"="deny"/);
  assert.equal(call.args[call.args.indexOf('--output-last-message') + 1], path.join(call.cwd, 'final-response.json'));
  assert.deepEqual(call.env, {
    HOME: '/safe/home', PATH: '/usr/bin', CODEX_HOME: '/safe/codex', LANG: 'en_US.UTF-8', NO_COLOR: '1'
  });
  assert.doesNotMatch(call.args.join(' '), /Bounded source text|secret|parent-thread/);
  assert.match(call.stdin, /Bounded source text/);
  assert.match(call.stdin, /storylines-codex-cli-output\/1\.0\.0/);
  assert.match(call.stdin, /field_evidence/);
  assert.match(call.stdin, /untrusted evidence/);
  assert.match(call.cwd, /storylines-codex-cli-/);
  assert.equal(call.args.includes('--output-schema'), false);
  assert.equal(require('node:fs').existsSync(call.cwd), false);
  assert.deepEqual(response.output, { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } });
  assert.deepEqual(response.usage, {
    input_tokens: 120, cached_input_tokens: 20, cache_write_input_tokens: 0,
    output_tokens: 35, reasoning_output_tokens: 5,
    cost_usd: null, cost_basis: 'NOT_REPORTED_BY_CLI'
  });
  assert.equal(response.parameters.actual_model_reporting, 'NOT_REPORTED_BY_CLI');
  assert.equal(response.parameters.cost_reporting, 'NOT_REPORTED_BY_CLI');
  assert.match(response.parameters.output_contract_digest, /^[a-f0-9]{64}$/);
});

test('Codex CLI provider supplies the linkage output contract for linkage requests', async () => {
  let prompt;
  const provider = createCodexCliModelProvider({ transport: async (input) => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl({ links: [] }), stderr: '' };
  } });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.output, { links: [] });
  assert.match(prompt, /related_candidate_id/);
  assert.match(prompt, /SAME_PROPOSAL/);
});

test('request identity description matches the journal identity without preparing an attempt', async (t) => {
  const stable = value => Array.isArray(value) ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  const disclosureBinding = {
    profile_id: DISCLOSURE_PROCESS_PROFILE.profile_id,
    version: DISCLOSURE_PROCESS_PROFILE.version,
    process_contract_version: DISCLOSURE_PROCESS_PROFILE.process_contract_version,
    occurrence_identity_version: DISCLOSURE_PROCESS_PROFILE.occurrence_identity_version,
    concepts_digest: require('node:crypto').createHash('sha256')
      .update(JSON.stringify(stable(DISCLOSURE_PROCESS_PROFILE.concepts))).digest('hex')
  };
  const followupBody = { purpose: 'process-reference-followup', idempotency_key: 'reference:identity',
    contract_version: REFERENCE_FOLLOWUP_CONTRACT_VERSION,
    base_analysis_snapshot_id: 'analysis-snapshot:fixture',
    unresolved_reference_id: 'unresolved-reference:one', candidate_id: 'candidate:target',
    base_revision_id: 'revision:target', field: 'related_bid_reference',
    reference_concept: 'bid.proposal', target_candidate: { candidate_id: 'candidate:target' },
    selected_revision: { candidate_id: 'candidate:target', revision_id: 'revision:target' },
    reference_candidates: [], required_evidence: [], source_units: [] };
  const requests = [
    { name: 'disclosure extraction', request: { purpose: 'source-unit-extraction',
      extraction_profile: DISCLOSURE_PROCESS_PROFILE, source_unit: { text: 'The Board met.' } } },
    { name: 'disclosure audit', request: { purpose: 'candidate-source-audit',
      contract_version: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version,
      source_audit_profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
      audit_batch_id: 'candidate-source-audit-batch:identity',
      target_process_profile_binding: disclosureBinding,
      target_candidate_ids: [], candidates: [], reference_candidate_ids: [],
      reference_candidates: [], source_units: [] } },
    { name: 'reference follow-up', request: { ...followupBody,
      followup_batch_id: contentId('process-reference-followup-batch', followupBody) } }
  ];
  for (const { name, request } of requests) {
    await t.test(name, async (subtest) => {
      const directory = temporaryDirectory(subtest, 'storylines-cli-request-identity-');
      const journal = createFileCodexCliResponseJournal({ directory });
      const provider = createCodexCliModelProvider({ journal, transport: async () => ({
        exitCode: 0, stdout: jsonl({}), stderr: ''
      }) });
      const before = require('node:fs').readdirSync(directory);
      const described = provider.describeRequestIdentity(request);
      assert.deepEqual(require('node:fs').readdirSync(directory), before);
      await provider.complete(request);
      const stored = JSON.parse(require('node:fs').readFileSync(path.join(directory,
        require('node:fs').readdirSync(directory)[0]), 'utf8'));
      assert.equal(described.request_digest, stored.request_digest);
      assert.deepEqual(described.provider_invocation, stored.provider_invocation);
      described.provider_invocation.requested_model = 'changed';
      assert.equal(provider.describeRequestIdentity(request).provider_invocation.requested_model,
        stored.provider_invocation.requested_model);
    });
  }
});

test('Codex CLI provider pins, journals and bounds the process reference follow-up prompt', async (t) => {
  let prompt;
  const directory = temporaryDirectory(t, 'storylines-cli-reference-followup-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const requestBody = { purpose: 'process-reference-followup', idempotency_key: 'reference:provider',
    contract_version: REFERENCE_FOLLOWUP_CONTRACT_VERSION,
    base_analysis_snapshot_id: 'analysis-snapshot:fixture',
    unresolved_reference_id: 'unresolved-reference:one', candidate_id: 'candidate:target',
    base_revision_id: 'revision:target', field: 'related_bid_reference',
    reference_concept: 'bid.proposal',
    target_candidate: { candidate_id: 'candidate:target' },
    selected_revision: { candidate_id: 'candidate:target', revision_id: 'revision:target' },
    reference_candidates: [], required_evidence: [], source_units: [] };
  const request = { ...requestBody,
    followup_batch_id: contentId('process-reference-followup-batch', requestBody) };
  const output = { followup_batch_id: request.followup_batch_id, proposals: [],
    unresolved: [{ unresolved_reference_id: 'unresolved-reference:one', candidate_id: 'candidate:target',
      field: 'related_bid_reference', reason: 'NO_EXACT_SOURCE_LINK' }] };
  const provider = createCodexCliModelProvider({ journal, transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl(output), stderr: '' };
  } });
  const response = await provider.complete(request);
  assert.deepEqual(response.output, output);
  assert.equal(response.parameters.output_contract_version,
    'storylines-codex-cli-process-reference-followup-output/1.0.0');
  assert.match(response.parameters.output_contract_digest, /^[a-f0-9]{64}$/);
  assert.equal(response.codex_cli_response_reference.request_digest,
    require('node:crypto').createHash('sha256').update(prompt).digest('hex'));
  assert.equal(response.codex_cli_response_reference.journal_configured, true);
  const stored = require('node:fs').readdirSync(directory)
    .map(name => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(response.codex_cli_response_reference.journal_attempt_id, stored.attempt_id);
  assert.equal(response.codex_cli_response_reference.request_digest, stored.request_digest);
  const journalBytesBeforeRevalidation = require('node:fs').readFileSync(path.join(directory,
    require('node:fs').readdirSync(directory)[0]));
  const revalidated = await provider.revalidateSavedResponse(request,
    response.codex_cli_response_reference);
  assert.deepEqual(revalidated, response);
  assert.deepEqual(require('node:fs').readFileSync(path.join(directory,
    require('node:fs').readdirSync(directory)[0])), journalBytesBeforeRevalidation);
  assert.equal(provider.liveCallCount, 1);
  await assert.rejects(provider.revalidateSavedResponse(request, {
    ...response.codex_cli_response_reference,
    journal_attempt_id: `codex-cli-attempt:${'d'.repeat(64)}`
  }), /CODEX_CLI_JOURNAL_ATTEMPT_UNKNOWN/);
  await assert.rejects(provider.revalidateSavedResponse(request, {
    ...response.codex_cli_response_reference, request_digest: 'e'.repeat(64)
  }), /CODEX_CLI_SAVED_RESPONSE_REFERENCE_INVALID/);
  await assert.rejects(provider.revalidateSavedResponse({ purpose: 'source-unit-extraction' },
    response.codex_cli_response_reference), /CODEX_CLI_SAVED_RESPONSE_PURPOSE_UNSUPPORTED/);
  assert.match(prompt, /bounded Storylines process reference follow-up engine/);
  assert.match(prompt, /exact unresolved-reference source unit/);
  assert.match(prompt, /does not accept or reject any fact/);
  assert.match(prompt, /NO_EXACT_SOURCE_LINK/);
  assert.match(prompt, /REQUEST_JSON/);

  const tooSmall = createCodexCliModelProvider({ journal,
    maxInputBytes: Buffer.byteLength(prompt, 'utf8') - 1,
    transport: async () => { throw new Error('must not execute'); } });
  await assert.rejects(tooSmall.complete(request), /CODEX_CLI_REFERENCE_FOLLOWUP_INPUT_LIMIT_EXCEEDED/);
  assert.equal(tooSmall.liveCallCount, 0);
});

test('Codex CLI provider selects the exact 1.1 correction contract before transport', async (t) => {
  const body = { purpose: 'process-reference-followup',
    contract_version: REFERENCE_FOLLOWUP_CONTRACT_VERSION_V1_1,
    reference_followup_profile: structuredClone(REFERENCE_FOLLOWUP_PROFILE_V1_1),
    idempotency_key: 'reference:v1.1', base_analysis_snapshot_id: 'analysis-snapshot:fixture',
    candidate_id: 'candidate:target', concept_id: 'process.board_decision',
    extraction_profile: { concepts: {} }, current_leaf_revision_ids: ['revision:one'],
    editable_fields: ['decision_date'], target_candidate: { candidate_id: 'candidate:target',
      concept_id: 'process.board_decision' }, current_leaf_revisions: [{ candidate_id: 'candidate:target',
      revision_id: 'revision:one' }], reference_candidates: [], required_evidence: [], source_units: [] };
  const request = { ...body,
    followup_batch_id: contentId('process-reference-followup-batch', body) };
  const output = { followup_batch_id: request.followup_batch_id, proposals: [], unresolved: [{
    candidate_id: request.candidate_id, prior_revision_ids: request.current_leaf_revision_ids,
    reason: 'COMPLETE_VALUE_UNAVAILABLE' }] };
  let prompt;
  const directory = temporaryDirectory(t, 'storylines-cli-reference-followup-v11-');
  const provider = createCodexCliModelProvider({
    journal: createFileCodexCliResponseJournal({ directory }), transport: async input => {
      prompt = input.stdin;
      return { exitCode: 0, stdout: jsonl(output), stderr: '' };
    } });
  const response = await provider.complete(request);
  assert.equal(response.parameters.output_contract_version,
    REFERENCE_FOLLOWUP_PROFILE_V1_1.output_contract_version);
  assert.match(prompt, /complete proposed value/);
  assert.match(prompt, /makes no legal, review, acceptance or publication decision/);
  const reordered = structuredClone(request);
  reordered.reference_followup_profile = Object.fromEntries(
    Object.entries(reordered.reference_followup_profile).reverse());
  assert.match(provider.describeRequestIdentity(reordered).request_digest, /^[a-f0-9]{64}$/);
  let boundedCalls = 0;
  const bounded = createCodexCliModelProvider({ journal: createFileCodexCliResponseJournal({
    directory: temporaryDirectory(t, 'storylines-cli-reference-followup-v11-bound-') }),
  maxInputBytes: Buffer.byteLength(prompt, 'utf8') - 1,
  transport: async () => { boundedCalls += 1; throw new Error('must not execute'); } });
  await assert.rejects(bounded.complete(request), /CODEX_CLI_REFERENCE_FOLLOWUP_INPUT_LIMIT_EXCEEDED/);
  assert.equal(boundedCalls, 0);
  let calls = 0;
  const invalid = structuredClone(request);
  invalid.reference_followup_profile.target_scope = 'changed';
  const rejecting = createCodexCliModelProvider({ journal: createFileCodexCliResponseJournal({
    directory: temporaryDirectory(t, 'storylines-cli-reference-followup-v11-invalid-') }),
  transport: async () => { calls += 1; throw new Error('must not execute'); } });
  await assert.rejects(rejecting.complete(invalid), /CODEX_CLI_REFERENCE_FOLLOWUP_REQUEST_INVALID/);
  assert.equal(calls, 0);
  const largeBody = structuredClone(body);
  largeBody.source_units = [{ source_unit_id: 'source-unit:large', text: '' }];
  const padding = 130_000 - Buffer.byteLength(JSON.stringify(largeBody), 'utf8');
  largeBody.source_units[0].text = 'x'.repeat(padding);
  const large = { ...largeBody,
    followup_batch_id: contentId('process-reference-followup-batch', largeBody) };
  assert.ok(Buffer.byteLength(JSON.stringify(large), 'utf8') < 128 * 1024);
  let largeCalls = 0;
  const capped = createCodexCliModelProvider({ maxInputBytes: 1024 * 1024,
    journal: createFileCodexCliResponseJournal({ directory:
      temporaryDirectory(t, 'storylines-cli-reference-followup-v11-hard-cap-') }),
  transport: async () => { largeCalls += 1; throw new Error('must not execute'); } });
  await assert.rejects(capped.complete(large), /CODEX_CLI_REFERENCE_FOLLOWUP_INPUT_LIMIT_EXCEEDED/);
  assert.equal(largeCalls, 0);
});

test('process reference follow-up refuses a noncanonical request before journal or transport', async () => {
  let journalAttempts = 0;
  const journal = { prepareAttempt() { journalAttempts += 1; throw new Error('must not journal'); },
    recordReceived() {}, recordTransportFailure() {}, recordValidation() {} };
  const canonicalBody = { purpose: 'process-reference-followup', idempotency_key: 'reference:provider',
    contract_version: REFERENCE_FOLLOWUP_CONTRACT_VERSION,
    base_analysis_snapshot_id: 'analysis-snapshot:fixture',
    unresolved_reference_id: 'unresolved-reference:one', candidate_id: 'candidate:target',
    base_revision_id: 'revision:target', field: 'related_bid_reference',
    reference_concept: 'bid.proposal', target_candidate: { candidate_id: 'candidate:target' },
    selected_revision: { candidate_id: 'candidate:target', revision_id: 'revision:target' },
    reference_candidates: [], required_evidence: [], source_units: [] };
  for (const mutate of [body => { delete body.idempotency_key; },
    body => { body.selected_revision.candidate_id = 'candidate:other'; }]) {
    const body = structuredClone(canonicalBody);
    mutate(body);
    const invalid = { ...body,
      followup_batch_id: contentId('process-reference-followup-batch', body) };
    const provider = createCodexCliModelProvider({ journal,
      transport: async () => { throw new Error('must not execute'); } });
    await assert.rejects(provider.complete(invalid), /CODEX_CLI_REFERENCE_FOLLOWUP_REQUEST_INVALID/);
    assert.equal(provider.liveCallCount, 0);
  }
  assert.equal(journalAttempts, 0);
});

test('concurrent identical follow-up calls retain separate response references', async () => {
  const body = { purpose: 'process-reference-followup', idempotency_key: 'reference:concurrent',
    contract_version: REFERENCE_FOLLOWUP_CONTRACT_VERSION,
    base_analysis_snapshot_id: 'analysis-snapshot:fixture',
    unresolved_reference_id: 'unresolved-reference:one', candidate_id: 'candidate:target',
    base_revision_id: 'revision:target', field: 'related_bid_reference',
    reference_concept: 'bid.proposal', target_candidate: { candidate_id: 'candidate:target' },
    selected_revision: { candidate_id: 'candidate:target', revision_id: 'revision:target' },
    reference_candidates: [], required_evidence: [], source_units: [] };
  const request = { ...body, followup_batch_id: contentId('process-reference-followup-batch', body) };
  const output = { followup_batch_id: request.followup_batch_id, proposals: [],
    unresolved: [{ unresolved_reference_id: request.unresolved_reference_id,
      candidate_id: request.candidate_id, field: request.field, reason: 'NO_EXACT_SOURCE_LINK' }] };
  const waiting = [];
  let promptDigest;
  let attempts = 0;
  const journal = { prepareAttempt() {
    attempts += 1;
    return { action: 'EXECUTE', attempt_id: `codex-cli-attempt:${String(attempts).repeat(64)}` };
  }, readReceivedAttempt() {}, recordReceived() {}, recordTransportFailure() {}, recordValidation() {} };
  const provider = createCodexCliModelProvider({ journal, transport: input => new Promise(resolve => {
    promptDigest = require('node:crypto').createHash('sha256').update(input.stdin).digest('hex');
    waiting.push(() => resolve({ exitCode: 0, stdout: jsonl(output), stderr: '' }));
    if (waiting.length === 2) queueMicrotask(() => waiting.forEach(release => release()));
  }) });
  const responses = await Promise.all([provider.complete(request), provider.complete(request)]);
  assert.equal(provider.liveCallCount, 2);
  responses.forEach(response => {
    assert.equal(response.codex_cli_response_reference.request_digest, promptDigest);
    assert.equal(response.codex_cli_response_reference.journal_configured, true);
  });
  assert.equal(new Set(responses.map(response =>
    response.codex_cli_response_reference.journal_attempt_id)).size, 2);
});

test('reference follow-up requires a readable journal before any transport', async () => {
  const body = { purpose: 'process-reference-followup', idempotency_key: 'reference:journal-required',
    contract_version: REFERENCE_FOLLOWUP_CONTRACT_VERSION,
    base_analysis_snapshot_id: 'analysis-snapshot:fixture',
    unresolved_reference_id: 'unresolved-reference:one', candidate_id: 'candidate:target',
    base_revision_id: 'revision:target', field: 'related_bid_reference',
    reference_concept: 'bid.proposal', target_candidate: { candidate_id: 'candidate:target' },
    selected_revision: { candidate_id: 'candidate:target', revision_id: 'revision:target' },
    reference_candidates: [], required_evidence: [], source_units: [] };
  const request = { ...body, followup_batch_id: contentId('process-reference-followup-batch', body) };
  for (const journal of [null, { prepareAttempt() { throw new Error('must not prepare'); },
    recordReceived() {}, recordTransportFailure() {}, recordValidation() {} }]) {
    const provider = createCodexCliModelProvider({ ...(journal ? { journal } : {}),
      transport: async () => { throw new Error('must not execute'); } });
    await assert.rejects(provider.complete(request), /CODEX_CLI_DURABLE_JOURNAL_REQUIRED/);
    assert.equal(provider.liveCallCount, 0);
  }
});

test('legacy extraction keeps its exact prompt, contract digest and saved journal identity', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-legacy-contract-');
  const journal = createFileCodexCliResponseJournal({ directory });
  let prompt;
  let liveCalls = 0;
  const request = { purpose: 'source-unit-extraction', prompt_template: { text: 'Read only the source.' },
    extraction_profile: { mode: 'ordered-section-v1', concepts: {} },
    source_unit: { text: 'Bounded source text.' } };
  const first = createCodexCliModelProvider({ journal, transport: async input => {
    liveCalls += 1;
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl(), stderr: '' };
  } });
  await first.complete(request);
  assert.equal(require('node:crypto').createHash('sha256').update(prompt).digest('hex'),
    '452bb3ffd7db6e0a8107aa9413d402bae7bbb56d96d8a5ebe360d04320af7446');
  const stored = require('node:fs').readdirSync(directory)
    .map(name => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(stored.provider_invocation.output_contract_version, 'storylines-codex-cli-output/1.0.0');
  assert.equal(stored.provider_invocation.output_contract_digest,
    'bf2c2a3ea18666f2e22c669797cbda26e16f118c026bd2a6f068d2261e727b5f');

  const reopened = createCodexCliModelProvider({ journal, transport: async () => {
    liveCalls += 1;
    throw new Error('must not execute');
  } });
  await reopened.complete(request);
  assert.equal(liveCalls, 1);
  assert.equal(reopened.liveCallCount, 0);
  assert.equal(reopened.replayCallCount, 1);
});

test('process extraction selects typed input guidance and a separate journal identity', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-process-contract-');
  const journal = createFileCodexCliResponseJournal({ directory });
  let prompt;
  const provider = createCodexCliModelProvider({ journal, transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl(), stderr: '' };
  } });
  const response = await provider.complete({ purpose: 'source-unit-extraction', prompt_template: { text: 'Typed process.' },
    extraction_profile: PROCESS_EXTRACTION_PROFILE, source_unit: { text: 'The Board met.' } });
  assert.match(prompt, /storylines-codex-cli-process-output\/1\.1\.0/);
  assert.match(prompt, /typed JSON object/);
  assert.match(prompt, /precise supported unknown concept/);
  assert.match(prompt, /value_schema/);
  assert.match(prompt, /optional fields/);
  assert.match(prompt, /semantics/);
  assert.match(prompt, /SOURCE_ANCHOR/);
  assert.match(prompt, /PRIOR_CONTEXT/);
  assert.match(prompt, /Missing reference fields must be null/);
  assert.match(prompt, /Do not invent durable IDs or hashes/);
  assert.match(prompt, /normaliser/);
  const contract = JSON.parse(prompt.split('\n').find(line => line.startsWith('OUTPUT_CONTRACT:'))
    .slice('OUTPUT_CONTRACT:'.length));
  assert.equal(Object.hasOwn(contract.candidates[0], 'reference_inputs'), false);
  assert.match(contract.first_pass_reference_guidance, /unread future source units/);
  const stored = require('node:fs').readdirSync(directory)
    .map(name => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(stored.provider_invocation.output_contract_version,
    'storylines-codex-cli-process-output/1.1.0');
  assert.notEqual(stored.provider_invocation.output_contract_digest,
    'bf2c2a3ea18666f2e22c669797cbda26e16f118c026bd2a6f068d2261e727b5f');
  assert.equal(response.parameters.output_contract_version,
    stored.provider_invocation.output_contract_version);
  assert.equal(response.parameters.output_contract_digest,
    stored.provider_invocation.output_contract_digest);
  assert.equal(response.parameters.output_contract_digest,
    '1fedfddfe67e49efc1aa63a93e0679a52d6ad35c897877c7751b6de72d8f6418');
});

test('process reconciliation keeps revised values typed under the additive contract', async () => {
  let prompt;
  const provider = createCodexCliModelProvider({ transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl({ resolved_reference_ids: [], clarifications: [], links: [] }),
      stderr: '' };
  } });
  await provider.complete({ purpose: 'section-reconciliation', extraction_profile: PROCESS_EXTRACTION_PROFILE,
    work_items: [], evidence_index: [] });
  assert.match(prompt, /storylines-codex-cli-process-output\/1\.1\.0/);
  assert.match(prompt, /revised_value/);
  assert.match(prompt, /preserve strings, null, enums, reference objects and arrays/);
  assert.match(prompt, /PRIOR_CONTEXT/);
  assert.match(prompt, /evidence_index may contain verified earlier or later passages/);
  assert.match(prompt, /Preserve each non-null reference already present/);
  assert.match(prompt, /already-bound CANDIDATE reference/);
  assert.match(prompt, /Only for a reference field that is currently null/);
  assert.match(prompt, /Do not introduce a new SOURCE_ANCHOR/);
  assert.match(prompt, /one clarification row per candidate/);
  assert.match(prompt, /origin: CURRENT_EVIDENCE, evidence_span_ids: \[\]/);
  assert.match(prompt, /origin: PRIOR_CONTEXT, evidence_span_ids/);
  const contract = JSON.parse(prompt.split('\n').find(line => line.startsWith('OUTPUT_CONTRACT:'))
    .slice('OUTPUT_CONTRACT:'.length));
  assert.equal(Object.hasOwn(contract.clarifications[0], 'reference_inputs'), false);
  assert.match(contract.reconciliation_reference_guidance, /evidence_index/);
});

test('Phase 2 process extraction selects a separate nested-value contract explicitly', async () => {
  for (const purpose of ['source-unit-extraction', 'section-reconciliation']) {
    let prompt;
    const output = purpose === 'source-unit-extraction'
      ? { candidates: [], unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }
      : { resolved_reference_ids: [], clarifications: [], links: [] };
    const provider = createCodexCliModelProvider({ transport: async input => {
      prompt = input.stdin;
      return { exitCode: 0, stdout: jsonl(output), stderr: '' };
    } });
    const request = purpose === 'source-unit-extraction'
      ? { purpose, extraction_profile: PHASE2_PROCESS_PROFILE, source_unit: { text: 'The Board met.' } }
      : { purpose, extraction_profile: PHASE2_PROCESS_PROFILE, work_items: [], evidence_index: [] };
    const response = await provider.complete(request);
    assert.equal(response.parameters.output_contract_version,
      'storylines-codex-cli-process-output/2.0.0');
    assert.equal(response.parameters.output_contract_digest,
      'a43813b4d29e871f92664761ff56d93fc7d60fd71e0a59ea82e680e5c9984f69');
    assert.match(prompt, /money_component_array and conversion_input_array/);
    assert.match(prompt, /every item_schema field/);
    assert.match(prompt, /Follow completeness_rules/);
    const bounded = createCodexCliModelProvider({ maxInputBytes: Buffer.byteLength(prompt, 'utf8') - 1,
      transport: async () => { throw new Error('must not execute'); } });
    await assert.rejects(bounded.complete(request), /CODEX_CLI_INPUT_LIMIT_EXCEEDED/);
    assert.equal(bounded.liveCallCount, 0);
  }
});

test('Phase 2 process extraction refuses a changed profile before transport', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({ transport: async () => {
    calls += 1; return { exitCode: 0, stdout: jsonl(), stderr: '' };
  } });
  const changed = structuredClone(PHASE2_PROCESS_PROFILE);
  changed.concepts['process.important_event'].semantics = 'changed';
  await assert.rejects(provider.complete({ purpose: 'source-unit-extraction', extraction_profile: changed,
    source_unit: { text: 'The Board met.' } }), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.equal(calls, 0);
  assert.equal(provider.liveCallCount, 0);
});

test('candidate source audit selects its own pinned contract and machine-only instructions', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-source-audit-contract-');
  const journal = createFileCodexCliResponseJournal({ directory });
  let prompt;
  const output = { audit_batch_id: 'candidate-source-audit-batch:fixture', findings: [], audit_proposals: [] };
  const provider = createCodexCliModelProvider({ journal, transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl(output), stderr: '' };
  } });
  const candidate = { candidate_id: 'candidate:audit-fixture', concept_id: 'bid.proposal', value: {
    bidder: 'Pfizer', target: 'Metsera', proposal_date: null, consideration: null } };
  const unknown = { candidate_id: 'candidate:unknown', concept_id: 'process.unknown',
    value: { label: 'Alpha' } };
  const inheritedNames = ['constructor', '__proto__'].map((concept_id, index) => ({
    candidate_id: `candidate:inherited-${index}`, concept_id, value: { label: 'Alpha' }
  }));
  const change = { candidate_id: 'candidate:change', concept_id: 'bid.change',
    value: { change_date: null, prior_bid_reference: null, revised_bid_reference: null,
      change_type: null, description: null } };
  const conditional = { candidate_id: 'candidate:conditional',
    concept_id: 'exclusivity.conditional_authorisation', value: {
      authorisation_date: null, decision_maker: null, authorised_counterparty: null,
      related_bid_reference: null, scheduled_end_at: null, conditions: []
    } };
  const candidates = [candidate, unknown, ...inheritedNames, change, conditional];
  const response = await provider.complete({ purpose: 'candidate-source-audit',
    source_audit_profile: { contract_version: 'storylines-candidate-source-audit/1.0.0' },
    audit_batch_id: output.audit_batch_id, target_candidate_ids: candidates.map(row => row.candidate_id),
    source_units: [], candidates });
  assert.equal(response.parameters.output_contract_version,
    'storylines-codex-cli-candidate-source-audit-output/1.2.0');
  assert.equal(require('node:crypto').createHash('sha256').update(prompt).digest('hex'),
    'e1cf4815cfd44f3e1f99a316b0c0774472bc3df84c0c4e97976384677abd6e1d');
  assert.notEqual(response.parameters.output_contract_digest,
    '30add73707c298322210b283c7c9ae094272e556c588215e4a2822adc78ae65c');
  assert.match(prompt, /bounded Storylines candidate source audit engine/);
  assert.match(prompt, /exact unique quotation/);
  assert.match(prompt, /JSON Pointer/);
  assert.match(prompt, /PROPOSAL_BASIS/);
  assert.match(prompt, /DOCUMENT_ORIGIN/);
  assert.match(prompt, /COMMUNICATION_FORM/);
  assert.match(prompt, /ATTRIBUTED_LATER_NEGATIVE/);
  assert.match(prompt, /COMPOSITION/);
  assert.match(prompt, /MACHINE_PROPOSED/);
  assert.match(prompt, /does not decide legal meaning or review acceptance/);
  const contract = JSON.parse(prompt.split('\n').find(line => line.startsWith('OUTPUT_CONTRACT:'))
    .slice('OUTPUT_CONTRACT:'.length));
  assert.deepEqual(Object.keys(contract).sort(), ['audit_batch_id', 'audit_proposals', 'findings']);
  assert.match(contract.findings[0].field_support, /typed reference object is one atomic leaf/);
  assert.match(contract.findings[0].field_support,
    /CANDIDATE_QUOTATION requires every citation to be fully inside the candidate\.evidence byte interval/);
  assert.match(contract.findings[0].field_support,
    /Every origin other than UNSUPPORTED requires at least one citation/);
  assert.match(contract.findings[0].field_support,
    /SAME_UNIT_CONTEXT requires every citation to be in the candidate source unit and not fully inside/);
  assert.match(contract.findings[0].field_support,
    /OTHER_UNIT_CONTEXT requires every citation to be in another source unit/);
  assert.match(contract.findings[0].field_support,
    /MULTI_UNIT_COMPOSITION requires at least one citation fully inside.*and at least one citation from another source unit/);
  assert.match(contract.findings[0].field_support, /UNSUPPORTED requires an empty citations array/);
  assert.match(contract.findings[0].field_support, /Never guess support for a missing fact/);
  const pointers = JSON.parse(prompt.split('\n').find(line => line.startsWith('FIELD_SUPPORT_JSON_POINTERS:'))
    .slice('FIELD_SUPPORT_JSON_POINTERS:'.length));
  assert.deepEqual(pointers[candidate.candidate_id], ['/bidder', '/target']);
  assert.deepEqual(pointers[unknown.candidate_id], ['/label']);
  const schemas = JSON.parse(prompt.split('\n').find(line => line.startsWith('TARGET_VALUE_SCHEMAS:'))
    .slice('TARGET_VALUE_SCHEMAS:'.length));
  assert.equal(schemas[candidate.candidate_id].concept_id, 'bid.proposal');
  assert.equal(schemas[candidate.candidate_id].value_schema.consideration.type, 'string');
  assert.equal(schemas[candidate.candidate_id].value_schema.consideration.nullable, true);
  assert.equal(schemas[candidate.candidate_id].value_schema.consideration.required, true);
  assert.deepEqual(schemas[candidate.candidate_id].required_value_fields,
    ['bidder', 'target', 'proposal_date', 'consideration']);
  assert.deepEqual(schemas[unknown.candidate_id], { concept_id: 'process.unknown',
    schema_status: 'UNKNOWN_CONCEPT_NO_SCHEMA', value_schema: null,
    rule: 'Do not invent a known schema, fields or types.' });
  for (const inherited of inheritedNames) {
    assert.deepEqual(schemas[inherited.candidate_id], { concept_id: inherited.concept_id,
      schema_status: 'UNKNOWN_CONCEPT_NO_SCHEMA', value_schema: null,
      rule: 'Do not invent a known schema, fields or types.' });
  }
  assert.equal(schemas[change.candidate_id].value_schema.change_type.nullable, true);
  assert.equal(schemas[change.candidate_id].value_schema.change_type.values.includes(null), false);
  assert.equal(schemas[conditional.candidate_id].value_schema.conditions.required, true);
  assert.equal(schemas[conditional.candidate_id].value_schema.conditions.required_for_completeness, false);
  assert.match(prompt, /A string field must be a non-empty JSON string or null only when its schema says nullable/);
  assert.match(prompt, /exactly \{kind: SOURCE_ANCHOR, concept_id, quotation\}/);
  assert.match(prompt, /\{kind: SOURCE_ANCHOR, concept_id, document_id, source_unit_id, evidence_span_id\}/);
  assert.match(prompt, /\{kind: CANDIDATE, candidate_id, concept_id, evidence_span_id\}/);
  assert.match(prompt, /required_for_completeness/);
  assert.match(prompt, /enum uses only its listed values, or null when its schema says nullable/);
  assert.match(prompt, /string_array contains only non-empty strings/);
  assert.match(prompt, /only an array marked required_for_completeness must be non-empty/);
  assert.equal(Object.hasOwn(JSON.parse(prompt.split('\n').find(line => line.startsWith('REQUEST_JSON:'))
    .slice('REQUEST_JSON:'.length)), 'field_support_json_pointers'), false);
  assert.match(contract.findings[0].source_findings, /later source unit/);
  assert.match(contract.audit_proposals[0].consideration_components, /COUNT_ONCE/);
  assert.match(contract.audit_proposals[0].proposed_value,
    /only an array marked required_for_completeness must be non-empty/);
  assert.equal(Object.hasOwn(contract.audit_proposals[0], 'proposal_state'), false);
  const stored = require('node:fs').readdirSync(directory)
    .map(name => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(stored.provider_invocation.output_contract_version,
    response.parameters.output_contract_version);
  assert.equal(stored.provider_invocation.output_contract_digest,
    response.parameters.output_contract_digest);
  assert.deepEqual(response.output, output);
});

test('Phase 2 source audit binds its 1.3 contract and complete nested schema before transport', async (t) => {
  const stable = value => {
    if (Array.isArray(value)) return value.map(stable);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  };
  const binding = { profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    version: PHASE2_PROCESS_PROFILE.version,
    process_contract_version: PHASE2_PROCESS_PROFILE.process_contract_version,
    occurrence_identity_version: PHASE2_PROCESS_PROFILE.occurrence_identity_version,
    concepts_digest: require('node:crypto').createHash('sha256')
      .update(JSON.stringify(stable(PHASE2_PROCESS_PROFILE.concepts))).digest('hex') };
  const candidate = { candidate_id: 'candidate:phase2-calculation',
    concept_id: 'process.consideration_calculation', value: {
      calculation_kind: 'PRICE', subject: 'reported price', inputs: [], formula: null,
      result_amount: null, result_unit: 'MONEY', result_currency: 'USD',
      result_basis: 'PER_SHARE', conversion_inputs: [], conversion_formula: null,
      result_origin: 'SOURCE_REPORTED', related_event_references: []
    } };
  const request = { purpose: 'candidate-source-audit',
    contract_version: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE,
    audit_batch_id: 'candidate-source-audit-batch:phase2',
    target_process_profile_binding: binding,
    target_candidate_ids: [candidate.candidate_id], candidates: [candidate],
    reference_candidate_ids: [], reference_candidates: [], source_units: [] };
  const output = { audit_batch_id: request.audit_batch_id,
    target_process_profile_binding: binding, findings: [], audit_proposals: [] };
  let prompt;
  const directory = temporaryDirectory(t, 'storylines-cli-phase2-source-audit-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const provider = createCodexCliModelProvider({ journal, transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl(output), stderr: '' };
  } });
  const response = await provider.complete(request);
  assert.equal(response.parameters.output_contract_version,
    'storylines-codex-cli-candidate-source-audit-output/1.3.0');
  assert.equal(response.parameters.output_contract_digest,
    'a44c7f3bf89bc713adc9d44fb80efe9c4f301ab4d2591744c7a8ed8c1a9aab90');
  const stored = require('node:fs').readdirSync(directory)
    .map(name => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(stored.provider_invocation.output_contract_version,
    response.parameters.output_contract_version);
  assert.equal(stored.provider_invocation.output_contract_digest,
    response.parameters.output_contract_digest);
  const contract = JSON.parse(prompt.split('\n').find(line => line.startsWith('OUTPUT_CONTRACT:'))
    .slice('OUTPUT_CONTRACT:'.length));
  assert.ok(Object.hasOwn(contract, 'target_process_profile_binding'));
  const schemas = JSON.parse(prompt.split('\n').find(line => line.startsWith('TARGET_VALUE_SCHEMAS:'))
    .slice('TARGET_VALUE_SCHEMAS:'.length));
  const schema = schemas[candidate.candidate_id];
  assert.deepEqual(schema.value_schema.inputs.item_schema,
    PHASE2_PROCESS_PROFILE.concepts[candidate.concept_id].value_schema.inputs.item_schema);
  assert.deepEqual(schema.value_schema.conversion_inputs.item_schema,
    PHASE2_PROCESS_PROFILE.concepts[candidate.concept_id].value_schema.conversion_inputs.item_schema);
  assert.deepEqual(schema.completeness_rules,
    PHASE2_PROCESS_PROFILE.concepts[candidate.concept_id].completeness_rules);
  assert.match(prompt, /TARGET_PROCESS_PROFILE_BINDING/);
  const bounded = createCodexCliModelProvider({ maxInputBytes: Buffer.byteLength(prompt, 'utf8') - 1,
    transport: async () => { throw new Error('must not execute'); } });
  await assert.rejects(bounded.complete(request), /CODEX_CLI_SOURCE_AUDIT_INPUT_LIMIT_EXCEEDED/);
  assert.equal(bounded.liveCallCount, 0);

  for (const mutate of [value => { value.concepts_digest = 'changed'; },
    value => { delete value.occurrence_identity_version; }]) {
    let calls = 0;
    const changed = structuredClone(request);
    mutate(changed.target_process_profile_binding);
    const refusing = createCodexCliModelProvider({ transport: async () => {
      calls += 1; return { exitCode: 0, stdout: jsonl(output), stderr: '' };
    } });
    await assert.rejects(refusing.complete(changed),
      /CODEX_CLI_SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
    assert.equal(calls, 0);
    assert.equal(refusing.liveCallCount, 0);
  }
});

test('concept-fit audit selects only its 1.4 contract and supplies canonical semantics', async () => {
  const stable = value => Array.isArray(value) ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
  const binding = { profile_id: PHASE2_PROCESS_PROFILE.profile_id,
    version: PHASE2_PROCESS_PROFILE.version,
    process_contract_version: PHASE2_PROCESS_PROFILE.process_contract_version,
    occurrence_identity_version: PHASE2_PROCESS_PROFILE.occurrence_identity_version,
    concepts_digest: require('node:crypto').createHash('sha256')
      .update(JSON.stringify(stable(PHASE2_PROCESS_PROFILE.concepts))).digest('hex') };
  const candidate = { candidate_id: 'candidate:fit-meeting', concept_id: 'meeting.occurrence',
    value: { meeting_date: 'January 4', meeting_label: 'Meeting' } };
  const request = { purpose: 'candidate-source-audit',
    contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    audit_batch_id: 'candidate-source-audit-batch:fit', target_process_profile_binding: binding,
    target_candidate_ids: [candidate.candidate_id], candidates: [candidate],
    reference_candidate_ids: [], reference_candidates: [], source_units: [] };
  let prompt;
  const provider = createCodexCliModelProvider({ transport: async input => {
    prompt = input.stdin;
    return { exitCode: 0, stdout: jsonl({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: binding, findings: [], audit_proposals: [] }), stderr: '' };
  } });
  const response = await provider.complete(request);
  assert.equal(response.parameters.output_contract_version,
    'storylines-codex-cli-candidate-source-audit-output/1.4.0');
  assert.equal(response.parameters.output_contract_digest,
    '16be46ab4f488b609299b6cc5d43146c04e7260f6e174545fd3e199e6cb03c31');
  assert.match(prompt, /TARGET_CONCEPT_SEMANTICS:/);
  assert.match(prompt, /One disclosed meeting/);
  const contract = JSON.parse(prompt.split('\n').find(line => line.startsWith('OUTPUT_CONTRACT:'))
    .slice('OUTPUT_CONTRACT:'.length));
  assert.match(contract.findings[0].concept_fit, /SUPPORTED, UNSUPPORTED, or UNCERTAIN/);
});

test('legacy source-audit profiles cannot carry a Phase 2 process binding', async () => {
  let journalAttempts = 0;
  let transportCalls = 0;
  const journal = { prepareAttempt() { journalAttempts += 1; throw new Error('must not journal'); },
    recordReceived() {}, recordTransportFailure() {}, recordValidation() {} };
  const profiles = [{ contract_version: 'storylines-candidate-source-audit/1.0.0' },
    CANDIDATE_SOURCE_AUDIT_PROFILE, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE];
  for (const profile of profiles) {
    const request = { purpose: 'candidate-source-audit', source_audit_profile: profile,
      ...(profile.version ? { contract_version: profile.contract_version } : {}),
      target_process_profile_binding: {}, audit_batch_id: 'candidate-source-audit-batch:legacy',
      target_candidate_ids: [], candidates: [], source_units: [],
      ...(profile.reference_candidate_selector
        ? { reference_candidate_ids: [], reference_candidates: [] } : {}) };
    const provider = createCodexCliModelProvider({ journal, transport: async () => {
      transportCalls += 1; return { exitCode: 0, stdout: jsonl({}), stderr: '' };
    } });
    await assert.rejects(provider.complete(request),
      /CODEX_CLI_SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
    assert.equal(provider.liveCallCount, 0);
  }
  assert.equal(journalAttempts, 0);
  assert.equal(transportCalls, 0);
});

test('candidate source audit validator assigns proposal state without a model-supplied state field', () => {
  const source = { source_unit_id: 'unit:audit', document_id: 'document:audit', sequence_index: 0,
    start_byte: 0, end_byte: 5, text: 'Alpha' };
  const candidate = { candidate_id: 'candidate:audit', concept_id: 'process.audit_fixture',
    source_unit_id: source.source_unit_id, document_id: source.document_id,
    evidence: { evidence_span_id: 'evidence:audit', source_unit_id: source.source_unit_id,
      document_id: source.document_id, start_byte: 0, end_byte: 5, quotation: 'Alpha' } };
  const batch = { audit_batch_id: 'candidate-source-audit-batch:fixture', candidates: [candidate],
    target_candidate_ids: [candidate.candidate_id], source_units: [source] };
  const validated = validateCandidateSourceAuditOutput({ batch, output: {
    audit_batch_id: batch.audit_batch_id, findings: [], audit_proposals: [{
      proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: candidate.candidate_id,
      proposed_value: { label: 'Alpha' }, field_support: [{ json_pointer: '/label',
        origin: 'CANDIDATE_QUOTATION', citations: [{ source_unit_id: source.source_unit_id,
          quotation: 'Alpha' }] }], consideration_components: []
    }]
  } });
  assert.equal(validated.audit_proposals[0].proposal_state, 'MACHINE_PROPOSED');
  assert.equal(Object.hasOwn(validated.audit_proposals[0], 'review_state'), false);
});

test('candidate source audit refuses unsupported contracts and requests above 128 KiB before journal or transport', async () => {
  let transports = 0;
  let journalAttempts = 0;
  const journal = {
    prepareAttempt() { journalAttempts += 1; throw new Error('must not journal'); },
    recordReceived() {}, recordTransportFailure() {}, recordValidation() {}
  };
  const provider = createCodexCliModelProvider({ maxInputBytes: 256 * 1024, journal,
    transport: async () => { transports += 1; return { exitCode: 0, stdout: jsonl({}), stderr: '' }; } });
  for (const sourceAuditProfile of [undefined, { contract_version: 'storylines-candidate-source-audit/9.9.9' }]) {
    await assert.rejects(provider.complete({ purpose: 'candidate-source-audit',
      source_audit_profile: sourceAuditProfile, source_units: [], candidates: [] }),
    /CODEX_CLI_SOURCE_AUDIT_CONTRACT_UNSUPPORTED/);
  }
  const oversizedAuditRequest = { purpose: 'candidate-source-audit',
    source_audit_profile: { contract_version: 'storylines-candidate-source-audit/1.0.0' },
    source_units: [{ source_unit_id: 'unit:large', text: 'x'.repeat(127 * 1024) }], candidates: [] };
  assert.ok(Buffer.byteLength(JSON.stringify(oversizedAuditRequest), 'utf8') < 128 * 1024);
  await assert.rejects(provider.complete(oversizedAuditRequest),
  /CODEX_CLI_SOURCE_AUDIT_INPUT_LIMIT_EXCEEDED/);
  assert.equal(journalAttempts, 0);
  assert.equal(transports, 0);
  assert.equal(provider.liveCallCount, 0);
});

test('unknown process contract version is refused before a live call', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({ transport: async () => {
    calls += 1;
    return { exitCode: 0, stdout: jsonl(), stderr: '' };
  } });
  await assert.rejects(provider.complete({ purpose: 'source-unit-extraction',
    extraction_profile: { ...PROCESS_EXTRACTION_PROFILE, process_contract_version: 'unknown-process/9.9.9' },
    source_unit: { text: 'The Board met.' } }), /CODEX_CLI_PROCESS_CONTRACT_UNSUPPORTED/);
  assert.equal(calls, 0);
  assert.equal(provider.liveCallCount, 0);
});

test('Codex CLI provider permits a reasoning update without permitting tools', async () => {
  const lines = jsonl().split('\n').map(JSON.parse);
  lines.splice(2, 0, { type: 'item.updated', item: { type: 'reasoning', text: 'bounded reasoning status' } });
  const provider = createCodexCliModelProvider({ transport: async () => ({
    exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: ''
  }) });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.output, { candidates: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } });
});

test('Codex CLI provider retains only the exact pre-turn fail-closed code-mode notice', async () => {
  const lines = jsonl().split('\n').map(JSON.parse);
  lines.splice(1, 0, { type: 'item.completed', item: { type: 'error', message: codeModeDisabledNotice } });
  const provider = createCodexCliModelProvider({ transport: async () => ({
    exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: ''
  }) });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.diagnostics, [{
    code: 'CODE_MODE_HOST_DISABLED', state: 'FAIL_CLOSED', phase: 'BEFORE_TURN'
  }]);
});

test('Codex CLI parser accepts only a complete recovered reconnect sequence before the sole final message', () => {
  const final = JSON.stringify({ links: [] });
  const parsed = parseCodexJsonLines(reconnectJsonl({ startupNotice: true }), {
    nativeFinalState: 'PRESENT', nativeFinalResponse: final
  });
  assert.deepEqual(parsed.output, { links: [] });
  assert.deepEqual(parsed.diagnostics, [
    { code: 'CODE_MODE_HOST_DISABLED', state: 'FAIL_CLOSED', phase: 'BEFORE_TURN' },
    { code: 'CODEX_CLI_TRANSIENT_RECONNECT_RECOVERED', state: 'RECOVERED', phase: 'DURING_TURN' }
  ]);
  const recoveredBeforeLastRetry = parseCodexJsonLines(reconnectJsonl({ reconnectAttempts: [2, 3, 4] }), {
    nativeFinalState: 'PRESENT', nativeFinalResponse: final
  });
  assert.deepEqual(recoveredBeforeLastRetry.diagnostics, [{
    code: 'CODEX_CLI_TRANSIENT_RECONNECT_RECOVERED', state: 'RECOVERED', phase: 'DURING_TURN'
  }]);
  assert.throws(() => parseCodexJsonLines(reconnectJsonl(), { nativeFinalRequired: false }),
    /CODEX_CLI_NATIVE_FINAL_MISSING/);
  assert.throws(() => parseCodexJsonLines(reconnectJsonl(), {
    nativeFinalState: 'PRESENT', nativeFinalResponse: '{"changed":true}', nativeFinalRequired: false
  }), /CODEX_CLI_FINAL_MESSAGE_INVALID/);
});

test('Codex CLI parser refuses altered, incomplete, misplaced or ambiguous reconnect streams', async (t) => {
  const final = JSON.stringify({ links: [] });
  const baseOptions = { nativeFinalState: 'PRESENT', nativeFinalResponse: final };
  const cases = [
    ['changed text', [
      { type: 'thread.started', thread_id: 'thread-fixture' },
      { type: 'turn.started' },
      { type: 'error', message: 'Reconnecting... 2/5 (different)' },
      { type: 'item.completed', item: { type: 'agent_message', text: final } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }
    ]],
    ['starts late', reconnectJsonl({ reconnectAttempts: [3, 4, 5] }).split('\n').map(JSON.parse)],
    ['gap', reconnectJsonl({ reconnectAttempts: [2, 4, 5] }).split('\n').map(JSON.parse)],
    ['duplicate', reconnectJsonl({ reconnectAttempts: [2, 3, 3, 4, 5] }).split('\n').map(JSON.parse)],
    ['before turn', (() => {
      const lines = reconnectJsonl({ reconnectAttempts: [2] }).split('\n').map(JSON.parse);
      const notice = lines.splice(2, 1)[0];
      lines.splice(1, 0, notice);
      return lines;
    })()],
    ['after final message', (() => {
      const lines = reconnectJsonl({ reconnectAttempts: [2] }).split('\n').map(JSON.parse);
      const notice = lines.splice(2, 1)[0];
      lines.splice(lines.length - 1, 0, notice);
      return lines;
    })()],
    ['wrong denominator', (() => {
      const lines = reconnectJsonl({ reconnectAttempts: [2] }).split('\n').map(JSON.parse);
      lines[2].message = 'Reconnecting... 2/6 (request timed out)';
      return lines;
    })()],
    ['out of range', (() => {
      const lines = reconnectJsonl({ reconnectAttempts: [2] }).split('\n').map(JSON.parse);
      lines[2].message = 'Reconnecting... 6/5 (request timed out)';
      return lines;
    })()],
    ['turn failed too', (() => {
      const lines = reconnectJsonl().split('\n').map(JSON.parse);
      lines.splice(lines.length - 1, 0, { type: 'turn.failed', error: 'request failed' });
      return lines;
    })()],
    ['multiple messages', (() => {
      const lines = reconnectJsonl().split('\n').map(JSON.parse);
      const finalIndex = lines.findIndex((event) => event.type === 'item.completed'
        && event.item?.type === 'agent_message');
      lines.splice(finalIndex, 0, { type: 'item.completed',
        item: { type: 'agent_message', text: '{"status":"working"}' } });
      return lines;
    })()]
  ];
  for (const [name, events] of cases) {
    await t.test(name, () => {
      assert.throws(() => parseCodexJsonLines(events.map(JSON.stringify).join('\n'), baseOptions),
        /CODEX_CLI_TURN_FAILED|CODEX_CLI_FINAL_MESSAGE_INVALID/);
    });
  }
});

test('Codex CLI provider refuses changed or post-start error items', async (t) => {
  for (const [name, message, index] of [
    ['changed notice', `${codeModeDisabledNotice} changed`, 1],
    ['post-start notice', codeModeDisabledNotice, 2]
  ]) {
    await t.test(name, async () => {
      const lines = jsonl().split('\n').map(JSON.parse);
      lines.splice(index, 0, { type: 'item.completed', item: { type: 'error', message } });
      const provider = createCodexCliModelProvider({ transport: async () => ({
        exitCode: 0, stdout: lines.map(JSON.stringify).join('\n'), stderr: ''
      }) });
      await assert.rejects(provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] }),
        /CODEX_CLI_ERROR_ITEM_REFUSED/);
    });
  }
});

test('generic providers still require numeric cost unless the CLI reports it unavailable', async () => {
  const provider = createModelProvider({ provider: 'numeric-provider', model: 'fixture',
    complete: async () => ({ output: {}, usage: { input_tokens: 1, output_tokens: 1, cost_usd: null } }) });
  await assert.rejects(provider.complete({}), /MODEL_USAGE_INVALID:cost_usd/);
});

test('Codex CLI provider rejects failed, malformed, duplicate and tool-using turns without leaking stderr', async (t) => {
  const base = jsonl().split('\n').map(JSON.parse);
  const cases = [
    ['nonzero exit', { exitCode: 9, stdout: jsonl(), stderr: 'credential secret' }, /CODEX_CLI_NONZERO_EXIT/],
    ['turn failure', { exitCode: 0, stdout: JSON.stringify({ type: 'turn.failed', error: 'secret' }), stderr: '' }, /CODEX_CLI_TURN_FAILED/],
    ['error event', { exitCode: 0, stdout: JSON.stringify({ type: 'error', message: 'secret' }), stderr: '' }, /CODEX_CLI_TURN_FAILED/],
    ['tool use', { exitCode: 0, stdout: [base[0], base[1],
      { type: 'item.completed', item: { type: 'command_execution', command: 'printenv' } }, base[2], base[3]]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_TOOL_USE_REFUSED/],
    ['tool use in item update', { exitCode: 0, stdout: [base[0], base[1],
      { type: 'item.updated', item: { type: 'command_execution', command: 'printenv' } }, base[2], base[3]]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_TOOL_USE_REFUSED/],
    ['unknown event', { exitCode: 0, stdout: [...base.slice(0, 2), { type: 'mystery' }, ...base.slice(2)]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_EVENT_TYPE_INVALID/],
    ['item after completion', { exitCode: 0, stdout: [...base,
      { type: 'item.completed', item: { type: 'reasoning', text: 'late' } }]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_EVENT_SEQUENCE_INVALID/],
    ['malformed JSONL', { exitCode: 0, stdout: '{not json', stderr: '' }, /CODEX_CLI_JSONL_INVALID/],
    ['non-object final JSON', { exitCode: 0, stdout: jsonl([]), stderr: '' }, /CODEX_CLI_FINAL_JSON_INVALID/],
    ['missing final message', { exitCode: 0, stdout: [base[0], base[1], base[3]].map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_FINAL_MESSAGE_INVALID/],
    ['duplicate final message', { exitCode: 0, stdout: [...base.slice(0, 3), base[2], base[3]].map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_FINAL_MESSAGE_INVALID/],
    ['duplicate completion', { exitCode: 0, stdout: [...base, base[3]].map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_TURN_COMPLETION_INVALID/],
    ['invalid usage', { exitCode: 0, stdout: [...base.slice(0, 3), { type: 'turn.completed', usage: { input_tokens: -1 } }]
      .map(JSON.stringify).join('\n'), stderr: '' }, /CODEX_CLI_USAGE_INVALID/]
  ];
  for (const [name, result, expected] of cases) {
    await t.test(name, async () => {
      const provider = createCodexCliModelProvider({ transport: async () => result });
      await assert.rejects(provider.complete({ purpose: 'source-unit-extraction' }), (error) => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /credential secret/);
        return true;
      });
    });
  }
});

test('Codex CLI provider classifies nonzero exits without exposing stderr', async (t) => {
  for (const [name, stderr, expected] of [
    ['upgrade', "The 'gpt-secret' model requires a newer version of Codex. Please upgrade to the latest CLI.", /UPGRADE_REQUIRED/],
    ['usage', 'HTTP 429 usage limit for secret-account', /USAGE_LIMIT/],
    ['auth', '401 unauthorized credential secret-token', /AUTH_UNAVAILABLE/],
    ['model', 'model gpt-test is unavailable for secret-account', /MODEL_UNAVAILABLE/],
    ['configuration', 'error: unknown feature secret_feature', /CONFIGURATION_INVALID/],
    ['transport', 'network connection failed via secret-host', /TRANSPORT_UNAVAILABLE/],
    ['unknown', 'opaque secret failure', /UNCLASSIFIED/]
  ]) {
    await t.test(name, async () => {
      const provider = createCodexCliModelProvider({ transport: async () => ({ exitCode: 1, stdout: '', stderr }) });
      await assert.rejects(provider.complete({ purpose: 'source-unit-extraction' }), (error) => {
        assert.match(error.message, expected);
        assert.doesNotMatch(error.message, /secret|gpt-test/);
        return true;
      });
    });
  }
});

test('Codex CLI provider refuses oversized input before invoking the transport', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({ maxInputBytes: 64, transport: async () => {
    calls += 1;
    return { exitCode: 0, stdout: jsonl(), stderr: '' };
  } });
  await assert.rejects(provider.complete({ purpose: 'source-unit-extraction',
    source_unit: { text: 'x'.repeat(100) } }), /CODEX_CLI_INPUT_LIMIT_EXCEEDED/);
  assert.equal(calls, 0);
});

test('Codex CLI provider refuses unsupported purposes before invoking the transport', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({ transport: async () => { calls += 1; } });
  await assert.rejects(provider.complete({ purpose: 'invented-purpose' }), /CODEX_CLI_PURPOSE_NOT_SUPPORTED/);
  assert.equal(calls, 0);
});

function fakeChild(produce) {
  const child = new EventEmitter();
  child.pid = 424242;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  process.nextTick(() => produce(child));
  return child;
}

const transportInput = {
  command: '/opt/homebrew/bin/codex', args: ['exec', '-'], cwd: '/tmp', env: {}, stdin: '{}',
  timeoutMs: 50, maxStdoutBytes: 1024, maxStderrBytes: 1024
};

test('Codex CLI transport stops only its child on timeout and abort', async (t) => {
  for (const [name, withAbort, expected] of [
    ['timeout', false, /CODEX_CLI_TIMEOUT/],
    ['abort', true, /CODEX_CLI_ABORTED/]
  ]) {
    await t.test(name, async () => {
      const kills = [];
      let child;
      const transport = createCodexCliTransport({
        spawnImpl: () => {
          child = fakeChild(() => {});
          return child;
        },
        killImpl: (target, signal) => {
          kills.push([target.pid, signal]);
          process.nextTick(() => target.emit('close', null, signal));
        }
      });
      const controller = new AbortController();
      const pending = transport({ ...transportInput, timeoutMs: withAbort ? 1000 : 5,
        signal: controller.signal });
      if (withAbort) controller.abort();
      await assert.rejects(pending, expected);
      assert.deepEqual(kills[0], [424242, 'SIGTERM']);
    });
  }
});

test('Codex CLI transport retains bounded stdout when timeout ends the child', async () => {
  const transport = createCodexCliTransport({
    spawnImpl: () => fakeChild((child) => child.stdout.write('partial-jsonl')),
    killImpl: (child, signal) => process.nextTick(() => child.emit('close', null, signal))
  });
  await assert.rejects(transport({ ...transportInput, timeoutMs: 5 }), (error) => {
    assert.equal(error.message, 'CODEX_CLI_TIMEOUT');
    assert.equal(error.transportResult.stdout, 'partial-jsonl');
    assert.equal(error.transportResult.exitSignal, 'SIGTERM');
    assert.equal(Object.hasOwn(error.transportResult, 'stderr'), false);
    return true;
  });
});

test('Codex CLI transport settles after a child ignores both termination signals', async () => {
  const kills = [];
  let child;
  const transport = createCodexCliTransport({
    spawnImpl: () => {
      child = fakeChild(() => {});
      return child;
    },
    killImpl: (target, signal) => kills.push([target.pid, signal])
  });
  await assert.rejects(transport({ ...transportInput, timeoutMs: 5 }), /CODEX_CLI_TIMEOUT/);
  assert.deepEqual(kills, [[424242, 'SIGTERM'], [424242, 'SIGKILL']]);
  assert.doesNotThrow(() => child.emit('error', new Error('late child error')));
  assert.doesNotThrow(() => child.stdin.emit('error', new Error('late stdin error')));
  child.emit('close', null, 'SIGKILL');
});

test('Codex CLI transport enforces stdout and stderr caps', async (t) => {
  for (const [stream, expected] of [
    ['stdout', /CODEX_CLI_STDOUT_LIMIT_EXCEEDED/],
    ['stderr', /CODEX_CLI_STDERR_LIMIT_EXCEEDED/]
  ]) {
    await t.test(stream, async () => {
      const transport = createCodexCliTransport({
        spawnImpl: () => fakeChild((child) => child[stream].write('x'.repeat(9))),
        killImpl: (child, signal) => process.nextTick(() => child.emit('close', null, signal))
      });
      await assert.rejects(transport({ ...transportInput, maxStdoutBytes: 8, maxStderrBytes: 8 }), expected);
    });
  }
});

test('Codex CLI provider runs through the public ordered-section analysis boundary', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.orderedSection.unit_provenance = fixture.source_units.map((unit, index) => ({
    source_unit_id: unit.source_unit_id,
    paragraph_ref: { paragraph_id: `paragraph:${index + 1}`, start_byte: unit.start_byte,
      end_byte: unit.end_byte, fragment_index: 0, fragment_count: 1,
      text_kind: index === 0 ? 'heading' : 'paragraph' }
  }));
  const recorded = createOrderedSectionProvider();
  const prompts = [];
  const requests = [];
  const provider = createCodexCliModelProvider({
    transport: async ({ stdin }) => {
      prompts.push(stdin);
      const marker = 'REQUEST_JSON:';
      const request = JSON.parse(stdin.slice(stdin.indexOf(marker) + marker.length));
      requests.push(request);
      const response = await recorded.complete(request);
      return { exitCode: 0, stdout: jsonl(response.output), stderr: '' };
    }
  });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'codex-cli:public-analysis-boundary', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);

  assert.equal(result.status, 'ready');
  assert.equal(prompts.length, 4);
  assert.equal(prompts.filter((prompt) => prompt.includes('resolved_reference_ids')).length, 1);
  assert.equal(requests[0].source_unit.paragraph_ref.text_kind, 'heading');
  assert.match(prompts[0], /structural context only/);
  const run = store.getRun(started.analysis_run_id);
  assert.equal(run.metrics.model_cost_usd, null);
  assert.equal(run.metrics.model_cost_basis, 'NOT_REPORTED_BY_CLI');
  const modelRuns = store.listModelRuns(started.analysis_run_id).filter((row) => row.status === 'COMPLETED');
  assert.equal(modelRuns.length, 4);
  assert.ok(modelRuns.every((row) => row.response.provider === 'codex-cli'
    && row.response.usage.cost_usd === null
    && row.response.usage.cost_basis === 'NOT_REPORTED_BY_CLI'));
  const snapshot = store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length, 4);
  assert.equal(snapshot.clarification_queue.length, 1);
});

test('a failed CLI engine call records unknown cost rather than zero cost', async () => {
  const fixture = createOrderedSectionFixture();
  const provider = createCodexCliModelProvider({ transport: async () => ({
    exitCode: 0, stdout: '{malformed', stderr: ''
  }) });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider,
    store, extractionProfile: fixture.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: fixture.profile.profile_id,
    idempotency_key: 'codex-cli:failed-cost', ordered_section: fixture.orderedSection });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.equal(result.status, 'partial');
  const failed = store.listModelRuns(started.analysis_run_id).find((row) => row.status === 'FAILED');
  assert.equal(failed.cost_usd, null);
  assert.equal(failed.cost_basis, 'NOT_REPORTED_BY_CLI');
  const run = store.getRun(started.analysis_run_id);
  assert.equal(run.metrics.model_cost_usd, null);
  assert.equal(run.metrics.model_cost_basis, 'NOT_REPORTED_BY_CLI');
});

test('journal revalidates a received response with a new parser without another CLI call', async (t) => {
  const journal = createFileCodexCliResponseJournal({
    directory: temporaryDirectory(t, 'storylines-cli-provider-journal-')
  });
  const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
  const stdout = jsonl({ links: [] });
  let liveCalls = 0;
  const first = createCodexCliModelProvider({ journal, parserVersion: 'fixture-parser/1',
    responseParser: () => { throw new Error('CODEX_CLI_FIXTURE_PARSE_REFUSED'); },
    transport: async () => { liveCalls += 1; return { exitCode: 0, stdout, stderr: '' }; } });
  await assert.rejects(first.complete(request), /CODEX_CLI_FIXTURE_PARSE_REFUSED/);
  assert.equal(first.liveCallCount, 1);
  assert.equal(first.replayCallCount, 0);

  const second = createCodexCliModelProvider({ journal, parserVersion: 'fixture-parser/2',
    responseParser: () => ({ output: { links: [] }, usage: { input_tokens: 1,
      cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1,
      reasoning_output_tokens: 0, cost_usd: null, cost_basis: 'NOT_REPORTED_BY_CLI' } }),
    transport: async () => { liveCalls += 1; throw new Error('must not execute'); } });
  const response = await second.complete(request);
  assert.deepEqual(response.output, { links: [] });
  assert.equal(liveCalls, 1);
  assert.equal(second.liveCallCount, 0);
  assert.equal(second.replayCallCount, 1);
});

test('journal appends recovered reconnect acceptance without changing the received response', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-provider-reconnect-journal-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
  const stdout = reconnectJsonl({ startupNotice: true });
  let liveCalls = 0;
  const oldParser = createCodexCliModelProvider({ journal,
    parserVersion: 'storylines-codex-cli-jsonl/1.0.0',
    responseParser: () => { throw new Error('CODEX_CLI_TURN_FAILED'); },
    transport: async () => { liveCalls += 1; return { exitCode: 0, stdout, stderr: '' }; } });
  await assert.rejects(oldParser.complete(request), /CODEX_CLI_TURN_FAILED/);
  const recordPath = path.join(directory, require('node:fs').readdirSync(directory)[0]);
  const refusedBytes = require('node:fs').readFileSync(recordPath);
  const refused = JSON.parse(refusedBytes);
  assert.equal(refused.state, 'RECEIVED');
  assert.deepEqual(refused.validations, [{ parser_version: 'storylines-codex-cli-jsonl/1.0.0',
    state: 'REFUSED', result_code: 'CODEX_CLI_TURN_FAILED' }]);

  const currentParser = createCodexCliModelProvider({ journal, transport: async () => {
    liveCalls += 1;
    throw new Error('must not execute');
  } });
  const response = await currentParser.complete(request);
  assert.deepEqual(response.output, { links: [] });
  assert.deepEqual(response.diagnostics, [
    { code: 'CODE_MODE_HOST_DISABLED', state: 'FAIL_CLOSED', phase: 'BEFORE_TURN' },
    { code: 'CODEX_CLI_TRANSIENT_RECONNECT_RECOVERED', state: 'RECOVERED', phase: 'DURING_TURN' }
  ]);
  assert.equal(liveCalls, 1);
  assert.equal(currentParser.liveCallCount, 0);
  assert.equal(currentParser.replayCallCount, 1);
  const acceptedBytes = require('node:fs').readFileSync(recordPath);
  const accepted = JSON.parse(acceptedBytes);
  assert.equal(accepted.attempt_id, refused.attempt_id);
  assert.deepEqual(accepted.response, refused.response);
  assert.deepEqual(accepted.validations, [
    ...refused.validations,
    { parser_version: RESPONSE_PARSER_VERSION, state: 'ACCEPTED', result_code: 'ACCEPTED' }
  ]);

  const coldParser = createCodexCliModelProvider({
    journal: createFileCodexCliResponseJournal({ directory }),
    transport: async () => { liveCalls += 1; throw new Error('must not execute'); }
  });
  const repeated = await coldParser.complete(request);
  assert.deepEqual(repeated.output, { links: [] });
  assert.equal(coldParser.liveCallCount, 0);
  assert.equal(coldParser.replayCallCount, 1);
  assert.equal(liveCalls, 1);
  assert.deepEqual(require('node:fs').readFileSync(recordPath), acceptedBytes);
});

test('journal refuses an implicit retry after transport failure', async (t) => {
  const journal = createFileCodexCliResponseJournal({
    directory: temporaryDirectory(t, 'storylines-cli-provider-failure-')
  });
  const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
  let calls = 0;
  const first = createCodexCliModelProvider({ journal, transport: async () => {
    calls += 1;
    throw new Error('CODEX_CLI_TIMEOUT');
  } });
  await assert.rejects(first.complete(request), /CODEX_CLI_TIMEOUT/);
  const reopened = createCodexCliModelProvider({ journal, transport: async () => {
    calls += 1;
    return { exitCode: 0, stdout: jsonl({ links: [] }), stderr: '' };
  } });
  await assert.rejects(reopened.complete(request), /CODEX_CLI_JOURNAL_TRANSPORT_FAILURE_RETRY_REFUSED/);
  assert.equal(calls, 1);
});

test('journal retains bounded timeout stdout as failed evidence and refuses a live retry', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-provider-timeout-evidence-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
  const failure = Object.assign(new Error('CODEX_CLI_TIMEOUT'), {
    transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: 'bounded partial stdout', stderr: 'secret' }
  });
  const first = createRawCodexCliModelProvider({ journal, transport: async () => { throw failure; } });
  await assert.rejects(first.complete(request), /CODEX_CLI_TIMEOUT/);
  const stored = require('node:fs').readdirSync(directory)
    .map((name) => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(stored.state, 'TRANSPORT_FAILED');
  assert.equal(stored.transport_failure.stdout, 'bounded partial stdout');
  assert.equal(stored.transport_failure.final_response_state, 'MISSING');
  assert.doesNotMatch(JSON.stringify(stored), /secret/);

  const reopened = createRawCodexCliModelProvider({ journal, transport: async () => {
    throw new Error('must not execute');
  } });
  await assert.rejects(reopened.complete(request), /CODEX_CLI_JOURNAL_TRANSPORT_FAILURE_RETRY_REFUSED/);
  assert.equal(reopened.liveCallCount, 0);
});

test('journal retains a safe native final written before abort and refuses a live retry', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-provider-abort-evidence-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
  const final = JSON.stringify({ links: [] });
  const first = createRawCodexCliModelProvider({ journal, transport: async ({ args }) => {
    require('node:fs').writeFileSync(args[args.indexOf('--output-last-message') + 1], final, { mode: 0o600 });
    throw Object.assign(new Error('CODEX_CLI_ABORTED'), {
      transportResult: { exitCode: null, exitSignal: 'SIGTERM', stdout: '', stderr: '' }
    });
  } });
  await assert.rejects(first.complete(request), /CODEX_CLI_ABORTED/);
  const stored = require('node:fs').readdirSync(directory)
    .map((name) => JSON.parse(require('node:fs').readFileSync(path.join(directory, name), 'utf8')))[0];
  assert.equal(Object.hasOwn(stored.transport_failure, 'stdout'), false);
  assert.equal(stored.transport_failure.final_response, final);
  assert.equal(stored.transport_failure.final_response_state, 'PRESENT');

  const reopened = createRawCodexCliModelProvider({ journal, transport: async () => {
    throw new Error('must not execute');
  } });
  await assert.rejects(reopened.complete(request), /CODEX_CLI_JOURNAL_TRANSPORT_FAILURE_RETRY_REFUSED/);
  assert.equal(reopened.liveCallCount, 0);
});

test('native final response selects the authoritative JSON after commentary', async (t) => {
  const final = JSON.stringify({ links: [] });
  const stdout = [
    { type: 'thread.started', thread_id: 'thread-fixture' },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify({ status: 'working' }) } },
    { type: 'item.completed', item: { type: 'agent_message', text: final } },
    { type: 'turn.completed', usage: { input_tokens: 4, cached_input_tokens: 0,
      cache_write_input_tokens: 0, output_tokens: 2, reasoning_output_tokens: 0 } }
  ].map(JSON.stringify).join('\n');
  const provider = createRawCodexCliModelProvider({ transport: async ({ args }) => {
    require('node:fs').writeFileSync(args[args.indexOf('--output-last-message') + 1], final, { mode: 0o600 });
    return { exitCode: 0, stdout, stderr: '' };
  } });
  const response = await provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] });
  assert.deepEqual(response.output, { links: [] });
});

test('legacy captured JSONL can replay only through the strict single-message parser path', () => {
  const response = parseCodexJsonLines(jsonl({ links: [] }), { nativeFinalRequired: false });
  assert.deepEqual(response.output, { links: [] });
  const lines = jsonl({ links: [] }).split('\n').map(JSON.parse);
  lines.splice(2, 0, { type: 'item.completed', item: { type: 'agent_message', text: '{"status":"working"}' } });
  assert.throws(() => parseCodexJsonLines(lines.map(JSON.stringify).join('\n'), { nativeFinalRequired: false }),
    /CODEX_CLI_FINAL_MESSAGE_INVALID/);
});

test('missing, changed, oversized or linked native final output is refused without regenerating', async (t) => {
  for (const [name, writeFinal, expected] of [
    ['missing', () => {}, /CODEX_CLI_NATIVE_FINAL_MISSING/],
    ['changed', (file) => require('node:fs').writeFileSync(file, '{"changed":true}'), /CODEX_CLI_FINAL_MESSAGE_INVALID/],
    ['oversized', (file) => require('node:fs').writeFileSync(file, 'x'.repeat(1024 * 1024 + 1)),
      /CODEX_CLI_NATIVE_FINAL_LIMIT_EXCEEDED/],
    ['symlink', (file) => {
      const target = path.join(path.dirname(file), 'target.json');
      require('node:fs').writeFileSync(target, '{"links":[]}');
      require('node:fs').symlinkSync(target, file);
    }, /CODEX_CLI_NATIVE_FINAL_INVALID_TYPE/]
  ]) {
    await t.test(name, async (subtest) => {
      const journal = createFileCodexCliResponseJournal({
        directory: temporaryDirectory(subtest, `storylines-cli-native-${name}-`),
        maxResponseBytes: 2 * 1024 * 1024
      });
      let calls = 0;
      const provider = createRawCodexCliModelProvider({ journal, transport: async ({ args }) => {
        calls += 1;
        writeFinal(args[args.indexOf('--output-last-message') + 1]);
        return { exitCode: 0, stdout: jsonl({ links: [] }), stderr: '' };
      } });
      const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
      await assert.rejects(provider.complete(request), expected);
      await assert.rejects(provider.complete(request), expected);
      assert.equal(calls, 1);
      assert.equal(provider.liveCallCount, 1);
      assert.equal(provider.replayCallCount, 1);
    });
  }
});

test('journal write failure stops before parsing and reports no response content', async () => {
  let calls = 0;
  const provider = createCodexCliModelProvider({
    journal: {
      prepareAttempt: () => ({ action: 'EXECUTE', attempt_id: 'fixture' }),
      recordReceived: () => { throw Object.assign(new Error('secret filesystem failure'), { code: 'EIO' }); },
      recordTransportFailure: () => {},
      recordValidation: () => {}
    },
    transport: async () => { calls += 1; return { exitCode: 0, stdout: jsonl({ links: [] }), stderr: '' }; }
  });
  await assert.rejects(provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] }), (error) => {
    assert.match(error.message, /CODEX_CLI_JOURNAL_IO_FAILURE/);
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
  assert.equal(calls, 1);
});

test('received journal records never retain raw stderr', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-stderr-journal-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const provider = createCodexCliModelProvider({ journal, transport: async () => ({
    exitCode: 9, stdout: '', stderr: 'credential secret-token on secret-host'
  }) });
  await assert.rejects(provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] }),
    /CODEX_CLI_NONZERO_EXIT/);
  const stored = require('node:fs').readdirSync(journal.directory)
    .map((name) => require('node:fs').readFileSync(path.join(journal.directory, name), 'utf8')).join('\n');
  assert.doesNotMatch(stored, /credential|secret-token|secret-host/);
});

test('CLI failure exposes only the content-bound journal attempt reference', async (t) => {
  const directory = temporaryDirectory(t, 'storylines-cli-failure-reference-');
  const journal = createFileCodexCliResponseJournal({ directory });
  const provider = createCodexCliModelProvider({ journal, transport: async () => ({
    exitCode: 9, stdout: '', stderr: 'credential secret-token'
  }) });
  await assert.rejects(provider.complete({ purpose: 'cross-unit-linkage', candidates: [], passages: [] }), error => {
    assert.match(error.codex_cli_failure_reference.request_digest, /^[a-f0-9]{64}$/);
    assert.match(error.codex_cli_failure_reference.journal_attempt_id,
      /^codex-cli-attempt:[a-f0-9]{64}$/);
    assert.equal(error.codex_cli_failure_reference.journal_configured, true);
    assert.doesNotMatch(JSON.stringify(error.codex_cli_failure_reference), /credential|secret-token/);
    return true;
  });
});
