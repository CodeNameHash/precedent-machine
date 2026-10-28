'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createOrderedSectionFixture, createOrderedSectionSourceCore }
  = require('./helpers/phase1c-ordered-section-fixture');
const { createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const option = { version: '1.0.0', max_prior_units: 3, max_window_bytes: 65536 };

async function run({ fixture = createOrderedSectionFixture(), window, maxBytes, complete } = {}) {
  const requests = [];
  const profile = structuredClone(fixture.profile);
  if (maxBytes) profile.limits.max_extraction_request_bytes = maxBytes;
  const provider = createModelProvider({ provider: 'prior-window-offline', model: 'no-model', complete: async request => {
    requests.push(structuredClone(request));
    return complete ? complete(request) : { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture),
    provider, extractionProfile: profile, clock: () => 1000 });
  const input = { transaction_id: fixture.transactionId, admission_set_id: fixture.admissionSetId,
    extraction_profile_id: profile.profile_id, idempotency_key: 'prior-window-default-byte-stability',
    ordered_section: fixture.orderedSection, extraction_prompt_version: '1.3.0',
    ...(window ? { prior_source_window: window } : {}) };
  const started = await analysis.startStorylineAnalysis(input);
  let result, error;
  try { result = await analysis.resumeStorylineAnalysis(started.analysis_run_id); } catch (e) { error = e; }
  return { analysis, input, started, requests, result, error, fixture };
}

test('ordinary instruction1.3 requests retain exact pre-integration bytes', async () => {
  const x = await run();
  assert.equal(x.result.status, 'ready');
  assert.deepEqual(x.requests.map(r => hash(JSON.stringify(r))), [
    'f92a6dad2ce2192d58a2360018b4dc3a5ce87e2866d8e2a9582005131f907114',
    '11e2f3a70e03c246e4626b827aeab434b1ea755b2f00f106e463274697629d10',
    '58511b22266cb0333325b5a69957e7c388a24c143ac5192a9f3e16a5d86173ef'
  ]);
});

test('opt-in requests retain full preceding spans with checkpoint-bound evidence', async () => {
  const x = await run({ window: option });
  assert.equal(x.result.status, 'ready');
  assert.equal(x.requests[0].section_context.adjacent_source_evidence, undefined);
  const context = x.requests[2].section_context;
  assert.deepEqual(context.adjacent_source_evidence.sources.map(s => s.evidence.quotation),
    x.fixture.source_units.slice(0, 2).map(s => s.text));
  assert(context.adjacent_source_evidence.sources.every(s => s.evidence.verification_state === 'EXACT_UNIQUE_MATCH'));
  assert(x.requests[2].preceding_context_checkpoint.adjacent_source_evidence_digest);
  assert(x.requests.every(r => Buffer.byteLength(JSON.stringify(r)) <= r.extraction_profile.limits.max_extraction_request_bytes));
});

test('the option is bound to run identity and cannot change during cold resume', async () => {
  const x = await run({ window: option });
  await assert.rejects(x.analysis.startStorylineAnalysis({ ...x.input,
    prior_source_window: { ...option, max_prior_units: 1 } }), /IDEMPOTENCY_KEY_CONFLICT/);
  const row = x.analysis.store.getRun(x.started.analysis_run_id);
  x.analysis.store.updateRun(row.analysis_run_id, row.status, {
    prior_source_window: { ...option, max_prior_units: 1 } });
  await assert.rejects(x.analysis.resumeStorylineAnalysis(row.analysis_run_id), /BINDING_INVALID/);
});

test('an irreducible required window is refused without a provider request', async () => {
  const x = await run({ window: option, maxBytes: 1024 });
  assert.equal(x.requests.length, 0);
  assert.match(x.error?.message || x.analysis.store.getRun(x.started.analysis_run_id).failure?.message,
    /REQUEST_(LIMIT|BOUND)_EXCEEDED|PRIOR_SOURCE_WINDOW/);
});

test('an oversized later required window refuses the run before the first provider call', async () => {
  let calls = 0;
  await assert.rejects(run({ window: { ...option, max_window_bytes: 1 },
    complete: () => { calls++; throw Error('PROVIDER_MUST_NOT_RUN'); } }), /WINDOW_BYTE_LIMIT_EXCEEDED/);
  assert.equal(calls, 0);
});

test('required raw evidence shares the context item bound', async () => {
  const fixture = createOrderedSectionFixture();
  fixture.profile.limits.max_context_items = 1;
  await assert.rejects(run({ fixture, window: option }), /CONTEXT_ITEM_BOUND_EXCEEDED/);
});

test('diagnostic preparation uses only the exact saved prefix and makes no calls or mutations', async () => {
  const x = await run();
  const before = JSON.stringify(x.analysis.store.getRun(x.started.analysis_run_id));
  const count = x.requests.length;
  const diagnostic = await x.analysis.preparePriorSourceWindowDiagnostic({ analysisRunId: x.started.analysis_run_id,
    sequenceIndex: 1, priorSourceWindow: option });
  assert.equal(diagnostic.status, 'DIAGNOSTIC_ONLY');
  assert.equal(diagnostic.provider_calls, 0);
  assert.equal(x.requests.length, count);
  assert.equal(JSON.stringify(x.analysis.store.getRun(x.started.analysis_run_id)), before);
  assert.equal(diagnostic.request.source_unit.source_unit_id, x.fixture.source_units[1].source_unit_id);
  assert.deepEqual(diagnostic.request.section_context.adjacent_source_evidence.sources.map(s => s.source_unit_id),
    [x.fixture.source_units[0].source_unit_id]);
  assert(!JSON.stringify(diagnostic.request).includes(x.fixture.source_units[2].text));
  await assert.rejects(x.analysis.preparePriorSourceWindowDiagnostic({ analysisRunId: x.started.analysis_run_id,
    sequenceIndex: 99, priorSourceWindow: option }), /DIAGNOSTIC_INPUT_INVALID/);
});

test('cold reopen produces the same required window and complete request', async () => {
  const x = await run({ window: option, complete: request => {
    if (request.sequence_index === 1) throw new Error('OFFLINE_PAUSE');
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const requests = [];
  const provider = createModelProvider({ provider: 'prior-window-offline', model: 'no-model', complete: async request => {
    requests.push(request); throw new Error('OFFLINE_PAUSE_AGAIN');
  } });
  const reopened = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(x.fixture), provider,
    store: x.analysis.store, extractionProfile: x.fixture.profile, clock: () => 1000 });
  await reopened.resumeStorylineAnalysis(x.started.analysis_run_id);
  assert.deepEqual(requests[0], x.requests[1]);
});

test('required raw passages survive when optional older context must shrink', async () => {
  const x = await run({ window: option, maxBytes: 15000, complete: request => {
    if (request.purpose === 'section-reconciliation') return { resolved_reference_ids: [], clarifications: [], links: [] };
    return { candidates: request.sequence_index === 0 ? Array.from({ length: 40 }, (_, i) => ({
      concept_id: 'section.fact', value: { label: `synthetic-${i}-${'x'.repeat(300)}` },
      quotation: request.source_unit.text,
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }
    })) : [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const request = x.requests.find(r => r.sequence_index === 2);
  assert(request);
  assert(Buffer.byteLength(JSON.stringify(request)) <= 15000);
  assert.deepEqual(request.section_context.adjacent_source_evidence.sources.map(x => x.evidence.quotation),
    x.fixture.source_units.slice(0, 2).map(x => x.text));
  assert(request.section_context.candidates.length < 40);
  assert(request.section_context.delivery_summary?.omitted_item_count > 0
    || request.section_context.overflow_summary?.count > 0);
});

test('qualified current facts can cite exact prior spans but still need their own current quotation', async () => {
  const x = await run({ window: option, complete: request => {
    const evidence = request.section_context.adjacent_source_evidence?.sources[0].evidence;
    return { candidates: evidence ? [{ concept_id: 'section.fact',
      value: { label: 'current discussion', prior_detail: 'initial approach' }, quotation: request.source_unit.text,
      field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        prior_detail: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [evidence.evidence_span_id] } } }] : [],
    unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  assert.equal(x.result.status, 'ready');
  const row = x.analysis.store.getRun(x.started.analysis_run_id);
  const candidate = row.unit_results[x.fixture.source_units[1].source_unit_id].candidates[0];
  assert.equal(candidate.evidence.source_unit_id, x.fixture.source_units[1].source_unit_id);
  assert(candidate.supporting_evidence.some(e => e.source_unit_id === x.fixture.source_units[0].source_unit_id));
  const { assertCandidateProposalProvenance } = require('../lib/storylines/phase1a-candidate-exclusion');
  const context = structuredClone(x.requests[1].section_context);
  const spanId = context.adjacent_source_evidence.sources[0].evidence.evidence_span_id;
  const proposal = { concept_id: 'section.fact', value: { label: 'prior detail' },
    field_evidence: { label: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [spanId] } } };
  assert.doesNotThrow(() => assertCandidateProposalProvenance({ proposal, context_packet: context }));
  context.adjacent_source_evidence.sources[0].source_unit_id = 'foreign';
  assert.throws(() => assertCandidateProposalProvenance({ proposal, context_packet: context }), /CONTEXT_FIELD_SUPPORT_INVALID/);
});

for (const [name, indices] of [
  ['kcs-corrected-background-instruction13-20261019', [56, 72]],
  ['tiffany-amended-first-pass-instruction13-20261019-v2', [75]]
]) test(`saved ${name} window requests preserve full page-break context without model calls`, async t => {
  const fs = require('node:fs'), path = require('node:path');
  const directory = path.resolve(__dirname, '../.extract-runs', name);
  if (!fs.existsSync(path.join(directory, 'local-source-bundle.json'))) return t.skip('Private source unavailable');
  const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory });
  const profile = JSON.parse(fs.readFileSync(path.join(directory, 'profile.json')));
  const requests = [];
  const provider = createModelProvider({ provider: 'offline-window-fixture', model: 'no-model', complete: async request => {
    if (indices.includes(request.sequence_index)) requests.push(request);
    if (request.sequence_index > Math.max(...indices)) throw new Error('OFFLINE_FIXTURE_COMPLETE');
    return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  } });
  const analysis = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile: profile });
  const start = await analysis.startStorylineAnalysis({ transaction_id: loaded.bundle.transaction_id,
    admission_set_id: loaded.bundle.admission_set_id, ordered_section: loaded.bundle.ordered_section,
    extraction_profile_id: profile.profile_id, extraction_prompt_version: '1.3.0',
    prior_source_window: option, idempotency_key: `offline-window-${name}` });
  await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(requests.length, indices.length);
  for (const request of requests) {
    const prior = loaded.bundle.source_units.slice(request.sequence_index - 3, request.sequence_index);
    assert.deepEqual(request.section_context.adjacent_source_evidence.sources.map(x => x.evidence.quotation), prior.map(x => x.text));
    assert.equal(request.source_unit.text, loaded.bundle.source_units[request.sequence_index].text);
    assert(Buffer.byteLength(JSON.stringify(request)) <= profile.limits.max_extraction_request_bytes);
  }
  if (name.startsWith('tiffany')) {
    const evidence = requests[0].section_context.adjacent_source_evidence.sources;
    assert(evidence[0].evidence.quotation.includes('Trapani'));
    assert.equal(evidence[1].evidence.quotation, '-50-');
    assert.equal(evidence[2].evidence.quotation, 'Table of Contents');
  }
});
