'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const ids = {
  job: `ordinary-analysis-job:${'1'.repeat(64)}`,
  run: `analysis-run:${'2'.repeat(64)}`,
  snapshot: `analysis-snapshot:${'3'.repeat(64)}`,
  release: `storyline-release:${'4'.repeat(64)}`,
  occurrence: `occurrence:${'5'.repeat(64)}`,
  candidate: `candidate:${'6'.repeat(64)}`,
  outsideCandidate: `candidate:${'7'.repeat(64)}`,
  revision: `revision:${'8'.repeat(64)}`,
  lawyer: `lawyer-fact:${'9'.repeat(64)}`,
  evidence: `evidence-span:${'a'.repeat(64)}`,
  otherEvidence: `evidence-span:${'b'.repeat(64)}`,
  document: 'c'.repeat(64),
  unit: `source-unit:${'d'.repeat(64)}`,
  range: `structural-range:${'e'.repeat(64)}`
};

const state = {
  projection: null,
  backgroundCandidateIds: [ids.candidate],
  lawyerRecordIds: [],
  evidenceCalls: [],
  exactOverrides: {},
  releases: 0
};

function replaceExports(modulePath, exports) {
  const resolved = require.resolve(modulePath);
  const original = require(resolved);
  require.cache[resolved].exports = { ...original, ...exports };
}

const opened = {
  directory: '/must-not-read',
  verified_artifact: { snapshot: {
    analysis_snapshot_id: ids.snapshot,
    analysis_run_id: ids.run
  } },
  receipt: { receipt_id: 'unused' },
  release() { state.releases += 1; }
};
const job = { ordinary_analysis_job_id: ids.job, version: 3,
  outcome: { analysis_run_id: ids.run, analysis_snapshot_id: ids.snapshot } };
const contextRange = { range_id: ids.range, range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
  start_byte: 0, end_byte: 200, text_sha256: 'f'.repeat(64), source_unit_ids: [ids.unit] };

replaceExports('../lib/server/ordinary-analysis-verified-package', {
  resolveOrdinaryAnalysisResultCacheDirectory: () => '/unused-cache',
  createOrdinaryAnalysisVerifiedPackageAccess: () => ({
    open: async () => ({ state: 'READY', job, opened })
  })
});
replaceExports('../lib/server/ordinary-analysis-job-store', {
  loadOrdinaryAnalysisJobStoreConfig: () => ({ url: 'https://example.test', serviceKey: 'secret' })
});
replaceExports('../lib/server/phase1b-review-store', {
  createSupabasePhase1BStore: () => ({ readByStorylineReleaseId: async () => null })
});
replaceExports('../lib/server/storyline-read-scope', {
  createSavedStorylineReadScopeReader: () => ({
    read: async () => structuredClone(state.projection),
    readEvidence: async (_scope, evidenceId, options) => {
      state.evidenceCalls.push({ evidenceId, options: structuredClone(options) });
      const exact = { evidence_span_id: evidenceId, document_id: ids.document,
        source_unit_id: ids.unit, start_byte: 80, end_byte: 100, quotation: 'Exact evidence.',
        ...state.exactOverrides };
      return options ? { ...exact, context_start_byte: 0, context_end_byte: 200,
        context_text: 'Wider verified source context.' } : exact;
    }
  })
});
replaceExports('../lib/storylines/ordinary-background-record-scope', {
  classifyOrdinaryBackgroundRecordScope: () => ({ document_id: ids.document,
    background_candidate_ids: [...state.backgroundCandidateIds], background_range: contextRange })
});
replaceExports('../lib/client/ordinary-chronological-account', {
  projectOrdinaryChronologicalAccount: projection => structuredClone(projection.account)
});
replaceExports('../lib/server/ordinary-background-lawyer-records', {
  readBackgroundLawyerRecordIds: async () => [...state.lawyerRecordIds]
});

delete require.cache[require.resolve('../lib/server/ordinary-analysis-result-runtime')];
const { createOrdinaryAnalysisResultRuntime }
  = require('../lib/server/ordinary-analysis-result-runtime');
const runtime = createOrdinaryAnalysisResultRuntime({ env: {},
  clientFactory: () => ({}) });

function record(recordId = ids.candidate, evidenceSpanIds = [ids.evidence]) {
  return { record_id: recordId, evidence_span_ids: evidenceSpanIds };
}

function projection({ scopeKind = 'ANALYSIS_RUN', selectedRecord = record(), facts = [],
  lawyerFacts = [], snapshotId = ids.snapshot } = {}) {
  return { scope_kind: scopeKind, analysis_snapshot_id: snapshotId, facts,
    lawyer_authored_facts: lawyerFacts, account: { dated_occurrences: [{
      occurrence_id: ids.occurrence, records: [selectedRecord]
    }], uncertain_occurrences: [] } };
}

function input(overrides = {}) {
  return { job_id: ids.job, analysis_snapshot_id: ids.snapshot,
    occurrence_id: ids.occurrence, record_id: ids.candidate,
    evidence_span_id: ids.evidence, ...overrides };
}

test.beforeEach(() => {
  state.projection = projection();
  state.backgroundCandidateIds = [ids.candidate];
  state.lawyerRecordIds = [];
  state.evidenceCalls = [];
  state.exactOverrides = {};
  state.releases = 0;
});

test('actual runtime returns wider context only for the exact Background draft record', async () => {
  const result = await runtime.readSourceContext(input());
  assert.equal(result.state, 'READY');
  assert.equal(result.analysis_snapshot_id, ids.snapshot);
  assert.equal(result.result.context_text, 'Wider verified source context.');
  assert.deepEqual(state.evidenceCalls, [
    { evidenceId: ids.evidence, options: undefined },
    { evidenceId: ids.evidence, options: { before_bytes: 1024, after_bytes: 1024,
      context_range: { range_id: ids.range, range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
        start_byte: 0, end_byte: 200, text_sha256: 'f'.repeat(64) } } }
  ]);
  assert.equal(state.releases, 1);
});

test('actual runtime refuses outside, unattached and rebound source requests', async t => {
  await t.test('outside Background', async () => {
    state.backgroundCandidateIds = [ids.outsideCandidate];
    await assert.rejects(runtime.readSourceContext(input()),
      /RESULT_RUNTIME_SOURCE_CONTEXT_OUTSIDE_BACKGROUND/);
    assert.deepEqual(state.evidenceCalls, []);
    assert.equal(state.releases, 1);
  });
  await t.test('unattached evidence', async () => {
    state.projection = projection({ selectedRecord: record(ids.candidate, [ids.otherEvidence]) });
    await assert.rejects(runtime.readSourceContext(input()),
      /RESULT_RUNTIME_SOURCE_CONTEXT_RECORD_INVALID/);
    assert.deepEqual(state.evidenceCalls, []);
    assert.equal(state.releases, 1);
  });
  await t.test('snapshot rebound', async () => {
    await assert.rejects(runtime.readSourceContext(input({
      analysis_snapshot_id: `analysis-snapshot:${'0'.repeat(64)}` })),
    /RESULT_RUNTIME_SOURCE_CONTEXT_BINDING_MISMATCH/);
    assert.deepEqual(state.evidenceCalls, []);
    assert.equal(state.releases, 1);
  });
  await t.test('release rebound', async () => {
    state.projection = projection({ scopeKind: 'STORYLINE_RELEASE',
      snapshotId: `analysis-snapshot:${'0'.repeat(64)}` });
    await assert.rejects(runtime.readSourceContext(input({ storyline_release_id: ids.release })),
      /RESULT_RUNTIME_SOURCE_CONTEXT_BINDING_MISMATCH/);
    assert.deepEqual(state.evidenceCalls, []);
    assert.equal(state.releases, 1);
  });
});

test('Background-owned records cannot open outside, crossing or foreign supporting evidence', async t => {
  for (const [name, exactOverrides] of [
    ['outside', { start_byte: 210, end_byte: 230 }],
    ['crossing', { start_byte: 190, end_byte: 210 }],
    ['foreign document', { document_id: '0'.repeat(64) }],
    ['foreign unit', { source_unit_id: `source-unit:${'0'.repeat(64)}` }]
  ]) await t.test(name, async () => {
    state.exactOverrides = exactOverrides;
    state.evidenceCalls = [];
    await assert.rejects(runtime.readSourceContext(input()), /SOURCE_CONTEXT_OUTSIDE_BACKGROUND/);
    assert.equal(state.evidenceCalls.length, 1);
  });
});

test('actual runtime proves reviewed, reclassified and added lawyer records against Background', async t => {
  await t.test('reviewed revision', async () => {
    state.projection = projection({ scopeKind: 'STORYLINE_RELEASE',
      selectedRecord: record(ids.revision),
      facts: [{ revision_id: ids.revision, candidate_id: ids.candidate }] });
    const result = await runtime.readSourceContext(input({ storyline_release_id: ids.release,
      record_id: ids.revision }));
    assert.equal(result.result.evidence_span_id, ids.evidence);
    assert.equal(state.evidenceCalls.length, 2);
    assert.equal(state.releases, 1);
  });
  await t.test('reclassified lawyer fact', async () => {
    state.projection = projection({ scopeKind: 'STORYLINE_RELEASE',
      selectedRecord: record(ids.lawyer), lawyerFacts: [{ lawyer_fact_id: ids.lawyer,
        reclassified_source: { candidate_id: ids.candidate } }] });
    const result = await runtime.readSourceContext(input({ storyline_release_id: ids.release,
      record_id: ids.lawyer }));
    assert.equal(result.result.evidence_span_id, ids.evidence);
    assert.equal(state.evidenceCalls.length, 2);
    assert.equal(state.releases, 1);
  });
  await t.test('added lawyer fact', async () => {
    state.lawyerRecordIds = [ids.lawyer];
    state.projection = projection({ scopeKind: 'STORYLINE_RELEASE',
      selectedRecord: record(ids.lawyer), lawyerFacts: [{ lawyer_fact_id: ids.lawyer }] });
    const result = await runtime.readSourceContext(input({ storyline_release_id: ids.release,
      record_id: ids.lawyer }));
    assert.equal(result.result.evidence_span_id, ids.evidence);
    assert.equal(state.evidenceCalls.length, 2);
    assert.equal(state.releases, 1);
  });
});
