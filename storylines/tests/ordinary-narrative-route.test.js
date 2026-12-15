'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryNarrativeHandler }
  = require('../lib/server/ordinary-narrative-route');

const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: 'test-reviewer', secret: 'test-only-narrative-secret' }
]) };
const jobId = `ordinary-analysis-job:${'1'.repeat(64)}`;
const releaseId = `storyline-release:${'2'.repeat(64)}`;
const snapshotId = `analysis-snapshot:${'3'.repeat(64)}`;
const revisionId = `narrative-revision:${'4'.repeat(64)}`;
const assertionId = `narrative-assertion:${'5'.repeat(64)}`;
const occurrenceId = `occurrence:${'6'.repeat(64)}`;
const factRevisionId = `reviewed-revision:${'7'.repeat(64)}`;
const evidenceId = `evidence-span:${'8'.repeat(64)}`;

function publicResult(revisions = []) {
  return { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: snapshotId, result: {
      schema: 'storylines-ordinary-narrative/1.0.0',
      storyline_release_id: releaseId, transaction_id: '9'.repeat(64),
      narrative_head_id: revisions.at(-1)?.narrative_revision_id || null, revisions
    } };
}

function revision() {
  return { narrative_revision_id: revisionId, parent_narrative_revision_id: null,
    revision_kind: 'GENERATED', support_status: 'DRAFT',
    recorded_at: '2026-09-12T21:00:00.000Z', assertions: [{ assertion_id: assertionId,
      text: 'Buyer made a proposal.', references: [{ occurrence_id: occurrenceId,
        revision_id: factRevisionId, evidence_span_ids: [evidenceId] }] }] };
}

test('support view is a revision-bound read and refuses private response fields', async () => {
  const result = { schema: 'storylines-narrative-support-view/1.0.0',
    storyline_release_id: releaseId, narrative_revision_id: revisionId,
    is_current_head: true, source_scope: 'SUPPLIED_ELIGIBLE_FACTS_ONLY', assessments: [] };
  let calls = 0;
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => ({
    async readNarrativeSupport(input, auth) {
      calls++;
      assert.equal(input.narrative_revision_id, revisionId);
      assert.equal(auth.reviewer_id, 'test-reviewer');
      return { state: 'READY', ordinary_analysis_job_id: jobId, analysis_snapshot_id: snapshotId, result };
    }
  }) });
  const req = request({ query: { job_id: jobId, storyline_release_id: releaseId,
    narrative_revision_id: revisionId, view: 'support' } });
  assert.deepEqual((await invoke(handler, req)).body, result);
  result.model = 'private-model';
  assert.equal((await invoke(handler, req)).statusCode, 503);
  assert.equal((await invoke(handler, request({ query: { ...req.query, narrative_revision_id: 'wrong' } }))).statusCode, 400);
  assert.equal(calls, 2);
});

function request(changes = {}) {
  return { method: 'GET', query: { job_id: jobId, storyline_release_id: releaseId },
    headers: { authorization: `Basic ${Buffer.from(
      'test-user:test-only-narrative-secret').toString('base64')}`,
    origin: 'https://preview.example', host: 'preview.example',
    'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin',
    'content-type': 'application/json' }, ...changes };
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

test('narrative route is preview-only and requires an authenticated reviewer', async () => {
  let calls = 0;
  const runtimeProvider = () => { calls++; throw new Error('must not run'); };
  const hidden = createOrdinaryNarrativeHandler({ env: { ...env, VERCEL_ENV: 'production' },
    runtimeProvider });
  assert.equal((await invoke(hidden, request())).statusCode, 404);
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider });
  const unauthorised = await invoke(handler, request({ headers: {} }));
  assert.equal(unauthorised.statusCode, 401);
  assert.match(unauthorised.headers['WWW-Authenticate'], /^Basic /);
  assert.equal(calls, 0);
});

test('GET returns an honest empty release-bound history', async () => {
  const calls = [];
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => ({
    async readNarrative(input, reviewer) {
      calls.push({ input, reviewer });
      return publicResult();
    }
  }) });
  const response = await invoke(handler, request());
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { schema: 'storylines-ordinary-narrative/1.0.0',
    job_id: jobId, storyline_release_id: releaseId, analysis_snapshot_id: snapshotId,
    transaction_id: '9'.repeat(64), narrative_head_id: null, revisions: [] });
  assert.deepEqual(calls, [{ input: { job_id: jobId, storyline_release_id: releaseId },
    reviewer: { reviewer_id: 'test-reviewer' } }]);
});

test('POST edits and accepts only with JSON and a same-origin request', async () => {
  const calls = [];
  const runtime = {
    async editNarrative(input) { calls.push(['edit', input]); return publicResult([revision()]); },
    async acceptNarrative(input) { calls.push(['accept', input]); return publicResult([revision()]); }
  };
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => runtime });
  const edit = { action: 'edit_narrative', job_id: jobId, storyline_release_id: releaseId,
    request_id: '11111111-1111-4111-8111-111111111111',
    expected_narrative_head_id: revisionId, parent_narrative_revision_id: revisionId,
    assertions: [{ text: 'Buyer made a revised proposal.', references: [{
      occurrence_id: occurrenceId, revision_id: factRevisionId,
      evidence_span_ids: [evidenceId] }] }] };
  const edited = await invoke(handler, request({ method: 'POST', query: {}, body: edit }));
  assert.equal(edited.statusCode, 200);
  assert.deepEqual(Object.keys(edited.body), ['schema', 'job_id', 'storyline_release_id',
    'analysis_snapshot_id', 'transaction_id', 'narrative_head_id', 'revisions']);
  const accept = { action: 'accept_narrative', job_id: jobId,
    storyline_release_id: releaseId, request_id: '22222222-2222-4222-8222-222222222222',
    expected_narrative_head_id: revisionId, parent_narrative_revision_id: revisionId };
  assert.equal((await invoke(handler, request({ method: 'POST', query: {}, body: accept }))).statusCode,
    200);
  assert.deepEqual(calls, [['edit', Object.fromEntries(Object.entries(edit)
    .filter(([key]) => key !== 'action'))], ['accept', Object.fromEntries(Object.entries(accept)
      .filter(([key]) => key !== 'action'))]]);
  assert.equal((await invoke(handler, request({ method: 'POST', query: {}, body: edit,
    headers: { ...request().headers, origin: 'https://attacker.example' } }))).statusCode, 403);
  assert.equal((await invoke(handler, request({ method: 'POST', query: {}, body: edit,
    headers: { ...request().headers, 'content-type': 'text/plain' } }))).statusCode, 415);
});

test('route admits and reads a narrative generation job without accepting wording', async () => {
  const calls = [];
  const status = { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: snapshotId, result: {
      schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
      narrative_generation_job_id: `ordinary-narrative-generation-job:${'a'.repeat(64)}`,
      status: 'QUEUED', version: 0, created_at: '2026-09-13T12:00:00.000Z',
      updated_at: '2026-09-13T12:00:00.000Z', narrative_revision_id: null } };
  const runtime = { async getNarrativeGenerationStatus(input) { calls.push(['read', input]);
    return status; }, async prepareNarrativeGeneration(input) { calls.push(['prepare', input]);
    return status; } };
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => runtime });
  const read = await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId, view: 'generation_status' } }));
  assert.equal(read.statusCode, 200);
  const body = { action: 'generate_narrative', job_id: jobId,
    storyline_release_id: releaseId, operation_id: '77777777-7777-4777-8777-777777777777',
    expected_narrative_head_id: null };
  const admitted = await invoke(handler, request({ method: 'POST', query: {}, body }));
  assert.equal(admitted.statusCode, 200);
  assert.equal(admitted.body.result.status, 'QUEUED');
  assert.deepEqual(calls, [['read', { job_id: jobId, storyline_release_id: releaseId }],
    ['prepare', { job_id: jobId, storyline_release_id: releaseId,
      operation_id: body.operation_id, expected_narrative_head_id: null }]]);
});

test('generation status reports a reviewed release with no eligible facts without a job', async () => {
  const status = { state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: snapshotId, result: {
      schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
      narrative_generation_job_id: null, status: 'NO_ELIGIBLE_FACTS', version: 0,
      created_at: null, updated_at: null, narrative_revision_id: null } };
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => ({
    async getNarrativeGenerationStatus() { return status; }
  }) });
  const response = await invoke(handler, request({ query: { job_id: jobId,
    storyline_release_id: releaseId, view: 'generation_status' } }));
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, status);
  const refusing = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => ({
    async prepareNarrativeGeneration() {
      throw new Error('ORDINARY_SELECTED_REVIEW_RUNTIME_NARRATIVE_GENERATION_NO_ELIGIBLE_FACTS');
    }
  }) });
  const refused = await invoke(refusing, request({ method: 'POST', query: {}, body: {
    action: 'generate_narrative', job_id: jobId, storyline_release_id: releaseId,
    operation_id: '77777777-7777-4777-8777-777777777777',
    expected_narrative_head_id: null } }));
  assert.equal(refused.statusCode, 422);
  assert.deepEqual(refused.body, { error: 'narrative_generation_no_eligible_facts' });
});

test('route refuses extra private runtime fields and maps narrative conflicts', async () => {
  const privateResult = publicResult([revision()]);
  privateResult.result.worker_id = 'private-worker';
  const leaked = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => ({
    async readNarrative() { return privateResult; }
  }) });
  assert.equal((await invoke(leaked, request())).statusCode, 503);
  for (const [message, error] of [['NARRATIVE_HEAD_STALE', 'narrative_changed'],
    ['NARRATIVE_REQUEST_ID_CONFLICT', 'request_conflict'],
    ['NARRATIVE_ASSERTIONS_INVALID', 'narrative_not_accepted']]) {
    const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => ({
      async editNarrative() { throw new Error(message); }
    }) });
    const body = { action: 'edit_narrative', job_id: jobId,
      storyline_release_id: releaseId, request_id: '33333333-3333-4333-8333-333333333333',
      expected_narrative_head_id: revisionId, parent_narrative_revision_id: revisionId,
      assertions: [{ text: 'Buyer made a proposal.', references: [{ occurrence_id: occurrenceId,
        revision_id: factRevisionId, evidence_span_ids: [evidenceId] }] }] };
    const response = await invoke(handler, request({ method: 'POST', query: {}, body }));
    assert.equal(response.statusCode, message.includes('ASSERTIONS') ? 422 : 409);
    assert.deepEqual(response.body, { error });
  }
});
