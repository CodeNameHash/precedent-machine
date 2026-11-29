'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createModelProvider, modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createLocalSourceBundle, loadLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createFileCandidateSourceAuditStore, createMemoryCandidateSourceAuditStore }
  = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { createFileCodexCliResponseJournal }
  = require('../lib/storylines/codex-cli-response-journal');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  SOURCE_AUDIT_OUTPUT_CONTRACT, SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION, SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE,
  deriveCandidateSourceAuditOutput }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE, assertCandidateSourceAuditProfile,
  assertNegativeDisclosureSource, validateCandidateSourceAuditOutput }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { SOURCE_AUDIT_PROMPT, candidateSourceAuditRenderedPromptByteCount }
  = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { renderCandidateSourceAuditPrompt }
  = require('../lib/storylines/candidate-source-audit-prompt');
const { readOrdinaryNegativeDisclosureAudit, runOrdinaryNegativeDisclosureAudit }
  = require('../lib/server/ordinary-negative-disclosure-audit');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');
const { createOrdinaryNegativeDisclosureInventory, assertOrdinaryNegativeDisclosureInventory,
  projectOrdinaryNegativeDisclosureInventory }
  = require('../lib/storylines/ordinary-negative-disclosure-inventory');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, createOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { assertOrdinaryAnalysisJob, createOrdinaryAnalysisJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryNegativeDisclosureDriver }
  = require('../lib/server/ordinary-negative-disclosure-driver');
const { assertOrdinaryNegativeDisclosureReceipt }
  = require('../lib/server/ordinary-negative-disclosure-receipt');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

function resign(snapshot) {
  const { analysis_snapshot_id: omitted, ...body } = snapshot;
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

async function setup(t, options = {}) {
  const fixture = await createBackgroundSourceFixture(options);
  const section = buildBackgroundSection(fixture);
  const packageDocument = [...fixture.core.store.documents.values()][0];
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument, sourceUnits: section.source_units,
    orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'negative-audit-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const loaded = loadLocalSourceBundle({ directory });
  const canonicalBytes = loaded.readCanonicalBytes();
  const sourceUnits = loaded.bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit);
  const snapshot = resign({
    analysis_run_id: contentId('analysis-run', { source_bundle_id: bundle.bundle_id, fixture: true }),
    status: 'completed', transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    documents: [loaded.document], source_units: sourceUnits, candidates: [],
    section_manifest: buildOrderedSectionManifest({
      admission: { documents: [loaded.document], sourceUnits: loaded.bundle.source_units,
        documentBytes: new Map([[loaded.document.document_id, canonicalBytes]]) },
      admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section
    }),
    execution_coverage: { status: 'COMPLETE', source_gaps: [], failed_source_unit_ids: [],
      processed_source_unit_ids: sourceUnits.map(unit => unit.source_unit_id) }
  });
  return { directory, snapshot, bundle };
}

test('combined 1.3 parent cannot widen the full-Background supplement to prior filings', async t => {
  const { directory, snapshot, bundle } = await setup(t);
  const identity = suffix => ({ profile_id: `fixture-${suffix}`, version: '1.0.0',
    contract_version: '1.0.0', digest: suffix.repeat(64).slice(0, 64) });
  const parent = createOrdinaryAnalysisJob({ request: { selection_key: 'combined-fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => ({
    host_id: 'local-test', source_bundle_id: bundle.bundle_id,
    combined_source_bundle_id: `combined-local-source-bundle:${'c'.repeat(64)}`,
    extraction_profile_identity: identity('a'), source_audit_profile_identity: identity('b'),
    runner_version: 'fixture-runner', provider_settings_digest: 'd'.repeat(64),
    assessment_partition: 'DEVELOPMENT'
  }) }, clock: () => '2026-09-10T12:00:00.000Z' });
  const priorDocument = { ...structuredClone(snapshot.documents[0]),
    document_id: 'e'.repeat(64), canonical_sha256: 'f'.repeat(64) };
  const priorUnit = { ...structuredClone(snapshot.source_units[0]),
    document_id: priorDocument.document_id, source_unit_id: `source-unit:${'9'.repeat(64)}`,
    text: 'A prior filing states that the parties entered into exclusivity.',
    text_sha256: crypto.createHash('sha256').update(
      'A prior filing states that the parties entered into exclusivity.').digest('hex') };
  const combinedSnapshot = resign({ ...structuredClone(snapshot),
    admission_set_id: '8'.repeat(64), documents: [priorDocument, ...snapshot.documents],
    source_units: [priorUnit, ...snapshot.source_units],
    execution_coverage: { ...structuredClone(snapshot.execution_coverage),
      processed_source_unit_ids: snapshot.execution_coverage.processed_source_unit_ids },
    prior_source_evidence_scope: { state: 'SUPPORTING_EVIDENCE_ONLY',
      document_ids: [priorDocument.document_id], source_unit_ids: [priorUnit.source_unit_id] } });
  const readyParent = { ...structuredClone(parent), status: 'READY', version: 1,
    updated_at: '2026-09-10T12:00:01.000Z', outcome: {
      analysis_run_id: combinedSnapshot.analysis_run_id,
      analysis_snapshot_id: combinedSnapshot.analysis_snapshot_id,
      candidate_source_audit_id: `candidate-source-audit:${'7'.repeat(64)}`,
      completed_source_units: snapshot.section_manifest.units.length,
      total_source_units: snapshot.section_manifest.units.length
    } };
  assert.equal(assertOrdinaryAnalysisJob(readyParent), readyParent);
  assert.equal(readyParent.schema, 'storylines-ordinary-analysis-job/1.3.0');

  await assert.rejects(readOrdinaryBackgroundExaminationSource({
    snapshot: combinedSnapshot, directory
  }), /ORDINARY_BACKGROUND_EXAMINATION_SOURCE_SNAPSHOT_INVALID/);

  const currentOnly = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  assert.equal(currentOnly.scope.source_bundle_id, readyParent.request.binding.source_bundle_id);
  assert.equal(currentOnly.source_units.some(unit => unit.source_unit_id === priorUnit.source_unit_id),
    false);
});

function manyParagraphHtml(count) {
  const paragraphs = Array.from({ length: count }, (_, index) =>
    `<p>Background paragraph ${index + 1} states a neutral process event.</p>`).join('\n');
  return `<!doctype html><html><body>
<p><b>Background of the Merger</b></p>
<p>Summary outside the narrative.</p>
<p style="margin-top:18pt;margin-left:4%"><b><a name="background"></a>Background of the Merger</b></p>
${paragraphs}
<p style="margin-top:18pt;margin-left:4%"><b><a name="recommendation"></a>Recommendation of the Board</b></p>
<p>Material after the selected section.</p>
</body></html>`;
}

test('server boundary runs and reopens a scope-bound negative disclosure audit', async t => {
  const { directory, snapshot } = await setup(t);
  const requests = [];
  const prompts = [];
  let providerError = null;
  const analysisPath = path.join(directory, 'negative-audit-store');
  const responsePath = path.join(directory, 'negative-audit-responses');
  fs.mkdirSync(analysisPath, { mode: 0o700 });
  fs.mkdirSync(responsePath, { mode: 0o700 });
  const analysisDirectory = fs.realpathSync(analysisPath);
  const responseDirectory = fs.realpathSync(responsePath);
  const journal = createFileCodexCliResponseJournal({ directory: responseDirectory });
  const rawProvider = createCodexCliModelProvider({
    journal,
    transport: async input => {
      prompts.push(input.stdin);
      const requestLine = input.stdin.split('\n').find(line => line.startsWith('REQUEST_JSON:'));
      const request = JSON.parse(requestLine.slice('REQUEST_JSON:'.length));
      requests.push(request);
      const output = { audit_batch_id: request.audit_batch_id,
        negative_disclosure_claim: request.negative_disclosure_claim,
        negative_disclosure_assessments: request.negative_disclosure_target_source_unit_ids.map(id => ({
          target_source_unit_id: id, state: 'NO_ARRANGEMENT_DISCLOSURE',
          reason: 'No arrangement is disclosed.', citations: [] })) };
      const stdout = [{ type: 'thread.started', thread_id: 'negative-fixture' },
        { type: 'turn.started' },
        { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
        { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
          cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
        .map(JSON.stringify).join('\n');
      return { exitCode: 0, stdout, stderr: '' };
    },
    nativeFinalReader: async (_path, _maximum, result) => {
      const event = result.stdout.split('\n').map(JSON.parse)
        .find(row => row.type === 'item.completed' && row.item?.type === 'agent_message');
      return { state: 'PRESENT', text: event.item.text };
    }
  });
  const provider = { ...rawProvider, complete: async request => {
    try { return await rawProvider.complete(request); }
    catch (error) { providerError = error; throw error; }
  } };
  const store = createFileCandidateSourceAuditStore({ directory: analysisDirectory });
  const result = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider, store, idempotency_key: 'negative:fixture' });
  assert.equal(result.status, 'ready', JSON.stringify({ result, requests,
    providerError: providerError?.stack, modelRuns: store.listModelRuns(result.audit_run_id) }));
  assert.equal(result.audit.negative_disclosure_examination.aggregate_state,
    'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION');
  assert.equal(result.audit.coverage.scope, 'EXACT_BACKGROUND_SECTION_FOR_SPECIFIC_PROPOSITION');
  assert.equal(result.audit.audit_profile.candidate_selector, 'NONE');
  assert.ok(requests.length > 0);
  assert.deepEqual(requests.flatMap(request => request.negative_disclosure_target_source_unit_ids),
    result.audit.negative_disclosure_examination.source_scope.units.map(row => row.source_unit_id));
  for (const request of requests) {
    assert.deepEqual(request.coverage.checked_source_unit_ids,
      request.negative_disclosure_target_source_unit_ids);
  }
  assert.equal(requests.some(request => JSON.stringify(request).includes('fact_state')), false);
  assert.match(prompts[0], /request, proposed term change, draft term or conditional authority is not automatically an arrangement/);
  assert.match(prompts[0], /entry into, extension of, or termination of an exclusivity arrangement/);
  assert.deepEqual(result.audit.evidence_spans, []);
  const backgroundSource = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  requests.forEach((request, index) => assert.equal(
    candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
      profile: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE, batch: request,
      negative_disclosure_source: backgroundSource }),
    Buffer.byteLength(prompts[index], 'utf8')));
  const contextOnly = structuredClone(requests.find(request => request.source_units.length > 1));
  contextOnly.negative_disclosure_target_source_unit_ids.pop();
  contextOnly.coverage.checked_source_unit_ids =
    [...contextOnly.negative_disclosure_target_source_unit_ids];
  const batchKeys = ['contract_version', 'profile_id', 'profile_version', 'section_manifest_id',
    'analysis_snapshot_id', 'batch_index', 'sequence_start', 'sequence_end',
    'target_candidate_ids', 'source_units', 'candidates', 'negative_disclosure_claim',
    'negative_disclosure_source_scope', 'negative_disclosure_target_source_unit_ids', 'coverage'];
  contextOnly.audit_batch_id = contentId('candidate-source-audit-batch',
    Object.fromEntries(batchKeys.map(key => [key, contextOnly[key]])));
  contextOnly.request_digest = modelRequestDigest(contextOnly);
  await rawProvider.complete(contextOnly);
  const forgedCoverage = structuredClone(contextOnly);
  forgedCoverage.coverage.checked_source_unit_ids = forgedCoverage.source_units
    .map(row => row.source_unit_id);
  forgedCoverage.request_digest = modelRequestDigest(forgedCoverage);
  await assert.rejects(rawProvider.complete(forgedCoverage),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
  const bindings = { analysis_snapshot: snapshot, candidate_source_audit: result.audit,
    background_examination_source: backgroundSource };
  const inventory = createOrdinaryNegativeDisclosureInventory(bindings);
  assert.equal(inventory.fact_state, 'ABSENT');
  assert.equal(assertOrdinaryNegativeDisclosureInventory(inventory, bindings), inventory);
  const projection = projectOrdinaryNegativeDisclosureInventory(inventory, bindings);
  assert.equal(projection.fact_state, 'ABSENT');
  assert.deepEqual(projection.source_scope.examined_source_unit_ids,
    backgroundSource.scope.units.map(row => row.source_unit_id));
  const transportCalls = requests.length;
  const negativeRequest = {
    ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    source_bundle_id: backgroundSource.scope.source_bundle_id,
    background_examination_scope_id: backgroundSource.scope.background_examination_scope_id,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id:
      `ordinary-analysis-result-package-receipt:${'2'.repeat(64)}`,
    host_id: 'local-test', provider_settings_digest: '3'.repeat(64)
  };
  let negativeJob = createOrdinaryNegativeDisclosureJob({ request: negativeRequest,
    clock: () => '2026-09-09T15:00:00.000Z' });
  const negativeStore = {
    async listClaimable() { return [structuredClone(negativeJob)]; },
    async compareAndSwap({ expectedVersion, nextState }) {
      assert.equal(expectedVersion, negativeJob.version);
      negativeJob = structuredClone(nextState);
      return structuredClone(negativeJob);
    }
  };
  const driver = createOrdinaryNegativeDisclosureDriver({ store: negativeStore,
    workerId: 'worker-test', hostId: 'local-test', providerTimeoutMs: 1000,
    clock: (() => { let tick = 0; return () =>
      new Date(Date.parse('2026-09-09T15:00:01.000Z') + tick++).toISOString(); })(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    inspectAuditUsage: () => ({ total_durable_reserved_calls: transportCalls,
      recovery_required: false }),
    loadJobContext: async () => ({ analysis_snapshot: snapshot,
      background_examination_source: backgroundSource }),
    runAudit: async () => ({ status: 'ready', audit_run_id: result.audit_run_id,
      audit: result.audit }) });
  assert.equal((await driver.runOneIteration({
    maxTotalReservedCalls: transportCalls })).state, 'PROGRESSED');
  assert.equal(negativeJob.status, 'READY');
  const coldReady = structuredClone(negativeJob);
  assert.equal(assertOrdinaryNegativeDisclosureReceipt(coldReady.outcome.receipt, {
    job: coldReady, analysis_snapshot: snapshot,
    background_examination_source: backgroundSource }), coldReady.outcome.receipt);
  assert.equal(requests.length, transportCalls);
  await assert.rejects(rawProvider.complete({ ...requests[0], reviewer_id: 'smuggled' }),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
  const malformedScope = structuredClone(requests[0]);
  malformedScope.negative_disclosure_source_scope.transaction_id = 'not-a-digest';
  malformedScope.request_digest = modelRequestDigest(malformedScope);
  await assert.rejects(rawProvider.complete(malformedScope),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
  const extraScope = structuredClone(requests[0]);
  extraScope.negative_disclosure_source_scope.reviewer_id = 'smuggled';
  extraScope.request_digest = modelRequestDigest(extraScope);
  await assert.rejects(rawProvider.complete(extraScope),
    /CODEX_CLI_SOURCE_AUDIT_REQUEST_INVALID/);
  assert.equal(requests.length, transportCalls);
  const reopened = await readOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    store, idempotency_key: 'negative:fixture' });
  assert.deepEqual(reopened.audit, result.audit);
  const journalRecords = fs.readdirSync(responseDirectory).map(name =>
    JSON.parse(fs.readFileSync(path.join(responseDirectory, name), 'utf8')));
  assert.ok(journalRecords.every(record => record.state === 'RECEIVED'));
  const cold = await readOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    store: createFileCandidateSourceAuditStore({ directory: analysisDirectory, readOnly: true }),
    idempotency_key: 'negative:fixture' });
  assert.deepEqual(cold.audit, result.audit);
  assert.equal(requests.length, transportCalls);
});

test('negative profile and output contracts are exact and assessment cardinality fails closed', async t => {
  const { directory, snapshot } = await setup(t);
  let request;
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-negative-contract',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async value => {
      request = structuredClone(value);
      return { audit_batch_id: value.audit_batch_id,
        negative_disclosure_claim: value.negative_disclosure_claim,
        negative_disclosure_assessments: value.negative_disclosure_target_source_unit_ids.map(id => ({
          target_source_unit_id: id, state: 'NO_ARRANGEMENT_DISCLOSURE',
          reason: 'No arrangement is disclosed.', citations: [] })) };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const result = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider, store: createMemoryCandidateSourceAuditStore(), idempotency_key: 'negative:contract' });
  assert.equal(result.status, 'ready');
  const output = { audit_batch_id: request.audit_batch_id,
    negative_disclosure_claim: request.negative_disclosure_claim,
    negative_disclosure_assessments: request.negative_disclosure_target_source_unit_ids.map(id => ({
      target_source_unit_id: id, state: 'NO_ARRANGEMENT_DISCLOSURE',
      reason: 'No arrangement is disclosed.', citations: [] })) };
  const duplicate = structuredClone(output);
  duplicate.negative_disclosure_assessments.push(
    structuredClone(duplicate.negative_disclosure_assessments[0]));
  assert.throws(() => validateCandidateSourceAuditOutput({ batch: request, output: duplicate }),
    /SOURCE_AUDIT_NEGATIVE_DISCLOSURE_OUTPUT_INVALID/);
  const extra = structuredClone(output);
  extra.negative_disclosure_assessments.push({ target_source_unit_id: `source-unit:${'f'.repeat(64)}`,
    state: 'NO_ARRANGEMENT_DISCLOSURE', reason: 'Extra.', citations: [] });
  assert.throws(() => validateCandidateSourceAuditOutput({ batch: request, output: extra }),
    /SOURCE_AUDIT_NEGATIVE_DISCLOSURE_OUTPUT_INVALID/);
  const missing = structuredClone(output);
  missing.negative_disclosure_assessments.pop();
  assert.equal(validateCandidateSourceAuditOutput({ batch: request, output: missing })
    .missing_negative_disclosure_source_unit_ids.length, 1);
  assert.throws(() => assertCandidateSourceAuditProfile({
    ...structuredClone(NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE), version: '3.0.1'
  }), /SOURCE_AUDIT_PROFILE_INVALID/);
  assert.throws(() => assertCandidateSourceAuditProfile({
    ...structuredClone(NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE),
    limits: { ...NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.limits, max_source_units_per_batch: 13 }
  }), /SOURCE_AUDIT_PROFILE_INVALID/);
  assert.throws(() => deriveCandidateSourceAuditOutput({ batch: request, raw_output: output,
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }),
  /SOURCE_AUDIT_OUTPUT_CONTRACT_PROVENANCE_INVALID/);

  const source = await readOrdinaryBackgroundExaminationSource({ snapshot, directory });
  for (const mutate of [
    value => { value.scope.units.pop(); value.source_units.pop(); },
    value => { value.scope.start_byte += 1; },
    value => { value.scope.structural_segments_digest = 'f'.repeat(64); }
  ]) {
    const changed = structuredClone(source);
    mutate(changed);
    const { background_examination_scope_id: omitted, ...body } = changed.scope;
    changed.scope.background_examination_scope_id = contentId('background-examination-scope', body);
    assert.throws(() => assertNegativeDisclosureSource(snapshot, changed),
      /SOURCE_AUDIT_NEGATIVE_DISCLOSURE_SOURCE_INVALID/);
  }
});

test('negative disclosure evidence uses UTF-8 byte coordinates', async t => {
  const { directory, snapshot } = await setup(t);
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-negative-audit',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      negative_disclosure_claim: request.negative_disclosure_claim,
      negative_disclosure_assessments: request.negative_disclosure_target_source_unit_ids.map(id => {
        const source = request.source_units.find(unit => unit.source_unit_id === id);
        const quotation = source.text.includes('Café Alpha') ? 'Café Alpha' : null;
        return { target_source_unit_id: id,
          state: quotation ? 'AMBIGUOUS' : 'NO_ARRANGEMENT_DISCLOSURE',
          reason: quotation ? 'The phrase needs semantic examination.' : 'No arrangement is disclosed.',
          citations: quotation ? [{ source_unit_id: id, quotation }] : [] };
      }) }), usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const result = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider, store: createMemoryCandidateSourceAuditStore(), idempotency_key: 'negative:utf8' });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  assert.equal(result.audit.negative_disclosure_examination.aggregate_state, 'AMBIGUOUS');
  const evidence = result.audit.evidence_spans.find(row => row.quotation === 'Café Alpha');
  assert.equal(evidence.end_byte - evidence.start_byte, Buffer.byteLength('Café Alpha', 'utf8'));
});

test('negative aggregate gives disclosure precedence and treats a missing unit as failed', async t => {
  const { directory, snapshot } = await setup(t);
  const completeProvider = createModelProvider({ provider: 'fixture', model: 'fixture-precedence',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      negative_disclosure_claim: request.negative_disclosure_claim,
      negative_disclosure_assessments: request.negative_disclosure_target_source_unit_ids.map((id, index) => {
        const source = request.source_units.find(unit => unit.source_unit_id === id);
        const state = index === 0 ? 'AMBIGUOUS' : index === 1
          ? 'ARRANGEMENT_DISCLOSURE' : 'NO_ARRANGEMENT_DISCLOSURE';
        return { target_source_unit_id: id, state, reason: `Machine state ${state}.`,
          citations: state === 'NO_ARRANGEMENT_DISCLOSURE' ? []
            : [{ source_unit_id: id, quotation: source.text }] };
      }) }), usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const complete = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider: completeProvider, store: createMemoryCandidateSourceAuditStore(),
    idempotency_key: 'negative:precedence' });
  assert.equal(complete.audit.negative_disclosure_examination.aggregate_state, 'DISCLOSED');

  const missingProvider = createModelProvider({ provider: 'fixture', model: 'fixture-missing',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      negative_disclosure_claim: request.negative_disclosure_claim,
      negative_disclosure_assessments: request.negative_disclosure_target_source_unit_ids.slice(1).map(id => ({
        target_source_unit_id: id, state: 'NO_ARRANGEMENT_DISCLOSURE',
        reason: 'No arrangement is disclosed.', citations: [] })) }),
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const missing = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider: missingProvider, store: createMemoryCandidateSourceAuditStore(),
    idempotency_key: 'negative:missing' });
  assert.equal(missing.audit.negative_disclosure_examination.aggregate_state, 'FAILED');
  assert.equal(missing.audit.coverage.state, 'FAILED');
  assert.equal(missing.audit.coverage.missing_source_unit_ids.length, 1);
});

test('negative audit splits the whole scope, pauses, and resumes at the exact next batch', async t => {
  const { directory, snapshot } = await setup(t, { html: manyParagraphHtml(15) });
  const requests = [];
  const provider = createModelProvider({ provider: 'fixture', model: 'fixture-resume',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => {
      requests.push(structuredClone(request));
      return { audit_batch_id: request.audit_batch_id,
        negative_disclosure_claim: request.negative_disclosure_claim,
        negative_disclosure_assessments: request.negative_disclosure_target_source_unit_ids.map(id => ({
          target_source_unit_id: id, state: 'NO_ARRANGEMENT_DISCLOSURE',
          reason: 'No arrangement is disclosed.', citations: [] })) };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryCandidateSourceAuditStore();
  const first = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider, store, idempotency_key: 'negative:resume', max_model_calls: 1 });
  assert.equal(first.status, 'partial');
  assert.equal(first.pause_reason, 'MODEL_CALL_BUDGET_REACHED');
  assert.equal(requests.length, 1);
  const resumed = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider, store, idempotency_key: 'negative:resume' });
  assert.equal(resumed.status, 'ready', JSON.stringify(resumed));
  assert.ok(requests.length > 1);
  assert.ok(requests.every(request => request.source_units.length <= 12));
  assert.ok(requests.every(request => Buffer.byteLength(JSON.stringify(request), 'utf8') < 128 * 1024));
  const scopedIds = resumed.audit.negative_disclosure_examination.source_scope.units
    .map(row => row.source_unit_id);
  assert.deepEqual(requests.flatMap(request => request.negative_disclosure_target_source_unit_ids), scopedIds);
  assert.deepEqual(resumed.audit.negative_disclosure_examination.model_run_ids,
    resumed.audit.batch_ids.map(id => resumed.audit.producer_model_run_ids_by_batch[id]));
  assert.deepEqual((await readOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    store, idempotency_key: 'negative:resume' })).audit, resumed.audit);
});

test('a failed negative audit stays contained without an explicit recovery', async t => {
  const { directory, snapshot } = await setup(t);
  const invalid = createModelProvider({ provider: 'fixture', model: 'fixture-invalid-negative',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      negative_disclosure_claim: request.negative_disclosure_claim,
      negative_disclosure_assessments: [], reviewer_id: 'forbidden' }),
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const store = createMemoryCandidateSourceAuditStore();
  const failed = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider: invalid, store, idempotency_key: 'negative:failed' });
  assert.equal(failed.status, 'failed');
  assert.equal(invalid.callCount, 1);
  const replacement = createModelProvider({ provider: 'fixture', model: 'fixture-hidden-retry',
    parameters: { output_contract_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async () => { throw new Error('HIDDEN_RETRY_FORBIDDEN'); } });
  const repeated = await runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot, directory,
    provider: replacement, store, idempotency_key: 'negative:failed' });
  assert.equal(repeated.status, 'failed');
  assert.deepEqual(repeated.failure, failed.failure);
  assert.equal(replacement.callCount, 0);
});

test('server boundary refuses a snapshot from a different saved source bundle', async t => {
  const first = await setup(t);
  const second = await setup(t, { multilineParagraph: true });
  await assert.rejects(runOrdinaryNegativeDisclosureAudit({ analysis_snapshot: first.snapshot,
    directory: second.directory, provider: { complete: async () => ({}) },
    store: createMemoryCandidateSourceAuditStore(), idempotency_key: 'negative:mismatch' }),
  /ORDINARY_BACKGROUND_EXAMINATION_SOURCE_SNAPSHOT_SOURCE_MISMATCH/);
});

test('legacy prompt, request and digest bytes remain fixed', () => {
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(SOURCE_AUDIT_PROMPT)).digest('hex'),
    '0cdeb2367501387b7f8873da65c6a24ab10e1eb030a024a96f77cf800f40bd70');
  const request = { purpose: 'candidate-source-audit',
    contract_version: 'storylines-candidate-source-audit/1.0.0',
    source_audit_profile: { profile_id: 'storylines-candidate-source-audit', version: '1.0.0',
      contract_version: 'storylines-candidate-source-audit/1.0.0',
      selector_version: 'consecutive-source-window/1.0.0',
      candidate_selector: 'ALL_SNAPSHOT_CANDIDATES', coverage_scope: 'CHECKED_SOURCE_UNITS_ONLY',
      limits: { preceding_source_units: 1, following_source_units: 2,
        max_source_units_per_batch: 8, max_candidates_per_batch: 32, max_batch_bytes: 98304 } },
    target_candidate_ids: [], source_units: [], candidates: [] };
  assert.equal(modelRequestDigest(request),
    'model-request:e2ff409367b845d44cdca16a497e3c34609aeafdc934d69f06e4cfeb1d6b6564');
  const prompt = renderCandidateSourceAuditPrompt({ request,
    output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract: SOURCE_AUDIT_OUTPUT_CONTRACT, source_audit_mode: 'TARGETS_ONLY',
    field_support_json_pointers: {}, target_value_schemas: {}, target_concept_semantics: {},
    process_concept_catalogue: {}, value_schema_guidance: SOURCE_AUDIT_VALUE_SCHEMA_GUIDANCE });
  assert.equal(Buffer.byteLength(prompt, 'utf8'), 6507);
  assert.equal(crypto.createHash('sha256').update(prompt).digest('hex'),
    'ca6f018457b05f14f6ac971ec0ec12924cbecd7d08d5cce098cf367fabc7bc43');
});
