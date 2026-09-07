'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planOrdinaryAnalysisDraftPages }
  = require('../lib/server/ordinary-analysis-draft-pages');
const { decodeOrdinaryAnalysisDraftPage, startOrdinaryAnalysisDraftAssembly,
  appendOrdinaryAnalysisDraftPage, verifyOrdinaryAnalysisDraftPageSet }
  = require('../lib/client/ordinary-analysis-draft-pages');
const { readyResult } = require('../lib/client/ordinary-analysis-client');

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const runId = `analysis-run:${'b'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;

function result(count = 447, size = 1800) {
  const proposals = Array.from({ length: count }, (_value, index) => ({
    candidate_id: `candidate:${index.toString(16).padStart(64, '0')}`,
    concept_id: 'process.material_event', value: { description: 'x'.repeat(size) },
    review_state: 'PROPOSED', disposition: 'resolved', evidence_span_ids: [], revisions: []
  }));
  return { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
      release: null, facts: [], proposals, execution_coverage: { status: 'COMPLETE',
        processed_source_unit_ids: [], failed_source_unit_ids: [], source_gaps: [] },
      trust: { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [] } };
}

test('bounded pages assemble into the exact legacy result in original order', async () => {
  const original = result();
  const planned = planOrdinaryAnalysisDraftPages(original);
  assert.ok(planned.pages.length > 1);
  for (const page of planned.pages) {
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 250000);
    decodeOrdinaryAnalysisDraftPage(200, page, jobId);
  }
  let assembled = startOrdinaryAnalysisDraftAssembly(planned.pages[0]);
  for (const page of planned.pages.slice(1)) assembled = appendOrdinaryAnalysisDraftPage(assembled, page);
  assert.equal(assembled.complete, true);
  assert.equal(assembled.loaded, 447);
  assert.deepEqual(readyResult(await verifyOrdinaryAnalysisDraftPageSet(
    assembled, planned.pages.at(-1)), jobId), original);
});

test('assembly refuses gaps, duplicates, reorder and changed page-set metadata', () => {
  const pages = planOrdinaryAnalysisDraftPages(result()).pages;
  const first = startOrdinaryAnalysisDraftAssembly(pages[0]);
  for (const mutate of [
    page => { page.result.start_ordinal++; },
    page => { page.result.page_set_id = `ordinary-analysis-draft-page-set:${'f'.repeat(64)}`; },
    page => { page.result.proposals[0] = structuredClone(first.state.proposals[0]); },
    page => { page.result.transaction_id = 'transaction:other'; }
  ]) {
    const page = structuredClone(pages[1]); mutate(page);
    assert.throws(() => appendOrdinaryAnalysisDraftPage(first, page),
      /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
  }
  const reordered = structuredClone(pages[1]);
  [reordered.result.proposals[0], reordered.result.proposals[1]]
    = [reordered.result.proposals[1], reordered.result.proposals[0]];
  assert.throws(() => appendOrdinaryAnalysisDraftPage(first, reordered),
    /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

test('planner refuses oversized common metadata and a single oversized row', () => {
  const common = result(0); common.result.trust = { text: 'x'.repeat(260000) };
  assert.throws(() => planOrdinaryAnalysisDraftPages(common), /COMMON_METADATA_TOO_LARGE/);
  assert.throws(() => planOrdinaryAnalysisDraftPages(result(1, 260000)), /ROW_TOO_LARGE/);
});

test('diagnostic and automation rows remain aligned and their common identity cannot change', () => {
  const original = result(80, 5000);
  const items = original.result.proposals.map((proposal, index) => {
    const selectedRevisionId = `revision:${(index + 1).toString(16).padStart(64, '0')}`;
    proposal.revisions = [{ candidate_id: proposal.candidate_id, revision_id: selectedRevisionId,
      proposed_value: structuredClone(proposal.value), disposition: proposal.disposition,
      review_state: proposal.review_state }];
    return { candidate_id: proposal.candidate_id, selected_revision_id: selectedRevisionId,
      selected_value_id: `ordinary-draft-value:${(index + 1).toString(16).padStart(64, '0')}`,
      qualification: 'UNQUALIFIED', stage: 'DRAFT', exception_state: 'NONE_RECORDED',
      reason_codes: [] };
  });
  original.result.diagnostics = { schema: 'storylines-ordinary-draft-diagnostics/1.1.0',
    analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: `candidate-source-audit:${'d'.repeat(64)}`, items,
    automation: { schema: 'storylines-ordinary-automation-assessment-public/1.0.0', policy: {
      automation_policy_id: 'automation-policy:83292077feb7e3f52dcecc19ddf928840e27467add466076ee7b4e1a283bcfeb',
      version: '1.0.0', qualification_state: 'UNQUALIFIED' }, eligible_revision_ids: [],
      assessments: items.map((item, index) => ({
        automation_assessment_id: `automation-assessment:${(index + 1).toString(16).padStart(64, '0')}`,
        candidate_id: item.candidate_id, selected_revision_id: item.selected_revision_id,
        selected_value_id: item.selected_value_id, outcome: 'EXCLUDED',
        reason_codes: ['NO_QUALIFIED_POLICY'] })) } };
  const pages = planOrdinaryAnalysisDraftPages(original).pages;
  assert.ok(pages.length > 1);
  let assembled = startOrdinaryAnalysisDraftAssembly(pages[0]);
  for (const page of pages.slice(1)) assembled = appendOrdinaryAnalysisDraftPage(assembled, page);
  assert.deepEqual(assembled.result.diagnostics, original.result.diagnostics);
  const altered = structuredClone(pages[1]);
  altered.result.diagnostics.candidate_source_audit_id = `candidate-source-audit:${'e'.repeat(64)}`;
  assert.throws(() => appendOrdinaryAnalysisDraftPage(
    startOrdinaryAnalysisDraftAssembly(pages[0]), altered), /DRAFT_PAGE_INVALID/);
});
