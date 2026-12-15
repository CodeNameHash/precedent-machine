'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const { createOrdinarySourceIntakeHandler } = require('../lib/server/ordinary-source-intake-route');
const { createOrdinarySourceIntakeRuntime } = require('../lib/server/ordinary-source-intake-runtime');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { OUTCOME_CODES } = require('../lib/storylines/ordinary-source-intake-job');

const binding = {
  transaction_input: { target_identity: '0000000001', transaction_anchor: {
    issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
    document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'execution', version: '1.0.0', digest: 'b'.repeat(64) },
  assessment_partition: 'DEVELOPMENT'
};
const selection = { source_selection_key: 'test-proxy', label: 'Test proxy', binding };
const selectionRevision = contentId('ordinary-source-selection-revision', {
  source_selection_key: selection.source_selection_key, label: selection.label, binding });
const publicSelection = { source_selection_key: selection.source_selection_key,
  label: selection.label, source_role: binding.source_role,
  expected_source_roles: binding.expected_source_roles, selection_revision: selectionRevision };
const env = {
  VERCEL_ENV: 'preview',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben', reviewer_id: 'reviewer-ben',
    secret: 'a-long-test-only-secret-for-review' }]),
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-server-secret',
  STORYLINES_ANALYSIS_WORKER_HOST_ID: 'local-test',
  STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: JSON.stringify([selection])
};
const body = { source_selection_key: selection.source_selection_key,
  source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
  request_nonce: '11111111-1111-4111-8111-111111111111', selection_revision: selectionRevision };
const intakeId = contentId('ordinary-source-intake', { request_nonce: body.request_nonce });
const clone = value => structuredClone(value);

function request(changes = {}) {
  return { method: 'GET', query: {}, headers: {
    authorization: `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`,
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
function queued() {
  return { ordinary_source_intake_id: intakeId,
    source_selection_key: body.source_selection_key, source_url: body.source_url,
    selection_revision: selectionRevision,
    status: 'QUEUED', version: 0, created_at: '2026-09-06T12:00:00.000Z',
    updated_at: '2026-09-06T12:00:00.000Z', outcome: null };
}
function withRuntime(runtime) {
  return createOrdinarySourceIntakeHandler({ env, runtimeProvider: () => runtime });
}
function fixture() {
  const rows = new Map();
  const requests = [];
  let at = '2026-09-06T12:00:00.000Z';
  let clients = 0;
  const clientFactory = (url, key, options) => {
    clients += 1;
    assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
    assert.equal(key, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
    assert.deepEqual(options.auth,
      { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
    return createClient(url, key, { ...options, global: { fetch: async (input, init) => {
      const parsed = new URL(String(input));
      assert.equal(parsed.origin, url);
      requests.push({ pathname: parsed.pathname, method: init.method });
      let result;
      if (parsed.pathname === '/rest/v1/rpc/source_intake_ensure') {
        assert.equal(init.method, 'POST');
        const args = JSON.parse(init.body);
        assert.deepEqual(Object.keys(args).sort(), ['p_created_at', 'p_host_id', 'p_intake_request']);
        const id = args.p_intake_request.ordinary_source_intake_id;
        if (!rows.has(id)) rows.set(id, { ordinary_source_intake_id: id,
          intake_request: args.p_intake_request, host_id: args.p_host_id,
          status: 'QUEUED', version: 0, created_at: args.p_created_at, updated_at: args.p_created_at,
          claim: null, outcome: null, analysis_job_id: null });
        result = rows.get(id);
      } else {
        assert.equal(parsed.pathname, '/rest/v1/storyline_source_intakes');
        assert.equal(init.method, 'GET');
        const id = parsed.searchParams.get('ordinary_source_intake_id').slice(3);
        assert.equal(parsed.searchParams.get('ordinary_source_intake_id'), `eq.${id}`);
        result = rows.has(id) ? [rows.get(id)] : [];
      }
      return new Response(JSON.stringify(result), { status: 200,
        headers: { 'content-type': 'application/json' } });
    } } });
  };
  const runtime = createOrdinarySourceIntakeRuntime({ env, clientFactory, clock: () => at });
  return { handler: withRuntime(runtime), runtime, rows, requests, clientFactory,
    clients: () => clients, setTime(value) { at = value; } };
}

test('actual runtime and installed Supabase client queue one intake and return only copied public progress', async () => {
  const f = fixture();
  const choices = await invoke(f.handler, request());
  assert.equal(choices.statusCode, 200);
  assert.deepEqual(choices.body, { selections: [publicSelection] });
  assert.equal(f.rows.size, 0);
  assert.equal(f.requests.some(row => row.method === 'POST'), false);
  choices.body.selections[0].expected_source_roles.push('PRIVATE');
  assert.deepEqual((await invoke(f.handler, request())).body, { selections: [publicSelection] });
  const first = await invoke(f.handler, request({ method: 'POST', body }));
  f.setTime('2026-09-06T12:01:00.000Z');
  const repeated = await invoke(f.handler, request({ method: 'POST', body }));
  assert.equal(first.statusCode, 202);
  assert.deepEqual(first.body, queued());
  assert.deepEqual(repeated.body, first.body);
  assert.equal(f.rows.size, 1);
  const rebound = await invoke(f.handler, request({ method: 'POST', body: { ...body,
    selection_revision: `ordinary-source-selection-revision:${'e'.repeat(64)}` } }));
  assert.equal(rebound.statusCode, 409);
  assert.deepEqual(rebound.body, { error: 'request_changed' });
  assert.equal(f.clients(), 1);
  const read = await invoke(f.handler, request({ query: { intake_id: intakeId } }));
  assert.equal(read.statusCode, 200);
  assert.deepEqual(read.body, first.body);
  for (const secret of ['request_nonce', 'claim', 'host_id', 'binding', 'transaction_input',
    'source_policy', 'execution_policy', 'reviewer_id', env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY]) {
    assert.equal(JSON.stringify(read.body).includes(secret), false);
  }
  assert.deepEqual(f.requests.map(item => item.pathname), [
    '/rest/v1/storyline_source_intakes', '/rest/v1/rpc/source_intake_ensure',
    '/rest/v1/storyline_source_intakes', '/rest/v1/storyline_source_intakes',
    '/rest/v1/storyline_source_intakes']);
  const absent = await invoke(f.handler, request({ query: {
    intake_id: `ordinary-source-intake:${'f'.repeat(64)}` } }));
  assert.equal(absent.statusCode, 404);
  assert.deepEqual(absent.body, { error: 'intake_not_found' });
});

test('authentication, Preview visibility and same-origin checks run before runtime or client access', async () => {
  let calls = 0;
  let clients = 0;
  const runtimeProvider = () => {
    calls += 1;
    return createOrdinarySourceIntakeRuntime({ env, clientFactory: () => { clients += 1; } });
  };
  const handler = createOrdinarySourceIntakeHandler({ env, runtimeProvider });
  for (const authorization of [undefined, 'Bearer secret', 'Basic bm9wZQ==',
    `Basic ${Buffer.from('ben:wrong-secret').toString('base64')}`]) {
    const res = await invoke(handler, request({ headers: { ...request().headers, authorization } }));
    assert.equal(res.statusCode, 401);
    assert.match(res.headers['WWW-Authenticate'], /^Basic /);
  }
  for (const headers of [{ origin: 'https://attacker.example' }, { origin: undefined },
    { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
    const res = await invoke(handler, request({ method: 'POST', body,
      headers: { ...request().headers, ...headers } }));
    assert.equal(res.statusCode, 403);
  }
  for (const mode of [{ VERCEL_ENV: 'production', NODE_ENV: 'development' },
    { VERCEL_ENV: undefined, NODE_ENV: 'production' }, { VERCEL_ENV: undefined, NODE_ENV: 'test' }]) {
    const hidden = createOrdinarySourceIntakeHandler({ env: { ...env, ...mode }, runtimeProvider });
    assert.equal((await invoke(hidden, request())).statusCode, 404);
    assert.equal((await invoke(hidden, request({ method: 'POST', body }))).statusCode, 404);
  }
  assert.equal(calls, 0);
  assert.equal(clients, 0);
});

test('browser input is closed and reuses exact SEC URL rules before runtime access', async () => {
  let calls = 0;
  const handler = createOrdinarySourceIntakeHandler({ env,
    runtimeProvider: () => { calls += 1; throw new Error('must not load'); } });
  const invalid = [null, [], 'text', {}, { ...body, request_nonce: null },
    { ...body, source_selection_key: '../private' }, { ...body, source_url: undefined },
    { ...body, source_url: 'https://attacker.example/source.htm' },
    { ...body, source_url: body.source_url.replace('https:', 'http:') },
    { ...body, source_url: `${body.source_url}?private=1` },
    { ...body, source_url: body.source_url.replace('source.htm', '../source.htm') },
    { ...body, source_url: body.source_url.replace('source.htm', '%73ource.htm') }];
  for (const key of ['directory', 'binding', 'host_id', 'source_role', 'reviewer_id', 'profile',
    'model', 'maxModelCalls', 'claim_token', 'retryFailedAttemptId']) invalid.push({ ...body, [key]: 'private' });
  const symbol = { ...body }; symbol[Symbol('private')] = true; invalid.push(symbol);
  const hidden = { ...body }; Object.defineProperty(hidden, 'private', { value: true }); invalid.push(hidden);
  let getterCalls = 0;
  const accessor = { ...body };
  Object.defineProperty(accessor, 'source_url', { enumerable: true,
    get() { getterCalls += 1; return body.source_url; } });
  invalid.push(accessor);
  for (const value of invalid) {
    const res = await invoke(handler, request({ method: 'POST', body: value }));
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { error: 'invalid_request' });
  }
  for (const query of [null, false, [], { intake_id: [intakeId] }, { intake_id: 'not-an-id' },
    { unknown: 'x' }, { intake_id: intakeId, host_id: 'private' }]) {
    assert.equal((await invoke(handler, request({ query }))).statusCode, 400);
  }
  assert.equal((await invoke(handler, request({ method: 'POST', body,
    query: { intake_id: intakeId } }))).statusCode, 400);
  for (const contentType of [undefined, 'text/plain', ['application/json'], 'application/json\n']) {
    assert.equal((await invoke(handler, request({ method: 'POST', body,
      headers: { ...request().headers, 'content-type': contentType } }))).statusCode, 415);
  }
  const method = await invoke(handler, request({ method: 'DELETE' }));
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.Allow, 'GET, POST');
  assert.equal(calls, 0);
  assert.equal(getterCalls, 0);
});

test('intake client cannot select development policy or supply role context', async () => {
  let calls = 0;
  const handler = createOrdinarySourceIntakeHandler({ env,
    runtimeProvider: () => { calls += 1; throw Error('must not load'); } });
  for (const [key, value] of Object.entries({
    extraction_profile: { version: '2.9.0' }, extraction_profile_identity: { version: '2.9.0' },
    extractionProfileKey: 'phase2-proposal-origin/2.9', extraction_prompt_version: '1.3.0',
    assessment_partition: 'DEVELOPMENT', execution_policy: { version: '1.2.0' },
    role_source_policy: { version: 'ordinary-role-source-selection/1' },
    role_source_selection: { version: 'ordinary-role-source-selection/1', persistent_source_evidence: null },
    persistent_source_evidence: { sources: [{ quotation: 'Client-supplied role claim.' }] },
    section_context: { text: 'Client-supplied context.' }, context_text: 'Client-supplied context.'
  })) {
    const result = await invoke(handler, request({ method: 'POST', body: { ...body, [key]: value } }));
    assert.equal(result.statusCode, 400, key);
    assert.deepEqual(result.body, { error: 'invalid_request' });
    assert.equal((await invoke(handler, request({ query: { [key]: value } }))).statusCode, 400, key);
  }
  assert.equal(calls, 0);
});

test('unknown selection and private failures are redacted and create no source fetch', async () => {
  const f = fixture();
  const unknown = await invoke(f.handler, request({ method: 'POST',
    body: { ...body, source_selection_key: 'not-configured' } }));
  assert.equal(unknown.statusCode, 422);
  assert.deepEqual(unknown.body, { error: 'selection_unavailable' });
  assert.equal(f.rows.size, 0);
  assert.equal(f.requests.some(row => row.method === 'POST'), false);
  for (const runtimeProvider of [() => { throw new Error('private database credential'); },
    () => ({ enqueue: async () => { throw new Error('private source body'); } }),
    () => ({ enqueue: async () => { throw null; } })]) {
    const res = await invoke(createOrdinarySourceIntakeHandler({ env, runtimeProvider }),
      request({ method: 'POST', body }));
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: 'source_intakes_unavailable' });
  }
});

test('new intake rejects a missing, tampered or stale selection revision before persistence', async () => {
  for (const changedBody of [
    Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'selection_revision')),
    { ...body, selection_revision: `ordinary-source-selection-revision:${'f'.repeat(64)}` }
  ]) {
    const f = fixture();
    const result = await invoke(f.handler, request({ method: 'POST', body: changedBody }));
    assert.equal(result.statusCode, 409);
    assert.deepEqual(result.body, { error: 'selection_changed' });
    assert.equal(f.rows.size, 0);
    assert.equal(f.requests.some(row => row.method === 'POST'), false);
  }
});

test('GET and POST refuse malformed public state or any private field in runtime replies', async () => {
  const invalid = [null, undefined, [], { ...queued(), claim: null },
    { ...queued(), request_nonce: body.request_nonce }, { ...queued(), binding },
    { ...queued(), source_url: undefined }, { ...queued(), source_url: 'https://attacker.example' },
    { ...queued(), source_selection_key: 1 }, { ...queued(), version: '0' },
    { ...queued(), status: 'MADE_UP' }, { ...queued(), status: 'FETCH_RESERVED' },
    { ...queued(), version: 1 }, { ...queued(), outcome: { code: 'private' } },
    { ...queued(), updated_at: '2026-09-06T12:00:01.000Z' },
    { ...queued(), created_at: '2026-02-30T12:00:00.000Z' },
    { ...queued(), updated_at: '2026-09-06T11:59:59.000Z' },
    { ...queued(), status: 'FAILED', version: 99, outcome: { code: OUTCOME_CODES.FAILED[0] } },
    { ...queued(), status: 'FAILED', version: 2, outcome: { code: 'private database error' } },
    { ...queued(), status: 'RECOVERY_REQUIRED', version: 2,
      outcome: { code: OUTCOME_CODES.FAILED[0] } },
    { ...queued(), status: 'ANALYSIS_ENQUEUED', version: 2 },
    { ...queued(), analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}` }];
  const symbol = queued(); symbol[Symbol('private')] = true; invalid.push(symbol);
  const hidden = queued(); Object.defineProperty(hidden, 'private', { value: 'secret' }); invalid.push(hidden);
  let getterCalls = 0;
  const accessor = queued();
  Object.defineProperty(accessor, 'status', { enumerable: true,
    get() { getterCalls += 1; return 'QUEUED'; } });
  invalid.push(accessor);
  const outcome = { code: OUTCOME_CODES.FAILED[0] };
  Object.defineProperty(outcome, 'secret', { value: 'private' });
  invalid.push({ ...queued(), status: 'FAILED', version: 2, outcome });
  for (const value of invalid) {
    const handler = withRuntime({ read: async () => value, enqueue: async () => value });
    const read = await invoke(handler, request({ query: { intake_id: intakeId } }));
    assert.equal(read.statusCode, value === null ? 404 : 503);
    const post = await invoke(handler, request({ method: 'POST', body }));
    assert.equal(post.statusCode, 503);
    assert.deepEqual(post.body, { error: 'source_intakes_unavailable' });
  }
  assert.equal(getterCalls, 0);
});

test('valid public recovery and final outcomes retain their exact bounded state and linked analysis ID', async () => {
  const cases = [{ ...queued(), status: 'FETCH_RESERVED', version: 1 },
    ...Object.entries(OUTCOME_CODES).flatMap(([status, codes]) => codes.flatMap(code =>
      (status === 'RECOVERY_REQUIRED' ? [2] : [2, 3]).map(version =>
        ({ ...queued(), status, version, outcome: { code } })))),
    ...[2, 3].map(version => ({ ...queued(), status: 'ANALYSIS_ENQUEUED', version,
      analysis_job_id: `ordinary-analysis-job:${'a'.repeat(64)}` }))];
  for (const value of cases) {
    const handler = withRuntime({ read: async () => value, enqueue: async () => value });
    const res = await invoke(handler, request({ query: { intake_id: intakeId } }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, value);
    assert.notEqual(res.body, value);
    if (value.outcome) assert.notEqual(res.body.outcome, value.outcome);
    assert.deepEqual((await invoke(handler, request({ method: 'POST', body }))).body, value);
  }
});

test('POST replies must bind to the original nonce, choice and URL even across an asynchronous runtime load', async () => {
  for (const wrong of [{ ...queued(), ordinary_source_intake_id: `ordinary-source-intake:${'e'.repeat(64)}` },
    { ...queued(), source_selection_key: 'another-choice' },
    { ...queued(), source_url: body.source_url.replace('source.htm', 'other.htm') },
    { ...queued(), selection_revision: `ordinary-source-selection-revision:${'e'.repeat(64)}` }]) {
    const res = await invoke(withRuntime({ enqueue: async () => wrong }), request({ method: 'POST', body }));
    assert.equal(res.statusCode, 503);
  }
  const wrongId = withRuntime({ read: async () => ({ ...queued(),
    ordinary_source_intake_id: `ordinary-source-intake:${'e'.repeat(64)}` }) });
  assert.equal((await invoke(wrongId, request({ query: { intake_id: intakeId } }))).statusCode, 503);
  const mutable = clone(body);
  const handler = createOrdinarySourceIntakeHandler({ env, runtimeProvider: async () => {
    mutable.source_url = body.source_url.replace('source.htm', 'other.htm');
    mutable.request_nonce = '22222222-2222-4222-8222-222222222222';
    return { enqueue: async value => { assert.deepEqual(value, body); return queued(); } };
  } });
  assert.equal((await invoke(handler, request({ method: 'POST', body: mutable }))).statusCode, 202);
});

test('source choices refuse private fields, malformed roles and hidden or executable array members', async () => {
  const bad = [null, [], [publicSelection, publicSelection],
    [{ ...publicSelection, binding }], [{ ...publicSelection, source_selection_key: undefined }],
    [{ ...publicSelection, label: '' }], [{ ...publicSelection, label: 'private\nlabel' }],
    [{ ...publicSelection, source_role: 'unknown' }],
    [{ ...publicSelection, expected_source_roles: [] }],
    [{ ...publicSelection, expected_source_roles: ['MERGER_PROXY_PRELIMINARY'] }],
    [{ ...publicSelection, expected_source_roles: ['MERGER_PROXY_DEFINITIVE', 'MERGER_PROXY_DEFINITIVE'] }]];
  const hidden = [clone(publicSelection)]; hidden[Symbol('private')] = 'secret'; bad.push(hidden);
  const sparse = [clone(publicSelection)]; sparse.length = 2; bad.push(sparse);
  let getterCalls = 0;
  const inherited = [clone(publicSelection)];
  Object.setPrototypeOf(inherited, { get map() { getterCalls += 1; return Array.prototype.map; } });
  bad.push(inherited);
  const accessor = [clone(publicSelection)];
  Object.defineProperty(accessor[0], 'label', { enumerable: true,
    get() { getterCalls += 1; return 'private'; } });
  bad.push(accessor);
  const roles = [clone(publicSelection)];
  roles[0].expected_source_roles[Symbol('private')] = true;
  bad.push(roles);
  for (const rows of bad) {
    const res = await invoke(withRuntime({ listSelections: () => rows }), request());
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: 'source_intakes_unavailable' });
  }
  assert.equal(getterCalls, 0);
});

test('framework route has a 2kb JSON limit and web runtime exposes only list, enqueue and read', () => {
  const page = fs.readFileSync(path.join(__dirname, '../../pages/api/storylines/source-intakes.js'), 'utf8');
  assert.match(page, /bodyParser: \{ sizeLimit: '2kb' \}/);
  assert.match(page, /export default route\.createOrdinarySourceIntakeHandler\(\)/);
  assert.deepEqual(Object.keys(fixture().runtime).sort(), ['enqueue', 'listSelections', 'read']);
  for (const name of ['ordinary-source-intake-route.js', 'ordinary-source-intake-runtime.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../lib/server', name), 'utf8');
    assert.doesNotMatch(source, /child_process|createCodexCli|runLocalStorylineAnalysis|ordinary-source-intake-worker/);
  }
});
