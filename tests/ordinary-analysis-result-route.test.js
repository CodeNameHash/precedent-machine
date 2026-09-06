'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisResultHandler }
  = require('../lib/server/ordinary-analysis-result-route');

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const evidenceId = `evidence-span:${'b'.repeat(64)}`;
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
          evidence_span_id: input.evidence_span_id, document_id: `document:${'e'.repeat(64)}`,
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
  const handler = createOrdinaryAnalysisResultHandler({ env, runtimeProvider });
  assert.equal((await invoke(handler, request({ headers: {} }))).statusCode, 401);
  const method = await invoke(handler, request({ method: 'POST' }));
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.Allow, 'GET');
  for (const query of [{}, { job_id: 'bad' }, { job_id: [jobId] },
    { job_id: jobId, evidence_span_id: 'bad' }, { job_id: jobId, directory: '/tmp' },
    { job_id: jobId, profile: '2.1' }, { job_id: jobId, model: 'x' },
    { job_id: jobId, source_url: 'https://example.com' },
    { job_id: jobId, claim_token: 'x' }]) {
    assert.equal((await invoke(handler, request({ query }))).statusCode, 400, JSON.stringify(query));
  }
  for (const mode of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: undefined,
    NODE_ENV: 'production' }]) {
    const hidden = createOrdinaryAnalysisResultHandler({ env: { ...env, ...mode }, runtimeProvider });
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
    '../pages/api/storylines/analysis-result.js'), 'utf8');
  assert.match(source, /createOrdinaryAnalysisResultHandler\(\)/);
  assert.doesNotMatch(source, /bodyParser|source_url|directory|profile|model|claim/);
});
