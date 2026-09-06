const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  BID_EXTRACTION_PROFILE,
  createFilePhase1AStore,
  createMemoryPhase1AStore,
  createOccurrenceId,
  createRevisionId,
  createPhase1AAnalysis
} = require('../lib/storylines/phase1a-analysis');
const {
  createModelProvider,
  createRecordedReplayProvider
} = require('../lib/storylines/phase1a-model-provider');
const {
  OFFLINE_VERIFICATION_MODE,
  createReleasedSharedSourceCore
} = require('../lib/storylines/released-shared-source-core');
const { charRangeToByteRange, sha256 } = require('../lib/storylines/utf8-coordinates');

const SOURCE_URL = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525242494/d53787ddefm14a.htm';
const PROPOSAL = 'On September 21, 2025, Pfizer proposed to acquire Metsera for $47.50 in cash plus one CVR worth up to $22.50 per share.';
const DISCUSSION = 'The Metsera board discussed the September 21 Pfizer proposal and compared it with Party 1.';
const REVIEW = 'Pfizer later referred to its proposal without repeating the consideration.';

function response(texts, overrides = {}) {
  const bytes = Buffer.from(`<html><body>${texts.map((text) => `<p>${text}</p>`).join('')}</body></html>`);
  return new Response(bytes, {
    status: overrides.status || 200,
    headers: {
      'content-type': 'text/html; charset=UTF-8',
      'content-length': String(bytes.length),
      ...overrides.headers
    }
  });
}

async function sourceFixture(texts = [PROPOSAL, DISCUSSION, REVIEW]) {
  const sourceCore = createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date('2026-09-05T12:00:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => response(texts)
  });
  const transactionId = await sourceCore.registerTransaction({
    target_identity: '0002040807',
    transaction_anchor: {
      issuer_cik: '0002040807',
      accession_number: '0001193125-25-210030',
      document_role: 'MERGER_AGREEMENT'
    },
    announced_transaction_ordinal: 0
  });
  const admissionSetId = await sourceCore.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: SOURCE_URL, source_role: 'MERGER_PROXY_DEFINITIVE' }]
  });
  const admission = await sourceCore.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonical = (await sourceCore.readCanonicalBytes(document.admitted_source_id)).toString('utf8');
  const units = texts.map((text) => {
    const start = canonical.indexOf(text);
    assert.ok(start >= 0);
    const range = charRangeToByteRange(canonical, start, start + text.length);
    return {
      source_unit_id: `source-unit:${sha256(Buffer.from(`${document.document_id}:${range.startByte}:${range.endByte}`))}`,
      document_id: document.document_id,
      start_byte: range.startByte,
      end_byte: range.endByte,
      text_sha256: sha256(Buffer.from(text)),
      text
    };
  });
  sourceCore.attachSourceUnits(admissionSetId, units);
  return { admissionSetId, sourceCore, transactionId, units };
}

function successfulProvider(options = {}) {
  let failed = false;
  return createModelProvider({
    provider: 'test-provider',
    model: 'recorded-metsera-extractor',
    parameters: { temperature: 0 },
    complete: async (request) => {
      if (options.requests) options.requests.push(structuredClone(request));
      if (options.failOnceOn && options.failOnceOn === request.source_unit?.text && !failed) {
        failed = true;
        throw new Error('TRANSIENT_PROVIDER_FAILURE');
      }
      if (request.purpose === 'cross-unit-linkage') {
        if (options.invalidLink) {
          return {
            links: [{
              candidate_id: request.candidates[0].candidate_id,
              related_candidate_id: request.candidates[0].candidate_id,
              relationship: 'SAME_PROPOSAL'
            }]
          };
        }
        return {
          links: [{
            candidate_id: request.candidates[0].candidate_id,
            related_candidate_id: request.candidates[1].candidate_id,
            relationship: 'CONTEXT_FOR'
          }]
        };
      }
      if (request.source_unit.text === PROPOSAL) {
        return {
          candidates: [{
            concept_id: 'bid.proposal',
            value: {
              bidder: 'Pfizer',
              target: 'Metsera',
              proposal_date: '2025-09-21',
              consideration: '$47.50 in cash plus one CVR worth up to $22.50 per share'
            },
            quotation: PROPOSAL
          }],
          proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] }
        };
      }
      if (request.source_unit.text === DISCUSSION) {
        return {
          candidates: [{
            concept_id: 'bid.board_discussion',
            value: { proposal_label: 'September 21 Pfizer proposal' },
            quotation: DISCUSSION
          }],
          proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.board_discussion'] }
        };
      }
      if (options.reviewExact && request.source_unit.text === REVIEW) {
        return {
          candidates: [{
            concept_id: 'bid.proposal',
            value: { bidder: 'Pfizer', target: 'Metsera' },
            quotation: REVIEW
          }],
          proposed_coverage: { state: 'PARTIAL', concept_ids: ['bid.proposal'] }
        };
      }
      return {
        candidates: [{
          concept_id: 'bid.proposal',
          value: { bidder: 'Pfizer', target: 'Metsera' },
          quotation: 'This quotation does not occur in the admitted source.'
        }],
        proposed_coverage: { state: 'PARTIAL', concept_ids: ['bid.proposal'] }
      };
    },
    usageFor: () => ({ input_tokens: 120, output_tokens: 40, cost_usd: 0.004 })
  });
}

test('legacy mode keeps its request contract and snapshot shape isolated from ordered sections', async () => {
  const fixture = await sourceFixture();
  const requests = [];
  const { analysis, result } = await runAnalysis({ fixture, provider: successfulProvider({ requests }),
    idempotencyKey: 'legacy-contract-isolation' });
  const sourceRequest = requests.find((request) => request.purpose === 'source-unit-extraction');
  const linkageRequest = requests.find((request) => request.purpose === 'cross-unit-linkage');
  assert.deepEqual(Object.keys(sourceRequest).sort(),
    ['extraction_profile', 'prompt_template', 'purpose', 'request_digest', 'source_unit']);
  assert.deepEqual(Object.keys(linkageRequest).sort(),
    ['candidates', 'extraction_profile_id', 'passages', 'prompt_template', 'purpose', 'request_digest']);
  assert.equal(sourceRequest.prompt_template.template_id, 'storylines-bid-source-unit');
  assert.equal(linkageRequest.prompt_template.template_id, 'storylines-bid-cross-unit-linkage');
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  for (const field of ['section_manifest', 'context_checkpoints', 'context_overflow_records',
    'unresolved_references', 'reconciliation_batches', 'clarification_queue']) {
    assert.equal(Object.hasOwn(snapshot, field), false);
  }
});

async function runAnalysis({ fixture, provider, store = createMemoryPhase1AStore(), idempotencyKey = 'phase1a-fixture' }) {
  const analysis = createPhase1AAnalysis({ sourceCore: fixture.sourceCore, provider, store });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id,
    idempotency_key: idempotencyKey
  });
  const result = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  return { analysis, result, runId: started.analysis_run_id };
}

test('source-to-review phase boundary stores bounded proposals, exact evidence, triage, linkage, coverage and metrics', async () => {
  const fixture = await sourceFixture();
  const provider = successfulProvider();
  const { analysis, result, runId } = await runAnalysis({ fixture, provider });
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  const run = analysis.store.getRun(runId);

  assert.equal(result.status, 'ready', JSON.stringify(run));
  assert.equal(snapshot.status, 'completed');
  assert.deepEqual(snapshot.factual_output, []);
  assert.equal(snapshot.candidates.length, 3);
  assert.equal(snapshot.candidates.every((candidate) => candidate.review_state === 'PROPOSED'), true);
  assert.deepEqual(snapshot.candidates.map((candidate) => candidate.disposition), [
    'resolved',
    'open_world',
    'review_queue'
  ]);
  assert.equal(snapshot.candidates[0].evidence.verification_state, 'EXACT_UNIQUE_MATCH');
  assert.equal(snapshot.candidates[0].evidence.quotation, PROPOSAL);
  assert.equal(snapshot.candidates[2].evidence.verification_state, 'NO_MATCH');
  assert.equal(snapshot.candidates[2].disposition_reason, 'KNOWN_CONCEPT_INADEQUATE_PROOF');
  assert.equal(snapshot.links.length, 1);
  assert.equal(snapshot.links[0].relationship, 'CONTEXT_FOR');
  assert.equal(snapshot.coverage_records.length, 3);
  assert.deepEqual(snapshot.execution_coverage.failed_source_unit_ids, []);
  assert.equal(snapshot.execution_coverage.status, 'COMPLETE');
  assert.equal(snapshot.trust_envelope.coverage_state, 'PARTIAL');
  assert.equal(snapshot.trust_envelope.coverage_review_state, 'PROPOSED');
  assert.equal(snapshot.model_runs.length, 4);
  const modelRun = analysis.store.listModelRuns(runId)[0];
  assert.equal(modelRun.prompt_template_digest.startsWith('prompt-template:'), true);
  assert.equal(modelRun.extraction_profile_version, '1.0.0');
  assert.equal(modelRun.source_unit_digest, fixture.units[0].text_sha256);
  assert.equal(modelRun.request.source_unit.source_unit_id, fixture.units[0].source_unit_id);
  assert.equal(Object.hasOwn(modelRun.request, 'source_units'), false);
  assert.equal(Object.hasOwn(modelRun.request, 'documents'), false);
  assert.equal(modelRun.cost_usd, 0.004);
  assert.ok(modelRun.completed_at_ms >= modelRun.started_at_ms);
  assert.equal(provider.callCount, 4);
  assert.equal(run.metrics.model_cost_usd, 0.016);
  assert.equal(run.metrics.evidence_failure_rate, 1 / 3);
  assert.equal(run.metrics.linkage_error_rate, 0);
  assert.ok(run.metrics.analysis_processing_elapsed_ms >= 0);
  assert.ok(run.metrics.processing_throughput_units_per_second > 0);
  assert.equal(Number.isFinite(run.analysis_processing_started_at_ms), true);
  assert.equal(Object.hasOwn(run, 'engineering_started_at_ms'), false);
});

test('a false quotation and a known incomplete value cannot resolve', async () => {
  const fixture = await sourceFixture();
  const { analysis, result } = await runAnalysis({ fixture, provider: successfulProvider() });
  const candidate = analysis.store.getSnapshot(result.analysis_snapshot_id).candidates[2];
  assert.equal(candidate.concept_id, 'bid.proposal');
  assert.equal(candidate.disposition, 'review_queue');
  assert.equal(candidate.evidence.evidence_span_id, null);
  assert.equal(candidate.evidence.verification_state, 'NO_MATCH');
});

test('a known concept with exact evidence but missing required value fields enters review', async () => {
  const fixture = await sourceFixture();
  const { analysis, result } = await runAnalysis({ fixture, provider: successfulProvider({ reviewExact: true }) });
  const candidate = analysis.store.getSnapshot(result.analysis_snapshot_id).candidates[2];
  assert.equal(candidate.evidence.verification_state, 'EXACT_UNIQUE_MATCH');
  assert.equal(candidate.disposition, 'review_queue');
  assert.equal(candidate.disposition_reason, 'KNOWN_CONCEPT_INADEQUATE_PROOF');
});

test('invalid cross-unit links are excluded and affected candidates return to review', async () => {
  const fixture = await sourceFixture();
  const { analysis, result } = await runAnalysis({ fixture, provider: successfulProvider({ invalidLink: true }) });
  const snapshot = analysis.store.getSnapshot(result.analysis_snapshot_id);
  assert.deepEqual(snapshot.links, []);
  assert.equal(snapshot.linkage_errors[0].reason, 'SELF_LINK');
  assert.equal(snapshot.candidates[0].disposition, 'review_queue');
  assert.equal(snapshot.candidates[0].disposition_reason, 'LINKAGE_VALIDATION_FAILED:SELF_LINK');
  assert.equal(analysis.store.getRun(snapshot.analysis_run_id).metrics.linkage_error_rate, 1);
});

test('occurrence and revision identities do not depend on proposal order', async () => {
  const fixture = await sourceFixture();
  const first = await runAnalysis({ fixture, provider: successfulProvider(), idempotencyKey: 'identity-a' });
  const a = first.analysis.store.getSnapshot(first.result.analysis_snapshot_id);
  const candidate = a.candidates[0];
  const reordered = { ...candidate, proposal_order: 999, candidate_index: 999 };
  const occurrenceId = createOccurrenceId(candidate);
  assert.equal(createOccurrenceId(reordered), occurrenceId);
  assert.equal(createRevisionId(reordered, occurrenceId), createRevisionId(candidate, occurrenceId));
});

test('new analysis separates same-day bids in one source unit without asserting their chronological order', async () => {
  const firstQuote = 'Pfizer proposed $40 per share on September 21, 2025.';
  const secondQuote = 'Pfizer proposed $47.50 per share on September 21, 2025.';
  const fixture = await sourceFixture([`${firstQuote} ${secondQuote}`]);
  const provider = createModelProvider({
    provider: 'test-provider', model: 'two-same-day-bids', parameters: {},
    complete: async (request) => request.purpose === 'cross-unit-linkage'
      ? { links: [] }
      : {
        candidates: [secondQuote, firstQuote].map((quotation) => ({
          concept_id: 'bid.proposal',
          value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: quotation.includes('$40') ? '$40' : '$47.50' },
          quotation
        })),
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.proposal'] }
      },
    usageFor: () => ({ input_tokens: 100, output_tokens: 80, cost_usd: 0 })
  });
  const result = await runAnalysis({ fixture, provider, idempotencyKey: 'two-same-day-bids' });
  const snapshot = result.analysis.store.getSnapshot(result.result.analysis_snapshot_id);
  assert.equal(snapshot.occurrence_identity_version, '2.0.0');
  assert.equal(new Set(snapshot.occurrences.map((row) => row.occurrence_id)).size, 2);
  const [a, b] = snapshot.candidates;
  assert.equal(createOccurrenceId(a), createOccurrenceId(b));
  assert.notEqual(createOccurrenceId(a, '2.0.0'), createOccurrenceId(b, '2.0.0'));
  assert.equal(createOccurrenceId({ ...a, candidate_index: 999, proposal_order: 999 }, '2.0.0'), createOccurrenceId(a, '2.0.0'));
  assert.equal(createOccurrenceId({ ...a, value: { ...a.value, consideration: 'Corrected wording' } }, '2.0.0'), createOccurrenceId(a, '2.0.0'));
  assert.deepEqual(snapshot.links, []);
  assert.deepEqual(snapshot.factual_output, []);
  assert.equal(snapshot.occurrences.every((row) => !('proposal_order' in row) && !('event_time' in row)), true);
  assert.throws(() => createOccurrenceId(a, '99.0.0'), /VERSION_NOT_SUPPORTED/);
});

test('legacy queued runs retain their original occurrence identities and snapshot shape on resume', async () => {
  const fixture = await sourceFixture();
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore: fixture.sourceCore, provider: successfulProvider(), store });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: fixture.transactionId, admission_set_id: fixture.admissionSetId,
    extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id, idempotency_key: 'legacy-run'
  });
  store.updateRun(started.analysis_run_id, 'queued', { occurrence_identity_version: undefined });
  const resumed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = store.getSnapshot(resumed.analysis_snapshot_id);
  assert.equal('occurrence_identity_version' in snapshot, false);
  assert.deepEqual(snapshot.occurrences.map((row) => row.occurrence_id), snapshot.candidates.map((row) => createOccurrenceId(row)));
  const repeated = await analysis.startStorylineAnalysis({
    transaction_id: fixture.transactionId, admission_set_id: fixture.admissionSetId,
    extraction_profile_id: BID_EXTRACTION_PROFILE.profile_id, idempotency_key: 'legacy-run'
  });
  assert.deepEqual(repeated, started);
  assert.deepEqual(await analysis.resumeStorylineAnalysis(started.analysis_run_id), resumed);
});

test('unverified evidence cannot merge distinct proposals through a missing source anchor', () => {
  const base = { concept_id: 'bid.proposal', value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21' }, document_id: 'doc', source_unit_id: 'unit', evidence: { verification_state: 'NO_MATCH', evidence_span_id: null } };
  assert.notEqual(createOccurrenceId({ ...base, candidate_id: 'a' }, '2.0.0'), createOccurrenceId({ ...base, candidate_id: 'b' }, '2.0.0'));
  assert.throws(() => createOccurrenceId(base, '2.0.0'), /CANDIDATE_ID_REQUIRED/);
});

test('one provider failure leaves an honest durable partial run and resume keeps completed work', async (t) => {
  const fixture = await sourceFixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1a-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const provider = successfulProvider({ failOnceOn: DISCUSSION });
  const firstStore = createFilePhase1AStore({ directory });
  const first = await runAnalysis({ fixture, provider, store: firstStore, idempotencyKey: 'durable-resume' });
  assert.equal(first.result.status, 'partial');
  assert.match(first.result.analysis_snapshot_id, /^analysis-snapshot:/);
  assert.equal(firstStore.getSnapshot(first.result.analysis_snapshot_id).status, 'partial');
  assert.equal(firstStore.getSnapshot(first.result.analysis_snapshot_id).candidates.length, 1);
  assert.equal(firstStore.getRun(first.runId).completed_source_unit_ids.length, 1);
  assert.equal(firstStore.listModelRuns(first.runId).length, 2);

  const reopened = createFilePhase1AStore({ directory });
  const analysis = createPhase1AAnalysis({ sourceCore: fixture.sourceCore, provider, store: reopened });
  const completed = await analysis.resumeStorylineAnalysis(first.runId);
  assert.equal(completed.status, 'ready');
  assert.equal(provider.callCount, 5);
  assert.equal(reopened.getSnapshot(completed.analysis_snapshot_id).candidates.length, 3);
  assert.equal(reopened.listModelRuns(first.runId).filter((row) => row.status === 'FAILED').length, 1);
});

test('content-addressed persistence keeps analysis identities and reconstructed snapshots unchanged', async t => {
  const fixture = await sourceFixture();
  const legacy = await runAnalysis({ fixture, provider: successfulProvider(),
    store: createMemoryPhase1AStore(), idempotencyKey: 'content-addressed-parity' });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1a-v2-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const durable = await runAnalysis({ fixture, provider: successfulProvider(),
    store: createFilePhase1AStore({ directory, format: 'content-addressed-v2' }),
    idempotencyKey: 'content-addressed-parity' });
  const reopened = createFilePhase1AStore({ directory, readOnly: true });
  assert.equal(durable.result.analysis_snapshot_id, legacy.result.analysis_snapshot_id);
  assert.deepEqual(reopened.getSnapshot(durable.result.analysis_snapshot_id),
    legacy.analysis.store.getSnapshot(legacy.result.analysis_snapshot_id));
  const durableModels = reopened.listModelRuns(durable.runId);
  const legacyModels = legacy.analysis.store.listModelRuns(legacy.runId);
  assert.deepEqual(durableModels.map(row => row.model_run_id), legacyModels.map(row => row.model_run_id));
  assert.deepEqual(durableModels.map(row => row.request), legacyModels.map(row => row.request));
  assert.deepEqual(durableModels.map(row => row.response), legacyModels.map(row => row.response));
});

test('durable recorded responses reproduce the same immutable snapshot with zero model calls', async (t) => {
  const fixture = await sourceFixture();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1a-replay-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const original = await runAnalysis({
    fixture,
    provider: successfulProvider(),
    store: createFilePhase1AStore({ directory }),
    idempotencyKey: 'recorded-replay'
  });
  const originalSnapshot = original.analysis.store.getSnapshot(original.result.analysis_snapshot_id);
  const recorded = createFilePhase1AStore({ directory })
    .listModelRuns(original.runId)
    .filter((row) => row.status === 'COMPLETED');
  const replayProvider = createRecordedReplayProvider(recorded);
  const replay = await runAnalysis({
    fixture,
    provider: replayProvider,
    store: createMemoryPhase1AStore(),
    idempotencyKey: 'recorded-replay'
  });
  const replaySnapshot = replay.analysis.store.getSnapshot(replay.result.analysis_snapshot_id);
  assert.equal(replayProvider.liveCallCount, 0);
  assert.equal(replay.result.analysis_snapshot_id, original.result.analysis_snapshot_id);
  assert.deepEqual(replaySnapshot, originalSnapshot);
});

test('snapshot and durable model records are immutable deep clones', async () => {
  const fixture = await sourceFixture();
  const run = await runAnalysis({ fixture, provider: successfulProvider() });
  const snapshot = run.analysis.store.getSnapshot(run.result.analysis_snapshot_id);
  const records = run.analysis.store.listModelRuns(run.runId);
  snapshot.candidates[0].value.bidder = 'Changed';
  records[0].response.output.candidates[0].value.bidder = 'Changed';
  assert.equal(run.analysis.store.getSnapshot(run.result.analysis_snapshot_id).candidates[0].value.bidder, 'Pfizer');
  assert.equal(run.analysis.store.listModelRuns(run.runId)[0].response.output.candidates[0].value.bidder, 'Pfizer');
});

test('new durable store bootstraps its content-addressed schema, preserves state and rolls back failed transitions', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1a-store-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = createFilePhase1AStore({ directory });
  store.putRun({ analysis_run_id: 'run-1', idempotency_key: 'key-1', status: 'queued' });
  const file = path.join(directory, 'phase1a-analysis.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).schema,
    'storylines-phase1a-content-addressed-store/2.0.0');
  const committed = fs.readFileSync(file);
  assert.throws(() => store.updateRun('run-1', 'running', { status: 'ready' }), /STATUS_CONFLICT/);
  assert.equal(fs.readFileSync(file).equals(committed), true);
  assert.deepEqual(createFilePhase1AStore({ directory }).getRun('run-1'), {
    analysis_run_id: 'run-1',
    idempotency_key: 'key-1',
    status: 'queued'
  });
});

test('source-unit and linkage inputs fail closed before a model call when they exceed profile bounds', async () => {
  const oversizedFixture = await sourceFixture(['x'.repeat(BID_EXTRACTION_PROFILE.limits.max_source_unit_bytes + 1)]);
  const oversizedProvider = successfulProvider();
  await assert.rejects(
    runAnalysis({ fixture: oversizedFixture, provider: oversizedProvider, idempotencyKey: 'oversized-unit' }),
    /SOURCE_UNIT_EXCEEDS_EXTRACTION_BOUND/
  );
  assert.equal(oversizedProvider.callCount, 0);

  const tooManyTexts = Array.from(
    { length: BID_EXTRACTION_PROFILE.limits.max_linkage_source_units + 1 },
    (_, index) => `Bounded source unit ${index}.`
  );
  const tooManyFixture = await sourceFixture(tooManyTexts);
  const tooManyProvider = successfulProvider();
  await assert.rejects(
    runAnalysis({ fixture: tooManyFixture, provider: tooManyProvider, idempotencyKey: 'too-many-units' }),
    /LINKAGE_SOURCE_UNIT_BOUND_EXCEEDED/
  );
  assert.equal(tooManyProvider.callCount, 0);
});

test('analysis rejects an admission whose released component binding changes', async () => {
  const fixture = await sourceFixture();
  const originalGetAdmissionSet = fixture.sourceCore.getAdmissionSet;
  const changedSourceCore = {
    ...fixture.sourceCore,
    async getAdmissionSet(id) {
      const admission = await originalGetAdmissionSet(id);
      admission.documents[0].component_code_digest = '0'.repeat(64);
      return admission;
    }
  };
  const provider = successfulProvider();
  await assert.rejects(
    runAnalysis({ fixture: { ...fixture, sourceCore: changedSourceCore }, provider, idempotencyKey: 'changed-binding' }),
    /ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH/
  );
  assert.equal(provider.callCount, 0);
});
