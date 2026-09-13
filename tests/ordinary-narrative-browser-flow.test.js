'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryNarrativeHandler }
  = require('../lib/server/ordinary-narrative-route');
const { createOrdinaryNarrativeClient }
  = require('../lib/client/ordinary-narrative-client');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { createOrdinaryNarrativeRuntime }
  = require('../lib/server/ordinary-narrative-runtime');
const { prepareGroundedNarrativeInput }
  = require('../lib/storylines/grounded-narrative-input');
const { generateGroundedNarrative }
  = require('../lib/storylines/grounded-narrative-generation');
const { createOrdinarySelectedReviewRuntimeFixture: setup }
  = require('./helpers/ordinary-selected-review-runtime-fixture');

const reviewer = Object.freeze({ reviewer_id: 'lawyer-ben' });
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: reviewer.reviewer_id,
    secret: 'test-only-narrative-browser-secret' }
]) };

async function publishRelease(f) {
  const job_id = f.saved.job.ordinary_analysis_job_id;
  const created = await f.runtime.createBatch({ job_id, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111' }, reviewer);
  const selected_review_batch_id = created.result.batch.selected_review_batch_id;
  const item = created.result.items[0];
  await f.runtime.appendDecision({ job_id, selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT',
    reason: 'Checked against the cited source.' }, reviewer);
  const summary = (await f.runtime.getPublicationSummary({ job_id,
    selected_review_batch_id }, reviewer)).result;
  return f.runtime.publishReviewedVersion({ job_id, selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id }, reviewer);
}

async function seedGenerated(f, reader, releaseId) {
  const input = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: releaseId });
  const fact = input.facts[0];
  const generated = await generateGroundedNarrative({ input,
    generated_at: '2026-09-12T22:00:00.000Z', provider: { async complete() {
      return { provider: 'recorded-test', model: 'recorded-test-model', parameters: {},
        output: { assertions: [{ text: 'The accepted event occurred.', references: [{
          occurrence_id: fact.occurrence_id, revision_id: fact.revision_id,
          evidence_span_ids: fact.evidence_span_ids }] }] },
        usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0 } };
    } } });
  const runtime = createOrdinaryNarrativeRuntime({ store: f.memory, reviewer, reader,
    now: () => '2026-09-12T22:01:00.000Z' });
  return runtime.saveGenerated(releaseId, {
    request_id: '33333333-3333-4333-8333-333333333333',
    expected_narrative_head_id: null, storyline_release_id: releaseId,
    narrative_input: input, model_run: generated.model_run, draft: generated.draft });
}

function handlerFetcher(handler) {
  return async function fetcher(url, options = {}) {
    const parsed = new URL(url, 'https://preview.example');
    const suppliedHeaders = Object.fromEntries(Object.entries(options.headers || {})
      .map(([key, value]) => [key.toLowerCase(), value]));
    const req = { method: options.method || 'GET',
      query: Object.fromEntries(parsed.searchParams.entries()),
      headers: { authorization: `Basic ${Buffer.from(
        'test-user:test-only-narrative-browser-secret').toString('base64')}`,
      origin: 'https://preview.example', host: 'preview.example',
      'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin',
      ...suppliedHeaders },
    ...(options.body === undefined ? {} : { body: JSON.parse(options.body) }) };
    const res = { headers: {}, statusCode: null, body: null,
      setHeader(key, value) { this.headers[key] = value; },
      status(value) { this.statusCode = value; return this; },
      json(value) { this.body = value; return this; } };
    await handler(req, res);
    assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
    return { ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode,
      async json() { return structuredClone(res.body); } };
  };
}

test('client and handler read, edit, accept, reopen history and refuse a stale parent', async t => {
  const f = await setup(t);
  const published = await publishRelease(f);
  const releaseId = published.result.storyline_release_id;
  const reader = createSavedStorylineReadScopeReader({
    directory: path.join(f.saved.root, 'selected-review-runtime-package'),
    reviewStore: f.memory });
  const seeded = await seedGenerated(f, reader, releaseId);
  const scopeView = await reader.read({ storyline_release_id: releaseId });
  const handler = createOrdinaryNarrativeHandler({ env, runtimeProvider: () => f.runtime });
  const client = createOrdinaryNarrativeClient({
    jobId: f.saved.job.ordinary_analysis_job_id, scopeView,
    fetcher: handlerFetcher(handler) });

  const cold = await client.load();
  assert.equal(cold.narrative_head_id, seeded.revision.narrative_revision_id);
  assert.equal(cold.revisions.length, 1);
  const sourceReferences = cold.revisions[0].assertions[0].references;
  const edited = await client.save({ action: 'edit_narrative',
    requestId: '44444444-4444-4444-8444-444444444444',
    parentId: cold.narrative_head_id,
    assertions: [{ text: 'The accepted event took place.', references: sourceReferences }] });
  assert.equal(edited.revisions.length, 2);
  assert.equal(edited.revisions.at(-1).support_status, 'DRAFT');
  assert.deepEqual(edited.revisions.at(-1).assertions[0].references, sourceReferences);
  const accepted = await client.save({ action: 'accept_narrative',
    requestId: '55555555-5555-4555-8555-555555555555',
    parentId: edited.narrative_head_id });
  assert.equal(accepted.revisions.length, 3);
  assert.equal(accepted.revisions.at(-1).support_status, 'HUMAN_REVIEWED');
  assert.deepEqual((await client.load()).revisions, accepted.revisions);
  await assert.rejects(() => client.save({ action: 'accept_narrative',
    requestId: '66666666-6666-4666-8666-666666666666',
    parentId: cold.narrative_head_id }), /NARRATIVE_CHANGED/);
});
