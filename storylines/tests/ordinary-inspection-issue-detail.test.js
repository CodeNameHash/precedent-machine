'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const cheerio = require('cheerio');
const { loadOrdinaryInspectionIssueDetail }
  = require('../lib/client/ordinary-inspection-issue-detail-client');
const { createInspectionIssueLoader, NO_FINER_DETAIL }
  = require('../lib/client/ordinary-inspection-issue-client');
const InspectionIssueDetail = require('../components/storylines/InspectionIssueDetail');
const InspectionIssueDetailDisclosure
  = require('../components/storylines/InspectionIssueDetailDisclosure');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisResultHandler }
  = require('../lib/server/ordinary-analysis-result-route');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { analyseRevisionLineage } = require('../lib/storylines/revision-lineage');
const { projectOrdinaryInspectionIssueDetail, assertOrdinaryInspectionIssueDetail }
  = require('../lib/storylines/ordinary-inspection-issue-detail');
const path = require('node:path');
const recorded = require('./fixtures/phase2-recorded-metsera-batch10-consideration-support.json');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const jobId = id('ordinary-analysis-job', '1');
const runId = id('analysis-run', '2');
const snapshotId = recorded.provenance.analysis_snapshot_id;
const auditId = id('candidate-source-audit', '4');
const candidateId = recorded.raw_recorded_finding.candidate_id;
const revisionId = id('revision', '6');
const occurrenceId = id('occurrence', '7');
const firstQuotation = recorded.completed_model_record.raw_response.output.findings[0]
  .concept_fit.citations[0].quotation;
const recordedReason = recorded.completed_model_record.raw_response.output.findings[0]
  .concept_fit.reason;
const recordedConsiderationQuotation = recorded.completed_model_record.raw_response.output.findings[0]
  .concept_fit.citations[1].quotation;

function evidence(character, sourceUnitId, quotation) {
  return { evidence_span_id: id('evidence-span', character), source_unit_id: sourceUnitId,
    quotation, verification_state: 'EXACT_UNIQUE_MATCH' };
}
function detail() {
  const first = evidence('8', id('source-unit', '8'), firstQuotation);
  const second = evidence('9', recorded.source_unit.source_unit_id, recordedConsiderationQuotation);
  return { schema: 'storylines-ordinary-inspection-issue-detail/1.0.0',
    analysis_snapshot_id: snapshotId, candidate_source_audit_id: auditId,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId,
    concept_id: 'bid.proposal', extraction: { disposition: 'review_queue',
      disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF' }, source_audit: {
      selected_value_scope: 'ORIGINAL_AUDITED', field_support_state: 'SUPPORTED',
      field_support: [{ json_pointer: '/bidder', origin: 'CANDIDATE_QUOTATION',
        evidence_items: [first] }], validation_errors: [], concept_fit: {
        state: 'SUPPORTED', reason: recordedReason,
        evidence_items: [first, second] }, concept_fit_validation_errors: [],
      source_findings: [{ kind: 'PROPOSAL_BASIS', value: 'BIDDER_COMMUNICATION',
        evidence_items: [first] }], issue_codes: [], normalisation_summaries: [{
        proposal_state: 'PROPOSED', validation_errors: [] }], dependency_issues: [],
      derived_warnings: [] } };
}
function envelope(value = detail()) {
  return { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: value };
}
function draftPage() {
  const value = { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-08-11',
    consideration: null, source_binding_characterisation: 'non-binding proposals' };
  return { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: {
      schema: 'storylines-ordinary-analysis-draft-page/1.0.0', page_set_id: id('ordinary-analysis-draft-page-set', 'a'),
      cursor: null, next_cursor: null, start_ordinal: 0, total_proposals: 1,
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:metsera', analysis_snapshot_id: snapshotId,
      status: 'ready', release: null, facts: [], candidate_ids: [candidateId],
      proposals: [{ candidate_id: candidateId,
        concept_id: 'bid.proposal', value, disposition: 'review_queue', review_state: 'PROPOSED',
        evidence_span_ids: [], revisions: [{ revision_id: revisionId, occurrence_id: occurrenceId,
          candidate_id: candidateId, proposed_value: value, evidence_span_id: id('evidence-span', 'b'),
          producer_model_run_id: id('model-run', 'c'), disposition: 'review_queue',
          disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF', review_state: 'PROPOSED' }] }],
      diagnostics: { schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
        analysis_snapshot_id: snapshotId, candidate_source_audit_id: auditId, items: [{
          candidate_id: candidateId, selected_revision_id: revisionId,
          selected_value_id: contentId('ordinary-draft-value', value), qualification: 'UNQUALIFIED',
          stage: 'DRAFT', exception_state: 'FLAGGED', reason_codes: [
            'ORIGINAL_EXTRACTION_FINDING', 'UNVERIFIED_CANDIDATE'] }] },
      execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
        failed_source_unit_ids: [], source_gaps: [] }, trust: { legal_meaning_state: 'PROPOSED' },
      evidence_span_ids: [] } };
}

test('the server projects one exact original event from the verified saved audit', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const candidate = snapshot.candidates[0];
  const base = analyseRevisionLineage(snapshot.revisions, candidate.candidate_id).bases[0];
  const projected = projectOrdinaryInspectionIssueDetail({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, candidate_id: candidate.candidate_id,
    revision_id: base.revision_id, occurrence_id: base.occurrence_id });
  assert.equal(projected.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(projected.candidate_source_audit_id, audit.candidate_source_audit_id);
  assert.equal(projected.candidate_id, candidate.candidate_id);
  assert.equal(projected.revision_id, base.revision_id);
  assert.equal(projected.extraction.disposition_reason, base.disposition_reason);
  assert.equal(projected.source_audit.concept_fit.reason,
    'Synthetic package fixture. No semantic conclusion is claimed.');
  assert.ok(projected.source_audit.concept_fit.evidence_items[0].quotation);
  assert.equal(JSON.stringify(projected).includes('model-run'), false);
  assert.throws(() => projectOrdinaryInspectionIssueDetail({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, candidate_id: candidate.candidate_id,
    revision_id: id('revision', 'f'), occurrence_id: base.occurrence_id }),
  /ORDINARY_INSPECTION_ISSUE_DETAIL_INVALID/);
});

test('the issue detail client binds every saved identity and keeps exact audit text', async () => {
  let requested;
  const result = await loadOrdinaryInspectionIssueDetail({ jobId, analysisRunId: runId,
    analysisSnapshotId: snapshotId,
    candidateSourceAuditId: auditId, candidateId, revisionId, occurrenceId,
    fetcher: async (url, options) => {
      requested = { url, options };
      return { status: 200, ok: true, json: async () => envelope() };
    } });
  assert.equal(result.source_audit.concept_fit.reason, recordedReason);
  assert.equal(result.source_audit.concept_fit.evidence_items[1].quotation,
    recordedConsiderationQuotation);
  const query = new URL(`https://local.test${requested.url}`).searchParams;
  assert.deepEqual(Object.fromEntries(query), { job_id: jobId, issue_detail: '1',
    analysis_snapshot_id: snapshotId, candidate_source_audit_id: auditId,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId });
  assert.deepEqual(requested.options, { credentials: 'same-origin' });
});

test('the issue detail client rejects identity changes and private model data', async () => {
  for (const change of [
    row => { row.analysis_run_id = id('analysis-run', 'f'); },
    row => { row.result.revision_id = id('revision', 'f'); },
    row => { row.result.source_audit.concept_fit.prompt = 'private prompt'; },
    row => { row.result.source_audit.concept_fit.evidence_items[0].quotation = ''; }
  ]) {
    const body = envelope(); change(body);
    await assert.rejects(loadOrdinaryInspectionIssueDetail({ jobId, analysisRunId: runId,
      analysisSnapshotId: snapshotId, candidateSourceAuditId: auditId, candidateId,
      revisionId, occurrenceId, fetcher: async () => ({ status: 200, json: async () => body }) }),
    /ORDINARY_INSPECTION_ISSUE_DETAIL_UNAVAILABLE/);
  }
});

test('the existing Review issue action loads rich detail once and preserves the saved reason', async () => {
  const calls = [];
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope: { analysis_run_id: runId }, initialDraftPage: draftPage(),
    fetchIssueDetail: async input => { calls.push(input); return detail(); } });
  const result = await loader({ occurrenceId, expectedRecordCount: 1 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { jobId, analysisRunId: runId, analysisSnapshotId: snapshotId,
    candidateSourceAuditId: auditId, candidateId, revisionId, occurrenceId });
  assert.match(result.records[0].what_to_review, /marked its proof as inadequate/);
  assert.equal(result.records[0].source_audit.concept_fit.reason, recordedReason);
  assert.equal(result.records[0].extraction.disposition_reason, 'KNOWN_CONCEPT_INADEQUATE_PROOF');
  assert.equal(result.records[0].source_audit.concept_fit.evidence_items[1].quotation,
    recordedConsiderationQuotation);
});

test('an unavailable audit detail stays unavailable and does not infer a missing field from null', async () => {
  const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
    readScope: { analysis_run_id: runId }, initialDraftPage: draftPage(),
    fetchIssueDetail: async () => { throw new Error('offline'); } });
  const result = await loader({ occurrenceId, expectedRecordCount: 1 });
  const issue = result.records[0];
  assert.equal(issue.detail_state, 'unavailable');
  assert.equal(issue.source_audit, null);
  assert.match(issue.what_to_review, /marked its proof as inadequate/);
  assert.equal(issue.what_to_review.includes('consideration'), false);
  const html = renderToStaticMarkup(React.createElement(InspectionIssueDetail, { issue }));
  assert.equal(html.includes('The detailed saved source check is unavailable.'), true);
  assert.equal(html.includes('consideration'), false);
});

test('the issue loader treats rebound event type and extraction identities as unavailable', async () => {
  for (const change of [
    row => { row.concept_id = 'process.board_meeting'; },
    row => { row.extraction.disposition_reason = 'KNOWN_CONCEPT_EXACT_PROOF'; }
  ]) {
    const changed = detail(); change(changed);
    const loader = createInspectionIssueLoader({ jobId, analysisSnapshotId: snapshotId,
      readScope: { analysis_run_id: runId }, initialDraftPage: draftPage(),
      fetchIssueDetail: async () => changed });
    const result = await loader({ occurrenceId, expectedRecordCount: 1 });
    assert.equal(result.records[0].detail_state, 'unavailable');
    assert.equal(result.records[0].source_audit, null);
  }
});

test('the detail presentation shows saved findings and citations without raw private fields', () => {
  const issue = { detail_state: 'available', what_to_review: recordedReason,
    extraction: detail().extraction, source_audit: detail().source_audit };
  const html = renderToStaticMarkup(React.createElement(InspectionIssueDetail, { issue }));
  const textContent = cheerio.load(html).text();
  for (const text of ['What to review', 'Initial result', 'Source check', 'Field support',
    'Source findings', recordedReason,
    recordedConsiderationQuotation]) assert.equal(textContent.includes(text), true, text);
  for (const text of ['KNOWN_CONCEPT_INADEQUATE_PROOF', 'producer_model_run_id',
    'raw_response', 'resolved']) assert.equal(html.includes(text), false, text);
});

test('a saved check separates supported fields from a rejected event category', () => {
  const value = detail();
  const reason = 'The cited passage describes several draft exchanges across a date range, not one disclosed contact.';
  value.source_audit.concept_fit = { state: 'UNSUPPORTED', reason,
    evidence_items: value.source_audit.concept_fit.evidence_items };
  value.source_audit.issue_codes = ['CONCEPT_FIT_UNSUPPORTED'];
  const html = renderToStaticMarkup(React.createElement(InspectionIssueDetail, { issue: {
    detail_state: 'available', what_to_review: 'Review the saved event category.',
    extraction: value.extraction, source_audit: value.source_audit } }));
  const textContent = cheerio.load(html).text();
  assert.match(textContent, /saved source check supports the original saved fields/i);
  assert.match(textContent, /did not accept this event category/i);
  assert.equal(textContent.includes(reason), true);
  assert.doesNotMatch(textContent, /the source does not support this event type/i);
  assert.doesNotMatch(textContent, /no activity occurred|activity did not occur/i);
});

test('a partial field check never says that all displayed fields are supported', () => {
  const value = detail();
  const reason = 'The saved check cannot determine whether the passage fits this event category.';
  value.source_audit.field_support_state = 'PARTIAL';
  value.source_audit.concept_fit = { state: 'UNCERTAIN', reason,
    evidence_items: value.source_audit.concept_fit.evidence_items };
  value.source_audit.issue_codes = ['FIELD_SUPPORT_INCOMPLETE', 'CONCEPT_FIT_UNCERTAIN'];
  const html = renderToStaticMarkup(React.createElement(InspectionIssueDetail, { issue: {
    detail_state: 'available', what_to_review: 'Review incomplete field support.',
    extraction: value.extraction, source_audit: value.source_audit } }));
  const textContent = cheerio.load(html).text();
  assert.doesNotMatch(textContent, /supports the original saved fields/i);
  assert.match(textContent, /did not confirm support for every original saved field/i);
  assert.match(textContent, /was uncertain whether the passage fits this event category/i);
  assert.equal(textContent.includes(reason), true);
});

test('a saved detail with no finer reason says so without inventing one', () => {
  const value = detail(); value.source_audit.concept_fit = {
    state: 'NOT_CHECKED', reason: null, evidence_items: [] };
  const html = renderToStaticMarkup(React.createElement(InspectionIssueDetail, { issue: {
    detail_state: 'available', what_to_review: 'Review the initial extraction finding.',
    extraction: value.extraction, source_audit: value.source_audit } }));
  assert.equal(html.includes(NO_FINER_DETAIL), true);
});

test('Inspection shows the saved event reason before an on-demand detail read', () => {
  let reads = 0;
  const html = renderToStaticMarkup(React.createElement(InspectionIssueDetailDisclosure, {
    candidateId, conceptId: 'governance.decision', occurrenceId,
    revision: { candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId,
      disposition: 'review_queue', disposition_reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF' },
    loadDetail: async () => { reads++; return detail(); }
  }));
  assert.equal(reads, 0);
  assert.equal(html.includes('Open full saved issue detail'), true);
  assert.equal(html.includes('recognised this event type'), true);
  assert.equal(html.includes('proposal has'), false);
});

test('the review route uses the exact read-only issue method and rejects mixed queries', async () => {
  const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben',
      reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };
  const query = { job_id: jobId, issue_detail: '1', analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: auditId, candidate_id: candidateId, revision_id: revisionId,
    occurrence_id: occurrenceId };
  let selected;
  let returnedDetail = detail();
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    async read() { throw new Error('general read must not run'); },
    async readInspectionIssue(input) { selected = input; const { status: omitted, ...ready } = envelope(returnedDetail);
      return { ...ready, state: 'READY' }; }
  }) });
  const invoke = async selectedQuery => {
    const req = { method: 'GET', query: selectedQuery, headers: { authorization:
      `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}` } };
    const res = { statusCode: null, body: null, setHeader() {}, status(code) {
      this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handler(req, res); return res;
  };
  const good = await invoke(query);
  assert.equal(good.statusCode, 200);
  assert.deepEqual(selected, { job_id: jobId, analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: auditId, candidate_id: candidateId,
    revision_id: revisionId, occurrence_id: occurrenceId });
  assert.equal(good.body.result.source_audit.concept_fit.reason,
    recordedReason);
  assert.equal((await invoke({ ...query, draft_page: '1' })).statusCode, 400);
  for (const key of Object.keys(query)) {
    selected = null;
    assert.equal((await invoke({ ...query, [key]: [query[key]] })).statusCode, 400);
    assert.equal(selected, null);
  }
  returnedDetail.analysis_snapshot_id = id('analysis-snapshot', 'f');
  assert.equal((await invoke(query)).statusCode, 503);
});

test('public issue identities cannot be singleton arrays', () => {
  for (const key of ['analysis_snapshot_id', 'candidate_source_audit_id', 'candidate_id',
    'revision_id', 'occurrence_id']) {
    const value = detail(); value[key] = [value[key]];
    assert.throws(() => assertOrdinaryInspectionIssueDetail(value), /ISSUE_DETAIL_INVALID/);
  }
  for (const key of ['evidence_span_id', 'source_unit_id']) {
    const value = detail();
    const evidence = value.source_audit.concept_fit.evidence_items[0];
    evidence[key] = [evidence[key]];
    assert.throws(() => assertOrdinaryInspectionIssueDetail(value), /ISSUE_DETAIL_INVALID/);
  }
});
