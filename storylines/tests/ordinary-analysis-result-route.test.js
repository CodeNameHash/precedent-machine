'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { createOrdinaryAnalysisResultHandler }
  = require('../lib/server/ordinary-analysis-result-route');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { attachOrdinaryAutomationAssessment }
  = require('../lib/storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../lib/storylines/ordinary-automation-assessment');
const { selectOrdinaryAnalysisDraftPage }
  = require('../lib/server/ordinary-analysis-draft-pages');
const { projectOrdinaryChronologicalAccount }
  = require('../lib/client/ordinary-chronological-account');
const { selectOrdinaryChronologicalAccountPage,
  selectOrdinaryChronologicalOccurrencePage }
  = require('../lib/server/ordinary-chronological-account-pages');

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const evidenceId = `evidence-span:${'b'.repeat(64)}`;
const releaseId = `storyline-release:${'7'.repeat(64)}`;
const reviewedSnapshotId = `reviewed-snapshot:${'8'.repeat(64)}`;
const reviewedNegativeDisclosureId = `reviewed-negative-disclosure:${'9'.repeat(64)}`;
const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben',
    reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };

function request(changes = {}) {
  return { method: 'GET', query: { job_id: jobId }, headers: {
    authorization: `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`
  }, ...changes };
}

function response() {
  return { headers: {}, statusCode: null, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
}

async function invoke(handler, req) {
  const res = response();
  await handler(req, res);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(res.headers.Pragma, 'no-cache');
  assert.equal(res.headers.Vary, 'Authorization');
  return res;
}

test('read-only result route returns bound draft diagnostics and refuses invented qualification or private fields', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true })
    .getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const assessed = assessOrdinaryAutomation({ job: saved.job, snapshot, audit, draft });
  draft.diagnostics = attachOrdinaryAutomationAssessment(assessed.diagnostics,
    assessed.automation);
  const value = { state: 'READY', ordinary_analysis_job_id: saved.job.ordinary_analysis_job_id,
    analysis_run_id: saved.job.outcome.analysis_run_id,
    analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id, result: draft };
  const calls = saved.provider.callCount;
  const req = request({ query: { job_id: value.ordinary_analysis_job_id } });
  const invokeValue = current => invoke(createOrdinaryAnalysisResultHandler({ env,
    runtimeProvider: () => ({ read: async () => current }) }), req);
  const good = await invokeValue(value);
  assert.equal(good.statusCode, 200);
  assert.deepEqual(good.body.result.diagnostics, draft.diagnostics);
  assert.equal(saved.provider.callCount, calls);
  for (const change of [
    row => { row.items[0].qualification = 'AUTO_CHECKED'; },
    row => { row.items[0].stage = 'ACCEPTED'; },
    row => { row.items[0].directory = '/private/worker'; },
    row => { row.items.pop(); },
    row => { row.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`; },
    row => { row.items[0].reason_codes = ['UNKNOWN_SILENT_SUCCESS']; }
  ]) {
    const altered = structuredClone(value);
    change(altered.result.diagnostics);
    const result = await invokeValue(altered);
    assert.equal(result.statusCode, 503);
    assert.deepEqual(result.body, { error: 'analysis_result_unavailable' });
  }
  for (const change of [
    row => { row.policy.qualification_state = 'QUALIFIED'; },
    row => { row.policy.automation_policy_id = `automation-policy:${'f'.repeat(64)}`; },
    row => { row.eligible_revision_ids.push(row.assessments[0].selected_revision_id); },
    row => { row.assessments[0].outcome = 'AUTO_CHECKED'; },
    row => { row.assessments[0].reason_codes = []; },
    row => { row.assessments[0].reason_codes = ['NO_QUALIFIED_POLICY']; },
    row => { row.assessments.push(structuredClone(row.assessments[0])); },
    row => { row.assessments[0].reviewer_id = 'invented-reviewer'; }
  ]) {
    const altered = structuredClone(value);
    change(altered.result.diagnostics.automation);
    const result = await invokeValue(altered);
    assert.equal(result.statusCode, 503);
    assert.deepEqual(result.body, { error: 'analysis_result_unavailable' });
  }
  for (const key of ['reviewer_id', 'sealed_by', 'published_by', 'activated_by']) {
    const altered = structuredClone(value);
    altered.result.proposals[0].revisions[0][key] = 'private-reviewer';
    const result = await invokeValue(altered);
    assert.equal(result.statusCode, 503, key);
    assert.deepEqual(result.body, { error: 'analysis_result_unavailable' });
  }
  for (const location of [
    row => { row.verified_artifact = { snapshot: {} }; },
    row => { row.proposals[0].value.verified_artifact = { audit: {} }; },
    row => { row.proposals[0].revisions[0].verified_artifact = { projection: {} }; }
  ]) {
    const altered = structuredClone(value);
    location(altered.result);
    const result = await invokeValue(altered);
    assert.equal(result.statusCode, 503);
    assert.deepEqual(result.body, { error: 'analysis_result_unavailable' });
  }
});

test('authenticated GET maps ready draft and exact evidence results without private metadata', async () => {
  const calls = [];
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    async read(input) {
      calls.push(structuredClone(input));
      return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: `analysis-run:${'c'.repeat(64)}`,
        analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
        result: input.evidence_span_id ? { schema: 'storylines-scoped-evidence/1.0.0',
          read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` },
          evidence_span_id: input.evidence_span_id, document_id: 'e'.repeat(64),
          source_unit_id: `source-unit:${'f'.repeat(64)}`, start_byte: 0, end_byte: 12,
          quotation: 'Exact source.', context_start_byte: 0, context_end_byte: 12,
          context_text: 'Exact source.' }
          : { schema: 'storylines-read-scope/1.0.0',
            read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` },
            scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
            analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`, status: 'ready',
            release: null, facts: [], proposals: [], execution_coverage: null, trust: null,
            evidence_span_ids: [] } };
    } }) });
  const draft = await invoke(handler, request());
  assert.equal(draft.statusCode, 200);
  assert.equal(draft.body.status, 'ready');
  const evidence = await invoke(handler, request({ query: { job_id: jobId,
    evidence_span_id: evidenceId } }));
  assert.equal(evidence.statusCode, 200);
  assert.equal(evidence.body.result.evidence_span_id, evidenceId);
  assert.deepEqual(calls, [{ job_id: jobId }, { job_id: jobId, evidence_span_id: evidenceId }]);
  const serialised = JSON.stringify([draft.body, evidence.body]);
  for (const privateName of ['receipt', 'binding', 'directory', 'service_role', 'model_run']) {
    assert.equal(serialised.includes(privateName), false);
  }
});

test('authenticated GET reopens a reviewed negative-only release', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const unitId = `source-unit:${'e'.repeat(64)}`;
  const result = { schema: 'storylines-read-scope/3.0.0',
    read_scope: { storyline_release_id: releaseId }, scope_kind: 'STORYLINE_RELEASE',
    transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
    release: { analysis_snapshot_id: snapshotId, parent_release_id: null,
      published_at: '2026-09-10T12:00:00.000Z', published_by: 'reviewer-ben',
      release_state: 'REVIEWED', reviewed_snapshot_id: reviewedSnapshotId,
      storyline_release_id: releaseId, transaction_id: 'transaction:test' }, facts: [],
    proposals: [], execution_coverage: { status: 'COMPLETE', source_gaps: [],
      failed_source_unit_ids: [] }, trust: { confirmed_coverage: [],
      negative_disclosure_confirmation_ids: [reviewedNegativeDisclosureId] },
    evidence_span_ids: [], negative_disclosures: [{
      reviewed_negative_disclosure_id: reviewedNegativeDisclosureId,
      ordinary_negative_disclosure_inventory_id:
        `ordinary-negative-disclosure-inventory:${'1'.repeat(64)}`,
      claim: { claim_id: 'exclusivity.arrangement_disclosed_in_background',
        statement: 'No exclusivity arrangement is disclosed in the examined Background section.' },
      source_scope: { schema: 'storylines-ordinary-background-examination-scope/1.0.0',
        background_examination_scope_id: `background-examination-scope:${'2'.repeat(64)}`,
        governance_basis: 'VERIFIED_LEGACY_LOCAL_BUNDLE',
        source_bundle_id: `local-source-bundle:${'3'.repeat(64)}`,
        document_id: '4'.repeat(64), source_role: 'MERGER_PROXY',
        scope_kind: 'EXACT_BACKGROUND_SECTION', section_id: `background-section:${'5'.repeat(64)}`,
        start_byte: 100, end_byte: 200, examined_source_unit_ids: [unitId],
        whole_background_section_complete: true, whole_filing_complete: false, sec_cutoff: null },
      fact_state: 'ABSENT', review_state: 'ACCEPTED', reviewed_at: '2026-09-10T12:00:00.000Z' }] };
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    read: async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: runId, analysis_snapshot_id: snapshotId, result }) }) });
  const reopened = await invoke(handler, request({ query: {
    job_id: jobId, storyline_release_id: releaseId } }));
  assert.equal(reopened.statusCode, 200);
  assert.equal(reopened.body.result.schema, 'storylines-read-scope/3.0.0');
  assert.deepEqual(reopened.body.result.negative_disclosures, result.negative_disclosures);
  assert.equal(Object.hasOwn(reopened.body.result.release, 'published_by'), false);

  const malformed = structuredClone(result);
  malformed.negative_disclosures[0].claim.statement = '';
  const malformedHandler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    read: async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: malformed }) }) });
  const malformedRead = await invoke(malformedHandler, request({ query: {
    job_id: jobId, storyline_release_id: releaseId } }));
  assert.equal(malformedRead.statusCode, 503);

  const privateResult = structuredClone(result);
  privateResult.negative_disclosures[0].reviewer_id = 'reviewer-ben';
  const privateHandler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    read: async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: privateResult }) }) });
  const privateRead = await invoke(privateHandler, request({ query: {
    job_id: jobId, storyline_release_id: releaseId } }));
  assert.equal(privateRead.statusCode, 503);
});

test('unpaged ready draft preserves the closed retained-exclusion coverage pair', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const exclusionId = `candidate-exclusion:${'e'.repeat(64)}`;
  const evidence = `evidence-span:${'f'.repeat(64)}`;
  const source = `source-unit:${'1'.repeat(64)}`;
  const value = { state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
      release: null, facts: [], proposals: [], candidate_exclusions: [{
        candidate_exclusion_id: exclusionId, output_candidate_index: 0,
        concept_id: 'governance.decision',
        validation_error: 'PHASE2_PROCESS_VALUE_INVALID:governance.decision',
        validation_stage: 'PROFILE_VALUE_VALIDATION', raw_value: { decision: 'UNSUPPORTED' },
        evidence_span_id: evidence, evidence_span_ids: [evidence], source_unit_id: source,
        candidate_identity_state: 'NOT_MINTED', occurrence_identity_state: 'NOT_MINTED',
        source_audit_scope: 'NOT_AUDITED' }], semantic_coverage: { state: 'PARTIAL',
        basis: 'PROFILE_VALUE_EXCLUSIONS', candidate_exclusion_ids: [exclusionId],
        affected_source_unit_ids: [source], absence_of_other_exclusions: 'NOT_CLAIMED' },
      execution_coverage: null, trust: { semantic_coverage_state: 'PARTIAL',
        candidate_exclusion_ids: [exclusionId] }, evidence_span_ids: [evidence] } };
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    read: async () => structuredClone(value) }) });
  const response = await invoke(handler, request());
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.result.candidate_exclusions,
    value.result.candidate_exclusions);
  for (const mutate of [
    result => { delete result.semantic_coverage; },
    result => { result.semantic_coverage.candidate_exclusion_ids = []; },
    result => { result.candidate_exclusions[0].unexpected = true; }
  ]) {
    const changed = structuredClone(value); mutate(changed.result);
    const refused = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
      read: async () => changed }) });
    assert.equal((await invoke(refused, request())).statusCode, 503);
  }
});

  test('serving provider supplies stored pages and falls back only for an exact historical envelope',
  async () => {
    const runId = `analysis-run:${'c'.repeat(64)}`;
    const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
    const full = { status: 'ready', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
        read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
        transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
        release: null, facts: [], proposals: [], execution_coverage: null, trust: null,
        evidence_span_ids: [] } };
    const page = selectOrdinaryAnalysisDraftPage(full);
    let legacyReads = 0;
    const servingInputs = [];
    const serving = { async readDraftPage(input) {
      servingInputs.push(input);
      return { state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
        analysis_snapshot_id: snapshotId, result: page.result };
    }, async readEvidence(input) {
      servingInputs.push(input);
      return { state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
        analysis_snapshot_id: snapshotId,
        result: { schema: 'storylines-scoped-evidence/1.0.0',
          read_scope: { analysis_run_id: runId }, evidence_span_id: input.evidence_span_id,
          document_id: 'e'.repeat(64), source_unit_id: `source-unit:${'f'.repeat(64)}`,
          start_byte: 0, end_byte: 5, quotation: 'Exact', context_start_byte: 0,
          context_end_byte: 5, context_text: 'Exact' } };
    } };
    const handler = createOrdinaryAnalysisResultHandler({ env,
      servingRuntimeProvider: () => serving,
      runtimeProvider: () => ({ async read() { legacyReads++; return { state: 'NOT_FOUND' }; } }) });
    const result = await invoke(handler,
      request({ query: { job_id: jobId, draft_page: '1' } }));
    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body, page);
    assert.equal(legacyReads, 0);
    assert.deepEqual(servingInputs, [{ job_id: jobId }]);
    const evidence = await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId } }));
    assert.equal(evidence.statusCode, 200);
    assert.equal(evidence.body.result.context_text, 'Exact');
    assert.deepEqual(servingInputs.at(-1), { job_id: jobId, evidence_span_id: evidenceId });
    const cursor = `ordinary-analysis-draft-page-cursor:${'e'.repeat(64)}`;
    await invoke(handler, request({ query: { job_id: jobId, draft_page: '1', cursor } }));
    assert.deepEqual(servingInputs.at(-1), { job_id: jobId, cursor });
    assert.equal(legacyReads, 0);

    const unpaged = await invoke(handler, request());
    assert.equal(unpaged.statusCode, 404);
    assert.equal(legacyReads, 1);
    assert.equal(servingInputs.length, 3);

    serving.readDraftPage = async () => ({ state: 'HISTORICAL_NO_ATTACHMENT',
      ordinary_analysis_job_id: jobId });
    const historical = await invoke(handler,
      request({ query: { job_id: jobId, draft_page: '1' } }));
    assert.equal(historical.statusCode, 404);
    assert.equal(legacyReads, 2);
    serving.readDraftPage = async () => ({ state: 'HISTORICAL_NO_ATTACHMENT',
      ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}` });
    const rebound = await invoke(handler,
      request({ query: { job_id: jobId, draft_page: '1' } }));
    assert.equal(rebound.statusCode, 503);
    assert.equal(legacyReads, 2);
    for (const invalid of [null, { state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: runId, analysis_snapshot_id: snapshotId, result: page.result, extra: true },
    { state: 'OTHER', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: snapshotId, result: page.result }]) {
      serving.readDraftPage = async () => invalid;
      const rejected = await invoke(handler,
        request({ query: { job_id: jobId, draft_page: '1' } }));
      assert.equal(rejected.statusCode, 503);
      assert.equal(legacyReads, 2);
    }
  });

  test('draft source context uses serving pins and falls back only for declared layouts', async () => {
    const runId = `analysis-run:${'c'.repeat(64)}`;
    const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
    const occurrenceId = `occurrence:${'1'.repeat(64)}`;
    const recordId = `candidate:${'2'.repeat(64)}`;
    const servingCalls = [];
    const legacyCalls = [];
    const ready = input => ({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: runId, analysis_snapshot_id: snapshotId,
      result: { schema: 'storylines-scoped-evidence/1.0.0',
        read_scope: input.storyline_release_id
          ? { storyline_release_id: input.storyline_release_id } : { analysis_run_id: runId },
        evidence_span_id: evidenceId,
        document_id: 'e'.repeat(64), source_unit_id: `source-unit:${'f'.repeat(64)}`,
        start_byte: 8, end_byte: 20, quotation: 'Exact source.',
        context_start_byte: 0, context_end_byte: 28,
        context_text: 'Before. Exact source. After.' } });
    const serving = { async readSourceContext(input) {
      servingCalls.push(structuredClone(input)); return ready(input);
    }, async readEvidence() { return { state: 'UNSUPPORTED_SOURCE_CONTEXT_LAYOUT',
      ordinary_analysis_job_id: jobId, reason: 'COMBINED_SOURCE_PACKAGE' }; } };
    const handler = createOrdinaryAnalysisResultHandler({ env,
      servingRuntimeProvider: () => serving,
      runtimeProvider: () => ({ async readSourceContext(input) {
        legacyCalls.push(structuredClone(input)); return ready(input);
      } }) });
    const response = await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId, source_context: '1', analysis_snapshot_id: snapshotId,
      occurrence_id: occurrenceId, record_id: recordId } }));
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.result.context_text, 'Before. Exact source. After.');
    assert.deepEqual(servingCalls, [{ job_id: jobId, evidence_span_id: evidenceId,
      analysis_snapshot_id: snapshotId, occurrence_id: occurrenceId, record_id: recordId }]);
    assert.equal(legacyCalls.length, 0);

    serving.readSourceContext = async () => ({ state: 'HISTORICAL_NO_ATTACHMENT',
      ordinary_analysis_job_id: jobId });
    assert.equal((await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId, source_context: '1', analysis_snapshot_id: snapshotId,
      occurrence_id: occurrenceId, record_id: recordId } }))).statusCode, 200);
    serving.readSourceContext = async () => ({ state: 'UNSUPPORTED_SOURCE_CONTEXT_LAYOUT',
      ordinary_analysis_job_id: jobId, reason: 'COMBINED_SOURCE_PACKAGE' });
    assert.equal((await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId, source_context: '1', analysis_snapshot_id: snapshotId,
      occurrence_id: occurrenceId, record_id: recordId } }))).statusCode, 200);
    assert.equal(legacyCalls.length, 2);

    serving.readSourceContext = async () => { throw new Error('PINNED_BYTES_CORRUPT'); };
    assert.equal((await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId, source_context: '1', analysis_snapshot_id: snapshotId,
      occurrence_id: occurrenceId, record_id: recordId } }))).statusCode, 503);
    assert.equal(legacyCalls.length, 2);

    assert.equal((await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId } }))).statusCode, 503);
    assert.equal(legacyCalls.length, 2);

    const releaseId = `storyline-release:${'9'.repeat(64)}`;
    const reviewed = await invoke(handler, request({ query: { job_id: jobId,
      evidence_span_id: evidenceId, source_context: '1', analysis_snapshot_id: snapshotId,
      occurrence_id: occurrenceId, record_id: `revision:${'2'.repeat(64)}`,
      storyline_release_id: releaseId } }));
    assert.equal(reviewed.statusCode, 200);
    assert.equal(reviewed.body.result.read_scope.storyline_release_id, releaseId);
    assert.equal(legacyCalls.length, 3);
    for (const key of ['analysis_snapshot_id', 'occurrence_id', 'record_id']) {
      const query = { job_id: jobId, evidence_span_id: evidenceId, source_context: '1',
        analysis_snapshot_id: snapshotId, occurrence_id: occurrenceId, record_id: recordId };
      delete query[key];
      assert.equal((await invoke(handler, request({ query }))).statusCode, 400);
    }
  });

test('account route maps bounded chronology and detail reads without opening the legacy result', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const candidateId = `candidate:${'1'.repeat(64)}`;
  const occurrenceId = `occurrence:${'2'.repeat(64)}`;
  const revisionId = `revision:${'3'.repeat(64)}`;
  const value = { meeting_date: '2025-09-03', meeting_label: 'Board meeting' };
  const scope = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
    release: null, facts: [], proposals: [{ candidate_id: candidateId,
      concept_id: 'meeting.occurrence', value, review_state: 'PROPOSED',
      disposition: 'review_queue', evidence_span_ids: [evidenceId], revisions: [{
        candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId,
        proposed_value: value, evidence_span_id: evidenceId, review_state: 'PROPOSED',
        disposition: 'review_queue' }] }], execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: [], failed_source_unit_ids: [], source_gaps: [] },
    trust: null, evidence_span_ids: [evidenceId] };
  const account = projectOrdinaryChronologicalAccount(scope);
  const accountPage = selectOrdinaryChronologicalAccountPage(account);
  const detailPage = selectOrdinaryChronologicalOccurrencePage(account, occurrenceId);
  const calls = [];
  let legacyReads = 0;
  const serving = { async readChronologicalAccountPage(input) {
    calls.push(input);
    return { state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: snapshotId,
      result: input.occurrence_id ? detailPage : accountPage };
  } };
  const handler = createOrdinaryAnalysisResultHandler({ env,
    servingRuntimeProvider: () => serving,
    runtimeProvider: () => ({ async read() { legacyReads++; return { state: 'NOT_FOUND' }; } }) });
  const first = await invoke(handler, request({ query: { job_id: jobId, account_page: '1' } }));
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body.result, accountPage);
  assert.ok(Buffer.byteLength(JSON.stringify(first.body.result), 'utf8') <= 250000);
  const detail = await invoke(handler, request({ query: { job_id: jobId, account_page: '1',
    occurrence_id: occurrenceId } }));
  assert.equal(detail.statusCode, 200);
  assert.deepEqual(detail.body.result, detailPage);
  assert.deepEqual(calls, [{ job_id: jobId }, { job_id: jobId, occurrence_id: occurrenceId }]);
  assert.equal(legacyReads, 0);
  serving.readChronologicalAccountPage = async () => ({ state: 'READY',
    ordinary_analysis_job_id: jobId, analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    result: { ...accountPage, reviewer_id: 'private' } });
  assert.equal((await invoke(handler,
    request({ query: { job_id: jobId, account_page: '1' } }))).statusCode, 503);
});

test('source metadata route derives its audit binding and rejects mixed or changed identities', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const candidateId = `candidate:${'1'.repeat(64)}`;
  const revisionId = `revision:${'2'.repeat(64)}`;
  const occurrenceId = `occurrence:${'3'.repeat(64)}`;
  const quotation = 'The exact saved source.';
  const metadata = { schema: 'storylines-ordinary-source-metadata/1.0.0',
    analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: `candidate-source-audit:${'4'.repeat(64)}`,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId,
    primary_evidence_span_id: evidenceId, selected_value_scope: 'ORIGINAL_AUDITED',
    field_support: [{ json_pointer: '/subject', origin: 'CANDIDATE_QUOTATION',
      evidence_items: [{ evidence_span_id: `candidate-source-audit-evidence:${'5'.repeat(64)}`,
        document_id: '6'.repeat(64), source_unit_id: `source-unit:${'7'.repeat(64)}`,
        start_byte: 10, end_byte: 10 + Buffer.byteLength(quotation), quotation,
        quotation_sha256: crypto.createHash('sha256').update(quotation).digest('hex'),
        verification_state: 'EXACT_UNIQUE_MATCH' }] }] };
  const calls = [];
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    async readInspectionIssueSourceMetadata(input) { calls.push(input); return { state: 'READY',
      ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: snapshotId, result: metadata }; }
  }) });
  const query = { job_id: jobId, source_metadata: '1', analysis_snapshot_id: snapshotId,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId };
  const good = await invoke(handler, request({ query }));
  assert.equal(good.statusCode, 200);
  assert.equal(good.body.result.primary_evidence_span_id, evidenceId);
  assert.deepEqual(calls, [{ job_id: jobId, analysis_snapshot_id: snapshotId,
    candidate_id: candidateId, revision_id: revisionId, occurrence_id: occurrenceId }]);
  assert.equal((await invoke(handler, request({ query: { ...query, issue_detail: '1' } }))).statusCode,
    400);
  metadata.field_support[0].evidence_items[0].quotation_sha256 = '0'.repeat(64);
  assert.equal((await invoke(handler, request({ query }))).statusCode, 503);
  metadata.field_support[0].evidence_items[0].quotation_sha256 = crypto.createHash('sha256')
    .update(quotation).digest('hex');
  metadata.revision_id = `revision:${'9'.repeat(64)}`;
  assert.equal((await invoke(handler, request({ query }))).statusCode, 503);
});

test('default result route constructs the serving runtime for a paged draft', async () => {
  const originalLoad = Module._load;
  let servingCalls = 0;
  try {
    Module._load = function load(requestName, parent, isMain) {
      if (requestName === './ordinary-analysis-serving-read-runtime'
        && parent?.filename.endsWith('ordinary-analysis-result-route.js')) {
        return { createOrdinaryAnalysisServingReadRuntime() { return {
          async readDraftPage() { servingCalls++; return { state: 'NOT_FOUND' }; },
          async readEvidence() { assert.fail('wrong method'); }
        }; } };
      }
      return originalLoad(requestName, parent, isMain);
    };
    const handler = createOrdinaryAnalysisResultHandler({ env });
    const result = await invoke(handler,
      request({ query: { job_id: jobId, draft_page: '1' } }));
    assert.equal(result.statusCode, 404);
    assert.equal(servingCalls, 1);
  } finally { Module._load = originalLoad; }
});

test('opt-in draft pages are bounded and selected by one opaque cursor', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const proposals = Array.from({ length: 180 }, (_item, index) => ({
    candidate_id: `candidate:${index.toString(16).padStart(64, '0')}`,
    value: { description: 'x'.repeat(1800) }, review_state: 'PROPOSED', revisions: []
  }));
  const value = { state: 'READY', ordinary_analysis_job_id: jobId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, result: { schema: 'storylines-read-scope/1.0.0',
      read_scope: { analysis_run_id: runId }, scope_kind: 'ANALYSIS_RUN',
      transaction_id: 'transaction:test', analysis_snapshot_id: snapshotId, status: 'ready',
      release: null, facts: [], proposals, execution_coverage: null, trust: null,
      evidence_span_ids: [] } };
  let calls = 0;
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
    read: async () => { calls++; return structuredClone(value); } }) });
  const first = await invoke(handler, request({ query: { job_id: jobId, draft_page: '1' } }));
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.result.start_ordinal, 0);
  assert.ok(first.body.result.proposals.length < proposals.length);
  assert.ok(Buffer.byteLength(JSON.stringify(first.body)) <= 250000);
  const second = await invoke(handler, request({ query: { job_id: jobId, draft_page: '1',
    cursor: first.body.result.next_cursor } }));
  assert.equal(second.body.result.start_ordinal, first.body.result.proposals.length);
  assert.equal(calls, 2);
  const wrong = await invoke(handler, request({ query: { job_id: jobId, draft_page: '1',
    cursor: `ordinary-analysis-draft-page-cursor:${'f'.repeat(64)}` } }));
  assert.equal(wrong.statusCode, 503);
});

test('ordinary draft route accepts only the closed source-linked correction diagnostic', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const base = { schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
    analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [], proposals: [{
      candidate_id: `candidate:${'3'.repeat(64)}`, evidence_span_id: `evidence-span:${'6'.repeat(64)}`,
      source_unit_id: `source-unit:${'5'.repeat(64)}`,
      evidence_span_ids: [`evidence-span:${'6'.repeat(64)}`], revisions: [{
        candidate_id: `candidate:${'3'.repeat(64)}`,
        revision_id: `revision:${'4'.repeat(64)}` }] }],
    execution_coverage: null, trust: null,
    evidence_span_ids: [`evidence-span:${'6'.repeat(64)}`] };
  const partial = { schema: 'storylines-public-reference-followup/1.0.0',
    process_reference_followup_id: `process-reference-followup:${'1'.repeat(64)}`,
    status: 'partial', successor_revision_ids: [],
    unresolved_results: [{ candidate_id: `candidate:${'3'.repeat(64)}`,
      prior_revision_ids: [`revision:${'4'.repeat(64)}`], reason: 'NO_EXACT_SOURCE_SUPPORT',
      source_unit_id: `source-unit:${'5'.repeat(64)}`,
      evidence_span_id: `evidence-span:${'6'.repeat(64)}` }] };
  const invokeDraft = result => invoke(createOrdinaryAnalysisResultHandler({ env,
    runtimeProvider: () => ({ read: async () => ({ state: 'READY',
      ordinary_analysis_job_id: jobId, analysis_run_id: runId,
      analysis_snapshot_id: snapshotId, result }) }) }), request());
  const partialResult = await invokeDraft({ ...structuredClone(base),
    reference_followup: structuredClone(partial) });
  assert.equal(partialResult.statusCode, 200);
  assert.deepEqual(partialResult.body.result.reference_followup, partial);
  const readyBase = structuredClone(base);
  readyBase.proposals[0].revisions.push({ candidate_id: `candidate:${'3'.repeat(64)}`,
    revision_id: `revision:${'2'.repeat(64)}`, prior_revision_ids: [`revision:${'4'.repeat(64)}`],
    evidence_span_ids: [`evidence-span:${'6'.repeat(64)}`],
    reference_followup_provenance: { contract_version: 'storylines-process-reference-followup/1.1.0',
      reference_followup_profile: {
        contract_version: 'storylines-process-reference-followup/1.1.0',
        target_scope: 'EXPLICIT_SOURCE_BACKED_CORRECTIONS',
        output_contract_version: 'storylines-process-reference-followup-output/1.1.0',
      output_contract_digest: 'c5d085bb1deac7df3862b7dedd153c142981fe94965e6fd45241e6a28155ad96' },
      bound_parent_revision_ids: [`revision:${'4'.repeat(64)}`], editable_fields: ['related_reference'],
      reference_candidate_ids: [], required_evidence: [], field_evidence: { related_reference: {
        origin: 'CURRENT_EVIDENCE', evidence_span_ids: [`evidence-span:${'6'.repeat(64)}`] } },
      evidence: [{ evidence_span_id: `evidence-span:${'6'.repeat(64)}`,
        document_id: 'a'.repeat(64), source_unit_id: `source-unit:${'5'.repeat(64)}`,
        start_byte: 0, end_byte: 12, quotation: 'Exact source', quotation_sha256: 'b'.repeat(64),
        verification_state: 'EXACT_UNIQUE_MATCH' }] } });
  const ready = { ...structuredClone(partial), status: 'ready',
    successor_revision_ids: [`revision:${'2'.repeat(64)}`], unresolved_results: [] };
  assert.equal((await invokeDraft({ ...readyBase, reference_followup: ready })).statusCode,
    200);
  const mixedBase = structuredClone(readyBase);
  mixedBase.proposals.push({ candidate_id: `candidate:${'7'.repeat(64)}`,
    source_unit_id: `source-unit:${'7'.repeat(64)}`,
    evidence_span_ids: [`evidence-span:${'8'.repeat(64)}`], revisions: [{
      candidate_id: `candidate:${'7'.repeat(64)}`,
      revision_id: `revision:${'8'.repeat(64)}` }] });
  mixedBase.evidence_span_ids.push(`evidence-span:${'8'.repeat(64)}`);
  const mixed = { ...structuredClone(ready), status: 'partial', unresolved_results: [{
    candidate_id: `candidate:${'7'.repeat(64)}`, prior_revision_ids: [`revision:${'8'.repeat(64)}`],
    reason: 'NO_EXACT_SOURCE_SUPPORT', source_unit_id: `source-unit:${'7'.repeat(64)}`,
    evidence_span_id: `evidence-span:${'8'.repeat(64)}` }] };
  assert.equal((await invokeDraft({ ...mixedBase, reference_followup: mixed })).statusCode, 200);
  for (const mutate of [
    row => { row.unresolved_results[0].reason = 'FORGED_REASON'; },
    row => { row.model_runs = []; },
    row => { row.unresolved_results.push(structuredClone(row.unresolved_results[0])); },
    row => { row.unresolved_results = [null]; },
    row => { row.successor_revision_ids.push(`revision:${'9'.repeat(64)}`); },
    row => { row.unresolved_results[0].candidate_id = `candidate:${'7'.repeat(64)}`; },
    row => { row.unresolved_results[0].source_unit_id = `source-unit:${'7'.repeat(64)}`; },
    row => { row.unresolved_results[0].evidence_span_id = `evidence-span:${'8'.repeat(64)}`; },
    row => { row.unresolved_results[0].prior_revision_ids = [`revision:${'9'.repeat(64)}`]; }
  ]) {
    const changed = structuredClone(partial);
    mutate(changed);
    assert.equal((await invokeDraft({ ...structuredClone(base),
      reference_followup: changed })).statusCode, 503);
  }
  for (const mutate of [
    ({ followup }) => { followup.unresolved_results = [{ ...structuredClone(partial.unresolved_results[0]) }];
      followup.status = 'partial'; },
    ({ result }) => { result.proposals[0].revisions.at(-1).candidate_id = `candidate:${'7'.repeat(64)}`; },
    ({ result }) => { result.proposals[0].revisions.at(-1)
      .reference_followup_provenance.reference_candidate_ids = [`candidate:${'3'.repeat(64)}`]; },
    ({ result }) => { result.proposals[0].revisions.at(-1)
      .reference_followup_provenance.reference_candidate_ids = [`candidate:${'9'.repeat(64)}`]; },
    ({ result }) => { delete result.proposals[0].revisions.at(-1)
      .reference_followup_provenance.field_evidence; },
    ({ result }) => { result.proposals[0].revisions.at(-1)
      .reference_followup_provenance.batch_ids = ['private']; },
    ({ result }) => { result.proposals[0].revisions.at(-1).evidence_span_ids = []; },
    ({ result }) => { result.evidence_span_ids = []; }
  ]) {
    const result = structuredClone(readyBase);
    const followup = structuredClone(ready);
    mutate({ result, followup });
    assert.equal((await invokeDraft({ ...result, reference_followup: followup })).statusCode, 503);
  }
});

test('authenticated GET reopens one job-bound reviewed release and its exact evidence', async () => {
  const runId = `analysis-run:${'c'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const calls = [];
  let servingCalls = 0;
  let includeAnalysisExclusions = false;
  let authoredFact = null;
  let authoredTrustIds = null;
  let duplicateAuthored = false;
  const handler = createOrdinaryAnalysisResultHandler({ env,
    servingRuntimeProvider: () => { servingCalls++; throw new Error('MUST_NOT_USE_SERVING'); },
    runtimeProvider: () => ({
    async read(input) {
      calls.push(structuredClone(input));
      const readScope = { storyline_release_id: releaseId };
      const result = input.evidence_span_id
        ? { schema: 'storylines-scoped-evidence/1.0.0', read_scope: readScope,
          evidence_span_id: input.evidence_span_id, document_id: 'e'.repeat(64),
          source_unit_id: `source-unit:${'f'.repeat(64)}`, start_byte: 0, end_byte: 12,
          quotation: 'Exact source.', context_start_byte: 0, context_end_byte: 12,
          context_text: 'Exact source.' }
        : { schema: 'storylines-read-scope/1.0.0', read_scope: readScope,
          scope_kind: 'STORYLINE_RELEASE', transaction_id: 'transaction:test',
          analysis_snapshot_id: snapshotId, status: 'ready', release: {
            analysis_snapshot_id: snapshotId, parent_release_id: null,
            published_at: '2026-09-06T12:00:00.000Z', published_by: 'lawyer-ben',
            release_state: 'REVIEWED', reviewed_snapshot_id: reviewedSnapshotId,
            storyline_release_id: releaseId, transaction_id: 'transaction:test' },
          facts: [{ candidate_id: `candidate:${'1'.repeat(64)}`,
            concept_id: 'contact.event', evidence_span_id: evidenceId,
            evidence_span_ids: [evidenceId], occurrence_id: `occurrence:${'2'.repeat(64)}`,
            revision_id: `reviewed-revision:${'3'.repeat(64)}`, value: { actor: 'Party 1' } }],
          proposals: [], ...(includeAnalysisExclusions ? { candidate_exclusions: [],
            semantic_coverage: {} } : {}), execution_coverage: { status: 'COMPLETE' },
          trust: { confirmed_coverage: [], excluded_items: [] }, evidence_span_ids: [evidenceId] };
      if (authoredFact && !input.evidence_span_id) {
        result.schema = 'storylines-read-scope/2.0.0';
        result.lawyer_authored_facts = duplicateAuthored ? [authoredFact, authoredFact] : [authoredFact];
        result.trust.human_review_scope = { schema: 'storylines-selected-human-review-scope/2.0.0',
          included_lawyer_fact_ids: authoredTrustIds || [authoredFact.lawyer_fact_id] };
      }
      return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: snapshotId, result };
    } }) });
  const release = await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId } }));
  assert.equal(release.statusCode, 200);
  assert.equal(release.body.result.scope_kind, 'STORYLINE_RELEASE');
  assert.equal(release.body.result.release.storyline_release_id, releaseId);
  assert.equal(Object.hasOwn(release.body.result.release, 'published_by'), false);
  assert.equal(release.body.result.facts.length, 1);
  const account = await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId, account_page: '1' } }));
  assert.equal(account.statusCode, 200);
  assert.equal(account.body.result.scope_kind, 'STORYLINE_RELEASE');
  assert.deepEqual(account.body.result.read_scope, { storyline_release_id: releaseId });
  assert.equal(account.body.result.occurrences.length, 1);
  const evidence = await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId, evidence_span_id: evidenceId } }));
  assert.equal(evidence.statusCode, 200);
  assert.deepEqual(evidence.body.result.read_scope, { storyline_release_id: releaseId });
  assert.deepEqual(calls, [{ job_id: jobId, storyline_release_id: releaseId },
    { job_id: jobId, storyline_release_id: releaseId },
    { job_id: jobId, storyline_release_id: releaseId, evidence_span_id: evidenceId }]);
  assert.equal(servingCalls, 0);
  authoredFact = { lawyer_fact_id: `lawyer-authored-fact:${'1'.repeat(64)}`,
    effect: 'ADD_MISSING_FACT', prior_lawyer_fact_id: null, reclassified_source: null,
    concept_id: 'entity.alias', value: { entity_name: 'Company', alias: 'Target' },
    occurrence_id: `occurrence:${'2'.repeat(64)}`,
    authored_revision_id: `lawyer-authored-revision:${'3'.repeat(64)}`,
    prior_authored_revision_id: null, primary_evidence_span_id: evidenceId,
    evidence_span_ids: [evidenceId], reviewed_at: '2026-09-09T12:00:00.000Z',
    reason: 'Confirmed alias.', review_state: 'ACCEPTED' };
  const authored = await invoke(handler, request({ query: { job_id: jobId, storyline_release_id: releaseId } }));
  assert.equal(authored.statusCode, 200);
  assert.equal(authored.body.result.schema, 'storylines-read-scope/2.0.0');
  assert.deepEqual(authored.body.result.lawyer_authored_facts, [authoredFact]);
  for (const changed of [[], [authoredFact.lawyer_fact_id, `lawyer-authored-fact:${'9'.repeat(64)}`],
    [authoredFact.lawyer_fact_id, authoredFact.lawyer_fact_id]]) {
    authoredTrustIds = changed;
    assert.equal((await invoke(handler, request({ query: { job_id: jobId,
      storyline_release_id: releaseId } }))).statusCode, 503);
  }
  authoredTrustIds = null;
  duplicateAuthored = true;
  assert.equal((await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId } }))).statusCode, 503);
  duplicateAuthored = false;
  authoredFact.reviewer_id = 'must-not-leak';
  assert.equal((await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId } }))).statusCode, 503);
  authoredFact = null;
  includeAnalysisExclusions = true;
  assert.equal((await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId } }))).statusCode, 503);
});

test('evidence route refuses identities that the ordinary browser cannot read', async () => {
  for (const change of [
    { document_id: `document:${'e'.repeat(64)}` },
    { document_id: 'E'.repeat(64) },
    { source_unit_id: 'source-unit:x' },
    { source_unit_id: 'f'.repeat(64) }
  ]) {
    const result = { schema: 'storylines-scoped-evidence/1.0.0',
      read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` },
      evidence_span_id: evidenceId, document_id: 'e'.repeat(64),
      source_unit_id: `source-unit:${'f'.repeat(64)}`, start_byte: 0, end_byte: 1,
      quotation: 'x', context_start_byte: 0, context_end_byte: 1, context_text: 'x', ...change };
    const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
      read: async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: result.read_scope.analysis_run_id,
        analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`, result }) }) });
    const reply = await invoke(handler, request({ query: { job_id: jobId, evidence_span_id: evidenceId } }));
    assert.equal(reply.statusCode, 503, JSON.stringify(change));
    assert.deepEqual(reply.body, { error: 'analysis_result_unavailable' });
  }
});

test('missing job is 404 and unfinished or undelivered results are explicit 202 responses', async () => {
  for (const [result, status, body] of [
    [{ state: 'NOT_FOUND' }, 404, { error: 'job_not_found' }],
    [{ state: 'PENDING', ordinary_analysis_job_id: jobId, analysis_status: 'RUNNING',
      reason: 'ANALYSIS_NOT_READY' }, 202, { status: 'pending',
      ordinary_analysis_job_id: jobId, analysis_status: 'RUNNING', reason: 'ANALYSIS_NOT_READY' }],
    [{ state: 'PENDING', ordinary_analysis_job_id: jobId, analysis_status: 'RECOVERY_REQUIRED',
      reason: 'ANALYSIS_NOT_READY' }, 202, { status: 'pending',
      ordinary_analysis_job_id: jobId, analysis_status: 'RECOVERY_REQUIRED',
      reason: 'ANALYSIS_NOT_READY' }],
    [{ state: 'PENDING', ordinary_analysis_job_id: jobId, analysis_status: 'READY',
      reason: 'RESULT_NOT_DELIVERED' }, 202, { status: 'pending',
      ordinary_analysis_job_id: jobId, analysis_status: 'READY', reason: 'RESULT_NOT_DELIVERED' }]
  ]) {
    const responseValue = await invoke(createOrdinaryAnalysisResultHandler({ env,
      runtimeProvider: () => ({ read: async () => result }) }), request());
    assert.equal(responseValue.statusCode, status);
    assert.deepEqual(responseValue.body, body);
  }
});

test('production, authentication, method and exact query gates run before runtime access', async () => {
  let calls = 0;
  const runtimeProvider = () => { calls++; throw new Error('must not load'); };
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider,
    servingRuntimeProvider: runtimeProvider });
  assert.equal((await invoke(handler, request({ headers: {} }))).statusCode, 401);
  const method = await invoke(handler, request({ method: 'POST' }));
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.Allow, 'GET');
  for (const query of [{}, { job_id: 'bad' }, { job_id: [jobId] },
    { job_id: jobId, evidence_span_id: 'bad' }, { job_id: jobId, directory: '/tmp' },
    { job_id: jobId, storyline_release_id: 'bad' },
    { job_id: jobId, storyline_release_id: releaseId, release_view: 'current' },
    { job_id: jobId, profile: '2.1' }, { job_id: jobId, model: 'x' },
    { job_id: jobId, source_url: 'https://example.com' },
    { job_id: jobId, claim_token: 'x' }, { job_id: jobId, draft_page: '2' },
    { job_id: jobId, account_page: '2' },
    { job_id: jobId, account_page: '1', occurrence_id: 'bad' },
    { job_id: jobId, account_page: '1', account_cursor:
      `ordinary-chronological-occurrence-page-cursor:${'f'.repeat(64)}` },
    { job_id: jobId, account_page: '1', occurrence_id: `occurrence:${'f'.repeat(64)}`,
      account_cursor: `ordinary-chronological-account-page-cursor:${'f'.repeat(64)}` },
    { job_id: jobId, account_page: '1', draft_page: '1' },
    { job_id: jobId, cursor: `ordinary-analysis-draft-page-cursor:${'f'.repeat(64)}` },
    { job_id: jobId, draft_page: '1', storyline_release_id: releaseId }]) {
    assert.equal((await invoke(handler, request({ query }))).statusCode, 400, JSON.stringify(query));
  }
  for (const mode of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: undefined,
    NODE_ENV: 'production' }]) {
    const hidden = createOrdinaryAnalysisResultHandler({ env: { ...env, ...mode }, runtimeProvider,
      servingRuntimeProvider: runtimeProvider });
    assert.equal((await invoke(hidden, request({ headers: {} }))).statusCode, 404);
  }
  assert.equal(calls, 0);
});

test('corrupt or unavailable private results are redacted as 503', async () => {
  for (const read of [async () => { throw new Error('private-path-and-service-key'); },
    async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_run_id: `analysis-run:${'c'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
      result: { schema: 'storylines-read-scope/1.0.0',
        read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` },
        directory: '/private/result' } })]) {
    const handler = createOrdinaryAnalysisResultHandler({ env,
      runtimeProvider: () => ({ read }) });
    const result = await invoke(handler, request());
    assert.equal(result.statusCode, 503);
    assert.deepEqual(result.body, { error: 'analysis_result_unavailable' });
    assert.equal(JSON.stringify(result.body).includes('private'), false);
  }
  for (const result of [{ schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}`, extra: true },
    evidence_span_id: evidenceId, document_id: 'document:x', source_unit_id: 'source-unit:x',
    start_byte: 0, end_byte: 1, quotation: 'x', context_start_byte: 0,
    context_end_byte: 1, context_text: 'x' },
  { schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` },
    evidence_span_id: evidenceId, document_id: 'document:x', source_unit_id: 'source-unit:x',
    start_byte: 0, end_byte: '1', quotation: null, context_start_byte: 0,
    context_end_byte: 1, context_text: 'x' }]) {
    const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider: () => ({
      read: async () => ({ state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_run_id: `analysis-run:${'c'.repeat(64)}`,
        analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`, result }) }) });
    const responseValue = await invoke(handler, request({ query: {
      job_id: jobId, evidence_span_id: evidenceId } }));
    assert.equal(responseValue.statusCode, 503);
    assert.deepEqual(responseValue.body, { error: 'analysis_result_unavailable' });
  }
});

test('framework route is a thin GET-only server adapter', () => {
  const source = fs.readFileSync(path.join(__dirname,
    '../../pages/api/storylines/analysis-result.js'), 'utf8');
  assert.match(source, /createOrdinaryAnalysisResultHandler\(\)/);
  assert.doesNotMatch(source, /bodyParser|source_url|directory|profile|model|claim/);
});
