'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planOrdinaryAnalysisDraftPages }
  = require('../lib/server/ordinary-analysis-draft-pages');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { assertOrdinaryDraftDiagnostics }
  = require('../lib/storylines/ordinary-draft-diagnostics-public');
const { readyResult } = require('../lib/client/ordinary-analysis-client');
const { decodeOrdinaryAnalysisDraftPage, startOrdinaryAnalysisDraftAssembly,
  appendOrdinaryAnalysisDraftPage, verifyOrdinaryAnalysisDraftPageSet }
  = require('../lib/client/ordinary-analysis-draft-pages');

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const runId = `analysis-run:${'b'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;

function body(count = 36) {
  const proposals = Array.from({ length: count }, (_value, index) => ({
    candidate_id: `candidate:${index.toString(16).padStart(64, '0')}`,
    concept_id: 'process.material_event', value: { description: 'x'.repeat(9000) },
    review_state: 'PROPOSED', disposition: 'resolved', evidence_span_ids: [], revisions: []
  }));
  for (const [index, proposal] of proposals.entries()) proposal.revisions = [{
    candidate_id: proposal.candidate_id,
    revision_id: `revision:${index.toString(16).padStart(64, '0')}`,
    prior_revision_id: null, proposed_value: structuredClone(proposal.value),
    disposition: proposal.disposition, review_state: proposal.review_state
  }];
  const items = proposals.map((proposal, index) => ({ candidate_id: proposal.candidate_id,
    selected_revision_id: `revision:${index.toString(16).padStart(64, '0')}`,
    selected_value_id: contentId('ordinary-draft-value', proposal.value),
    qualification: 'UNQUALIFIED', stage: 'DRAFT', exception_state: 'NONE_RECORDED',
    reason_codes: [] }));
  return { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
      release: null, facts: [], proposals, execution_coverage: { status: 'COMPLETE',
        processed_source_unit_ids: [], failed_source_unit_ids: [], source_gaps: [] },
      trust: { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [],
      diagnostics: { schema: 'storylines-ordinary-draft-diagnostics/1.1.0', analysis_snapshot_id: snapshotId,
        candidate_source_audit_id: `candidate-source-audit:${'d'.repeat(64)}`, items,
        automation: { schema: 'storylines-ordinary-automation-assessment-public/1.0.0',
          policy: { automation_policy_id:
            'automation-policy:83292077feb7e3f52dcecc19ddf928840e27467add466076ee7b4e1a283bcfeb',
          version: '1.0.0', qualification_state: 'UNQUALIFIED' },
          eligible_revision_ids: [], assessments: items.map(item => ({
            automation_assessment_id: contentId('automation-assessment', item),
            candidate_id: item.candidate_id, selected_revision_id: item.selected_revision_id,
            selected_value_id: item.selected_value_id, outcome: 'EXCLUDED',
            reason_codes: ['NO_QUALIFIED_POLICY'] })) } } } };
}

test('baseline is a valid public result and valid public diagnostics', () => {
  const original = body();
  assert.doesNotThrow(() => readyResult(original, jobId));
  assert.doesNotThrow(() => assertOrdinaryDraftDiagnostics(
    original.result.diagnostics, original.result));
});

test('every unmodified page decodes, assembles and verifies as the original result', async () => {
  const original = body();
  const all = planOrdinaryAnalysisDraftPages(original, { targetBytes: 90000 }).pages;
  let assembled = startOrdinaryAnalysisDraftAssembly(
    decodeOrdinaryAnalysisDraftPage(200, all[0], jobId));
  for (const page of all.slice(1)) assembled = appendOrdinaryAnalysisDraftPage(assembled,
    decodeOrdinaryAnalysisDraftPage(200, page, jobId));
  assert.equal(assembled.complete, true);
  assert.deepEqual(await verifyOrdinaryAnalysisDraftPageSet(assembled, all.at(-1)), original);
});

function pages() {
  const planned = planOrdinaryAnalysisDraftPages(body(), { targetBytes: 90000 });
  assert.ok(planned.pages.length > 2);
  return planned.pages.map(page => structuredClone(page));
}

function appendMutation(mutate) {
  const all = pages();
  const first = decodeOrdinaryAnalysisDraftPage(200, all[0], jobId);
  const next = structuredClone(all[1]);
  mutate(next, first);
  const decoded = decodeOrdinaryAnalysisDraftPage(200, next, jobId);
  return () => appendOrdinaryAnalysisDraftPage(startOrdinaryAnalysisDraftAssembly(first), decoded);
}

async function assembleMutation(mutate) {
  const all = pages();
  mutate(all[1]);
  let assembled = startOrdinaryAnalysisDraftAssembly(
    decodeOrdinaryAnalysisDraftPage(200, all[0], jobId));
  for (const page of all.slice(1)) assembled = appendOrdinaryAnalysisDraftPage(assembled,
    decodeOrdinaryAnalysisDraftPage(200, page, jobId));
  assert.equal(assembled.complete, true);
  return verifyOrdinaryAnalysisDraftPageSet(assembled, all.at(-1));
}

test('rejects changed total while retaining the page-set identity', () => {
  assert.throws(() => appendMutation(page => { page.result.total_proposals += 1; })(),
    /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

test('final page-set verification rejects changed row content', async () => {
  const verification = assembleMutation(page => {
    page.result.proposals[0].value.description = 'altered';
    const selectedValueId = contentId('ordinary-draft-value', page.result.proposals[0].value);
    page.result.diagnostics.items[0].selected_value_id = selectedValueId;
    page.result.diagnostics.automation.assessments[0].selected_value_id = selectedValueId;
    page.result.proposals[0].revisions[0].proposed_value
      = structuredClone(page.result.proposals[0].value);
  });
  await assert.rejects(verification, /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

test('rejects duplicate proposal IDs even when candidate_ids match', () => {
  assert.throws(() => appendMutation((page, first) => {
    page.result.proposals[0].candidate_id = first.result.proposals[0].candidate_id;
    page.result.candidate_ids[0] = first.result.proposals[0].candidate_id;
    page.result.diagnostics.items[0].candidate_id = first.result.proposals[0].candidate_id;
    page.result.diagnostics.automation.assessments[0].candidate_id
      = first.result.proposals[0].candidate_id;
  })(), /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

test('final page-set verification rejects reordering every aligned row array', async () => {
  await assert.rejects(assembleMutation(page => {
    for (const rows of [page.result.proposals, page.result.candidate_ids,
      page.result.diagnostics.items, page.result.diagnostics.automation.assessments]) rows.reverse();
  }), /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

for (const [name, mutate] of [
  ['diagnostics', page => {
    page.result.diagnostics.items[0].candidate_id = `candidate:${'f'.repeat(64)}`;
  }]
]) {
  test(`decoder rejects invalid partial ${name} before display`, () => {
    const page = pages()[0];
    mutate(page);
    assert.throws(() => decodeOrdinaryAnalysisDraftPage(200, page, jobId),
      /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/, name);
  });
}

test('decoder rejects a read scope with an additional release identity', () => {
  const page = pages()[0];
  page.result.read_scope.storyline_release_id = `storyline-release:${'e'.repeat(64)}`;
  assert.throws(() => decodeOrdinaryAnalysisDraftPage(200, page, jobId),
    /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

for (const [name, mutate] of [
  ['revision identity', page => {
    page.result.proposals[0].revisions = [{ revision_id: 'revision:bad' }];
  }],
  ['evidence identity', page => {
    page.result.proposals[0].evidence_span_ids = ['evidence-span:bad'];
  }]
]) {
  test(`decoder rejects malformed proposal ${name}`, () => {
    const page = pages()[0];
    mutate(page);
    assert.throws(() => decodeOrdinaryAnalysisDraftPage(200, page, jobId),
      /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
  });
}

for (const [name, mutate] of [
  ['missing diagnostic field', page => {
    delete page.result.diagnostics.items[0].selected_revision_id;
  }],
  ['non-empty default eligibility', page => {
    page.result.diagnostics.automation.eligible_revision_ids = [`revision:${'e'.repeat(64)}`];
  }]
]) {
  test(`decoder rejects ${name}`, () => {
    const page = pages()[0];
    mutate(page);
    assert.throws(() => decodeOrdinaryAnalysisDraftPage(200, page, jobId),
      /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
  });
}

test('rejects same-format wrong run and snapshot identities', () => {
  for (const mutate of [
    page => { page.analysis_run_id = `analysis-run:${'e'.repeat(64)}`;
      page.result.read_scope.analysis_run_id = page.analysis_run_id; },
    page => { page.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`;
      page.result.analysis_snapshot_id = page.analysis_snapshot_id;
      page.result.diagnostics.analysis_snapshot_id = page.analysis_snapshot_id; }
  ]) assert.throws(() => appendMutation(mutate)(), /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
});

test('decoder rejects malformed run and snapshot identities before display', () => {
  for (const mutate of [
    page => { page.analysis_run_id = 'analysis-run:bad';
      page.result.read_scope.analysis_run_id = page.analysis_run_id; },
    page => { page.analysis_snapshot_id = 'analysis-snapshot:bad';
      page.result.analysis_snapshot_id = page.analysis_snapshot_id;
      page.result.diagnostics.analysis_snapshot_id = page.analysis_snapshot_id; }
  ]) {
    const page = pages()[0]; mutate(page);
    assert.throws(() => decodeOrdinaryAnalysisDraftPage(200, page, jobId),
      /ORDINARY_ANALYSIS_DRAFT_PAGE_INVALID/);
  }
});
