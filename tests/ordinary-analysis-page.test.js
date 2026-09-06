const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

function loadPage() {
  const filename = path.resolve(__dirname, '../pages/admin/storyline-analysis.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

test('client page compilation excludes the server authentication dependency', () => {
  const filename = path.resolve(__dirname, '../pages/admin/storyline-analysis.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  assert.doesNotMatch(code, /phase1b-review-route|resolveServerPage/);
});

test('ordinary page has one human source action and no review workflow', () => {
  const { AnalysisPageView } = loadPage();
  const html = renderToStaticMarkup(React.createElement(AnalysisPageView, {
    selections: [{ selection_key: 'metsera-disclosure-2.1', label: 'Metsera / Pfizer filing' }],
    job: null, message: 'Ready to start.', busy: false, requestStateReady: true,
    hasSavedRequest: false, onStart() {}, onCheck() {}
  }));
  assert.match(html, /Metsera \/ Pfizer filing/);
  assert.match(html, />Start analysis</);
  assert.equal((html.match(/<button/g) || []).length, 1);
  for (const text of ['Accept', 'Reject', 'Review each fact', 'profile', 'model']) {
    assert.doesNotMatch(html, new RegExp(text, 'i'));
  }
});

test('uncertain and invalid saved requests cannot silently mint a new request', () => {
  const { AnalysisPageView } = loadPage();
  const base = { selections: [{ selection_key: 'metsera-disclosure-2.1',
    label: 'Metsera / Pfizer filing' }], job: null, busy: false, stopped: true,
  onStart() {}, onCheck() {} };
  const uncertain = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true,
    message: '', error: 'The submission result is uncertain.' }));
  assert.doesNotMatch(uncertain, />Start analysis</);
  assert.doesNotMatch(uncertain, /Clear saved request/);
  assert.match(uncertain, />Retry saved request</);
  const statusRetry = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true,
    savedJobId: `ordinary-analysis-job:${'a'.repeat(64)}`,
    message: '', error: 'Saved analysis status is unavailable.' }));
  assert.match(statusRetry, />Check status</);
  assert.doesNotMatch(statusRetry, />Retry saved request</);
  const invalid = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: false, hasSavedRequest: false, stopped: false,
    message: '', error: 'Saved browser state is invalid.', onClear() {} }));
  assert.doesNotMatch(invalid, />Start analysis</);
  assert.match(invalid, />Reset invalid saved state</);
  const unreadable = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: false, hasSavedRequest: false, stopped: false,
    message: '', error: 'Saved browser state could not be read.', onRetryStorage() {} }));
  assert.doesNotMatch(unreadable, />Start analysis</);
  assert.match(unreadable, />Retry saved state</);
  const ready = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true,
    savedJobId: `ordinary-analysis-job:${'a'.repeat(64)}`,
    job: { status: 'READY' }, message: 'The saved result has not been delivered yet.' }));
  assert.doesNotMatch(ready, />Start new analysis</);
  assert.match(ready, />Check status</);
  const failed = renderToStaticMarkup(React.createElement(AnalysisPageView, { ...base,
    requestStateReady: true, hasSavedRequest: true, stopped: false,
    job: { status: 'FAILED' }, message: 'Analysis failed.' }));
  assert.match(failed, />Start new analysis</);
});

test('browser storage helpers fail closed, retain saved bytes and recover', () => {
  const { persistNewBrowserRequest, readStoredBrowserRequest, removeStoredBrowserRequest } = loadPage();
  let value = null;
  let setFailures = 1;
  let getFailures = 1;
  let removeFailures = 1;
  const storage = {
    getItem() { if (getFailures-- > 0) throw new Error('blocked'); return value; },
    setItem(_key, next) { if (setFailures-- > 0) throw new Error('full'); value = next; },
    removeItem() { if (removeFailures-- > 0) throw new Error('blocked'); value = null; }
  };
  const nonceFactory = () => '11111111-1111-4111-8111-111111111111';
  assert.throws(() => persistNewBrowserRequest(storage, 'metsera-disclosure-2.1', nonceFactory),
    /STORAGE_WRITE_FAILED/);
  assert.equal(value, null);
  const saved = persistNewBrowserRequest(storage, 'metsera-disclosure-2.1', nonceFactory);
  assert.equal(JSON.parse(value).request_nonce, saved.request_nonce);
  assert.throws(() => readStoredBrowserRequest(storage), /STORAGE_READ_FAILED/);
  assert.deepEqual(readStoredBrowserRequest(storage), saved);
  assert.throws(() => removeStoredBrowserRequest(storage), /STORAGE_REMOVE_FAILED/);
  assert.equal(value, JSON.stringify(saved));
  removeStoredBrowserRequest(storage);
  assert.equal(value, null);
});

test('persisted request and polling helpers fail closed and use capped backoff', () => {
  const { parseStoredRequest, pollDelay, statusMessage } = loadPage();
  const saved = { schema: 'storylines-ordinary-analysis-browser-request/1.0.0',
    selection_key: 'metsera-disclosure-2.1',
    request_nonce: '11111111-1111-4111-8111-111111111111', job_id: null };
  assert.deepEqual(parseStoredRequest(JSON.stringify(saved)), saved);
  assert.throws(() => parseStoredRequest(JSON.stringify({ ...saved, extra: true })),
    /BROWSER_STATE_INVALID/);
  assert.throws(() => parseStoredRequest('{'), /BROWSER_STATE_INVALID/);
  assert.deepEqual([0, 1, 2, 3, 4, 40].map(pollDelay), [1000, 2000, 4000, 8000, 15000, 15000]);
  assert.equal(statusMessage({ status: 'PAUSED', outcome: { completed_source_units: 7,
    total_source_units: 120 } }), 'Paused after 7 of 120 source passages.');
  assert.equal(statusMessage({ status: 'RECOVERY_REQUIRED' }), 'Recovery is needed before this analysis can continue.');
});

test('restored job polling refuses a different selection before any result read', async () => {
  const { loadSavedJob } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const request = { schema: 'storylines-ordinary-analysis-browser-request/1.0.0',
    selection_key: 'metsera-disclosure-2.1',
    request_nonce: '11111111-1111-4111-8111-111111111111', job_id: jobId };
  const savedBytes = JSON.stringify(request);
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ ordinary_analysis_job_id: jobId,
      selection_key: 'another-valid-selection', status: 'QUEUED', version: 0,
      created_at: '2026-09-06T10:00:00.000Z',
      updated_at: '2026-09-06T10:00:00.000Z', outcome: null }) };
  };
  await assert.rejects(loadSavedJob(request, fetcher), /JOB_SCOPE_MISMATCH/);
  assert.deepEqual(calls, [{ url: `/api/storylines/analysis-jobs?job_id=${encodeURIComponent(jobId)}`,
    options: { credentials: 'same-origin' } }]);
  assert.equal(JSON.stringify(request), savedBytes);
  assert.equal(calls.some(call => call.url.includes('analysis-result')
    || call.options?.method === 'POST'), false);
});

test('result decoders accept only the exact public pending and ready grammar', () => {
  const { decodeResultResponse } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const runId = `analysis-run:${'b'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
  const pending = { status: 'pending', ordinary_analysis_job_id: jobId,
    analysis_status: 'RUNNING', reason: 'ANALYSIS_NOT_READY' };
  assert.deepEqual(decodeResultResponse(202, pending, jobId), pending);
  const ready = { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId,
    result: { schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
      scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:test',
      analysis_snapshot_id: snapshotId, status: 'ready', release: null, facts: [], proposals: [],
      execution_coverage: null, trust: null, evidence_span_ids: [] } };
  assert.deepEqual(decodeResultResponse(200, ready, jobId), ready);
  for (const [status, body] of [[202, { ...pending, analysis_status: 'READY' }],
    [202, { ...pending, reason: 'RESULT_NOT_DELIVERED' }],
    [200, { ...ready, extra: true }],
    [200, { ...ready, result: { ...ready.result, analysis_snapshot_id:
      `analysis-snapshot:${'d'.repeat(64)}` } }]]) {
    assert.throws(() => decodeResultResponse(status, body, jobId), /RESULT_RESPONSE_INVALID/);
  }
});

async function diagnosticResponse(t) {
  const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
  const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
  const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
  const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
  const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
    = require('../lib/storylines/phase1c-candidate-source-audit');
  const { projectOrdinaryDraftDiagnostics } = require('../lib/storylines/ordinary-draft-diagnostics');
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const result = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  result.diagnostics = projectOrdinaryDraftDiagnostics({ snapshot, audit, draft: result });
  return { status: 'ready', ordinary_analysis_job_id: saved.job.ordinary_analysis_job_id,
    analysis_run_id: saved.job.outcome.analysis_run_id,
    analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id, result };
}

test('the ready decoder accepts actual saved draft diagnostics without changing them', async t => {
  const { readyResult } = loadPage();
  const body = await diagnosticResponse(t);
  const before = structuredClone(body);
  assert.deepEqual(readyResult(body, body.ordinary_analysis_job_id), before);
  assert.deepEqual(body, before);
});

test('diagnostics cannot hide items, change their scope or imply acceptance', async t => {
  const { readyResult } = loadPage();
  const original = await diagnosticResponse(t);
  const changes = [
    body => { body.result.diagnostics = null; },
    body => { body.result.diagnostics.schema = 'unknown'; },
    body => { body.result.diagnostics.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.candidate_source_audit_id = 'not-an-audit'; },
    body => { body.result.diagnostics.receipt = {}; },
    body => { body.result.diagnostics.items.pop(); },
    body => { body.result.diagnostics.items.reverse(); },
    body => { body.result.diagnostics.items[1] = structuredClone(body.result.diagnostics.items[0]); },
    body => { body.result.diagnostics.items[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.items[0].selected_revision_id = `revision:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.items[0].selected_value_id = 'incorrect'; },
    body => { body.result.diagnostics.items[0].qualification = 'AUTO_CHECKED'; },
    body => { body.result.diagnostics.items[0].stage = 'ACCEPTED'; },
    body => { body.result.diagnostics.items[0].reviewer_id = 'private'; },
    body => { body.result.diagnostics.items[0].reason_codes = ['UNKNOWN_REASON']; },
    body => { body.result.diagnostics.items[0].reason_codes = ['ORIGINAL_AUDIT_FINDING', 'CONCEPT_FIT_NOT_SUPPORTED']; },
    body => { body.result.diagnostics.items[0].reason_codes = ['CONCEPT_FIT_NOT_SUPPORTED', 'CONCEPT_FIT_NOT_SUPPORTED']; },
    body => { body.result.diagnostics.items[0].exception_state = 'NONE_RECORDED'; },
    body => { body.result.diagnostics.items[0].reason_codes = []; },
    body => { body.result.proposals[0].value.subject = 'Unbound edited value'; },
    body => { body.result.proposals[0].revisions = []; },
    body => { body.result.proposals[0].revisions.push(structuredClone(body.result.proposals[0].revisions[0])); },
    body => { body.result.proposals[0].revisions[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    body => { body.result.diagnostics.items = new Array(body.result.proposals.length); },
    body => {
      body.result.proposals[0].review_state = 'ACCEPTED';
      body.result.proposals[0].revisions[0].review_state = 'ACCEPTED';
    }
  ];
  for (const [index, change] of changes.entries()) {
    const body = structuredClone(original);
    change(body);
    assert.throws(() => readyResult(body, original.ordinary_analysis_job_id),
      /RESULT_RESPONSE_INVALID/, `diagnostic change ${index}`);
  }
  const legacy = structuredClone(original);
  delete legacy.result.diagnostics;
  legacy.result.proposals[0].review_state = 'ACCEPTED';
  legacy.result.proposals[0].revisions[0].review_state = 'ACCEPTED';
  assert.deepEqual(readyResult(legacy, original.ordinary_analysis_job_id), legacy);
});

test('diagnostic-bearing drafts refuse reviewer metadata throughout revision data', async t => {
  const { readyResult } = loadPage();
  const original = await diagnosticResponse(t);
  for (const key of ['reviewer_id', 'sealed_by', 'published_by', 'activated_by']) {
    for (const location of ['base', 'nested-producer', 'later-revision']) {
      const body = structuredClone(original);
      const revisions = body.result.proposals[0].revisions;
      if (location === 'base') revisions[0][key] = 'private-reviewer';
      else if (location === 'nested-producer') {
        revisions[0].producer_model_run_id = { producer: { records: [{ [key]: 'private-reviewer' }] } };
      } else {
        revisions.push({ ...structuredClone(revisions[0]),
          revision_id: `revision:${'f'.repeat(64)}`, prior_revision_id: revisions[0].revision_id,
          producer: [{ metadata: { [key]: 'private-reviewer' } }] });
      }
      assert.throws(() => readyResult(body, body.ordinary_analysis_job_id),
        /RESULT_RESPONSE_INVALID/, `${location}: ${key}`);
      const legacy = structuredClone(body);
      delete legacy.result.diagnostics;
      assert.deepEqual(readyResult(legacy, legacy.ordinary_analysis_job_id), legacy);
    }
  }
});

test('ordinary evidence loader binds exact public identities without key-order assumptions', async () => {
  const { loadOrdinaryEvidence } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const runId = `analysis-run:${'b'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
  const evidenceId = `evidence-span:${'d'.repeat(64)}`;
  let requested;
  const result = { context_text: 'Context.', quotation: 'Exact.', end_byte: 6,
    context_end_byte: 8, source_unit_id: `source-unit:${'e'.repeat(64)}`,
    schema: 'storylines-scoped-evidence/1.0.0', start_byte: 0,
    evidence_span_id: evidenceId, document_id: 'f'.repeat(64),
    context_start_byte: 0, read_scope: { analysis_run_id: runId } };
  const fetcher = async (url, options) => {
    requested = { url, options };
    return { ok: true, status: 200, json: async () => ({ result,
      analysis_snapshot_id: snapshotId, status: 'ready', analysis_run_id: runId,
      ordinary_analysis_job_id: jobId }) };
  };
  assert.equal((await loadOrdinaryEvidence({ jobId, readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, fetcher })).quotation, 'Exact.');
  assert.deepEqual(requested, { url: `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&evidence_span_id=${encodeURIComponent(evidenceId)}`, options: { credentials: 'same-origin' } });
  await assert.rejects(loadOrdinaryEvidence({ jobId, readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, fetcher: async () => ({ ok: true, status: 200,
      json: async () => ({ status: 'ready', ordinary_analysis_job_id: jobId,
        analysis_run_id: runId, analysis_snapshot_id: snapshotId,
        result: { ...result, extra: true } }) }) }), /EVIDENCE_NOT_VERIFIED/);
  await assert.rejects(loadOrdinaryEvidence({ jobId: 'bad', readScope: { analysis_run_id: runId },
    evidenceSpanId: evidenceId, fetcher }), /EVIDENCE_NOT_VERIFIED/);
});

test('ordinary evidence loader accepts the canonical shared-source document identity', async t => {
  const { createOrdinaryAnalysisResultFixture }
    = require('./helpers/ordinary-analysis-result-fixture');
  const { createSavedStorylineReadScopeReader }
    = require('../lib/server/storyline-read-scope');
  const { loadOrdinaryEvidence } = loadPage();
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const reader = createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } });
  const readScope = { analysis_run_id: saved.job.outcome.analysis_run_id };
  const draft = await reader.read(readScope);
  const evidenceSpanId = draft.evidence_span_ids[0];
  const evidence = await reader.readEvidence(readScope, evidenceSpanId);
  assert.match(evidence.document_id, /^[a-f0-9]{64}$/);
  const body = { status: 'ready', ordinary_analysis_job_id: saved.job.ordinary_analysis_job_id,
    analysis_run_id: saved.job.outcome.analysis_run_id,
    analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id, result: evidence };
  const loaded = await loadOrdinaryEvidence({ jobId: saved.job.ordinary_analysis_job_id,
    readScope, evidenceSpanId, fetcher: async () => ({ ok: true, status: 200,
      json: async () => structuredClone(body) }) });
  assert.deepEqual(loaded, evidence);
});

test('ordinary loaders bind one reviewed release and its evidence to the exact job scope', async () => {
  const { loadOrdinaryEvidence } = loadPage();
  const { loadOrdinaryReviewedRelease }
    = require('../lib/client/ordinary-analysis-client');
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const runId = `analysis-run:${'b'.repeat(64)}`;
  const snapshotId = `analysis-snapshot:${'c'.repeat(64)}`;
  const storylineReleaseId = `storyline-release:${'d'.repeat(64)}`;
  const evidenceSpanId = `evidence-span:${'e'.repeat(64)}`;
  const readScope = { storyline_release_id: storylineReleaseId };
  const release = { analysis_snapshot_id: snapshotId, parent_release_id: null,
    published_at: '2026-09-06T12:00:00.000Z', release_state: 'REVIEWED',
    reviewed_snapshot_id: `reviewed-snapshot:${'f'.repeat(64)}`,
    storyline_release_id: storylineReleaseId, transaction_id: 'transaction:test' };
  const result = { schema: 'storylines-read-scope/1.0.0', read_scope: readScope,
    scope_kind: 'STORYLINE_RELEASE', transaction_id: 'transaction:test',
    analysis_snapshot_id: snapshotId, status: 'ready', release, facts: [], proposals: [],
    execution_coverage: {}, trust: {}, evidence_span_ids: [evidenceSpanId] };
  const body = { status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: runId, analysis_snapshot_id: snapshotId, result };
  const requested = [];
  const fetcher = async (url, options) => {
    requested.push({ url, options });
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  };
  const loaded = await loadOrdinaryReviewedRelease({ jobId, storylineReleaseId, fetcher });
  assert.deepEqual(loaded, body);
  const evidence = { schema: 'storylines-scoped-evidence/1.0.0', read_scope: readScope,
    evidence_span_id: evidenceSpanId, document_id: '1'.repeat(64),
    source_unit_id: `source-unit:${'2'.repeat(64)}`, start_byte: 0, end_byte: 5,
    quotation: 'Exact', context_start_byte: 0, context_end_byte: 5,
    context_text: 'Exact' };
  const loadedEvidence = await loadOrdinaryEvidence({ jobId, readScope, evidenceSpanId,
    fetcher: async (url, options) => {
      requested.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ ...body, result: evidence }) };
    } });
  assert.deepEqual(loadedEvidence, evidence);
  assert.deepEqual(requested.map(row => row.url), [
    `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&storyline_release_id=${encodeURIComponent(storylineReleaseId)}`,
    `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)
    }&storyline_release_id=${encodeURIComponent(storylineReleaseId)
    }&evidence_span_id=${encodeURIComponent(evidenceSpanId)}`
  ]);
  const altered = structuredClone(body);
  altered.result.release.published_by = 'private-reviewer';
  await assert.rejects(loadOrdinaryReviewedRelease({ jobId, storylineReleaseId,
    fetcher: async () => ({ ok: true, status: 200,
      json: async () => altered }) }), /RELEASE_NOT_VERIFIED/);
  const nested = structuredClone(body);
  nested.result.facts.push({ reviewer_id: 'private-reviewer' });
  await assert.rejects(loadOrdinaryReviewedRelease({ jobId, storylineReleaseId,
    fetcher: async () => ({ ok: true, status: 200,
      json: async () => nested }) }), /RELEASE_NOT_VERIFIED/);
});

test('server page hides production before authentication and always disables caching', async () => {
  const { resolveOrdinaryAnalysisPage } = require('../lib/server/ordinary-analysis-page');
  const credentials = [{ login: 'ben', reviewer_id: 'reviewer-ben',
    secret: 'a-long-test-only-secret-for-review' }];
  const env = { VERCEL_ENV: 'production', NODE_ENV: 'production',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify(credentials) };
  const makeRes = () => ({ headers: {}, setHeader(key, value) { this.headers[key] = value; } });
  const deniedRes = makeRes();
  const denied = await resolveOrdinaryAnalysisPage({ req: { headers: {} }, res: deniedRes, env });
  assert.deepEqual(denied, { notFound: true });
  assert.equal(deniedRes.headers['WWW-Authenticate'], undefined);
  assert.equal(deniedRes.headers['Cache-Control'], 'private, no-store, max-age=0');
  const authorisedRes = makeRes();
  const authorised = await resolveOrdinaryAnalysisPage({ req: { headers: { authorization:
    `Basic ${Buffer.from(`${credentials[0].login}:${credentials[0].secret}`).toString('base64')}` } },
  res: authorisedRes, env });
  assert.deepEqual(authorised, { notFound: true });
  const previewRes = makeRes();
  const preview = await resolveOrdinaryAnalysisPage({ req: { headers: {} }, res: previewRes,
    env: { ...env, VERCEL_ENV: 'preview' } });
  assert.equal(previewRes.statusCode, 401);
  assert.match(preview.props.unavailable, /Sign in/);
});
