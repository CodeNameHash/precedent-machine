'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createBearerCaller, isFinished, runLinks, submitDeal } = require('../lib/product/submit-deal');

const RUN = '11111111-2222-4333-8444-555555555555';
const URL_OK = 'https://www.sec.gov/Archives/edgar/data/1/000000000000000001/ex2-1.htm';

function fakeServer(script) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    const next = script(method, path, calls);
    if (next instanceof Error) throw next;
    return next;
  };
  return { call, calls };
}

test('submits the intake, wakes the worker and returns without waiting', async () => {
  const server = fakeServer((method, path) => {
    if (path === '/api/product/intake') return { run_id: RUN, generation: 0, status: 'QUEUED', stage: 'SOURCE' };
    if (path === `/api/product/analysis/${RUN}/run`) return { status: 'RUNNING', execution_mode: 'HOSTED' };
    throw new Error(`unexpected ${method} ${path}`);
  });
  const result = await submitDeal({ call: server.call, url: URL_OK });
  assert.equal(result.run_id, RUN);
  assert.equal(result.status, 'RUNNING');
  assert.deepEqual(server.calls.map((c) => `${c.method} ${c.path}`), ['POST /api/product/intake', `POST /api/product/analysis/${RUN}/run`]);
  const intake = server.calls[0].body;
  assert.equal(intake.url, URL_OK);
  assert.equal(intake.explicitGeneration, 0);
  assert.equal(intake.maxAttempts, 3);
  assert.match(intake.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.equal('provider' in intake, false);
  assert.equal('schemaVersion' in intake, false, 'the server chooses the schema');
});

test('refuses a URL that is not an SEC exhibit before any request', async () => {
  const server = fakeServer(() => { throw new Error('no call expected'); });
  await assert.rejects(submitDeal({ call: server.call, url: 'https://example.com/a.htm' }), TypeError);
  assert.equal(server.calls.length, 0);
});

test('with wait, confirms identity once when asked, wakes again and stops at READY', async () => {
  const states = [
    { status: 'RUNNING', stage: 'DOCUMENT_IDENTITY_REVIEW' },
    { status: 'RUNNING', stage: 'EXTRACTION', progress: { completed: 1, total: 4, failed: 0 } },
    { status: 'READY', stage: 'REVIEW' },
  ];
  const server = fakeServer((method, path) => {
    if (path === '/api/product/intake') return { run_id: RUN, generation: 0, status: 'QUEUED' };
    if (path.endsWith('/run')) return { status: 'RUNNING' };
    if (path.endsWith('/identity')) return { status: 'RUNNING' };
    if (method === 'GET') return states.shift();
    throw new Error(`unexpected ${method} ${path}`);
  });
  const result = await submitDeal({ call: server.call, url: URL_OK, wait: true, confirmIdentity: true, sleep: async () => {} });
  assert.equal(result.status, 'READY');
  assert.equal(result.identity_confirmed, true);
  assert.equal(server.calls.filter((c) => c.path.endsWith('/run')).length, 2);
  assert.equal(server.calls.filter((c) => c.path.endsWith('/identity')).length, 1);
});

test('with wait but no confirmation, stops at identity review', async () => {
  const server = fakeServer((method, path) => {
    if (path === '/api/product/intake') return { run_id: RUN, generation: 0, status: 'QUEUED' };
    if (path.endsWith('/run')) return { status: 'RUNNING' };
    if (method === 'GET') return { status: 'RUNNING', stage: 'DOCUMENT_IDENTITY_REVIEW' };
    throw new Error(`unexpected ${method} ${path}`);
  });
  const result = await submitDeal({ call: server.call, url: URL_OK, wait: true, sleep: async () => {} });
  assert.equal(result.stage, 'DOCUMENT_IDENTITY_REVIEW');
  assert.equal(server.calls.some((c) => c.path.endsWith('/identity')), false);
});

test('a FAILED run with sections still running is not finished', () => {
  assert.equal(isFinished({ status: 'FAILED', progress: { running: 1 } }), false);
  assert.equal(isFinished({ status: 'FAILED', progress: { running: 0 } }), true);
  assert.equal(isFinished({ status: 'RUNNING' }), false);
});

test('the bearer caller sends the token and names a busy sandbox pool', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return { ok: false, status: 503, text: async () => JSON.stringify({ error: 'PRODUCT_SANDBOX_POOL_BUSY', sandboxes: [{ sandbox_name: 'w1', run_id: RUN, run_status: 'RUNNING' }] }) };
  };
  const call = createBearerCaller({ baseUrl: 'https://deploy.example/', token: 't'.repeat(40), fetchImpl });
  await assert.rejects(call('POST', `/api/product/analysis/${RUN}/run`, {}), /503: PRODUCT_SANDBOX_POOL_BUSY \(w1: run .* RUNNING\)/);
  assert.equal(seen[0].url, `https://deploy.example/api/product/analysis/${RUN}/run`);
  assert.equal(seen[0].init.headers.authorization, `Bearer ${'t'.repeat(40)}`);
  assert.equal(seen[0].init.headers['x-pm-csrf'], undefined, 'a bearer request needs no CSRF marker');
  assert.throws(() => createBearerCaller({ baseUrl: 'https://x', token: '' }), TypeError);
});

test('run links point at the pages production serves', () => {
  assert.deepEqual(runLinks('https://deploy.example/', RUN), {
    status: `https://deploy.example/review?productRun=${RUN}`,
    review: `https://deploy.example/review/product/${RUN}`,
    provisions: `https://deploy.example/review/product/${RUN}/provisions`,
  });
});
