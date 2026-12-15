'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

const { createScopedTrustPageLoader, createScopedTrustReportHandler, projectScopedTrustResult }
  = require('../lib/server/scoped-trust-report');

const JOB_ID = `ordinary-analysis-job:${'a'.repeat(64)}`;
const RUN_ID = `analysis-run:${'b'.repeat(64)}`;
const SNAPSHOT_ID = `analysis-snapshot:${'c'.repeat(64)}`;
const RELEASE_ID = `storyline-release:${'d'.repeat(64)}`;
const AUTH_ENV = {
  NODE_ENV: 'production',
  VERCEL_ENV: 'preview',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{
    login: 'ben', reviewer_id: 'lawyer-ben', secret: 'a-secure-secret-with-24-chars'
  }])
};

function request(query = { job_id: JOB_ID }, overrides = {}) {
  return {
    method: 'GET', query,
    headers: { authorization: `Basic ${Buffer.from('ben:a-secure-secret-with-24-chars').toString('base64')}` },
    ...overrides
  };
}

function response() {
  return {
    statusCode: null, body: null, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function draftResult() {
  return {
    state: 'READY', ordinary_analysis_job_id: JOB_ID,
    analysis_run_id: RUN_ID, analysis_snapshot_id: SNAPSHOT_ID,
    result: {
      schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: RUN_ID },
      scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
      analysis_snapshot_id: SNAPSHOT_ID, status: 'ready', release: null,
      facts: [], proposals: [], execution_coverage: {
        status: 'PARTIAL', processed_source_unit_ids: ['source-unit:one'],
        failed_source_unit_ids: ['source-unit:two'],
        source_gaps: [{ source_unit_id: 'source-unit:two', reason: 'MODEL_FAILED' }]
      },
      trust: { excluded_items: [{ candidate_id: 'candidate:one', review_state: 'PROPOSED' }],
        legal_meaning_state: 'PROPOSED' },
      candidate_exclusions: [{ candidate_exclusion_id: 'candidate-exclusion:one',
        validation_error: 'VALUE_INVALID' }],
      evidence_span_ids: []
    }
  };
}

function loadPage(serverOverride = null) {
  const filename = path.resolve(__dirname, '../../pages/storylines/trust.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = request => {
    if (request === '../../storylines/components/chrome/Shell') {
      return function Shell({ children }) { return React.createElement('main', null, children); };
    }
    if (request === '../../storylines/components/chrome/EmptyState') {
      return function EmptyState({ title, reason }) {
        return React.createElement('div', null, `${title}: ${reason}`);
      };
    }
    if (request === '../../storylines/lib/server/scoped-trust-report.js' && serverOverride) {
      return serverOverride;
    }
    return originalRequire(request);
  };
  loaded._compile(code, filename);
  return loaded.exports;
}

test('trust page retains one result runtime across repeated reads', async () => {
  let creations = 0;
  let reads = 0;
  const load = createScopedTrustPageLoader({ env: AUTH_ENV, runtimeProvider() {
    creations += 1;
    return { async read() { reads += 1; return draftResult(); } };
  } });
  const first = { req: request(), res: response(), query: { job_id: JOB_ID } };
  const second = { req: request(), res: response(), query: { job_id: JOB_ID } };
  assert.equal((await load(first)).props.report.status, 'ready');
  assert.equal((await load(second)).props.report.status, 'ready');
  assert.equal(creations, 1);
  assert.equal(reads, 2);
});

test('trust API reads one job-bound draft scope and returns only saved trust evidence', async () => {
  const calls = [];
  const handler = createScopedTrustReportHandler({ env: AUTH_ENV,
    runtimeProvider: () => ({ async read(input) { calls.push(input); return draftResult(); } }) });
  const res = response();
  await handler(request(), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [{ job_id: JOB_ID }]);
  assert.deepEqual(res.body, {
    schema: 'storylines-scoped-trust-report/1.0.0',
    read_scope: { analysis_run_id: RUN_ID }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:test', analysis_snapshot_id: SNAPSHOT_ID,
    status: 'ready', release: null,
    execution_coverage: draftResult().result.execution_coverage,
    recorded_exclusions: {
      trust_excluded_items: draftResult().result.trust.excluded_items,
      extraction_exclusions: draftResult().result.candidate_exclusions
    },
    provenance: { machine_draft: true, reviewed_release: false, human_review_scope: null },
    trust: draftResult().result.trust
  });
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
});

test('trust API and page loader use stored trust and only exact historical state falls back',
  async () => {
    const stored = projectScopedTrustResult(draftResult(), { job_id: JOB_ID });
    let legacyReads = 0;
    const serving = { async readTrust() { return { state: 'READY',
      ordinary_analysis_job_id: JOB_ID, analysis_run_id: RUN_ID,
      analysis_snapshot_id: SNAPSHOT_ID, result: structuredClone(stored) }; } };
    const dependencies = { env: AUTH_ENV, servingRuntimeProvider: () => serving,
      runtimeProvider: () => ({ async read() { legacyReads++; return draftResult(); } }) };
    const api = createScopedTrustReportHandler(dependencies);
    const apiResponse = response();
    await api(request(), apiResponse);
    assert.equal(apiResponse.statusCode, 200);
    assert.deepEqual(apiResponse.body, stored);
    assert.equal(legacyReads, 0);

    const loader = createScopedTrustPageLoader(dependencies);
    const page = await loader({ req: request(), res: response(), query: { job_id: JOB_ID } });
    assert.deepEqual(page.props.report, stored);
    assert.equal(legacyReads, 0);

    serving.readTrust = async () => ({ state: 'HISTORICAL_NO_ATTACHMENT',
      ordinary_analysis_job_id: JOB_ID });
    const legacyResponse = response();
    await api(request(), legacyResponse);
    assert.equal(legacyResponse.statusCode, 200);
    assert.equal(legacyReads, 1);
    serving.readTrust = async () => ({ state: 'HISTORICAL_NO_ATTACHMENT',
      ordinary_analysis_job_id: `ordinary-analysis-job:${'f'.repeat(64)}` });
    const rebound = response();
    await api(request(), rebound);
    assert.equal(rebound.statusCode, 503);
    assert.equal(legacyReads, 1);
    serving.readTrust = async () => null;
    const rawNull = response();
    await api(request(), rawNull);
    assert.equal(rawNull.statusCode, 503);
    assert.equal(legacyReads, 1);
    const nullPage = await loader({ req: request(), res: response(),
      query: { job_id: JOB_ID } });
    assert.equal(nullPage.props.errorCode, 'trust_unavailable');
    assert.equal(legacyReads, 1);
  });

test('stored trust is closed and invalid serving data never invokes legacy fallback', async () => {
  const stored = projectScopedTrustResult(draftResult(), { job_id: JOB_ID });
  let legacyReads = 0;
  const invokeStored = async change => {
    const result = structuredClone(stored); change(result);
    const handler = createScopedTrustReportHandler({ env: AUTH_ENV,
      servingRuntimeProvider: () => ({ async readTrust() { return { state: 'READY',
        ordinary_analysis_job_id: JOB_ID, analysis_run_id: RUN_ID,
        analysis_snapshot_id: SNAPSHOT_ID, result }; } }),
      runtimeProvider: () => ({ async read() { legacyReads++; return draftResult(); } }) });
    const res = response(); await handler(request(), res); return res;
  };
  for (const change of [row => { row.extra = true; },
    row => { row.read_scope.analysis_run_id = `analysis-run:${'f'.repeat(64)}`; },
    row => { row.provenance.machine_draft = false; },
    row => { row.trust.request_binding = {}; }]) {
    assert.equal((await invokeStored(change)).statusCode, 503);
  }
  assert.equal(legacyReads, 0);

  for (const [analysis_run_id, analysis_snapshot_id] of [
    ['bad', SNAPSHOT_ID], [RUN_ID, 'bad']
  ]) {
    const matched = structuredClone(stored);
    matched.read_scope.analysis_run_id = analysis_run_id;
    matched.analysis_snapshot_id = analysis_snapshot_id;
    const handler = createScopedTrustReportHandler({ env: AUTH_ENV,
      servingRuntimeProvider: () => ({ async readTrust() { return { state: 'READY',
        ordinary_analysis_job_id: JOB_ID, analysis_run_id, analysis_snapshot_id,
        result: structuredClone(matched) }; } }),
      runtimeProvider: () => ({ async read() { legacyReads++; return draftResult(); } }) });
    const res = response(); await handler(request(), res);
    assert.equal(res.statusCode, 503);
    const pageRes = response();
    const page = await createScopedTrustPageLoader({ env: AUTH_ENV,
      servingRuntimeProvider: () => ({ async readTrust() { return { state: 'READY',
        ordinary_analysis_job_id: JOB_ID, analysis_run_id, analysis_snapshot_id,
        result: structuredClone(matched) }; } }),
      runtimeProvider: () => ({ async read() { legacyReads++; return draftResult(); } }) })({
      req: request(), res: pageRes, query: { job_id: JOB_ID } });
    assert.equal(pageRes.statusCode, 503);
    assert.equal(page.props.errorCode, 'trust_unavailable');
  }
  assert.equal(legacyReads, 0);
});

test('default trust API and page loader construct the serving runtime', async () => {
  const originalLoad = Module._load;
  let calls = 0;
  try {
    Module._load = function load(requestName, parent, isMain) {
      if (requestName === './ordinary-analysis-serving-read-runtime'
        && parent?.filename.endsWith('scoped-trust-report.js')) {
        return { createOrdinaryAnalysisServingReadRuntime() { return {
          async readTrust() { calls++; return { state: 'NOT_FOUND' }; }
        }; } };
      }
      return originalLoad(requestName, parent, isMain);
    };
    const apiResponse = response();
    await createScopedTrustReportHandler({ env: AUTH_ENV })(request(), apiResponse);
    assert.equal(apiResponse.statusCode, 404);
    const page = await createScopedTrustPageLoader({ env: AUTH_ENV })({ req: request(),
      res: response(), query: { job_id: JOB_ID } });
    assert.deepEqual(page, { notFound: true });
    assert.equal(calls, 2);
  } finally { Module._load = originalLoad; }
});

test('trust API preserves one reviewed scope and its direct human-review provenance', async () => {
  const value = draftResult();
  value.result.read_scope = { storyline_release_id: RELEASE_ID };
  value.result.scope_kind = 'STORYLINE_RELEASE';
  value.result.release = {
    analysis_snapshot_id: SNAPSHOT_ID, parent_release_id: null,
    published_at: '2026-09-08T00:00:00.000Z', published_by: 'lawyer-ben',
    release_state: 'REVIEWED', reviewed_snapshot_id: `reviewed-snapshot:${'e'.repeat(64)}`,
    storyline_release_id: RELEASE_ID, transaction_id: 'transaction:test'
  };
  value.result.trust.human_review_scope = {
    coverage_state: 'PARTIAL', legal_coverage_confirmed: false,
    absence_confirmed: false, qualification_effect: 'NONE'
  };
  const calls = [];
  const handler = createScopedTrustReportHandler({ env: AUTH_ENV,
    runtimeProvider: () => ({ async read(input) { calls.push(input); return value; } }) });
  const res = response();
  await handler(request({ job_id: JOB_ID, storyline_release_id: RELEASE_ID }), res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [{ job_id: JOB_ID, storyline_release_id: RELEASE_ID }]);
  assert.deepEqual(res.body.read_scope, { storyline_release_id: RELEASE_ID });
  assert.equal(res.body.provenance.machine_draft, false);
  assert.equal(res.body.provenance.reviewed_release, true);
  assert.deepEqual(res.body.provenance.human_review_scope,
    value.result.trust.human_review_scope);
  assert.equal(Object.hasOwn(res.body.release, 'published_by'), false);
  value.result.schema = 'storylines-read-scope/2.0.0';
  value.result.trust.human_review_scope.included_lawyer_fact_ids = [`lawyer-authored-fact:${'a'.repeat(64)}`];
  const versionTwo = response();
  await handler(request({ job_id: JOB_ID, storyline_release_id: RELEASE_ID }), versionTwo);
  assert.equal(versionTwo.statusCode, 200);
  assert.deepEqual(versionTwo.body.provenance.human_review_scope,
    value.result.trust.human_review_scope);
  const invalidDraft = draftResult();
  invalidDraft.result.schema = 'storylines-read-scope/2.0.0';
  assert.throws(() => projectScopedTrustResult(invalidDraft, { job_id: JOB_ID }), /SCOPED_TRUST_RESULT_INVALID/);
});

test('trust API refuses legacy scope and guards authentication and environment before data access', async () => {
  let runtimeReads = 0;
  const runtimeProvider = () => {
    runtimeReads += 1;
    return { async read() { throw new Error('MUST_NOT_READ'); } };
  };
  for (const [env, req, status, error] of [
    [AUTH_ENV, request({ deal_id: 'legacy-deal' }), 400, 'invalid_request'],
    [AUTH_ENV, request({ job_id: JOB_ID }, { headers: {} }), 401, 'authentication_required'],
    [{ ...AUTH_ENV, VERCEL_ENV: 'production' }, request(), 404, 'not_found'],
    [{ ...AUTH_ENV, VERCEL_ENV: 'production', NODE_ENV: 'development' },
      request(), 404, 'not_found']
  ]) {
    const res = response();
    await createScopedTrustReportHandler({ env, runtimeProvider,
      servingRuntimeProvider: runtimeProvider })(req, res);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, { error });
  }
  assert.equal(runtimeReads, 0);
});

test('trust API returns fixed errors and never exposes runtime messages', async () => {
  const res = response();
  await createScopedTrustReportHandler({ env: AUTH_ENV,
    runtimeProvider: () => ({ async read() { throw new Error('secret database detail'); } })
  })(request(), res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: 'trust_unavailable' });
  assert.doesNotMatch(JSON.stringify(res.body), /secret|database/i);
});

test('trust API refuses a release body that does not match the selected saved scope', async () => {
  const value = draftResult();
  value.result.read_scope = { storyline_release_id: RELEASE_ID };
  value.result.scope_kind = 'STORYLINE_RELEASE';
  value.result.release = {
    analysis_snapshot_id: SNAPSHOT_ID, parent_release_id: null,
    published_at: '2026-09-08T00:00:00.000Z', published_by: 'lawyer-ben',
    release_state: 'REVIEWED', reviewed_snapshot_id: `reviewed-snapshot:${'e'.repeat(64)}`,
    storyline_release_id: `storyline-release:${'f'.repeat(64)}`,
    transaction_id: 'transaction:test'
  };
  const res = response();
  await createScopedTrustReportHandler({ env: AUTH_ENV,
    runtimeProvider: () => ({ async read() { return value; } })
  })(request({ job_id: JOB_ID, storyline_release_id: RELEASE_ID }), res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: 'trust_unavailable' });
});

test('trust API refuses contradictory draft and release bodies', async () => {
  const releaseQuery = { job_id: JOB_ID, storyline_release_id: RELEASE_ID };
  const missingRelease = draftResult();
  missingRelease.result.read_scope = { storyline_release_id: RELEASE_ID };
  missingRelease.result.scope_kind = 'STORYLINE_RELEASE';
  const draftWithRelease = draftResult();
  draftWithRelease.result.release = {
    analysis_snapshot_id: SNAPSHOT_ID, parent_release_id: null,
    published_at: '2026-09-08T00:00:00.000Z', published_by: 'lawyer-ben',
    release_state: 'REVIEWED', reviewed_snapshot_id: `reviewed-snapshot:${'e'.repeat(64)}`,
    storyline_release_id: RELEASE_ID, transaction_id: 'transaction:test'
  };
  for (const [query, value] of [[releaseQuery, missingRelease],
    [{ job_id: JOB_ID }, draftWithRelease]]) {
    const res = response();
    await createScopedTrustReportHandler({ env: AUTH_ENV,
      runtimeProvider: () => ({ async read() { return value; } })
    })(request(query), res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: 'trust_unavailable' });
  }
});

test('trust page loader applies the same private guard and scoped projection', async () => {
  const headers = {};
  const res = { statusCode: null, setHeader(name, value) { headers[name] = value; } };
  const load = createScopedTrustPageLoader({ env: AUTH_ENV,
    runtimeProvider: () => ({ async read() { return draftResult(); } }) });
  const loaded = await load({ req: request(), res, query: { job_id: JOB_ID } });
  assert.equal(res.statusCode, null);
  assert.equal(loaded.props.errorCode, null);
  assert.deepEqual(loaded.props.report.read_scope, { analysis_run_id: RUN_ID });
  assert.equal(headers['Cache-Control'], 'private, no-store, max-age=0');

  let reads = 0;
  const guarded = createScopedTrustPageLoader({ env: AUTH_ENV,
    runtimeProvider: () => { reads += 1; return { read() {} }; } });
  const deniedRes = { statusCode: null, setHeader() {} };
  const denied = await guarded({ req: request({}, { headers: {} }), res: deniedRes, query: {} });
  assert.equal(deniedRes.statusCode, 401);
  assert.deepEqual(denied.props, { report: null, errorCode: 'authentication_required' });
  assert.equal(reads, 0);
});

test('trust page renders saved scope and recorded limits without legacy calculations', () => {
  const { ScopedTrustReportView } = loadPage();
  const selected = { job_id: JOB_ID };
  const report = projectFromDraft(selected);
  const html = renderToStaticMarkup(React.createElement(ScopedTrustReportView, {
    report, errorCode: null
  }));
  assert.match(html, /Selected saved scope/);
  assert.match(html, /data-testid="scoped-trust-report"/);
  assert.match(html, /max-width:calc\(100vw - 2 \* var\(--mtx-space-3\)\)/);
  assert.match(html, /display:block;max-width:100%;white-space:normal;overflow-wrap:anywhere/);
  assert.match(html, new RegExp(RUN_ID));
  assert.match(html, /PARTIAL/);
  assert.match(html, /processing status/i);
  assert.match(html, /does not mean that the facts are complete/i);
  assert.match(html, /1 processed source unit/);
  assert.match(html, /1 failed source unit/);
  assert.match(html, /1 trust exclusion recorded/);
  assert.match(html, /1 extraction exclusion recorded/);
  assert.match(html, /legal_meaning_state/);
  assert.match(html, /candidate:one/);
  assert.match(html, /review_state/);
  assert.match(html, /<details/);
  assert.match(html, /<summary style="overflow-wrap:anywhere"/);
  assert.match(html, /white-space:break-spaces;overflow-wrap:anywhere;max-width:100%/);
  assert.match(html, /does not prove that no other issue exists/i);
  assert.doesNotMatch(html, /quotes verified|chain intact|revision law|active release/i);
});

function projectFromDraft(selected) {
  const { projectScopedTrustResult } = require('../lib/server/scoped-trust-report');
  return projectScopedTrustResult(draftResult(), selected);
}
