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
    { ...query, event: 'invented.semantic' },
    { ...query, limit: 51 },
    { ...query, cursor: 'not-a-cursor' }
  ]) await assert.rejects(runtime.search(invalid), /QUERY_INVALID/);
  assert.equal(reads, 0);
});

test('reviewed runtime maps an included proposal candidate to its current saved revision', async () => {
  const reviewedEntry = { ...entry, scope_key: 'test-deal-reviewed', lane: 'REVIEWED',
    ordinary_analysis_job_id: id('ordinary-analysis-job', '6'),
    analysis_run_id: id('analysis-run', '7'), analysis_snapshot_id: id('analysis-snapshot', '8'),
    candidate_source_audit_id: id('candidate-source-audit', '9'),
    storyline_release_id: id('storyline-release', 'a') };
  const proposalCandidateId = id('candidate', 'b');
  const proposalRevisionId = id('revision', 'c');
  const proposalEvidenceId = id('evidence-span', 'd');
  const proposalOccurrenceId = id('occurrence', 'e');
  const decisionCandidateId = id('candidate', 'f');
  const decisionRevisionId = id('revision', '1');
  const decisionEvidenceId = id('evidence-span', '2');
  const decisionOccurrenceId = id('occurrence', '3');
  const reviewedResult = { ...result, scope_kind: 'STORYLINE_RELEASE',
    read_scope: { storyline_release_id: reviewedEntry.storyline_release_id },
    analysis_snapshot_id: reviewedEntry.analysis_snapshot_id, proposals: [], facts: [{
      candidate_id: proposalCandidateId, revision_id: proposalRevisionId,
      occurrence_id: proposalOccurrenceId, concept_id: 'bid.proposal',
      value: { bidder: 'Party 1', target: 'Target', proposal_date: '2025-01-23',
        description: 'Party 1 submitted a proposal.' }, evidence_span_ids: [proposalEvidenceId]
    }, { candidate_id: decisionCandidateId, revision_id: decisionRevisionId,
      occurrence_id: decisionOccurrenceId, concept_id: 'governance.decision',
      value: { decision_body: 'Board', decision_action: 'Declined to proceed.',
        subject: 'Party 1 proposal', conditions: [], decision_date: '2025-01-24',
        related_event_references: [{ kind: 'CANDIDATE', candidate_id: proposalCandidateId,
          concept_id: 'bid.proposal', evidence_span_id: proposalEvidenceId }] },
      evidence_span_ids: [decisionEvidenceId] }], release: {} };
  const reviewedJob = structuredClone(job);
  reviewedJob.ordinary_analysis_job_id = reviewedEntry.ordinary_analysis_job_id;
  reviewedJob.outcome.analysis_run_id = reviewedEntry.analysis_run_id;
  reviewedJob.outcome.analysis_snapshot_id = reviewedEntry.analysis_snapshot_id;
  reviewedJob.outcome.candidate_source_audit_id = reviewedEntry.candidate_source_audit_id;
  const reviewedBackground = backgroundScope();
  reviewedBackground.ordinary_analysis_job_id = reviewedEntry.ordinary_analysis_job_id;
  reviewedBackground.analysis_run_id = reviewedEntry.analysis_run_id;
  reviewedBackground.analysis_snapshot_id = reviewedEntry.analysis_snapshot_id;
  Object.assign(reviewedBackground.result, { analysis_run_id: reviewedEntry.analysis_run_id,
    analysis_snapshot_id: reviewedEntry.analysis_snapshot_id,
    background_candidate_ids: [proposalCandidateId, decisionCandidateId],
    candidate_counts: { all: 2, background: 2, outside_background: 0, unknown_scope: 0 } });
  let bindingReads = 0;
  let badBinding = false;
  const sourceAnchor = { kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal',
    document_id: 'a'.repeat(64), source_unit_id: id('source-unit', 'b'),
    evidence_span_id: proposalEvidenceId };
  const runtime = createOrdinaryAnalysisSearchRuntime({ catalogue: [reviewedEntry],
    jobStore: { readJob: async () => structuredClone(reviewedJob) },
    draftReader: { readDraft: async () => { throw Error('UNUSED'); },
      readProposalReferenceBindings: async input => {
        assert.deepEqual(input, { job_id: reviewedEntry.ordinary_analysis_job_id });
        bindingReads += 1;
        return { state: 'READY', ordinary_analysis_job_id: reviewedEntry.ordinary_analysis_job_id,
          analysis_run_id: reviewedEntry.analysis_run_id,
          analysis_snapshot_id: badBinding ? entry.analysis_snapshot_id : reviewedEntry.analysis_snapshot_id,
          result: { analysis_snapshot_id: reviewedEntry.analysis_snapshot_id, bindings: [{
            candidate_id: proposalCandidateId, document_id: sourceAnchor.document_id,
            source_unit_id: sourceAnchor.source_unit_id, evidence_span_id: proposalEvidenceId }] } };
      } },
    reviewedReader: { read: async () => ({ state: 'READY',
      ordinary_analysis_job_id: reviewedEntry.ordinary_analysis_job_id,
      analysis_run_id: reviewedEntry.analysis_run_id,
      analysis_snapshot_id: reviewedEntry.analysis_snapshot_id,
      result: structuredClone(reviewedResult) }),
    readBackgroundRecordScope: async () => structuredClone(reviewedBackground) } });
  const found = await runtime.search({ ...query,
    schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    scope_keys: [reviewedEntry.scope_key], text: null, topic: 'PROPOSAL_RESPONSE' });
  assert.equal(found.lanes.reviewed[0].referenced_proposals[0].occurrence_id,
    proposalOccurrenceId);
  assert.match(found.lanes.reviewed[0].referenced_proposals[0].source_link.href,
    new RegExp(encodeURIComponent(proposalRevisionId)));
  assert.equal(bindingReads, 0);
  Object.assign(reviewedResult.facts[1].value, {
    proposal_response_category: 'OUTRIGHT_REJECTION',
    proposal_response_stated_reason: 'The price was insufficient.',
    related_event_references: [sourceAnchor] });
  const responseQuery = { ...query, schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    scope_keys: [reviewedEntry.scope_key], text: null, topic: 'PROPOSAL_RESPONSE',
    response_category: 'OUTRIGHT_REJECTION' };
  const response = await runtime.search(responseQuery);
  assert.equal(bindingReads, 1);
  assert.equal(response.lanes.reviewed[0].proposal_responses[0].category, 'OUTRIGHT_REJECTION');
  assert.match(response.lanes.reviewed[0].proposal_responses[0].referenced_proposals[0].source_link.href,
    new RegExp(encodeURIComponent(proposalRevisionId)));
  badBinding = true;
  await assert.rejects(runtime.search(responseQuery), /PROPOSAL_BINDING_INVALID/);
});
