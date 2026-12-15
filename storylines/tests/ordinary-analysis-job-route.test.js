const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisJobHandler } = require('../lib/server/ordinary-analysis-job-route');
const { createOrdinaryAnalysisJobRuntime, createOrdinaryAnalysisSelectionCatalogue }
  = require('../lib/server/ordinary-analysis-job-runtime');

const binding = {
  host_id: 'ben-mac-studio', source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'storylines-process-extraction', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.1.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0', provider_settings_digest: 'd'.repeat(64),
  assessment_partition: 'DEVELOPMENT'
};
const selection = { selection_key: 'metsera-process', label: 'Metsera, full source', binding };
const env = {
  VERCEL_ENV: 'preview',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben', reviewer_id: 'reviewer-ben',
    secret: 'a-long-test-only-secret-for-review' }]),
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-server-secret',
  STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([selection])
};
const body = { selection_key: selection.selection_key,
  request_nonce: '11111111-1111-4111-8111-111111111111' };

function request(changes = {}) {
  return { method: 'GET', query: {}, headers: {
    authorization: `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`,
    origin: 'https://preview.example', host: 'preview.example',
    'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json'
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
  assert.equal(res.headers.Vary, 'Authorization');
  return res;
}
function fixture() {
  const jobs = new Map();
  let writes = 0;
  const client = {
    async rpc(name, { p_job: job }) {
      assert.equal(name, 'storyline_ensure_analysis_job', 'Web route must not claim or run work');
      writes += 1;
      if (!jobs.has(job.ordinary_analysis_job_id)) jobs.set(job.ordinary_analysis_job_id, structuredClone(job));
      return { data: structuredClone(jobs.get(job.ordinary_analysis_job_id)), error: null };
    },
    from(name) {
      assert.equal(name, 'storyline_analysis_jobs');
      let selectedId;
      return { select() { return this; },
        eq(field, value) { assert.ok(['ordinary_analysis_job_id', 'retry_of_job_id'].includes(field));
          selectedId = { field, value }; return this; },
        async maybeSingle() {
          const value = selectedId.field === 'ordinary_analysis_job_id' ? jobs.get(selectedId.value)
            : [...jobs.values()].find(job => job.request.public.retry_of_job_id === selectedId.value);
          if (!value) return { data: null, error: null };
          const { schema, ...row } = structuredClone(value);
          return { data: { schema_version: schema, ...row }, error: null };
        } };
    }
  };
  const runtime = createOrdinaryAnalysisJobRuntime({ env, client,
    clock: () => '2026-09-06T08:00:00.000Z' });
  return { handler: createOrdinaryAnalysisJobHandler({ env, runtimeProvider: () => runtime }),
    jobs, writes: () => writes, runtime };
}

test('web enqueue and read use one deterministic durable job and expose no execution settings', async () => {
  const f = fixture();
  const list = await invoke(f.handler, request());
  assert.deepEqual(list.body, { selections: [{ selection_key: selection.selection_key, label: selection.label }] });
  const first = await invoke(f.handler, request({ method: 'POST', body }));
  const repeated = await invoke(f.handler, request({ method: 'POST', body }));
  assert.equal(first.statusCode, 202);
  assert.deepEqual(first.body, repeated.body);
  assert.equal(f.jobs.size, 1);
  assert.equal(first.body.status, 'QUEUED');
  const read = await invoke(f.handler, request({ query: { job_id: first.body.ordinary_analysis_job_id } }));
  assert.equal(read.statusCode, 200);
  assert.deepEqual(read.body, first.body);
  const serialised = JSON.stringify(read.body);
  for (const privateValue of ['host_id', 'source_bundle_id', 'digest', 'claim_token',
    'reviewer_id', 'test-only-server-secret']) assert.equal(serialised.includes(privateValue), false);
  assert.equal(f.writes(), 2);
  const absent = await invoke(f.handler, request({ query: { job_id: `ordinary-analysis-job:${'f'.repeat(64)}` } }));
  assert.equal(absent.statusCode, 404);
});

test('web retry appends one successor and root reads resolve the latest server-owned job', async () => {
  const rootId = `ordinary-analysis-job:${'1'.repeat(64)}`;
  const childId = `ordinary-analysis-job:${'2'.repeat(64)}`;
  const failed = { ordinary_analysis_job_id: rootId,
    selection_key: `intake/${'e'.repeat(64)}`, status: 'FAILED', version: 2,
    created_at: '2026-09-06T08:00:00.000Z', updated_at: '2026-09-06T08:02:00.000Z',
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } };
  const child = { ordinary_analysis_job_id: childId, selection_key: failed.selection_key,
    retry_of_job_id: rootId, status: 'PAUSED', version: 2,
    created_at: '2026-09-06T08:03:00.000Z', updated_at: '2026-09-06T08:04:00.000Z',
    outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 23,
      total_source_units: 229 } };
  const runtime = { listSelections: () => [], enqueue() {}, read() {},
    retryFailed: async input => { assert.equal(input.failed_job_id, rootId); return child; },
    readRecoveryChain: async id => { assert.equal(id, rootId); return [failed, child]; } };
  const handler = createOrdinaryAnalysisJobHandler({ env, runtimeProvider: () => runtime });
  const recovered = await invoke(handler, request({ method: 'POST', body: {
    action: 'RETRY_FAILED', ordinary_source_intake_id: `ordinary-source-intake:${'e'.repeat(64)}`,
    failed_job_id: rootId, request_nonce: '22222222-2222-4222-8222-222222222222' } }));
  assert.equal(recovered.statusCode, 202);
  assert.deepEqual(recovered.body, child);
  const reopened = await invoke(handler, request({ query: { root_job_id: rootId } }));
  assert.deepEqual(reopened.body, { jobs: [failed, child] });
});

test('authentication, production and cross-origin checks run before any runtime access', async () => {
  let reads = 0;
  const runtimeProvider = () => { reads += 1; throw new Error('must not load'); };
  const handler = createOrdinaryAnalysisJobHandler({ env, runtimeProvider });
  assert.equal((await invoke(handler, request({ headers: {} }))).statusCode, 401);
  assert.equal((await invoke(handler, request({ method: 'POST', body,
    headers: { ...request().headers, origin: 'https://attacker.example' } }))).statusCode, 403);
  assert.equal((await invoke(handler, request({ method: 'POST', body,
    headers: { ...request().headers, 'sec-fetch-site': 'cross-site' } }))).statusCode, 403);
  for (const mode of [{ VERCEL_ENV: 'production', NODE_ENV: 'development' },
    { VERCEL_ENV: undefined, NODE_ENV: 'production' }]) {
    const hidden = createOrdinaryAnalysisJobHandler({ env: { ...env, ...mode }, runtimeProvider });
    assert.equal((await invoke(hidden, request())).statusCode, 404);
  }
  assert.equal(reads, 0);
});

test('browser cannot supply paths, profiles, claims, model settings or retry controls', async () => {
  let calls = 0;
  const handler = createOrdinaryAnalysisJobHandler({ env,
    runtimeProvider: () => { calls += 1; throw new Error('must not load'); } });
  for (const key of ['directory', 'source_url', 'host_id', 'reviewer_id', 'profile', 'model',
    'maxModelCalls', 'claim_token', 'retryFailedAttemptId']) {
    const res = await invoke(handler, request({ method: 'POST', body: { ...body, [key]: 'untrusted' } }));
    assert.equal(res.statusCode, 400);
  }
  for (const invalidBody of [null, [], 'text', { ...body, request_nonce: [] },
    { ...body, selection_key: '../outside' }, { selection_key: body.selection_key }]) {
    assert.equal((await invoke(handler, request({ method: 'POST', body: invalidBody }))).statusCode, 400);
  }
  for (const query of [{ job_id: ['x'] }, { job_id: 'not-an-id' }, { unknown: 'x' },
    { job_id: `ordinary-analysis-job:${'a'.repeat(64)}`, directory: '/tmp' }]) {
    assert.equal((await invoke(handler, request({ query }))).statusCode, 400);
  }
  assert.equal((await invoke(handler, request({ method: 'POST', body,
    query: { job_id: `ordinary-analysis-job:${'a'.repeat(64)}` } }))).statusCode, 400);
  assert.equal((await invoke(handler, request({ method: 'POST', body,
    headers: { ...request().headers, 'content-type': 'text/plain' } }))).statusCode, 415);
  assert.equal((await invoke(handler, request({ method: 'DELETE' }))).statusCode, 405);
  assert.equal(calls, 0);
});

test('development profile and role context remain server-owned for enqueue and retry', async () => {
  let calls = 0;
  const handler = createOrdinaryAnalysisJobHandler({ env,
    runtimeProvider: () => { calls += 1; throw Error('must not load'); } });
  const overrides = {
    extraction_profile: { version: '2.9.0' }, extraction_profile_identity: { version: '2.9.0' },
    extractionProfileKey: 'phase2-proposal-origin/2.9', extraction_prompt_version: '1.3.0',
    source_audit_profile: { version: '2.1.0' }, assessment_partition: 'DEVELOPMENT',
    role_source_policy: { version: 'ordinary-role-source-selection/1' },
    role_source_selection: { version: 'ordinary-role-source-selection/1', persistent_source_evidence: null },
    persistent_source_evidence: { sources: [{ quotation: 'Client-supplied role claim.' }] },
    section_context: { text: 'Client-supplied context.' }, context_text: 'Client-supplied context.',
    binding: { assessment_partition: 'DEVELOPMENT' }
  };
  const retry = { action: 'RETRY_FAILED', ordinary_source_intake_id: `ordinary-source-intake:${'e'.repeat(64)}`,
    failed_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`, request_nonce: body.request_nonce };
  for (const [key, value] of Object.entries(overrides)) {
    for (const base of [body, retry]) {
      assert.equal((await invoke(handler, request({ method: 'POST', body: { ...base, [key]: value } }))).statusCode, 400, key);
    }
    assert.equal((await invoke(handler, request({ query: { [key]: value } }))).statusCode, 400, key);
  }
  assert.equal(calls, 0);
});

test('unknown selections and private runtime errors fail closed without revealing details', async () => {
  const f = fixture();
  assert.equal((await invoke(f.handler, request({ method: 'POST',
    body: { ...body, selection_key: 'not-configured' } }))).statusCode, 422);
  assert.equal(f.writes(), 0);
  const failed = createOrdinaryAnalysisJobHandler({ env,
    runtimeProvider: () => { throw new Error('secret database credential'); } });
  const res = await invoke(failed, request());
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: 'analysis_jobs_unavailable' });
  const queued = (await invoke(f.handler, request({ method: 'POST', body }))).body;
  for (const wrong of [{ ...queued, claim_token: 'secret' },
    { ...queued, status: 'FAILED', outcome: { code: 'secret database error' } },
    { ...queued, ordinary_analysis_job_id: `ordinary-analysis-job:${'e'.repeat(64)}` }]) {
    const malformed = createOrdinaryAnalysisJobHandler({ env,
      runtimeProvider: () => ({ read: async () => wrong }) });
    assert.equal((await invoke(malformed, request({ query: {
      job_id: queued.ordinary_analysis_job_id } }))).statusCode, 503);
  }
});

test('server catalogue validates exact bindings and exposes only copied keys and labels', () => {
  const catalogue = createOrdinaryAnalysisSelectionCatalogue(JSON.stringify([selection]));
  const publicRows = catalogue.listSelections();
  publicRows[0].label = 'changed';
  assert.equal(catalogue.listSelections()[0].label, selection.label);
  const resolved = catalogue.resolve(selection.selection_key);
  resolved.host_id = 'changed';
  assert.equal(catalogue.resolve(selection.selection_key).host_id, binding.host_id);
  for (const rows of [null, [], [selection, selection], [{ ...selection, label: '' }],
    [{ ...selection, label: 'bad\nlabel' }], [{ ...selection, directory: '/tmp' }],
    [{ ...selection, binding: { ...binding, assessment_partition: 'UNKNOWN' } }],
    [{ ...selection, binding: (() => { const value = { ...binding }; delete value.assessment_partition;
      return value; })() }],
    [{ ...selection, binding: { ...binding, provider_settings_digest: 'invalid' } }]]) {
    assert.throws(() => createOrdinaryAnalysisSelectionCatalogue(JSON.stringify(rows)),
      /ORDINARY_ANALYSIS_SELECTION_CONFIG_INVALID/);
  }
  assert.throws(() => createOrdinaryAnalysisJobRuntime({ env: { ...env, VERCEL_ENV: 'production' } }),
    /ORDINARY_ANALYSIS_JOB_STORE_PRODUCTION_FORBIDDEN/);
});

test('framework route limits body size and web runtime exposes no worker methods', () => {
  const page = fs.readFileSync(path.join(__dirname, '../../pages/api/storylines/analysis-jobs.js'), 'utf8');
  assert.match(page, /sizeLimit: '2kb'/);
  assert.deepEqual(Object.keys(fixture().runtime).sort(),
    ['enqueue', 'listSelections', 'read', 'readRecoveryChain', 'retryFailed']);
  for (const name of ['ordinary-analysis-job-route.js', 'ordinary-analysis-job-runtime.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../lib/server', name), 'utf8');
    assert.doesNotMatch(source, /child_process|createCodexCli|runLocalStorylineAnalysis|ordinary-analysis-worker/);
  }
});
