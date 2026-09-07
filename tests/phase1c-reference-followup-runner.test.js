const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOccurrenceId, createRevisionId, verifyQuotation }
  = require('../lib/storylines/phase1a-analysis');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { REFERENCE_FOLLOWUP_PROFILE_V1_1, runProcessReferenceFollowup }
  = require('../lib/storylines/phase1c-reference-followup');
const { createCodexCliModelProvider, REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST,
  REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION, REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST_V1_1,
  REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION_V1_1 }
  = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { createMemoryProcessReferenceFollowupStore, createFileProcessReferenceFollowupStore }
  = require('../lib/storylines/phase1c-reference-followup-store');
const { readProcessReferenceFollowupStatus, runDurableProcessReferenceFollowup }
  = require('../lib/storylines/phase1c-reference-followup-runner');

function fixture() {
  const text = 'Party 2 proposed the August 11 Party 2 Proposal. The August 11 Party 2 Proposal also included a draft exclusivity agreement.';
  const source = { source_unit_id: 'source-unit:one', document_id: 'document:one', start_byte: 0,
    end_byte: Buffer.byteLength(text), text };
  function makeCandidate(conceptId, value, quotation, modelRunId) {
    const evidence = verifyQuotation(source, quotation);
    const identity = { concept_id: conceptId, value, document_id: source.document_id,
      source_unit_id: source.source_unit_id, evidence, producer_model_run_id: modelRunId,
      extraction_profile_id: PROCESS_EXTRACTION_PROFILE.profile_id,
      extraction_profile_version: PROCESS_EXTRACTION_PROFILE.version,
      field_evidence: Object.fromEntries(Object.keys(value).map(key => [key,
        { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
    return { candidate_id: contentId('candidate', identity), ...identity, review_state: 'PROPOSED',
      disposition: 'resolved', disposition_reason: 'KNOWN_CONCEPT_EXACT_PROOF',
      route_provenance: { model_run_id: modelRunId },
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  }
  const bid = makeCandidate('bid.proposal', { bidder: 'Party 2', target: 'Metsera',
    proposal_date: '2025-08-11', consideration: 'unspecified',
    proposal_label: 'August 11 Party 2 Proposal' },
  'Party 2 proposed the August 11 Party 2 Proposal', 'model-run:bid');
  const request = makeCandidate('exclusivity.request', { request_date: '2025-08-11',
    requester: 'Party 2', counterparty: 'Metsera', related_bid_reference: null,
    scheduled_end_at: null }, 'included a draft exclusivity agreement', 'model-run:request');
  const candidates = [bid, request];
  const revisions = candidates.map(candidate => {
    const occurrenceId = createOccurrenceId(candidate, PROCESS_EXTRACTION_PROFILE.occurrence_identity_version);
    return { revision_id: createRevisionId(candidate, occurrenceId), occurrence_id: occurrenceId,
      candidate_id: candidate.candidate_id, proposed_value: structuredClone(candidate.value),
      evidence_span_id: candidate.evidence.evidence_span_id,
      producer_model_run_id: candidate.producer_model_run_id, disposition: candidate.disposition,
      disposition_reason: candidate.disposition_reason, review_state: 'PROPOSED' };
  });
  const referenceEvidence = verifyQuotation(source, 'the August 11 Party 2 Proposal');
  const referenceText = 'exclusivity.request.related_bid_reference:UNAVAILABLE_REFERENCE:bid.proposal:the August 11 Party 2 Proposal';
  const unresolved = { unresolved_reference_id: contentId('unresolved-reference', {
    related_candidate_id: request.candidate_id, reference_text: referenceText,
    evidence_span_id: referenceEvidence.evidence_span_id }), related_candidate_id: request.candidate_id,
  reference_text: referenceText, source_unit_id: source.source_unit_id,
  evidence_span_id: referenceEvidence.evidence_span_id, evidence: referenceEvidence, state: 'UNRESOLVED' };
  const body = { contract_version: 'storylines-analysis-snapshot/1.0.0',
    occurrence_identity_version: PROCESS_EXTRACTION_PROFILE.occurrence_identity_version,
    analysis_run_id: 'analysis-run:one', transaction_id: 'transaction:one', admission_set_id: 'admission:one',
    extraction_profile: structuredClone(PROCESS_EXTRACTION_PROFILE), status: 'completed', documents: [],
    source_units: [source], candidates, occurrences: [], revisions, links: [], linkage_errors: [],
    coverage_records: [], execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [source.source_unit_id],
      failed_source_unit_ids: [], source_gaps: [] }, model_runs: [], factual_output: [],
    trust_envelope: { legal_meaning_state: 'PROPOSED' }, unresolved_references: [unresolved],
    clarification_queue: [] };
  return { snapshot: { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body },
    bid, request, unresolved, source };
}

function outputFor(request, data) {
  return { followup_batch_id: request.followup_batch_id, proposals: [{
    unresolved_reference_id: data.unresolved.unresolved_reference_id,
    candidate_id: data.request.candidate_id, base_revision_id: request.base_revision_id,
    field: 'related_bid_reference', reference: { candidate_id: data.bid.candidate_id,
      concept_id: data.bid.concept_id, evidence_span_id: data.bid.evidence.evidence_span_id },
    relation_evidence: { source_unit_id: data.source.source_unit_id,
      quotation: 'The August 11 Party 2 Proposal also included a draft exclusivity agreement' }
  }], unresolved: [] };
}

function v11Target(data) {
  return { candidate_id: data.request.candidate_id,
    current_leaf_revision_ids: [data.snapshot.revisions[1].revision_id],
    editable_fields: ['related_bid_reference'], reference_candidate_ids: [data.bid.candidate_id],
    required_evidence_span_ids: [data.bid.evidence.evidence_span_id] };
}

function v11OutputFor(request, data) {
  const current = request.current_leaf_revisions[0].proposed_value;
  const targetQuotation = data.request.evidence.quotation;
  const support = (field, origin, quotation) => ({ field, origin,
    citations: quotation ? [{ source_unit_id: data.source.source_unit_id, quotation }] : [] });
  return { followup_batch_id: request.followup_batch_id, unresolved: [], proposals: [{
    candidate_id: data.request.candidate_id, prior_revision_ids: request.current_leaf_revision_ids,
    proposed_value: { ...structuredClone(current), related_bid_reference: { kind: 'CANDIDATE',
      candidate_id: data.bid.candidate_id, concept_id: data.bid.concept_id,
      evidence_span_id: data.bid.evidence.evidence_span_id } },
    field_support: [
      support('request_date', 'CURRENT_EVIDENCE', targetQuotation),
      support('requester', 'CURRENT_EVIDENCE', targetQuotation),
      support('counterparty', 'CURRENT_EVIDENCE', targetQuotation),
      support('related_bid_reference', 'PRIOR_CONTEXT', data.bid.evidence.quotation),
      support('scheduled_end_at', 'CURRENT_EVIDENCE', null)
    ] }] };
}

function v11Provider(data, fail = false) {
  let calls = 0;
  const parameters = { output_contract_version: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION_V1_1,
    output_contract_digest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST_V1_1 };
  return { provider: 'fixture', model: 'fixture-reference-v11', parameters,
    get calls() { return calls; }, complete: async request => {
      calls += 1;
      if (fail) throw new Error('MODEL_FIXTURE_MUST_NOT_RUN');
      return { provider: 'fixture', model: 'fixture-reference-v11', parameters,
        usage: { input_tokens: 12, output_tokens: 4, cost_usd: 0 },
        output: v11OutputFor(request, data) };
    } };
}

function providerFixture(data, { invalid = false, fail = false, metadata = false,
  scalar = false, model = 'fixture-reference', failureReference = 'valid' } = {}) {
  let calls = 0;
  return { provider: 'fixture', model, parameters: {
    output_contract_version: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST },
  get calls() { return calls; }, complete: async request => {
    calls += 1;
    if (fail) {
      const error = new Error('FIXTURE_TRANSPORT_FAILURE');
      error.codex_cli_failure_reference = failureReference === 'valid'
        ? { request_digest: 'b'.repeat(64),
          journal_attempt_id: `codex-cli-attempt:${'c'.repeat(64)}`, journal_configured: true }
        : failureReference;
      throw error;
    }
    if (scalar) return 'received scalar output';
    return { provider: 'fixture', model, parameters: {
      output_contract_version: metadata ? 'wrong-contract' : REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST },
    usage: { input_tokens: 12, output_tokens: 4, cost_usd: 0 },
    output: invalid ? { unexpected: true } : outputFor(request, data) };
  } };
}

function rawProvider(raw) {
  let calls = 0;
  return { provider: 'fixture', model: 'fixture-reference', parameters: {
    output_contract_version: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST },
  get calls() { return calls; }, complete: async () => { calls += 1; return structuredClone(raw); } };
}

function codexEnvelopeProvider(data, { fail = false } = {}) {
  let calls = 0;
  const parameters = { output_contract_version: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST };
  const response = request => ({ provider: 'codex-cli', model: 'fixture-codex', parameters,
    usage: { input_tokens: 12, output_tokens: 4, cost_usd: null,
      cost_basis: 'NOT_REPORTED_BY_CLI' }, output: outputFor(request, data),
    codex_cli_response_reference: { request_digest: 'b'.repeat(64),
      journal_attempt_id: `codex-cli-attempt:${'c'.repeat(64)}`, journal_configured: true } });
  return { provider: 'codex-cli', model: 'fixture-codex', parameters,
    durableInvocationIdentity: { identity_version: 'fixture-invocation/1.0.0',
      binary_file_identity: { state: 'FIXTURE' }, auth_directory_sha256: 'a'.repeat(64) },
    get calls() { return calls; }, complete: async request => {
      calls += 1;
      if (fail) throw new Error('MODEL_FIXTURE_MUST_NOT_RUN');
      return response(request);
    }, revalidateSavedResponse: async request => response(request) };
}

test('durable runner saves the full provider envelope and replays a ready result without a call', async () => {
  const data = fixture();
  const before = JSON.stringify(data.snapshot);
  const store = createMemoryProcessReferenceFollowupStore();
  const provider = providerFixture(data);
  const first = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider, store, idempotency_key: 'reference:ready', clock: () => '2026-09-06T04:00:00.000Z' });
  assert.equal(first.status, 'ready');
  assert.equal(provider.calls, 1);
  assert.equal(JSON.stringify(data.snapshot), before);
  assert.equal(first.bundle.successor_revisions[0].review_state, 'PROPOSED');
  const record = store.listModelRuns(first.reference_followup_run_id)[0];
  assert.equal(record.status, 'RECEIVED');
  assert.equal(record.raw_response.provider, 'fixture');
  assert.equal(record.raw_response.model, 'fixture-reference');
  assert.equal(record.raw_response.parameters.output_contract_version,
    REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION);
  assert.deepEqual(record.raw_response.usage, { input_tokens: 12, output_tokens: 4, cost_usd: 0 });
  assert.deepEqual(record.raw_response.output, outputFor(record.request, data));
  const never = providerFixture(data, { fail: true });
  const replay = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: never, store, idempotency_key: 'reference:ready' });
  assert.equal(never.calls, 0);
  assert.deepEqual(replay.bundle, first.bundle);
  assert.equal(readProcessReferenceFollowupStatus({ analysis_snapshot: data.snapshot, store,
    idempotency_key: 'reference:ready' }).status, 'ready');
});

test('durable 1.1 run reopens without a call and refuses cross-profile idempotency reuse', async () => {
  const data = fixture();
  const store = createMemoryProcessReferenceFollowupStore();
  const target = v11Target(data);
  const provider = v11Provider(data);
  const input = { analysis_snapshot: data.snapshot, provider, store,
    idempotency_key: 'reference:v11-ready', reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1,
    repair_targets: [target] };
  const first = await runDurableProcessReferenceFollowup(input);
  assert.equal(first.status, 'ready');
  assert.equal(provider.calls, 1);
  assert.deepEqual(first.bundle.successor_revisions[0].prior_revision_ids,
    target.current_leaf_revision_ids);
  const never = v11Provider(data, true);
  const replay = await runDurableProcessReferenceFollowup({ ...input, provider: never });
  assert.equal(never.calls, 0);
  assert.deepEqual(replay.bundle, first.bundle);
  const reorderedProfile = Object.fromEntries(Object.entries(REFERENCE_FOLLOWUP_PROFILE_V1_1).reverse());
  const reorderedReplay = await runDurableProcessReferenceFollowup({ ...input, provider: never,
    reference_followup_profile: reorderedProfile });
  assert.deepEqual(reorderedReplay.bundle, first.bundle);
  assert.equal(readProcessReferenceFollowupStatus({ analysis_snapshot: data.snapshot, store,
    idempotency_key: input.idempotency_key,
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1,
    repair_targets: [target] }).status, 'ready');
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store, idempotency_key: input.idempotency_key }),
  /REFERENCE_FOLLOWUP_RUN_IDEMPOTENCY_CONFLICT/);
});

test('durable 1.1 runner crosses the CLI journal and cold reopens without transport', async (t) => {
  const data = fixture();
  const target = v11Target(data);
  const journalDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),
    'reference-followup-v11-journal-')));
  const storeDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),
    'reference-followup-v11-store-')));
  t.after(() => fs.rmSync(journalDirectory, { recursive: true, force: true }));
  t.after(() => fs.rmSync(storeDirectory, { recursive: true, force: true }));
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  let finalText;
  let liveTransportCalls = 0;
  const provider = createCodexCliModelProvider({ journal, transport: async input => {
    liveTransportCalls += 1;
    const request = JSON.parse(input.stdin.split('\n').find(row => row.startsWith('REQUEST_JSON:'))
      .slice('REQUEST_JSON:'.length));
    finalText = JSON.stringify(v11OutputFor(request, data));
    return { exitCode: 0, stderr: '', stdout: [
      { type: 'thread.started', thread_id: 'thread:v11-fixture' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: finalText } },
      { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 0 } }
    ].map(JSON.stringify).join('\n') };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: finalText }) });
  const store = createFileProcessReferenceFollowupStore({ directory: storeDirectory });
  const input = { analysis_snapshot: data.snapshot, provider, store,
    idempotency_key: 'reference:v11-cli-journal',
    reference_followup_profile: REFERENCE_FOLLOWUP_PROFILE_V1_1, repair_targets: [target] };
  const first = await runDurableProcessReferenceFollowup(input);
  assert.equal(first.status, 'ready');
  assert.equal(liveTransportCalls, 1);
  const storeFile = path.join(storeDirectory, 'process-reference-followup.json');
  const storedBefore = fs.readFileSync(storeFile);
  let coldTransportCalls = 0;
  const coldProvider = createCodexCliModelProvider({ journal, transport: async () => {
    coldTransportCalls += 1;
    throw new Error('transport must not execute');
  }, nativeFinalReader: async () => { throw new Error('native final must not be read'); } });
  const replay = await runDurableProcessReferenceFollowup({ ...input, provider: coldProvider,
    store: createFileProcessReferenceFollowupStore({ directory: storeDirectory, readOnly: true }) });
  assert.equal(coldTransportCalls, 0);
  assert.deepEqual(replay.bundle, first.bundle);
  assert.deepEqual(fs.readFileSync(storeFile), storedBefore);
});

test('malformed output, envelope and transport failures are durable and never retried', async () => {
  for (const mode of ['invalid', 'metadata', 'scalar', 'fail']) {
    const data = fixture();
    const store = createMemoryProcessReferenceFollowupStore();
    const provider = providerFixture(data, { [mode]: true });
    const first = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider, store, idempotency_key: `reference:${mode}` });
    assert.equal(first.status, 'failed');
    assert.equal(provider.calls, 1);
    const records = store.listModelRuns(first.reference_followup_run_id);
    assert.equal(records.length, 1);
    assert.equal(records[0].status, mode === 'fail' ? 'TRANSPORT_FAILED' : 'RECEIVED');
    assert.equal(Boolean(records[0].raw_response), mode !== 'fail');
    if (mode === 'scalar') assert.equal(records[0].raw_response, 'received scalar output');
    assert.equal(records[0].provider, 'fixture');
    assert.equal(records[0].model, 'fixture-reference');
    assert.equal(records[0].parameters.output_contract_version, mode === 'metadata'
      ? 'wrong-contract' : REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION);
    if (mode === 'fail') assert.deepEqual(records[0].provider_failure_reference, {
      request_digest: 'b'.repeat(64),
      journal_attempt_id: `codex-cli-attempt:${'c'.repeat(64)}`,
      journal_configured: true
    });
    const retry = providerFixture(data);
    const second = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider: retry, store, idempotency_key: `reference:${mode}` });
    assert.equal(second.status, 'failed');
    assert.equal(retry.calls, 0);
  }
});

test('contradictory provider failure journal references are not accepted', async () => {
  for (const failureReference of [{ request_digest: 'b'.repeat(64),
    journal_attempt_id: `codex-cli-attempt:${'c'.repeat(64)}`, journal_configured: false },
  { request_digest: 'b'.repeat(64), journal_attempt_id: null, journal_configured: true }]) {
    const data = fixture();
    const store = createMemoryProcessReferenceFollowupStore();
    const result = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider: providerFixture(data, { fail: true, failureReference }), store,
      idempotency_key: `reference:bad-failure-ref:${failureReference.journal_configured}` });
    assert.equal(result.status, 'failed');
    assert.equal(Object.hasOwn(store.listModelRuns(result.reference_followup_run_id)[0],
      'provider_failure_reference'), false);
  }
});

test('a rehashed scalar response with a false response digest fails closed', async (t) => {
  const data = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-scalar-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let store = createFileProcessReferenceFollowupStore({ directory });
  const failed = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data, { scalar: true }), store,
    idempotency_key: 'reference:scalar-digest' });
  const file = path.join(directory, 'process-reference-followup.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = state.runs[failed.reference_followup_run_id];
  const oldId = run.model_run_ids[0];
  const recordBody = structuredClone(state.model_runs[oldId]);
  delete recordBody.model_run_id;
  recordBody.response_digest = 'f'.repeat(64);
  const newId = contentId('process-reference-followup-provider-model-run', recordBody);
  state.model_runs = { [newId]: { model_run_id: newId, ...recordBody } };
  state.model_run_order = [newId];
  run.model_run_ids = [newId];
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  store = createFileProcessReferenceFollowupStore({ directory, readOnly: true });
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store, idempotency_key: 'reference:scalar-digest' }),
  /REFERENCE_FOLLOWUP_STORED_MODEL_RUN_INVALID/);
});

test('metadata-free and partial object responses remain inspectable terminal failures', async () => {
  for (const [index, raw] of [null, {}, { provider: 'fixture' },
    { provider: 'fixture', model: 'fixture-reference' }].entries()) {
    const data = fixture();
    const store = createMemoryProcessReferenceFollowupStore();
    const firstProvider = rawProvider(raw);
    const first = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider: firstProvider, store, idempotency_key: `reference:raw-object:${index}` });
    assert.equal(first.status, 'failed');
    assert.equal(first.failure.code, 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID');
    const record = store.listModelRuns(first.reference_followup_run_id)[0];
    assert.deepEqual(record.raw_response, raw);
    assert.equal(record.response_digest,
      contentId('process-reference-followup-provider-response', raw));
    const retry = rawProvider({ unexpected: true });
    const replay = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider: retry, store, idempotency_key: `reference:raw-object:${index}` });
    assert.equal(replay.status, 'failed');
    assert.equal(retry.calls, 0);
  }
});

test('journal-backed malformed output is revalidated on cold failure replay', async (t) => {
  for (const mode of ['unchanged', 'raw', 'failure']) {
    const data = fixture();
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `reference-failed-${mode}-`)));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const journalDirectory = path.join(root, 'journal');
    const storeDirectory = path.join(root, 'store');
    fs.mkdirSync(storeDirectory, { mode: 0o700 });
    const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
    let finalText = JSON.stringify({ unexpected: true });
    const firstProvider = createCodexCliModelProvider({ journal, transport: async () => ({ exitCode: 0,
      stdout: [{ type: 'thread.started', thread_id: 'thread:malformed' }, { type: 'turn.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: finalText } },
        { type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 0,
          cache_write_input_tokens: 0, output_tokens: 2, reasoning_output_tokens: 0 } }]
        .map(JSON.stringify).join('\n'), stderr: '' }),
    nativeFinalReader: async () => ({ state: 'PRESENT', text: finalText }) });
    let store = createFileProcessReferenceFollowupStore({ directory: storeDirectory });
    const failed = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider: firstProvider, store, idempotency_key: `reference:journal-failed:${mode}` });
    assert.equal(failed.failure.code, 'REFERENCE_FOLLOWUP_OUTPUT_INVALID');
    const file = path.join(storeDirectory, 'process-reference-followup.json');
    if (mode !== 'unchanged') {
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      const run = state.runs[failed.reference_followup_run_id];
      if (mode === 'failure') run.failure.code = 'REFERENCE_FOLLOWUP_OUTPUT_INCOMPLETE';
      else {
        const oldId = run.model_run_ids[0];
        const body = structuredClone(state.model_runs[oldId]);
        delete body.model_run_id;
        body.raw_response.output = { changed: true };
        body.response_digest = contentId('process-reference-followup-provider-response', body.raw_response);
        const newId = contentId('process-reference-followup-provider-model-run', body);
        state.model_runs = { [newId]: { model_run_id: newId, ...body } };
        state.model_run_order = [newId];
        run.model_run_ids = [newId];
      }
      fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
    }
    let transportCalls = 0;
    const coldProvider = createCodexCliModelProvider({ journal, transport: async () => {
      transportCalls += 1; throw new Error('must not execute');
    }, nativeFinalReader: async () => { throw new Error('must not read native final'); } });
    store = createFileProcessReferenceFollowupStore({ directory: storeDirectory, readOnly: true });
    const replay = runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
      provider: coldProvider, store, idempotency_key: `reference:journal-failed:${mode}` });
    if (mode === 'unchanged') assert.equal((await replay).status, 'failed');
    else await assert.rejects(replay, mode === 'raw'
      ? /REFERENCE_FOLLOWUP_SAVED_RESPONSE_MISMATCH/
      : /REFERENCE_FOLLOWUP_STORED_FAILURE_INVALID/);
    assert.equal(transportCalls, 0);
  }
});

test('cold resume consumes a response saved before validation without another provider call', async (t) => {
  const data = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-runner-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let store = createFileProcessReferenceFollowupStore({ directory });
  const provider = providerFixture(data);
  const paused = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider, store, idempotency_key: 'reference:resume',
    should_pause: ({ phase }) => phase === 'AFTER_RESPONSE_SAVED' });
  assert.equal(paused.status, 'partial');
  assert.equal(paused.pause_reason, 'PAUSE_AFTER_RESPONSE_SAVED');
  assert.equal(provider.calls, 1);
  store = createFileProcessReferenceFollowupStore({ directory });
  const never = providerFixture(data, { fail: true });
  const ready = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: never, store, idempotency_key: 'reference:resume' });
  assert.equal(ready.status, 'ready');
  assert.equal(never.calls, 0);
  assert.equal(store.listModelRuns(ready.reference_followup_run_id).length, 1);
});

test('the same idempotency key refuses a changed snapshot', async () => {
  const data = fixture();
  const store = createMemoryProcessReferenceFollowupStore();
  await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store, idempotency_key: 'reference:bound' });
  const changed = structuredClone(data.snapshot);
  changed.trust_envelope = { legal_meaning_state: 'CHANGED' };
  delete changed.analysis_snapshot_id;
  changed.analysis_snapshot_id = contentId('analysis-snapshot', changed);
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: changed,
    provider: providerFixture(data), store, idempotency_key: 'reference:bound' }),
  /REFERENCE_FOLLOWUP_RUN_IDEMPOTENCY_CONFLICT/);
});

test('a partial run refuses a different configured model under the same key', async () => {
  const data = fixture();
  const store = createMemoryProcessReferenceFollowupStore();
  const paused = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store, idempotency_key: 'reference:model-bound', max_model_calls: 0 });
  assert.equal(paused.status, 'partial');
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data, { model: 'different-model' }), store,
    idempotency_key: 'reference:model-bound' }), /REFERENCE_FOLLOWUP_RUN_IDEMPOTENCY_CONFLICT/);
});

test('a partial Codex run refuses a changed authentication invocation identity', async () => {
  const data = fixture();
  const store = createMemoryProcessReferenceFollowupStore();
  const first = createCodexCliModelProvider({ parentEnv: { ...process.env,
    CODEX_HOME: '/tmp/reference-followup-auth-one' },
  transport: async () => { throw new Error('must not execute'); } });
  const paused = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: first, store, idempotency_key: 'reference:invocation-bound', max_model_calls: 0 });
  assert.equal(paused.status, 'partial');
  const changed = createCodexCliModelProvider({ parentEnv: { ...process.env,
    CODEX_HOME: '/tmp/reference-followup-auth-two' },
  transport: async () => { throw new Error('must not execute'); } });
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: changed, store, idempotency_key: 'reference:invocation-bound', max_model_calls: 0 }),
  /REFERENCE_FOLLOWUP_RUN_IDEMPOTENCY_CONFLICT/);
  assert.equal(changed.liveCallCount, 0);
});

test('an exact orphan response record is recovered after a crash boundary without another call', async () => {
  const data = fixture();
  const donor = createMemoryProcessReferenceFollowupStore();
  const clock = () => '2026-09-06T05:00:00.000Z';
  const complete = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store: donor, idempotency_key: 'reference:orphan', clock });
  const record = donor.listModelRuns(complete.reference_followup_run_id)[0];

  const store = createMemoryProcessReferenceFollowupStore();
  const paused = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store, idempotency_key: 'reference:orphan', max_model_calls: 0, clock });
  let run = store.getRun(paused.reference_followup_run_id);
  run = store.updateRun(run.reference_followup_run_id, run.version, { claims: {
    [record.request_digest]: { claim_id: 'process-reference-followup-claim:crashed',
      request_digest: record.request_digest, followup_batch_id: record.followup_batch_id,
      claimed_at: '2026-09-06T05:00:00.000Z' }
  } });
  assert.equal(readProcessReferenceFollowupStatus({ analysis_snapshot: data.snapshot,
    store, idempotency_key: 'reference:orphan' }).pause_reason, 'REQUEST_OWNERSHIP_UNRESOLVED');
  store.putModelRun(record);
  const status = readProcessReferenceFollowupStatus({ analysis_snapshot: data.snapshot,
    store, idempotency_key: 'reference:orphan', provider: providerFixture(data) });
  assert.equal(status.pause_reason, 'SAVED_RESPONSE_AWAITING_RECOVERY');
  const never = providerFixture(data, { fail: true });
  const recovered = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: never, store, idempotency_key: 'reference:orphan', clock });
  assert.equal(recovered.status, 'ready');
  assert.equal(never.calls, 0);
  assert.equal(store.listModelRuns(recovered.reference_followup_run_id).length, 1);
});

test('a malformed received orphan is recovered as a durable envelope failure', async () => {
  const data = fixture();
  const clock = () => '2026-09-06T05:30:00.000Z';
  const donor = createMemoryProcessReferenceFollowupStore();
  const failed = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: rawProvider({}), store: donor,
    idempotency_key: 'reference:invalid-orphan', clock });
  const record = donor.listModelRuns(failed.reference_followup_run_id)[0];

  const store = createMemoryProcessReferenceFollowupStore();
  const paused = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: rawProvider({}), store, idempotency_key: 'reference:invalid-orphan',
    max_model_calls: 0, clock });
  let run = store.getRun(paused.reference_followup_run_id);
  run = store.updateRun(run.reference_followup_run_id, run.version, { claims: {
    [record.request_digest]: { claim_id: 'process-reference-followup-claim:invalid-crash',
      request_digest: record.request_digest, followup_batch_id: record.followup_batch_id,
      claimed_at: clock() }
  } });
  store.putModelRun(record);
  assert.equal(readProcessReferenceFollowupStatus({ analysis_snapshot: data.snapshot, store,
    idempotency_key: 'reference:invalid-orphan' }).pause_reason, 'SAVED_RESPONSE_AWAITING_RECOVERY');
  const never = rawProvider({ provider: 'unexpected' });
  const recovered = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: never, store, idempotency_key: 'reference:invalid-orphan', clock });
  assert.equal(recovered.status, 'failed');
  assert.equal(recovered.failure.code, 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID');
  assert.equal(never.calls, 0);
  assert.deepEqual(store.listModelRuns(recovered.reference_followup_run_id)[0].raw_response, {});
});

test('an attached malformed response is recovered after a later crash boundary', async () => {
  const data = fixture();
  const clock = () => '2026-09-06T05:45:00.000Z';
  const donor = createMemoryProcessReferenceFollowupStore();
  const failed = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: rawProvider({}), store: donor,
    idempotency_key: 'reference:attached-invalid', clock });
  const record = donor.listModelRuns(failed.reference_followup_run_id)[0];

  const store = createMemoryProcessReferenceFollowupStore();
  const paused = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: rawProvider({}), store, idempotency_key: 'reference:attached-invalid',
    max_model_calls: 0, clock });
  let run = store.getRun(paused.reference_followup_run_id);
  store.putModelRun(record);
  run = store.updateRun(run.reference_followup_run_id, run.version, {
    model_run_ids: [record.model_run_id], claims: {
      [record.request_digest]: { claim_id: 'process-reference-followup-claim:attached-invalid',
        request_digest: record.request_digest, followup_batch_id: record.followup_batch_id,
        claimed_at: clock() }
    }
  });
  const never = rawProvider({ provider: 'unexpected' });
  const recovered = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: never, store, idempotency_key: 'reference:attached-invalid', clock });
  assert.equal(recovered.status, 'failed');
  assert.equal(recovered.failure.code, 'REFERENCE_FOLLOWUP_PROVIDER_ENVELOPE_INVALID');
  assert.equal(never.calls, 0);
  assert.deepEqual(store.listModelRuns(recovered.reference_followup_run_id)[0].raw_response, {});
});

test('a finished run is reconstructed from saved responses and rejects a rehashed forged bundle', async (t) => {
  const data = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-forged-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let store = createFileProcessReferenceFollowupStore({ directory });
  const ready = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data), store, idempotency_key: 'reference:forged' });
  const file = path.join(directory, 'process-reference-followup.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const original = state.bundles[ready.bundle.process_reference_followup_id];
  const body = structuredClone(original);
  delete body.process_reference_followup_id;
  body.successor_revisions[0].proposed_value.requester = 'Forged requester';
  const forgedId = contentId('process-reference-followup', body);
  state.bundles = { [forgedId]: { process_reference_followup_id: forgedId, ...body } };
  state.runs[ready.reference_followup_run_id].process_reference_followup_id = forgedId;
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  store = createFileProcessReferenceFollowupStore({ directory, readOnly: true });
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: providerFixture(data, { fail: true }), store, idempotency_key: 'reference:forged' }),
  /REFERENCE_FOLLOWUP_STORED_BUNDLE_INVALID/);
});

test('a rehashed Codex record cannot drop its top-level response reference', async (t) => {
  const data = fixture();
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-link-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let store = createFileProcessReferenceFollowupStore({ directory });
  const ready = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: codexEnvelopeProvider(data), store, idempotency_key: 'reference:missing-link' });
  const file = path.join(directory, 'process-reference-followup.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = state.runs[ready.reference_followup_run_id];
  const oldId = run.model_run_ids[0];
  const body = structuredClone(state.model_runs[oldId]);
  delete body.model_run_id;
  delete body.provider_response_reference;
  const newId = contentId('process-reference-followup-provider-model-run', body);
  state.model_runs = { [newId]: { model_run_id: newId, ...body } };
  state.model_run_order = [newId];
  run.model_run_ids = [newId];
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  store = createFileProcessReferenceFollowupStore({ directory, readOnly: true });
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: codexEnvelopeProvider(data, { fail: true }), store,
    idempotency_key: 'reference:missing-link' }), /REFERENCE_FOLLOWUP_STORED_MODEL_RUN_INVALID/);
});

test('durable runner uses the pinned Codex CLI purpose through an injected tool-free transport', async (t) => {
  const data = fixture();
  const journalDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-journal-')));
  t.after(() => fs.rmSync(journalDirectory, { recursive: true, force: true }));
  const journal = createFileCodexCliResponseJournal({ directory: journalDirectory });
  const storeDirectory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'reference-followup-codex-store-')));
  t.after(() => fs.rmSync(storeDirectory, { recursive: true, force: true }));
  let prompt;
  let finalText;
  const provider = createCodexCliModelProvider({ journal,
    transport: async input => {
      prompt = input.stdin;
      const request = JSON.parse(prompt.split('\n').find(row => row.startsWith('REQUEST_JSON:'))
        .slice('REQUEST_JSON:'.length));
      finalText = JSON.stringify(outputFor(request, data));
      const stdout = [
        { type: 'thread.started', thread_id: 'thread:fixture' },
        { type: 'turn.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: finalText } },
        { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 0,
          cache_write_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 0 } }
      ].map(JSON.stringify).join('\n');
      return { exitCode: 0, stdout, stderr: '' };
    },
    nativeFinalReader: async () => ({ state: 'PRESENT', text: finalText })
  });
  const store = createFileProcessReferenceFollowupStore({ directory: storeDirectory });
  const result = await runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider, store, idempotency_key: 'reference:codex-cli' });
  assert.equal(result.status, 'ready');
  assert.equal(provider.liveCallCount, 1);
  assert.ok(Buffer.byteLength(prompt, 'utf8') < 128 * 1024);
  const record = store.listModelRuns(result.reference_followup_run_id)[0];
  assert.equal(record.provider, 'codex-cli');
  assert.equal(record.parameters.output_contract_version, REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_VERSION);
  assert.equal(record.parameters.output_contract_digest, REFERENCE_FOLLOWUP_OUTPUT_CONTRACT_DIGEST);
  assert.deepEqual(record.provider_response_reference, {
    request_digest: require('node:crypto').createHash('sha256').update(prompt).digest('hex'),
    journal_attempt_id: record.provider_response_reference.journal_attempt_id, journal_configured: true
  });
  assert.match(record.provider_response_reference.journal_attempt_id,
    /^codex-cli-attempt:[a-f0-9]{64}$/);
  assert.equal(record.usage.cost_usd, null);
  assert.equal(record.usage.cost_basis, 'NOT_REPORTED_BY_CLI');

  const unresolvedOutput = { followup_batch_id: record.request.followup_batch_id, proposals: [],
    unresolved: [{ unresolved_reference_id: data.unresolved.unresolved_reference_id,
      candidate_id: data.request.candidate_id, field: 'related_bid_reference',
      reason: 'NO_EXACT_SOURCE_LINK' }] };
  const alternativeEnvelope = { ...structuredClone(record.raw_response), output: unresolvedOutput };
  const alternative = await runProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: { complete: async () => alternativeEnvelope },
    idempotency_key: 'reference:codex-cli' });
  const file = path.join(storeDirectory, 'process-reference-followup.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const run = state.runs[result.reference_followup_run_id];
  const body = structuredClone(record);
  delete body.model_run_id;
  body.raw_response = alternativeEnvelope;
  body.response_digest = contentId('process-reference-followup-provider-response', alternativeEnvelope);
  const forgedRecordId = contentId('process-reference-followup-provider-model-run', body);
  state.model_runs = { [forgedRecordId]: { model_run_id: forgedRecordId, ...body } };
  state.model_run_order = [forgedRecordId];
  run.model_run_ids = [forgedRecordId];
  run.status = alternative.status;
  run.process_reference_followup_id = alternative.bundle.process_reference_followup_id;
  state.bundles = { [alternative.bundle.process_reference_followup_id]: alternative.bundle };
  fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
  let replayTransportCalls = 0;
  const coldProvider = createCodexCliModelProvider({ journal, transport: async () => {
    replayTransportCalls += 1; throw new Error('must not execute');
  }, nativeFinalReader: async () => { throw new Error('must not read native final'); } });
  await assert.rejects(runDurableProcessReferenceFollowup({ analysis_snapshot: data.snapshot,
    provider: coldProvider,
    store: createFileProcessReferenceFollowupStore({ directory: storeDirectory, readOnly: true }),
    idempotency_key: 'reference:codex-cli' }), /REFERENCE_FOLLOWUP_SAVED_RESPONSE_MISMATCH/);
  assert.equal(replayTransportCalls, 0);
});
