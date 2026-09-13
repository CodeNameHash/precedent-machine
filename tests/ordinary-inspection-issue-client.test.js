'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planOrdinaryAnalysisDraftPages }
  = require('../lib/server/ordinary-analysis-draft-pages');
const { createInspectionIssueLoader, REASON_TEXT }
  = require('../lib/client/ordinary-inspection-issue-client');
const { ordinaryDraftProposalOccurrenceId }
  = require('../lib/client/ordinary-chronological-account');
const recordedAugust11 = require('./fixtures/ordinary-inspection-metsera-aug11.json');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const jobId = id('ordinary-analysis-job', '1');
const runId = id('analysis-run', '2');
const snapshotId = id('analysis-snapshot', '3');
const auditId = id('candidate-source-audit', '4');
const targetOccurrenceId = id('occurrence', '5');
const otherOccurrenceId = id('occurrence', '6');

function body(occurrences = [otherOccurrenceId, targetOccurrenceId, otherOccurrenceId]) {
  const proposals = occurrences.map((occurrenceId, index) => {
    const candidateId = `candidate:${(index + 1).toString(16).padStart(64, '0')}`;
    const revisionId = `revision:${(index + 1).toString(16).padStart(64, '0')}`;
    const value = { description: `Event ${index + 1} ${'x'.repeat(1200)}` };
    return { candidate_id: candidateId, concept_id: 'process.material_event',
      value, review_state: 'PROPOSED', disposition: 'review_queue',
      evidence_span_ids: [], revisions: [{ revision_id: revisionId, candidate_id: candidateId,
        occurrence_id: occurrenceId, proposed_value: value, review_state: 'PROPOSED',
        disposition: 'review_queue' }] };
  });
  const items = proposals.map((proposal, index) => ({ candidate_id: proposal.candidate_id,
    selected_revision_id: proposal.revisions[0].revision_id,
    selected_value_id: `ordinary-draft-value:${(index + 1).toString(16).padStart(64, '0')}`,
    qualification: 'UNQUALIFIED', stage: 'DRAFT', exception_state: index === 1
      ? 'FLAGGED' : 'NONE_RECORDED', reason_codes: index === 1
      ? ['ORIGINAL_AUDIT_FINDING'] : [] }));
  return { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
      release: null, facts: [], proposals, diagnostics: {
        schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
        analysis_snapshot_id: snapshotId, candidate_source_audit_id: auditId, items },
      execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
        failed_source_unit_ids: [], source_gaps: [] }, trust: { legal_meaning_state: 'PROPOSED' },
      evidence_span_ids: [] } };
}

function pagesFor(occurrences) {
  return planOrdinaryAnalysisDraftPages(body(occurrences), { targetBytes: 1,
    maxBytes: 250000 }).pages;
}

function fixture(occurrences, overrides = {}) {
  const pages = pagesFor(occurrences);
  const calls = [];
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope: { analysis_run_id: runId }, ...overrides,
    fetchPage: overrides.fetchPage || (async ({ jobId: selectedJob, cursor }) => {
      calls.push({ jobId: selectedJob, cursor });
      return structuredClone(pages.find(page => page.result.cursor === cursor));
    }) });
  return { loader, pages, calls };
}

test('the shared occurrence selector rejects malformed base-revision identity', () => {
  const proposal = body([targetOccurrenceId]).result.proposals[0];
  assert.equal(ordinaryDraftProposalOccurrenceId(proposal), targetOccurrenceId);
  for (const mutate of [
    row => { row.revisions[0].occurrence_id = id('event', '5'); },
    row => { row.revisions[0].prior_revision_id = id('revision', '9'); },
    row => { row.revisions.push({ ...structuredClone(row.revisions[0]),
      revision_id: id('revision', '9') }); },
    row => { row.revisions.push({ ...structuredClone(row.revisions[0]),
      revision_id: id('revision', '9'), prior_revision_id: row.revisions[0].revision_id,
      occurrence_id: otherOccurrenceId }); }
  ]) {
    const changed = structuredClone(proposal);
    mutate(changed);
    assert.throws(() => ordinaryDraftProposalOccurrenceId(changed),
      /ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID/);
  }
});

test('the captured August 11 production proposal binds through its sole base revision', async () => {
  assert.equal(recordedAugust11.source.live_writes, 0);
  assert.equal(recordedAugust11.draft_page_set.page_count, 12);
  assert.equal(recordedAugust11.draft_page_set.total_proposals, 533);
  assert.equal(recordedAugust11.draft_page_set.target_page_index, 0);
  assert.equal(recordedAugust11.draft_page_set.target_item_index, 51);
  assert.equal(Object.hasOwn(recordedAugust11.proposal, 'occurrence_id'), false);
  assert.equal(ordinaryDraftProposalOccurrenceId(recordedAugust11.proposal),
    recordedAugust11.occurrence_id);

  const syntheticEnvelope = body([targetOccurrenceId]);
  syntheticEnvelope.ordinary_analysis_job_id = recordedAugust11.job_id;
  syntheticEnvelope.analysis_run_id = recordedAugust11.analysis_run_id;
  syntheticEnvelope.analysis_snapshot_id = recordedAugust11.analysis_snapshot_id;
  syntheticEnvelope.result.read_scope = { analysis_run_id: recordedAugust11.analysis_run_id };
  syntheticEnvelope.result.transaction_id
    = recordedAugust11.draft_page_set.target_page_common.transaction_id;
  syntheticEnvelope.result.analysis_snapshot_id = recordedAugust11.analysis_snapshot_id;
  syntheticEnvelope.result.proposals = [structuredClone(recordedAugust11.proposal)];
  syntheticEnvelope.result.diagnostics.analysis_snapshot_id = recordedAugust11.analysis_snapshot_id;
  syntheticEnvelope.result.diagnostics.items = [structuredClone(recordedAugust11.diagnostic)];
  const page = planOrdinaryAnalysisDraftPages(syntheticEnvelope, {
    targetBytes: 1, maxBytes: 250000
  }).pages[0];
  const loader = createInspectionIssueLoader({ jobId: recordedAugust11.job_id,
    analysisSnapshotId: recordedAugust11.analysis_snapshot_id,
    readScope: { analysis_run_id: recordedAugust11.analysis_run_id },
    fetchPage: async () => structuredClone(page) });
  const loaded = await loader({ occurrenceId: recordedAugust11.occurrence_id,
    expectedRecordCount: recordedAugust11.expected_record_count });
  assert.deepEqual(loaded, { occurrence_id: recordedAugust11.occurrence_id, records: [{
    candidate_id: recordedAugust11.proposal.candidate_id,
    concept_id: recordedAugust11.proposal.concept_id,
    exception_state: recordedAugust11.diagnostic.exception_state,
    reasons: recordedAugust11.expected_reason_codes.map(code => REASON_TEXT[code])
  }] });
});

test('loads only as far as the exact occurrence and returns plain public reasons', async () => {
  const { loader, calls } = fixture([otherOccurrenceId, targetOccurrenceId, otherOccurrenceId]);
  const result = await loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1 });
  assert.deepEqual(result, { occurrence_id: targetOccurrenceId, records: [{
    candidate_id: `candidate:${'2'.padStart(64, '0')}`,
    concept_id: 'process.material_event', exception_state: 'FLAGGED',
    reasons: [REASON_TEXT.ORIGINAL_AUDIT_FINDING] }] });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.jobId), [jobId, jobId]);
});

test('a mixed occurrence exposes only its verified Background record issues', async () => {
  const { loader } = fixture([targetOccurrenceId, targetOccurrenceId]);
  const included = `candidate:${'2'.padStart(64, '0')}`;
  const result = await loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1,
    includedRecordIds: [included] });
  assert.deepEqual(result.records.map(record => record.candidate_id), [included]);
  await assert.rejects(loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1,
    includedRecordIds: [] }), /ORDINARY_INSPECTION_ISSUE_NOT_FOUND/);
});

test('continues across partial pages for every expected record and caches verified pages', async () => {
  const { loader, calls } = fixture([targetOccurrenceId, otherOccurrenceId, targetOccurrenceId]);
  const first = await loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 2 });
  assert.equal(first.records.length, 2);
  assert.equal(calls.length, 3);
  assert.deepEqual(await loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 2 }), first);
  assert.equal(calls.length, 3);
});

test('rejects a wrong snapshot, wrong read scope and an absent occurrence', async () => {
  for (const mutate of [
    page => { page.analysis_snapshot_id = id('analysis-snapshot', '9');
      page.result.analysis_snapshot_id = page.analysis_snapshot_id;
      page.result.diagnostics.analysis_snapshot_id = page.analysis_snapshot_id; },
    page => { page.analysis_run_id = id('analysis-run', '9');
      page.result.read_scope = { analysis_run_id: page.analysis_run_id }; }
  ]) {
    const pages = pagesFor([targetOccurrenceId]);
    const changed = structuredClone(pages[0]);
    mutate(changed);
    const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
      readScope: { analysis_run_id: runId }, fetchPage: async () => changed });
    await assert.rejects(loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1 }),
      /ORDINARY_INSPECTION_ISSUE_PAGE_INVALID/);
  }
  const { loader } = fixture([otherOccurrenceId, otherOccurrenceId]);
  await assert.rejects(loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1 }),
    /ORDINARY_INSPECTION_ISSUE_NOT_FOUND/);
});

test('a failed page load is not cached and the same exact request can retry', async () => {
  const pages = pagesFor([targetOccurrenceId]);
  let calls = 0;
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope: { analysis_run_id: runId }, fetchPage: async () => {
      calls += 1;
      if (calls === 1) throw new Error('temporary');
      return structuredClone(pages[0]);
    } });
  await assert.rejects(loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1 }),
    /temporary/);
  assert.equal((await loader({ occurrenceId: targetOccurrenceId,
    expectedRecordCount: 1 })).records.length, 1);
  assert.equal(calls, 2);
});

test('a malformed response is evicted so the same cursor can fetch a corrected page', async () => {
  const pages = pagesFor([targetOccurrenceId]);
  let calls = 0;
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope: { analysis_run_id: runId }, fetchPage: async () => {
      calls += 1;
      const page = structuredClone(pages[0]);
      if (calls === 1) page.analysis_snapshot_id = id('analysis-snapshot', '9');
      return page;
    } });
  await assert.rejects(loader({ occurrenceId: targetOccurrenceId, expectedRecordCount: 1 }),
    /ORDINARY_INSPECTION_ISSUE_PAGE_INVALID/);
  assert.equal((await loader({ occurrenceId: targetOccurrenceId,
    expectedRecordCount: 1 })).records.length, 1);
  assert.equal(calls, 2);
});

test('the exact read scope is copied before caller-owned input can change', async () => {
  const pages = pagesFor([targetOccurrenceId]);
  const readScope = { analysis_run_id: runId };
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope, fetchPage: async () => structuredClone(pages[0]) });
  readScope.analysis_run_id = id('analysis-run', '9');
  assert.equal((await loader({ occurrenceId: targetOccurrenceId,
    expectedRecordCount: 1 })).records.length, 1);
});

test('creation and a verified initial page do not fetch before the user asks', async () => {
  const pages = pagesFor([targetOccurrenceId]);
  let calls = 0;
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope: { analysis_run_id: runId }, initialDraftPage: pages[0],
    fetchPage: async () => { calls += 1; throw new Error('MUST_NOT_FETCH'); } });
  assert.equal(calls, 0);
  assert.equal((await loader({ occurrenceId: targetOccurrenceId,
    expectedRecordCount: 1 })).records.length, 1);
  assert.equal(calls, 0);
});
