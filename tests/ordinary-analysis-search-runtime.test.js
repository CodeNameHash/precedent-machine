'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisSearchRuntime }
  = require('../lib/server/ordinary-analysis-search-runtime');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const entry = { scope_key: 'test-deal-draft', label: 'Test Deal, saved draft', lane: 'DRAFT',
  transaction_id: 'transaction:test',
  ordinary_analysis_job_id: id('ordinary-analysis-job', 'a'), selection_key: 'test-selection',
  source_bundle_id: id('local-source-bundle', 'b'), analysis_run_id: id('analysis-run', 'c'),
  analysis_snapshot_id: id('analysis-snapshot', 'd'),
  candidate_source_audit_id: id('candidate-source-audit', 'e'), storyline_release_id: null };
const result = { schema: 'storylines-read-scope/1.0.0',
  read_scope: { analysis_run_id: entry.analysis_run_id }, scope_kind: 'ANALYSIS_RUN',
  transaction_id: 'transaction:test', analysis_snapshot_id: entry.analysis_snapshot_id,
  status: 'ready', release: null, facts: [], proposals: [], execution_coverage: null,
  trust: null, evidence_span_ids: [] };
const job = { ordinary_analysis_job_id: entry.ordinary_analysis_job_id, status: 'READY',
  request: { public: { selection_key: entry.selection_key },
    binding: { source_bundle_id: entry.source_bundle_id } },
  outcome: { analysis_run_id: entry.analysis_run_id,
    analysis_snapshot_id: entry.analysis_snapshot_id,
    candidate_source_audit_id: entry.candidate_source_audit_id } };
const query = { schema: 'storylines-ordinary-analysis-search-query/1.0.0',
  scope_keys: [entry.scope_key], bidder: null, event: null, date_from: null,
  date_to: null, cursor: null, limit: 20 };
function backgroundScope() {
  return { state: 'READY', ordinary_analysis_job_id: entry.ordinary_analysis_job_id,
    analysis_run_id: entry.analysis_run_id, analysis_snapshot_id: entry.analysis_snapshot_id,
    result: { contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
      analysis_run_id: entry.analysis_run_id, analysis_snapshot_id: entry.analysis_snapshot_id,
      transaction_id: entry.transaction_id,
      background_candidate_ids: [], outside_background_candidate_ids: [],
      unknown_scope_candidate_ids: [], candidate_counts: {
        all: 0, background: 0, outside_background: 0, unknown_scope: 0 } } };
}

test('draft search uses pinned Background membership and never downgrades a failed proof', async () => {
  let failFast = false;
  let fullScopeReads = 0;
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [entry],
    jobStore: { readJob: async () => structuredClone(job) },
    draftReader: { readDraft: async () => ({ state: 'READY',
      ordinary_analysis_job_id: entry.ordinary_analysis_job_id,
      analysis_run_id: entry.analysis_run_id, analysis_snapshot_id: entry.analysis_snapshot_id,
      result: structuredClone(result) }),
    readBackgroundRecordScope: async () => {
      if (failFast) throw Error('CORRUPT_PINNED_BYTES');
      return backgroundScope();
    } }, reviewedReader: { read: async () => { throw Error('UNUSED'); },
      readBackgroundRecordScope: async () => { fullScopeReads++; return backgroundScope(); } } });
  const found = await runtime.search(query);
  assert.equal(found.coverage.selected_scope_count, 1);
  assert.equal(fullScopeReads, 0);
  failFast = true;
  await assert.rejects(runtime.search(query), /BACKGROUND_SCOPE_INVALID/);
  assert.equal(fullScopeReads, 0);
});

test('runtime lists readable saved scopes and verifies the exact job before search', async () => {
  const calls = [];
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [entry],
    jobStore: { async readJob(value) { calls.push(['job', value]); return structuredClone(job); } },
    draftReader: { async readDraft(input) { calls.push(['draft', input]);
      return { state: 'READY', ordinary_analysis_job_id: entry.ordinary_analysis_job_id,
        analysis_run_id: entry.analysis_run_id, analysis_snapshot_id: entry.analysis_snapshot_id,
        result: structuredClone(result) }; } }, reviewedReader: {
      async read() { throw Error('unused'); },
      async readBackgroundRecordScope(input) { calls.push(['background', input]);
        return backgroundScope(); }
    } });
  assert.deepEqual(runtime.listScopes(), [{ scope_key: entry.scope_key, label: entry.label,
    lane: 'DRAFT', result_locator: { transaction_id: entry.transaction_id,
      ordinary_analysis_job_id: entry.ordinary_analysis_job_id, storyline_release_id: null } }]);
  const found = await runtime.search(query);
  assert.equal(found.coverage.selected_scope_count, 1);
  assert.deepEqual(calls, [['job', entry.ordinary_analysis_job_id],
    ['draft', { job_id: entry.ordinary_analysis_job_id }],
    ['background', { job_id: entry.ordinary_analysis_job_id }]]);
});

test('runtime refuses binding drift before presenting rows', async () => {
  const drifted = structuredClone(job);
  drifted.request.binding.source_bundle_id = id('local-source-bundle', 'f');
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [entry],
    jobStore: { readJob: async () => drifted },
    draftReader: { readDraft: async () => { throw Error('MUST_NOT_READ'); } },
    reviewedReader: { read: async () => { throw Error('MUST_NOT_READ'); },
      readBackgroundRecordScope: async () => { throw Error('MUST_NOT_READ'); } } });
  await assert.rejects(runtime.search(query), /ORDINARY_ANALYSIS_SEARCH_RUNTIME_BINDING_INVALID/);
});

test('runtime rejects the complete query before any saved-result read', async () => {
  let reads = 0;
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [entry],
    jobStore: { readJob: async () => { reads += 1; return job; } },
    draftReader: { readDraft: async () => { reads += 1; return null; } },
    reviewedReader: { read: async () => { reads += 1; return null; },
      readBackgroundRecordScope: async () => { reads += 1; return null; } } });
  for (const invalid of [
    { ...query, scope_keys: [entry.scope_key, entry.scope_key] },
    { ...query, bidder: 7 },
    { ...query, limit: 51 },
    { ...query, cursor: 'not-a-cursor' }
  ]) await assert.rejects(runtime.search(invalid), /QUERY_INVALID/);
  assert.equal(reads, 0);
});
