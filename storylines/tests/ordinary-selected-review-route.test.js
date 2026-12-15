'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinarySelectedReviewHandler } = require('../lib/server/ordinary-selected-review-route');
const { createOrdinarySelectedReviewRuntimeFixture }
  = require('./helpers/ordinary-selected-review-runtime-fixture');
const { createOrdinaryNegativeDisclosureJob, EXPECTED_AUDIT_PROFILE_IDENTITY }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { NEGATIVE_DISCLOSURE_CLAIM }
  = require('../lib/storylines/ordinary-negative-disclosure-inventory');

const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: 'test-reviewer', secret: 'test-only-selected-review-secret' }
]) };
const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const batchId = `ordinary-selected-review-batch:${'b'.repeat(64)}`;
const createRequest = { action: 'create_batch', job_id: jobId, mode: 'CALIBRATION',
  selected_candidate_ids: [`candidate:${'c'.repeat(64)}`],
  request_id: '11111111-1111-4111-8111-111111111111' };
const decisionRequest = { action: 'append_decision', job_id: jobId,
  selected_review_batch_id: batchId, candidate_id: createRequest.selected_candidate_ids[0],
  decision_request_id: '22222222-2222-4222-8222-222222222222',
  expected_displayed_revision_id: `revision:${'d'.repeat(64)}`,
  expected_displayed_value_id: `ordinary-draft-value:${'e'.repeat(64)}`,
  expected_overlay_head_id: null, decision: 'DEFER', reason: 'Needs context' };
const publicationRequest = { action: 'publish_reviewed_version', job_id: jobId,
  selected_review_batch_id: batchId,
  publication_confirmation_id: `selected-publication-confirmation:${'6'.repeat(64)}`,
  expected_store_version: 2, expected_overlay_head_id: null, expected_active_release_id: null };
const replayRequest = { action: 'replay_correction',
  source_job_id: `ordinary-analysis-job:${'9'.repeat(64)}`, target_job_id: jobId,
  source_selected_review_batch_id: `ordinary-selected-review-batch:${'8'.repeat(64)}`,
  target_selected_review_batch_id: batchId,
  source_review_overlay_id: `review-overlay:${'7'.repeat(64)}`,
  replay_request_id: '44444444-4444-4444-8444-444444444444',
  expected_source_overlay_head_id: `review-overlay:${'7'.repeat(64)}`,
  expected_target_overlay_head_id: null };
function negativeProposal() {
  return { ordinary_negative_disclosure_inventory_id:
    `ordinary-negative-disclosure-inventory:${'1'.repeat(64)}`,
  claim: structuredClone(NEGATIVE_DISCLOSURE_CLAIM),
  aggregate_state: 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION',
  fact_state: 'ABSENT', eligibility_state: 'PROPOSED', examiner_origin: 'MACHINE',
  candidate_source_audit_id: `candidate-source-audit:${'2'.repeat(64)}`,
  ordinary_governed_source_descriptor_id:
    `ordinary-governed-source-descriptor:${'3'.repeat(64)}`,
  source_scope: { schema: 'storylines-ordinary-background-examination-scope/1.0.0',
    background_examination_scope_id: `background-examination-scope:${'4'.repeat(64)}`,
    governance_basis: 'GOVERNED_DESCRIPTOR',
    source_bundle_id: `local-source-bundle:${'5'.repeat(64)}`,
    document_id: '6'.repeat(64), source_role: 'MERGER_PROXY_DEFINITIVE',
    scope_kind: 'EXACT_BACKGROUND_SECTION', section_id: `structural-range:${'7'.repeat(64)}`,
    start_byte: 100, end_byte: 200,
    examined_source_unit_ids: [`source-unit:${'8'.repeat(64)}`],
    whole_background_section_complete: true, whole_filing_complete: false, sec_cutoff: null } };
}
function internalGroup() {
  const value = { subject: 'The Board', action: 'Met to consider the proposal.' };
  const valueId = contentId('ordinary-draft-value', value);
  const evidenceIds = [`evidence-span:${'f'.repeat(64)}`];
  const batch = { schema: 'storylines-ordinary-selected-review-batch/1.0.0',
    selected_review_batch_id: batchId, mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    qualification_effect: 'NONE', request_id: createRequest.request_id,
    request_fingerprint: `ordinary-selected-review-request:${'1'.repeat(64)}`,
    ordinary_analysis_job_id: jobId,
    result_package_receipt_id: `ordinary-analysis-result-package-receipt:${'2'.repeat(64)}`,
    source_bundle_id: `local-source-bundle:${'3'.repeat(64)}`,
    analysis_run_id: `analysis-run:${'4'.repeat(64)}`,
    analysis_snapshot_id: `analysis-snapshot:${'5'.repeat(64)}`,
    candidate_source_audit_id: `candidate-source-audit:${'6'.repeat(64)}`,
    reviewer_id: 'test-reviewer', created_at: '2026-09-06T15:00:00.000Z',
    items: [{ candidate_id: createRequest.selected_candidate_ids[0],
      selected_revision_id: decisionRequest.expected_displayed_revision_id,
      selected_value_id: valueId, evidence_span_ids: evidenceIds }] };
  batch.request_fingerprint = contentId('ordinary-selected-review-request', Object.fromEntries(
    Object.entries(batch).filter(([key]) => !['selected_review_batch_id', 'request_fingerprint', 'created_at'].includes(key))));
  const { selected_review_batch_id: omittedBatchId, ...batchBody } = batch;
  void omittedBatchId;
  batch.selected_review_batch_id = contentId('ordinary-selected-review-batch', batchBody);
  return { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: batch.analysis_snapshot_id,
    result: { batch, store_version: 1, overlay_head_id: null, replay_issues: [], items: [{
      candidate_id: batch.items[0].candidate_id, concept_id: 'process.event',
      original_selected_revision_id: batch.items[0].selected_revision_id,
      original_selected_value_id: valueId,
      current_displayed_revision_id: batch.items[0].selected_revision_id,
      current_displayed_value_id: valueId, current_value: value,
      current_evidence_span_ids: evidenceIds, checked_references: [],
      current_review_state: 'PROPOSED', current_decision: null
    }] } };
}
function internalDecision() {
  const group = internalGroup();
  const item = group.result.items[0];
  const input = { ...decisionRequest, expected_displayed_value_id: item.current_displayed_value_id };
  const reviewedAt = '2026-09-06T15:01:00.000Z';
  const revision = { occurrence_id: `occurrence:${'7'.repeat(64)}`,
    prior_revision_id: item.current_displayed_revision_id, value: item.current_value,
    evidence_span_id: item.current_evidence_span_ids[0], evidence_span_ids: item.current_evidence_span_ids,
    review_state: 'DEFERRED', reviewer_id: 'test-reviewer', reviewed_at: reviewedAt, reason: input.reason };
  const body = { analysis_snapshot_id: group.analysis_snapshot_id, candidate_id: item.candidate_id,
    occurrence_id: revision.occurrence_id, prior_revision_id: revision.prior_revision_id,
    reviewed_revision_id: contentId('reviewed-revision', revision), evidence_span_id: revision.evidence_span_id,
    evidence_span_ids: revision.evidence_span_ids, admission_set_id: '8'.repeat(64),
    previous_overlay_head_id: null, decision: 'DEFER', reviewed_value: item.current_value,
    reviewer_id: 'test-reviewer', reviewed_at: reviewedAt, reason: input.reason,
    replay_key: { evidence_span_id: revision.evidence_span_id,
      admission_set_id: '8'.repeat(64), occurrence_context: {
        concept_id: 'process.event', relevant_actors: {}, event_anchor: null,
        document_context: { document_id: 'a'.repeat(64), source_unit_id: `source-unit:${'b'.repeat(64)}` }
      } } };
  const overlay = { review_overlay_id: contentId('review-overlay', body), ...body, review_state: 'DEFERRED' };
  return { input, response: { ...group, result: { decision_request_id: input.decision_request_id,
    selected_review_batch_id: batchId, candidate_id: item.candidate_id, overlay } } };
}
function internalReplacementDecision() {
  const terminal = internalDecision();
  const prior = terminal.response.result.overlay;
  const input = {
    ...terminal.input,
    decision_request_id: '33333333-3333-4333-8333-333333333333',
    expected_displayed_revision_id: prior.reviewed_revision_id,
    expected_displayed_value_id: contentId('ordinary-draft-value', prior.reviewed_value),
    expected_overlay_head_id: prior.review_overlay_id,
    revision_intent: 'REPLACE_TERMINAL',
    decision: 'EDIT',
    edited_value: { ...prior.reviewed_value, action: 'Corrected after later review.' },
    reason: 'Confirmed after later review.'
  };
  const reviewedAt = '2026-09-06T15:02:00.000Z';
  const reconsiderationBody = {
    analysis_snapshot_id: terminal.response.analysis_snapshot_id,
    candidate_id: input.candidate_id,
    occurrence_id: prior.occurrence_id,
    prior_revision_id: prior.reviewed_revision_id,
    reviewed_revision_id: prior.reviewed_revision_id,
    evidence_span_id: prior.evidence_span_id,
    admission_set_id: prior.admission_set_id,
    previous_overlay_head_id: prior.review_overlay_id,
    decision: 'RECONSIDER',
    review_state: 'PROPOSED',
    reviewed_value: structuredClone(prior.reviewed_value),
    reviewer_id: prior.reviewer_id,
    reviewed_at: reviewedAt,
    reason: 'Replaced by a later explicit selected-review decision.',
    reconsidered_review_overlay_id: prior.review_overlay_id,
    replay_key: structuredClone(prior.replay_key)
  };
  const reconsiderationOverlay = {
    review_overlay_id: contentId('review-overlay', reconsiderationBody), ...reconsiderationBody
  };
  const revision = {
    occurrence_id: prior.occurrence_id,
    prior_revision_id: prior.reviewed_revision_id,
    value: structuredClone(input.edited_value),
    evidence_span_id: prior.evidence_span_id,
    evidence_span_ids: structuredClone(prior.evidence_span_ids),
    review_state: 'ACCEPTED',
    reviewer_id: prior.reviewer_id,
    reviewed_at: reviewedAt,
    reason: input.reason
  };
  const finalBody = {
    analysis_snapshot_id: terminal.response.analysis_snapshot_id,
    candidate_id: input.candidate_id,
    occurrence_id: prior.occurrence_id,
    prior_revision_id: prior.reviewed_revision_id,
    reviewed_revision_id: contentId('reviewed-revision', revision),
    evidence_span_id: prior.evidence_span_id,
    evidence_span_ids: structuredClone(prior.evidence_span_ids),
    admission_set_id: prior.admission_set_id,
    previous_overlay_head_id: reconsiderationOverlay.review_overlay_id,
    decision: input.decision,
    reviewed_value: structuredClone(input.edited_value),
    reviewer_id: prior.reviewer_id,
    reviewed_at: reviewedAt,
    reason: input.reason,
    replay_key: structuredClone(prior.replay_key)
  };
  const overlay = {
    review_overlay_id: contentId('review-overlay', finalBody), ...finalBody, review_state: 'ACCEPTED'
  };
  return { input, response: { ...terminal.response, result: {
    decision_request_id: input.decision_request_id,
    selected_review_batch_id: input.selected_review_batch_id,
    candidate_id: input.candidate_id,
    reconsideration_overlay: reconsiderationOverlay,
    overlay
  } } };
}
function resignReplacementPair(result) {
  const reconsideration = result.reconsideration_overlay;
  delete reconsideration.review_overlay_id;
  reconsideration.review_overlay_id = contentId('review-overlay', reconsideration);
  const final = result.overlay;
  final.previous_overlay_head_id = reconsideration.review_overlay_id;
  const { review_overlay_id: omittedId, review_state: omittedState, ...body } = final;
  void omittedId;
  void omittedState;
  final.review_overlay_id = contentId('review-overlay', body);
}
function request(changes = {}) {
  return { method: 'GET', query: {}, headers: {
    authorization: `Basic ${Buffer.from('test-user:test-only-selected-review-secret').toString('base64')}`,
    origin: 'https://preview.example', host: 'preview.example',
    'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json'
  }, ...changes };
}
async function invoke(handler, req) {
  const res = { headers: {}, statusCode: null, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
  await handler(req, res);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(res.headers.Pragma, 'no-cache');
  assert.equal(res.headers.Vary, 'Authorization');
  return res;
}

test('selected review is hidden outside preview and local development before any runtime access', async () => {
  for (const selectedEnv of [{ ...env, VERCEL_ENV: 'production' },
    { ...env, VERCEL_ENV: undefined, NODE_ENV: 'test' }]) {
    let calls = 0;
    const handler = createOrdinarySelectedReviewHandler({ env: selectedEnv,
      runtimeProvider() { calls++; throw new Error('must not run'); } });
    const response = await invoke(handler, request());
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.body, { error: 'not_found' });
    assert.equal(calls, 0);
  }
});

test('selected review requires authentication and refuses unsupported methods before runtime access', async () => {
  let calls = 0;
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider() { calls++; throw new Error('must not run'); } });
  const unauthorised = await invoke(handler, request({ headers: {} }));
  assert.equal(unauthorised.statusCode, 401);
  assert.deepEqual(unauthorised.body, { error: 'authentication_required' });
  assert.match(unauthorised.headers['WWW-Authenticate'], /^Basic /);
  const method = await invoke(handler, request({ method: 'DELETE' }));
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.Allow, 'GET, POST');
  assert.equal(calls, 0);
});

test('protected negative disclosure routes expose bounded status, result, source and publication data', async () => {
  const snapshotId = `analysis-snapshot:${'5'.repeat(64)}`;
  const initial = createOrdinaryNegativeDisclosureJob({ request: {
    ordinary_analysis_job_id: jobId, analysis_snapshot_id: snapshotId,
    source_bundle_id: `local-source-bundle:${'3'.repeat(64)}`,
    background_examination_scope_id: `background-examination-scope:${'4'.repeat(64)}`,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id:
      `ordinary-analysis-result-package-receipt:${'2'.repeat(64)}`,
    host_id: 'preview-host', provider_settings_digest: '6'.repeat(64)
  }, clock: () => '2026-09-09T15:00:00.000Z' });
  const proposal = negativeProposal();
  const summaryBody = { schema: 'storylines-negative-disclosure-publication-summary/1.0.0',
    analysis_snapshot_id: snapshotId, review_scope: 'NEGATIVE_DISCLOSURE_ONLY',
    negative_disclosure: proposal, expected_store_version: 0,
    expected_overlay_head_id: null, expected_active_release_id: null,
    prior_version: null, blockers: [], status: 'READY' };
  const summary = { ...summaryBody, publication_confirmation_id:
    contentId('selected-publication-confirmation', summaryBody) };
  const calls = [];
  const envelope = result => ({ state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: snapshotId, result });
  const runtime = {
    async getNegativeDisclosureStatus(input, reviewer) {
      calls.push({ method: 'status', input, reviewer });
      return envelope({ schema: 'storylines-ordinary-negative-disclosure-status/1.0.0',
        negative_disclosure_job_id: initial.negative_disclosure_job_id,
        status: 'READY', version: 2, created_at: '2026-09-09T15:00:00.000Z',
        updated_at: '2026-09-09T15:00:02.000Z' });
    },
    async prepareNegativeDisclosure(input, reviewer) {
      calls.push({ method: 'prepare', input, reviewer });
      return envelope({ schema: 'storylines-ordinary-negative-disclosure-status/1.0.0',
        negative_disclosure_job_id: initial.negative_disclosure_job_id,
        status: initial.status, version: initial.version,
        created_at: initial.created_at, updated_at: initial.updated_at });
    },
    async retryNegativeDisclosure(input, reviewer) {
      calls.push({ method: 'retry', input, reviewer });
      return envelope({ schema: 'storylines-ordinary-negative-disclosure-status/1.0.0',
        negative_disclosure_job_id: `ordinary-negative-disclosure-job:${'d'.repeat(64)}`,
        status: 'QUEUED', version: 0,
        created_at: initial.created_at, updated_at: initial.updated_at });
    },
    async readNegativeDisclosureResult(input, reviewer) {
      calls.push({ method: 'result', input, reviewer });
      return envelope({ status: 'HUMAN_CONFIRMATION_REQUIRED',
        negative_disclosure_job_id: initial.negative_disclosure_job_id,
        negative_disclosure: proposal, examined_passage_count: 1,
        source_label: 'MERGER_PROXY_DEFINITIVE' });
    },
    async readNegativeDisclosureSource(input, reviewer) {
      calls.push({ method: 'source', input, reviewer });
      return envelope({ schema: 'storylines-ordinary-negative-disclosure-source-page/1.0.0',
        negative_disclosure_job_id: initial.negative_disclosure_job_id,
        source_units: [{ source_unit_id: proposal.source_scope.examined_source_unit_ids[0],
          text: 'Exact Background paragraph.' }], next_cursor: null });
    },
    async getNegativeDisclosurePublicationSummary(input, reviewer) {
      calls.push({ method: 'summary', input, reviewer }); return envelope(summary);
    },
    async publishNegativeDisclosureReviewedVersion(input, reviewer) {
      calls.push({ method: 'publish', input, reviewer });
      return envelope({ publication_confirmation_id: summary.publication_confirmation_id,
        trust_envelope_id: `trust-envelope:${'a'.repeat(64)}`,
        reviewed_snapshot_id: `reviewed-snapshot:${'b'.repeat(64)}`,
        storyline_release_id: `storyline-release:${'c'.repeat(64)}`,
        parent_release_id: null, active_release_id: `storyline-release:${'c'.repeat(64)}`,
        former_release_id: null, published_at: '2026-09-09T15:01:00.000Z' });
    }
  };
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => runtime });
  const negativeId = initial.negative_disclosure_job_id;
  const requests = [
    request({ query: { view: 'negative_disclosure_status', job_id: jobId } }),
    request({ method: 'POST', body: { action: 'prepare_negative_disclosure', job_id: jobId } }),
    request({ method: 'POST', body: { action: 'retry_negative_disclosure', job_id: jobId,
      retry_of_negative_disclosure_job_id: negativeId } }),
    request({ query: { view: 'negative_disclosure_result', job_id: jobId,
      negative_disclosure_job_id: negativeId } }),
    request({ query: { view: 'negative_disclosure_source', job_id: jobId,
      negative_disclosure_job_id: negativeId, after: '', limit: '8' } }),
    request({ query: { view: 'negative_disclosure_publication_summary', job_id: jobId,
      negative_disclosure_job_id: negativeId } }),
    request({ method: 'POST', body: { action: 'publish_reviewed_version', job_id: jobId,
      negative_disclosure_job_id: negativeId,
      publication_confirmation_id: summary.publication_confirmation_id,
      expected_store_version: 0, expected_overlay_head_id: null,
      expected_active_release_id: null } })
  ];
  const responses = [];
  for (const req of requests) responses.push(await invoke(handler, req));
  assert.deepEqual(responses.map(response => response.statusCode), [200, 200, 200, 200, 200, 200, 200]);
  assert.equal(responses[0].body.result.status, 'READY');
  assert.equal(responses[1].body.result.status, 'QUEUED');
  assert.equal(responses[2].body.result.negative_disclosure_job_id,
    `ordinary-negative-disclosure-job:${'d'.repeat(64)}`);
  assert.equal(responses[3].body.result.negative_disclosure.claim.statement,
    NEGATIVE_DISCLOSURE_CLAIM.statement);
  assert.deepEqual(responses[4].body.result.source_units,
    [{ source_unit_id: proposal.source_scope.examined_source_unit_ids[0],
      text: 'Exact Background paragraph.' }]);
  assert.equal(responses[5].body.result.absence_confirmation, 'THIS_ACTION');
  assert.equal(responses[5].body.result.included_accepted_facts.length, 0);
  assert.equal(responses[6].body.result.storyline_release_id, `storyline-release:${'c'.repeat(64)}`);
  assert.equal(JSON.stringify(responses).includes('ordinary_result_receipt_id'), false);
  assert.deepEqual(calls.map(call => call.method),
    ['status', 'prepare', 'retry', 'result', 'source', 'summary', 'publish']);
  assert.deepEqual(calls.map(call => call.reviewer), Array(7).fill({ reviewer_id: 'test-reviewer' }));
  const callsBeforeInvalid = calls.length;
  for (const invalid of [
    request({ query: { view: 'negative_disclosure_source', job_id: jobId,
      negative_disclosure_job_id: negativeId, after: '', limit: '9' } }),
    request({ query: { view: 'negative_disclosure_result', job_id: jobId,
      negative_disclosure_job_id: negativeId, receipt_id: 'browser-value' } }),
    request({ method: 'POST', body: { action: 'retry_negative_disclosure', job_id: jobId,
      retry_of_negative_disclosure_job_id: negativeId, status: 'FAILED' } }),
    request({ method: 'POST', body: { action: 'publish_reviewed_version', job_id: jobId,
      negative_disclosure_job_id: negativeId,
      publication_confirmation_id: summary.publication_confirmation_id,
      expected_store_version: 0, expected_overlay_head_id: null,
      expected_active_release_id: null, negative_disclosure: proposal } })
  ]) assert.equal((await invoke(handler, invalid)).statusCode, 400);
  assert.equal(calls.length, callsBeforeInvalid);
  const resultQuery = { view: 'negative_disclosure_result', job_id: jobId,
    negative_disclosure_job_id: negativeId };
  for (const invalidResult of [
    { status: 'QUEUED', negative_disclosure_job_id: negativeId,
      negative_disclosure: null, examined_passage_count: 1,
      source_label: 'MERGER_PROXY_DEFINITIVE' },
    { status: 'DISCLOSED', negative_disclosure_job_id: negativeId,
      negative_disclosure: null, examined_passage_count: null, source_label: null },
    { status: 'AMBIGUOUS', negative_disclosure_job_id: negativeId,
      negative_disclosure: null, examined_passage_count: 1, source_label: 'lowercase' },
    { status: 'HUMAN_CONFIRMATION_REQUIRED', negative_disclosure_job_id: negativeId,
      negative_disclosure: null, examined_passage_count: 1,
      source_label: 'MERGER_PROXY_DEFINITIVE' },
    { status: 'FAILED', negative_disclosure_job_id: negativeId,
      negative_disclosure: proposal, examined_passage_count: 1,
      source_label: 'MERGER_PROXY_DEFINITIVE' }
  ]) {
    const rejecting = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async readNegativeDisclosureResult() {
        return envelope(invalidResult);
      } }) });
    assert.equal((await invoke(rejecting, request({ query: resultQuery }))).statusCode, 503);
  }
});

test('closed read and write requests pass verified identity separately and preserve pending state', async () => {
  const pending = { state: 'PENDING', ordinary_analysis_job_id: jobId,
    analysis_status: 'READY', reason: 'RESULT_NOT_DELIVERED' };
  const calls = [];
  const runtime = Object.fromEntries(['readBatch', 'getPublicationSummary', 'createBatch', 'appendDecision',
    'publishReviewedVersion'].map(method => [method,
    async (input, reviewer) => { calls.push({ method, input, reviewer }); return pending; }]));
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => runtime });
  for (const req of [request({ query: { job_id: jobId, selected_review_batch_id: batchId } }),
    request({ query: { job_id: jobId, selected_review_batch_id: batchId, view: 'publication_summary' } }),
    request({ method: 'POST', body: createRequest }), request({ method: 'POST', body: decisionRequest }),
    request({ method: 'POST', body: publicationRequest })]) {
    const response = await invoke(handler, req);
    assert.equal(response.statusCode, 202);
    assert.deepEqual(response.body, pending);
  }
  assert.deepEqual(calls.map(row => row.method), ['readBatch', 'getPublicationSummary',
    'createBatch', 'appendDecision', 'publishReviewedVersion']);
  assert.deepEqual(calls.map(row => row.reviewer), Array(5).fill({ reviewer_id: 'test-reviewer' }));
  for (const call of calls) {
    assert.equal(Object.hasOwn(call.input, 'action'), false);
    assert.equal(Object.hasOwn(call.input, 'reviewer_id'), false);
  }
});

test('browser-owned identity, qualification, unknown actions and malformed requests never reach the runtime', async () => {
  let calls = 0;
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider() { calls++; throw new Error('must not run'); } });
  const requests = [
    request(), request({ query: { job_id: [jobId], selected_review_batch_id: batchId } }),
    request({ query: { job_id: jobId, selected_review_batch_id: batchId, view: 'other' } }),
    request({ query: { job_id: jobId, selected_review_batch_id: batchId,
      view: 'publication_summary', analysis_snapshot_id: 'browser-supplied' } }),
    ...['reviewer_id', 'assessment_partition', 'analysis_snapshot_id', 'qualification_effect'].map(key =>
      request({ method: 'POST', body: { ...createRequest, [key]: 'browser-supplied' } })),
    request({ method: 'POST', body: { ...createRequest, action: 'publish' } }),
    request({ method: 'POST', body: { ...createRequest, selected_candidate_ids: [] } }),
    request({ method: 'POST', body: { ...createRequest,
      selected_candidate_ids: [createRequest.selected_candidate_ids[0], createRequest.selected_candidate_ids[0]] } }),
    request({ method: 'POST', body: { ...decisionRequest, decision: 'RECONSIDER' } }),
    request({ method: 'POST', body: { ...decisionRequest, reason: '' } }),
    request({ method: 'POST', body: { ...decisionRequest, edited_value: {} } }),
    request({ method: 'POST', body: { ...publicationRequest, reviewer_id: 'browser-supplied' } }),
    request({ method: 'POST', body: { ...publicationRequest,
      analysis_snapshot_id: `analysis-snapshot:${'1'.repeat(64)}` } }),
    request({ method: 'POST', body: { ...publicationRequest, expected_store_version: -1 } })
  ];
  for (const req of requests) {
    const response = await invoke(handler, req);
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.body, { error: 'invalid_request' });
  }
  const crossOrigin = request({ method: 'POST', body: createRequest });
  crossOrigin.headers.origin = 'https://other.example';
  assert.equal((await invoke(handler, crossOrigin)).statusCode, 403);
  const contentType = request({ method: 'POST', body: createRequest });
  contentType.headers['content-type'] = 'text/plain';
  assert.equal((await invoke(handler, contentType)).statusCode, 415);
  assert.equal(calls, 0);
});

test('development role batches retain private binding and reject malformed selection', async () => {
  for (const malformed of [false, true]) {
    const group = internalGroup(), batch = group.result.batch;
    batch.schema = 'storylines-ordinary-selected-review-batch/1.1.0';
    batch.role_source_selection = { version: 'ordinary-role-source-selection/1',
      selection_id: `role-source-retrieval:${'a'.repeat(64)}`, persistent_source_evidence: null };
    if (malformed) delete batch.role_source_selection.persistent_source_evidence;
    batch.request_fingerprint = contentId('ordinary-selected-review-request', Object.fromEntries(
      Object.entries(batch).filter(([key]) => !['selected_review_batch_id', 'request_fingerprint', 'created_at'].includes(key))));
    batch.selected_review_batch_id = contentId('ordinary-selected-review-batch', Object.fromEntries(
      Object.entries(batch).filter(([key]) => key !== 'selected_review_batch_id')));
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async createBatch() { return group; } }) });
    const response = await invoke(handler, request({ method: 'POST', body: createRequest }));
    assert.equal(response.statusCode, malformed ? 503 : 200);
    assert.equal(JSON.stringify(response.body).includes('role_source_selection'), false);
  }
});

test('selected group responses expose only the exact chosen items without private batch records', async () => {
  const group = internalGroup();
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async readBatch() { return group; }, async createBatch() { return group; } }) });
  for (const req of [request({ query: { job_id: jobId, selected_review_batch_id: group.result.batch.selected_review_batch_id } }),
    request({ method: 'POST', body: createRequest })]) {
    const response = await invoke(handler, req);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_snapshot_id: group.analysis_snapshot_id, result: {
        selected_review_batch_id: group.result.batch.selected_review_batch_id,
        mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
        qualification_effect: 'NONE', store_version: 1, overlay_head_id: null,
        replay_issues: [],
        items: group.result.items
      } });
    for (const key of ['reviewer_id', 'request_fingerprint', 'result_package_receipt_id', 'source_bundle_id']) {
      assert.equal(JSON.stringify(response.body).includes(key), false);
    }
    response.body.result.items[0].current_value.subject = 'changed browser copy';
    assert.equal(group.result.items[0].current_value.subject, 'The Board');
  }
});

test('a non-exact correction replay exposes one closed review issue without private binding data', async () => {
  const issueBody = {
    source_review_overlay_id: replayRequest.source_review_overlay_id,
    source_candidate_id: `candidate:${'6'.repeat(64)}`,
    source_occurrence_id: `occurrence:${'5'.repeat(64)}`,
    source_evidence_span_id: `evidence-span:${'4'.repeat(64)}`,
    target_analysis_snapshot_id: `analysis-snapshot:${'3'.repeat(64)}`,
    match_count: 0, admission_lineage_match: true, reason: 'NO_EXACT_MATCH',
    disposition: 'review_queue', replay_request_id: replayRequest.replay_request_id,
    request_fingerprint: `ordinary-selected-correction-replay-request:${'2'.repeat(64)}`,
    source_selected_review_batch_id: replayRequest.source_selected_review_batch_id,
    target_selected_review_batch_id: replayRequest.target_selected_review_batch_id
  };
  const issue = { replay_issue_id: contentId('correction-replay-issue', issueBody), ...issueBody };
  const saved = { state: 'READY', ordinary_analysis_job_id: replayRequest.target_job_id,
    analysis_snapshot_id: issue.target_analysis_snapshot_id,
    result: { ...issue, source_job_id: replayRequest.source_job_id } };
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async replayCorrection() { return saved; } }) });
  const response = await invoke(handler, request({ method: 'POST', body: replayRequest }));
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.result.disposition, 'review_queue');
  assert.equal(response.body.result.reason, 'NO_EXACT_MATCH');
  assert.equal(JSON.stringify(response.body).includes('request_fingerprint'), false);
  assert.equal(JSON.stringify(response.body).includes('reviewer_id'), false);
});

test('mismatched group responses, private nested values and claimed automatic qualification fail closed', async () => {
  for (const change of [
    group => { group.ordinary_analysis_job_id = `ordinary-analysis-job:${'f'.repeat(64)}`; },
    group => { group.result.batch.reviewer_id = 'different-reviewer'; },
    group => { group.result.batch.qualification_effect = 'QUALIFIED'; },
    group => { group.result.items[0].current_review_state = 'AUTO_CHECKED'; },
    group => { group.result.items[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    group => { group.result.items[0].current_value.subject = 'Not the same value'; },
    group => { group.result.items[0].current_value.reviewer_id = 'private'; },
    group => { group.result.items[0].current_value.detail = { secret: 'private' }; },
    group => { group.result.items.push(structuredClone(group.result.items[0])); },
    group => { group.result.private_path = '/private/internal'; }
  ]) {
    const group = internalGroup();
    change(group);
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async readBatch() { return group; } }) });
    const response = await invoke(handler, request({ query: { job_id: jobId,
      selected_review_batch_id: group.result.batch.selected_review_batch_id } }));
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
  }
});

test('decision acknowledgement is bound to the exact request and omits private attribution records', async () => {
  const { input, response: saved } = internalDecision();
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async appendDecision() { return saved; } }) });
  const response = await invoke(handler, request({ method: 'POST', body: input }));
  assert.equal(response.statusCode, 200);
  const overlay = saved.result.overlay;
  assert.deepEqual(response.body, { ...saved, result: { decision_request_id: input.decision_request_id,
    selected_review_batch_id: batchId, candidate_id: input.candidate_id, overlay: {
      review_overlay_id: overlay.review_overlay_id, reviewed_revision_id: overlay.reviewed_revision_id,
      review_state: 'DEFERRED', decision: 'DEFER', reviewed_value: overlay.reviewed_value,
      evidence_span_ids: overlay.evidence_span_ids, reviewed_at: overlay.reviewed_at, reason: input.reason
    } } });
  for (const key of ['reviewer_id', 'replay_key', 'admission_set_id', 'selected_review_decision_operations']) {
    assert.equal(JSON.stringify(response.body).includes(key), false);
  }
});

test('replacement acknowledgement exposes the safe consecutive reconsideration and final decision', async () => {
  const { input, response: saved } = internalReplacementDecision();
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async appendDecision() { return saved; } }) });
  const response = await invoke(handler, request({ method: 'POST', body: input }));
  assert.equal(response.statusCode, 200);
  assert.deepEqual(Object.keys(response.body.result).sort(), [
    'candidate_id', 'decision_request_id', 'overlay', 'reconsideration_overlay',
    'selected_review_batch_id'
  ]);
  assert.deepEqual(Object.keys(response.body.result.reconsideration_overlay).sort(), [
    'decision', 'reason', 'reconsidered_review_overlay_id', 'review_overlay_id',
    'review_state', 'reviewed_at', 'reviewed_revision_id'
  ]);
  assert.equal(response.body.result.reconsideration_overlay.reconsidered_review_overlay_id,
    saved.result.reconsideration_overlay.reconsidered_review_overlay_id);
  assert.equal(response.body.result.overlay.review_overlay_id, saved.result.overlay.review_overlay_id);
  assert.notDeepEqual(saved.result.reconsideration_overlay.reviewed_value,
    saved.result.overlay.reviewed_value);
  assert.deepEqual(saved.result.overlay.reviewed_value, input.edited_value);
  for (const key of ['reviewer_id', 'replay_key', 'admission_set_id',
    'previous_overlay_head_id', 'selected_review_decision_operations']) {
    assert.equal(JSON.stringify(response.body).includes(key), false);
  }
});

test('replacement acknowledgement refuses malformed history pairs and private values', async t => {
  const changes = [
    ['missing reconsideration', result => { delete result.reconsideration_overlay; }],
    ['wrong reconsideration candidate', result => {
      result.reconsideration_overlay.candidate_id = `candidate:${'f'.repeat(64)}`;
    }],
    ['nonconsecutive final', result => {
      result.overlay.previous_overlay_head_id = result.reconsideration_overlay.reconsidered_review_overlay_id;
    }],
    ['different timestamps', result => {
      result.reconsideration_overlay.reviewed_at = '2026-09-06T15:03:00.000Z';
      resignReplacementPair(result);
    }],
    ['changed mechanical reason', result => {
      result.reconsideration_overlay.reason = 'Changed history.';
      resignReplacementPair(result);
    }],
    ['wrong terminal target', result => {
      result.reconsideration_overlay.reconsidered_review_overlay_id
        = result.reconsideration_overlay.review_overlay_id;
    }],
    ['different replay binding', result => {
      result.reconsideration_overlay.replay_key.evidence_span_id = `evidence-span:${'9'.repeat(64)}`;
    }],
    ['private final value', result => {
      result.overlay.reviewed_value.secret = 'private';
      result.reconsideration_overlay.reviewed_value.secret = 'private';
    }],
    ['unexpected private field', result => { result.reconsideration_overlay.private_path = '/private'; }]
  ];
  for (const [name, change] of changes) {
    await t.test(name, async () => {
      const { input, response: saved } = internalReplacementDecision();
      change(saved.result);
      const handler = createOrdinarySelectedReviewHandler({ env,
        runtimeProvider: () => ({ async appendDecision() { return saved; } }) });
      const response = await invoke(handler, request({ method: 'POST', body: input }));
      assert.equal(response.statusCode, 503);
      assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
    });
  }
});

test('exact replacement retries return the same safe public response', async () => {
  const { input, response: saved } = internalReplacementDecision();
  let calls = 0;
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async appendDecision() { calls++; return saved; } }) });
  const first = await invoke(handler, request({ method: 'POST', body: input }));
  const second = await invoke(handler, request({ method: 'POST', body: structuredClone(input) }));
  assert.equal(first.statusCode, 200);
  assert.deepEqual(second.body, first.body);
  assert.equal(calls, 2);
});

test('wrong decision acknowledgements and altered accepted-state labels are never reported as saved', async () => {
  for (const change of [
    result => { result.decision_request_id = createRequest.request_id; },
    result => { result.candidate_id = `candidate:${'f'.repeat(64)}`; },
    result => { result.overlay.review_state = 'ACCEPTED'; },
    result => { result.overlay.reason = 'Different decision'; },
    result => { result.overlay.reviewed_value.subject = 'Not the displayed value'; },
    result => { result.overlay.reviewer_id = 'other-reviewer'; },
    result => { result.overlay.extra = 'private'; }
  ]) {
    const { input, response: saved } = internalDecision();
    change(saved.result);
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async appendDecision() { return saved; } }) });
    const response = await invoke(handler, request({ method: 'POST', body: input }));
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
  }
});

test('requests are copied before runtime loading and hostile or oversized data is refused without executing it', async () => {
  const body = structuredClone(createRequest);
  let resolveRuntime;
  let actual;
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => new Promise(resolve => { resolveRuntime = resolve; }) });
  const response = invoke(handler, request({ method: 'POST', body }));
  body.selected_candidate_ids[0] = `candidate:${'f'.repeat(64)}`;
  body.mode = 'EXCEPTION';
  resolveRuntime({ async createBatch(input) { actual = input; return { state: 'NOT_FOUND' }; } });
  assert.equal((await response).statusCode, 404);
  const { action, ...expected } = createRequest;
  void action;
  assert.deepEqual(actual, expected);
  let executions = 0;
  let runtimeCalls = 0;
  const hostile = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider() { runtimeCalls++; throw new Error('must not run'); } });
  const getter = { ...createRequest };
  Object.defineProperty(getter, 'mode', { enumerable: true, get() { executions++; return 'CALIBRATION'; } });
  const executable = { ...createRequest, toJSON() { executions++; return createRequest; } };
  const sparse = { ...createRequest, selected_candidate_ids: Array(1) };
  const cycle = { ...decisionRequest, decision: 'EDIT', edited_value: {} };
  cycle.edited_value.self = cycle.edited_value;
  const oversized = { ...decisionRequest, decision: 'EDIT', edited_value: { text: 'x'.repeat(131072) } };
  for (const payload of [getter, executable, sparse, cycle, oversized]) {
    assert.equal((await invoke(hostile, request({ method: 'POST', body: payload }))).statusCode, 400);
  }
  assert.equal(executions, 0);
  assert.equal(runtimeCalls, 0);
});

test('a non-index numeric array property cannot be silently replaced with null in an edited value', async () => {
  const odd = [];
  odd.length = 1;
  odd['4294967295'] = 'keep this exact text';
  let calls = 0;
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider() {
    calls++;
    return { async appendDecision() { return { state: 'NOT_FOUND' }; } };
  } });
  const response = await invoke(handler, request({ method: 'POST',
    body: { ...decisionRequest, decision: 'EDIT', edited_value: { nested: odd } } }));
  assert.equal(response.statusCode, 400);
  assert.equal(calls, 0);
});

test('private source and model records are refused even when displayed value hashes are consistent', async () => {
  for (const key of ['receipt', 'receipt_id', 'request_binding', 'binding', 'model_runs',
    'raw_response', 'stdout', 'stderr']) {
    const group = internalGroup();
    const item = group.result.items[0];
    item.current_value.detail = { [key]: 'private value' };
    item.current_displayed_revision_id = `reviewed-revision:${'9'.repeat(64)}`;
    item.current_review_state = 'DEFERRED';
    item.current_displayed_value_id = contentId('ordinary-draft-value', item.current_value);
    group.result.overlay_head_id = `review-overlay:${'9'.repeat(64)}`;
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async readBatch() { return group; } }) });
    const response = await invoke(handler, request({ query: { job_id: jobId,
      selected_review_batch_id: group.result.batch.selected_review_batch_id } }));
    assert.equal(response.statusCode, 503, key);
    assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
  }
});

test('changed batch bodies cannot retain an old batch ID or request fingerprint', async () => {
  for (const change of [
    batch => { batch.created_at = '2026-09-06T15:02:00.000Z'; },
    batch => { batch.candidate_source_audit_id = `candidate-source-audit:${'f'.repeat(64)}`; },
    batch => {
      batch.request_fingerprint = `ordinary-selected-review-request:${'f'.repeat(64)}`;
      const { selected_review_batch_id, ...body } = batch;
      void selected_review_batch_id;
      batch.selected_review_batch_id = contentId('ordinary-selected-review-batch', body);
    }
  ]) {
    const group = internalGroup();
    change(group.result.batch);
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async readBatch() { return group; } }) });
    const response = await invoke(handler, request({ query: { job_id: jobId,
      selected_review_batch_id: group.result.batch.selected_review_batch_id } }));
    assert.equal(response.statusCode, 503);
  }
});

test('re-signed acknowledgement with wrong source links or malformed provenance IDs is refused', async () => {
  for (const change of [
    overlay => { overlay.replay_key.evidence_span_id = `evidence-span:${'0'.repeat(64)}`; },
    overlay => { overlay.replay_key.admission_set_id = '0'.repeat(64); },
    overlay => { overlay.occurrence_id = 'invalid'; },
    overlay => { overlay.admission_set_id = 'invalid'; overlay.replay_key.admission_set_id = 'invalid'; },
    overlay => { overlay.replay_key.extra = 'unexpected'; }
  ]) {
    const { input, response: saved } = internalDecision();
    const overlay = saved.result.overlay;
    change(overlay);
    overlay.reviewed_revision_id = contentId('reviewed-revision', {
      occurrence_id: overlay.occurrence_id, prior_revision_id: overlay.prior_revision_id,
      value: overlay.reviewed_value, evidence_span_id: overlay.evidence_span_id,
      evidence_span_ids: overlay.evidence_span_ids, review_state: overlay.review_state,
      reviewer_id: overlay.reviewer_id, reviewed_at: overlay.reviewed_at, reason: overlay.reason
    });
    const { review_overlay_id, review_state, ...body } = overlay;
    void review_overlay_id;
    void review_state;
    overlay.review_overlay_id = contentId('review-overlay', body);
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async appendDecision() { return saved; } }) });
    const response = await invoke(handler, request({ method: 'POST', body: input }));
    assert.equal(response.statusCode, 503);
  }
});

test('paused processing stays pending and known review conflicts have safe actionable errors', async () => {
  const pending = { state: 'PENDING', ordinary_analysis_job_id: jobId,
    analysis_status: 'PAUSED', reason: 'ANALYSIS_NOT_READY' };
  const read = request({ query: { job_id: jobId, selected_review_batch_id: batchId } });
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async readBatch() { return pending; } }) });
  const response = await invoke(handler, read);
  assert.equal(response.statusCode, 202);
  assert.deepEqual(response.body, pending);
  for (const [message, status, error] of [
    ['STALE_OVERLAY_HEAD', 409, 'review_changed'],
    ['PHASE1B_STORE_STALE_VERSION', 409, 'review_changed'],
    ['REVIEW_ITEM_ALREADY_DECIDED', 409, 'review_changed'],
    ['SELECTED_REVIEW_REPLACEMENT_NOT_AVAILABLE', 409, 'review_changed'],
    ['SELECTED_REVIEW_DISPLAY_MISMATCH', 409, 'review_changed'],
    ['STALE_ACTIVE_RELEASE', 409, 'review_changed'],
    ['SELECTED_PUBLICATION_CONFIRMATION_MISMATCH', 409, 'review_changed'],
    ['SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT', 409, 'request_conflict'],
    ['SELECTED_REVIEW_BATCH_REQUEST_CONFLICT', 409, 'request_conflict'],
    ['SELECTED_PUBLICATION_IDEMPOTENCY_CONFLICT', 409, 'request_conflict'],
    ['SELECTED_PUBLICATION_NOT_AVAILABLE:NO_ACCEPTED_SELECTED_REVISIONS', 409, 'publication_not_ready'],
    ['SELECTED_REVIEW_BATCH_OVERLAP', 409, 'selection_conflict'],
    ['SELECTED_REVIEW_BATCH_REVIEWER_MISMATCH', 404, 'review_not_found'],
    ['SELECTED_REVIEW_BATCH_NOT_FOUND', 404, 'review_not_found'],
    ['SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND', 404, 'review_not_found'],
    ['transport failed with private secret', 503, 'selected_review_unavailable']
  ]) {
    const rejected = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async readBatch() { throw new Error(message); } }) });
    const failed = await invoke(rejected, read);
    assert.equal(failed.statusCode, status);
    assert.deepEqual(failed.body, { error });
  }
});

test('actual saved package reaches selected review, exact retry and reopened decisions through the route', async t => {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => f.runtime });
  const selection = { action: 'create_batch', job_id: f.saved.job.ordinary_analysis_job_id,
    mode: 'CALIBRATION', selected_candidate_ids: f.snapshot.candidates.slice(0, 2).map(row => row.candidate_id),
    request_id: createRequest.request_id };
  assert.equal(await f.memory.readVersioned(f.snapshot.analysis_snapshot_id), null);
  const created = await invoke(handler, request({ method: 'POST', body: selection }));
  assert.equal(created.statusCode, 200, JSON.stringify(created.body));
  assert.equal(created.body.result.items.length, 2);
  assert.equal(created.body.result.qualification_effect, 'NONE');
  const batch = created.body.result;
  const decisions = batch.items.map((item, index) => ({ action: 'append_decision',
    job_id: selection.job_id, selected_review_batch_id: batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: index === 0 ? decisionRequest.decision_request_id : '33333333-3333-4333-8333-333333333333',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'DEFER', reason: `Fixture comment ${index + 1}` }));
  const first = await invoke(handler, request({ method: 'POST', body: decisions[0] }));
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  decisions[1].expected_overlay_head_id = first.body.result.overlay.review_overlay_id;
  const second = await invoke(handler, request({ method: 'POST', body: decisions[1] }));
  assert.equal(second.statusCode, 200, JSON.stringify(second.body));
  const retry = await invoke(handler, request({ method: 'POST', body: decisions[0] }));
  assert.equal(retry.statusCode, 200);
  assert.deepEqual(retry.body, first.body);
  const conflict = await invoke(handler, request({ method: 'POST', body: { ...decisions[0], reason: 'Changed comment' } }));
  assert.equal(conflict.statusCode, 409);
  assert.deepEqual(conflict.body, { error: 'request_conflict' });
  const reopened = await invoke(handler, request({ query: {
    job_id: selection.job_id, selected_review_batch_id: batch.selected_review_batch_id } }));
  assert.equal(reopened.statusCode, 200, JSON.stringify(reopened.body));
  assert.deepEqual(reopened.body.result.items.map(item => item.current_review_state), ['DEFERRED', 'DEFERRED']);
  assert.equal(reopened.body.result.overlay_head_id, second.body.result.overlay.review_overlay_id);
  const repeatedGroup = await invoke(handler, request({ method: 'POST', body: selection }));
  assert.deepEqual(repeatedGroup.body, reopened.body);
  const saved = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.deepEqual(saved.state.analysis_snapshot, f.snapshot);
  assert.equal(saved.state.review_overlays.length, 2);
  assert.equal(saved.state.selected_review_batches.length, 1);
  assert.equal(Object.keys(saved.state.selected_review_decision_operations).length, 2);
  assert.equal(f.releases, f.opens);
});

test('publication responses are revalidated and private or inconsistent saved data stays server-side', async t => {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const reviewer = { reviewer_id: 'test-reviewer' };
  const created = await f.runtime.createBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    mode: 'CALIBRATION', selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '44444444-4444-4444-8444-444444444444' }, reviewer);
  const item = created.result.items[0];
  await f.runtime.appendDecision({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id, decision_request_id: '55555555-5555-4555-8555-555555555555',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT', reason: 'Checked against the cited source.'
  }, reviewer);
  const query = { job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    view: 'publication_summary' };
  const savedSummary = await f.runtime.getPublicationSummary({ job_id: query.job_id,
    selected_review_batch_id: query.selected_review_batch_id }, reviewer);
  function resign(summary) {
    const { publication_confirmation_id: omitted, ...body } = summary.result;
    void omitted;
    summary.result.publication_confirmation_id = contentId('selected-publication-confirmation', body);
  }
  const queuedSummary = structuredClone(savedSummary);
  queuedSummary.result.unselected_candidates[0].disposition = 'review_queue';
  queuedSummary.result.unselected_candidates[0].disposition_reason = 'KNOWN_CONCEPT_INADEQUATE_PROOF';
  resign(queuedSummary);
  const queuedHandler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async getPublicationSummary() { return queuedSummary; } }) });
  const queuedResponse = await invoke(queuedHandler, request({ query }));
  assert.equal(queuedResponse.statusCode, 200, JSON.stringify(queuedResponse.body));
  assert.equal(queuedResponse.body.result.unselected_candidate_count,
    queuedSummary.result.unselected_candidates.length);
  const mixedSummary = structuredClone(savedSummary);
  mixedSummary.result.schema = 'storylines-selected-review-publication-summary/3.0.0';
  mixedSummary.result.absence_confirmation = 'THIS_ACTION';
  mixedSummary.result.negative_disclosure = negativeProposal();
  resign(mixedSummary);
  const mixedHandler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async getPublicationSummary() { return mixedSummary; } }) });
  const mixedResponse = await invoke(mixedHandler, request({ query }));
  assert.equal(mixedResponse.statusCode, 200, JSON.stringify(mixedResponse.body));
  assert.equal(mixedResponse.body.result.absence_confirmation, 'THIS_ACTION');
  assert.equal(mixedResponse.body.result.negative_disclosure.claim.statement,
    NEGATIVE_DISCLOSURE_CLAIM.statement);
  const changes = [
    summary => { summary.result.source_scope = { receipt_id: 'private' }; resign(summary); },
    summary => {
      summary.result.included_review_provenance[0].candidate_id = f.snapshot.candidates[1].candidate_id;
      resign(summary);
    },
    summary => { summary.result.unselected_candidates.push(
      structuredClone(summary.result.unselected_candidates[0])); resign(summary); },
    summary => { summary.result.blockers = ['SAVED_BLOCKER']; resign(summary); },
    summary => { summary.result.private_path = '/private/package'; }
  ];
  for (const change of changes) {
    const altered = structuredClone(savedSummary);
    change(altered);
    const handler = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async getPublicationSummary() { return altered; } }) });
    const response = await invoke(handler, request({ query }));
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
  }

  const publishInput = { job_id: query.job_id, selected_review_batch_id: query.selected_review_batch_id,
    publication_confirmation_id: savedSummary.result.publication_confirmation_id,
    expected_store_version: savedSummary.result.expected_store_version,
    expected_overlay_head_id: savedSummary.result.expected_overlay_head_id,
    expected_active_release_id: savedSummary.result.expected_active_release_id };
  const savedPublication = await f.runtime.publishReviewedVersion(publishInput, reviewer);
  savedPublication.result.former_release_id = `storyline-release:${'f'.repeat(64)}`;
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async publishReviewedVersion() { return savedPublication; } }) });
  const response = await invoke(handler, request({ method: 'POST',
    body: { action: 'publish_reviewed_version', ...publishInput } }));
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
});

test('large valid internal summaries are projected before the public response limit', async t => {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const reviewer = { reviewer_id: 'test-reviewer' };
  const created = await f.runtime.createBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    mode: 'CALIBRATION', selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }, reviewer);
  const item = created.result.items[0];
  await f.runtime.appendDecision({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id, decision_request_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT', reason: 'Checked against the cited source.'
  }, reviewer);
  const query = { job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    view: 'publication_summary' };
  const saved = await f.runtime.getPublicationSummary({ job_id: query.job_id,
    selected_review_batch_id: query.selected_review_batch_id }, reviewer);
  const example = saved.result.unselected_candidates[0];
  saved.result.unselected_candidates = Array.from({ length: 324 }, (_, index) => {
    const suffix = (index + 1).toString(16).padStart(64, '0');
    return { ...structuredClone(example), candidate_id: `candidate:${suffix}`,
      occurrence_id: `occurrence:${suffix}`, revision_id: `revision:${suffix}`,
      disposition: index % 2 ? 'review_queue' : 'resolved',
      disposition_reason: index % 2 ? 'KNOWN_CONCEPT_INADEQUATE_PROOF' : 'KNOWN_CONCEPT_EXACT_PROOF' };
  });
  const { publication_confirmation_id: omitted, ...body } = saved.result;
  void omitted;
  saved.result.publication_confirmation_id = contentId('selected-publication-confirmation', body);
  const internalBytes = Buffer.byteLength(JSON.stringify(saved), 'utf8');
  assert.ok(internalBytes > 128 * 1024 && internalBytes < 8 * 1024 * 1024);
  const handler = createOrdinarySelectedReviewHandler({ env,
    runtimeProvider: () => ({ async getPublicationSummary() { return saved; } }) });
  const response = await invoke(handler, request({ query }));
  assert.equal(response.statusCode, 200, JSON.stringify(response.body));
  assert.equal(response.body.result.unselected_candidate_count, 324);
  assert.ok(Buffer.byteLength(JSON.stringify(response.body), 'utf8') < 128 * 1024);

  for (const padding of ['x'.repeat(8 * 1024 * 1024), 'x'.repeat(140 * 1024)]) {
    const oversized = structuredClone(saved);
    oversized.result.unselected_candidates = saved.result.unselected_candidates.slice(0, 1);
    oversized.result.source_scope = { padding };
    const { publication_confirmation_id: prior, ...oversizedBody } = oversized.result;
    void prior;
    oversized.result.publication_confirmation_id = contentId(
      'selected-publication-confirmation', oversizedBody);
    const rejected = createOrdinarySelectedReviewHandler({ env,
      runtimeProvider: () => ({ async getPublicationSummary() { return oversized; } }) });
    const refusal = await invoke(rejected, request({ query }));
    assert.equal(refusal.statusCode, 503);
    assert.deepEqual(refusal.body, { error: 'selected_review_unavailable' });
  }
});

test('actual saved package publishes one selected version, a successor and a safe historical retry', async t => {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => f.runtime });
  async function accepted(candidate, requestId, decisionId, expectedHead) {
    const created = await invoke(handler, request({ method: 'POST', body: {
      action: 'create_batch', job_id: f.saved.job.ordinary_analysis_job_id,
      mode: 'CALIBRATION', selected_candidate_ids: [candidate.candidate_id], request_id: requestId
    } }));
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    const item = created.body.result.items[0];
    const decided = await invoke(handler, request({ method: 'POST', body: {
      action: 'append_decision', job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: created.body.result.selected_review_batch_id,
      candidate_id: item.candidate_id, decision_request_id: decisionId,
      expected_displayed_revision_id: item.current_displayed_revision_id,
      expected_displayed_value_id: item.current_displayed_value_id,
      expected_overlay_head_id: expectedHead, decision: 'ACCEPT', reason: 'Checked against the cited source.'
    } }));
    assert.equal(decided.statusCode, 200, JSON.stringify(decided.body));
    return { batch: created.body.result, decision: decided.body.result };
  }
  async function summary(batchId) {
    const result = await invoke(handler, request({ query: { job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: batchId, view: 'publication_summary' } }));
    assert.equal(result.statusCode, 200, JSON.stringify(result.body));
    return result.body.result;
  }
  async function publish(batchId, displayed) {
    return invoke(handler, request({ method: 'POST', body: {
      action: 'publish_reviewed_version', job_id: f.saved.job.ordinary_analysis_job_id,
      selected_review_batch_id: batchId,
      publication_confirmation_id: displayed.publication_confirmation_id,
      expected_store_version: displayed.expected_store_version,
      expected_overlay_head_id: displayed.expected_overlay_head_id,
      expected_active_release_id: displayed.expected_active_release_id
    } }));
  }

  const first = await accepted(f.snapshot.candidates[0],
    '66666666-6666-4666-8666-666666666666', '77777777-7777-4777-8777-777777777777', null);
  const firstSummary = await summary(first.batch.selected_review_batch_id);
  assert.deepEqual(Object.keys(firstSummary).sort(), [
    'absence_confirmation', 'blockers', 'coverage_state', 'expected_active_release_id',
    'expected_overlay_head_id', 'expected_store_version', 'failed_source_unit_ids',
    'included_accepted_facts', 'legal_coverage_confirmation', 'prior_version',
    'publication_confirmation_id', 'qualification_effect', 'relationship_outcomes',
    'review_scope', 'selected_exclusions', 'source_gaps', 'source_scope', 'status',
    'unselected_candidate_count'
  ]);
  assert.equal(firstSummary.status, 'READY');
  assert.equal(firstSummary.coverage_state, 'PARTIAL');
  assert.equal(firstSummary.legal_coverage_confirmation, 'NONE');
  assert.equal(firstSummary.absence_confirmation, 'NONE');
  assert.equal(firstSummary.included_accepted_facts.length, 1);
  assert.ok(firstSummary.unselected_candidate_count > 0);
  const firstPublished = await publish(first.batch.selected_review_batch_id, firstSummary);
  assert.equal(firstPublished.statusCode, 200, JSON.stringify(firstPublished.body));

  const second = await accepted(f.snapshot.candidates[1],
    '88888888-8888-4888-8888-888888888888', '99999999-9999-4999-8999-999999999999',
    first.decision.overlay.review_overlay_id);
  const secondSummary = await summary(second.batch.selected_review_batch_id);
  assert.ok(secondSummary.prior_version.outcomes.some(outcome =>
    outcome.outcome === 'CARRIED_CURRENT_ACCEPTED_REVISION'));
  const successor = await publish(second.batch.selected_review_batch_id, secondSummary);
  assert.equal(successor.statusCode, 200, JSON.stringify(successor.body));
  assert.equal(successor.body.result.parent_release_id, firstPublished.body.result.storyline_release_id);
  const historicalRetry = await publish(first.batch.selected_review_batch_id, firstSummary);
  assert.equal(historicalRetry.statusCode, 200, JSON.stringify(historicalRetry.body));
  assert.deepEqual(historicalRetry.body, firstPublished.body);
  const saved = await f.memory.readVersioned(f.snapshot.analysis_snapshot_id);
  assert.equal(saved.state.release_pointer.active_release_id, successor.body.result.storyline_release_id);
  assert.equal(saved.state.release_pointer.former_release_id, firstPublished.body.result.storyline_release_id);
  for (const privateKey of ['reviewer_id', 'included_review_provenance', 'request_fingerprint',
    'receipt_id', 'model_runs', 'selected_review_decision_operations']) {
    assert.equal(JSON.stringify([firstSummary, firstPublished.body, successor.body]).includes(privateKey), false);
  }
});

test('saved review discovery is reviewer scoped, ordered and contains no private records', async t => {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => f.runtime });
  const jobId = f.saved.job.ordinary_analysis_job_id;
  for (const [index, candidate] of f.snapshot.candidates.slice(0, 2).entries()) {
    const created = await invoke(handler, request({ method: 'POST', body: {
      action: 'create_batch', job_id: jobId, mode: 'CALIBRATION',
      selected_candidate_ids: [candidate.candidate_id],
      request_id: `${index + 1}1111111-1111-4111-8111-111111111111`
    } }));
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
  }
  await f.runtime.createBatch({ job_id: jobId, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[2].candidate_id],
    request_id: '31111111-1111-4111-8111-111111111111'
  }, { reviewer_id: 'different-reviewer' });
  const listed = await invoke(handler, request({ query: {
    job_id: jobId, view: 'review_groups', after: '', limit: '10'
  } }));
  assert.equal(listed.statusCode, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.result.total_group_count, 2);
  assert.equal(listed.body.result.groups.length, 2);
  assert.ok(listed.body.result.groups[0].created_at >= listed.body.result.groups[1].created_at);
  assert.deepEqual(Object.keys(listed.body.result.groups[0]).sort(), [
    'counts', 'created_at', 'mode', 'request_id', 'selected_candidate_ids',
    'selected_review_batch_id'
  ]);
  for (const privateKey of ['reviewer_id', 'request_fingerprint', 'directory', 'history', 'model_runs']) {
    assert.equal(JSON.stringify(listed.body).includes(privateKey), false);
  }
  const invalidCursor = await invoke(handler, request({ query: {
    job_id: jobId, view: 'review_groups',
    after: `ordinary-selected-review-batch:${'f'.repeat(64)}`, limit: '10'
  } }));
  assert.equal(invalidCursor.statusCode, 409);
  const oversizedPage = await invoke(handler, request({ query: {
    job_id: jobId, view: 'review_groups', after: '', limit: '11'
  } }));
  assert.equal(oversizedPage.statusCode, 400);
});

test('the public route projects the maximum bounded discovery page below its response limit', async () => {
  const candidates = Array.from({ length: 100 }, (_unused, index) =>
    `candidate:${index.toString(16).padStart(64, '0')}`);
  const groups = Array.from({ length: 10 }, (_unused, index) => ({
    selected_review_batch_id: `ordinary-selected-review-batch:${index.toString(16).padStart(64, '0')}`,
    mode: 'CALIBRATION', created_at: new Date(Date.UTC(2026, 8, 8, 12, 0, 10 - index)).toISOString(),
    request_id: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`,
    selected_candidate_ids: candidates,
    counts: { selected: 100, proposed: 100, accepted: 0, rejected: 0, deferred: 0 }
  }));
  const runtime = { async listReviewGroups() {
    return { state: 'READY', ordinary_analysis_job_id: jobId,
      analysis_snapshot_id: `analysis-snapshot:${'5'.repeat(64)}`,
      result: { total_group_count: 10, groups, next_cursor: null } };
  } };
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => runtime });
  const result = await invoke(handler, request({ query: {
    job_id: jobId, view: 'review_groups', after: '', limit: '10'
  } }));
  assert.equal(result.statusCode, 200, JSON.stringify(result.body));
  assert.equal(result.body.result.groups.length, 10);
  assert.ok(Buffer.byteLength(JSON.stringify(result.body), 'utf8') < 128 * 1024);
});
