'use strict';

const { createOrdinarySelectedReviewRuntimeFixture } = require('./ordinary-selected-review-runtime-fixture');
const { createOrdinarySelectedReviewHandler } = require('../../lib/server/ordinary-selected-review-route');
const { createSavedStorylineReadScopeReader } = require('../../lib/server/storyline-read-scope');
const { readSavedCandidateSourceAudit } = require('../../lib/server/phase1c-saved-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../../lib/storylines/phase1c-candidate-source-audit');
const { projectOrdinaryDraftDiagnostics } = require('../../lib/storylines/ordinary-draft-diagnostics');

async function createOrdinarySelectedReviewBrowserFixture(t) {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const jobId = f.saved.job.ordinary_analysis_job_id;
  const scopeView = await createSavedStorylineReadScopeReader({ directory: f.saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: f.saved.job.outcome.analysis_run_id });
  const audit = readSavedCandidateSourceAudit({ snapshot: f.snapshot, directory: f.saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  scopeView.diagnostics = projectOrdinaryDraftDiagnostics({ snapshot: f.snapshot, audit, draft: scopeView });
  const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
    { login: 'test-user', reviewer_id: 'test-reviewer', secret: 'test-only-selected-review-secret' }
  ]) };
  const handler = createOrdinarySelectedReviewHandler({ env, runtimeProvider: () => f.runtime });
  const requests = [];
  async function fetcher(url, options = {}) {
    const target = new URL(url, 'https://preview.example');
    if (target.pathname !== '/api/storylines/selected-review') throw new Error('Unexpected fixture request');
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : undefined;
    requests.push({ method, body: structuredClone(body), request_json: options.body || null });
    const req = { method, query: Object.fromEntries(target.searchParams), body,
      headers: { authorization: `Basic ${Buffer.from('test-user:test-only-selected-review-secret').toString('base64')}`,
        origin: 'https://preview.example', host: 'preview.example', 'x-forwarded-proto': 'https',
        'sec-fetch-site': 'same-origin', 'content-type': 'application/json' } };
    const res = { headers: {}, statusCode: null, body: null,
      setHeader(key, value) { this.headers[key] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; return this; } };
    await handler(req, res);
    return new Response(JSON.stringify(res.body), { status: res.statusCode,
      headers: { ...res.headers, 'content-type': 'application/json' } });
  }
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const queues = new Map();
  const locks = { request(name, callback) {
    const next = (queues.get(name) || Promise.resolve()).then(callback);
    queues.set(name, next.catch(() => {}));
    return next;
  } };
  return { ...f, jobId, scopeView, fetcher, requests, storage, locks, values, eventTarget: new EventTarget() };
}

module.exports = { createOrdinarySelectedReviewBrowserFixture };
