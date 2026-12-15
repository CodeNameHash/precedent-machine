'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinarySelectedReviewRuntimeFixture }
  = require('./helpers/ordinary-selected-review-runtime-fixture');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { prepareGroundedNarrativeInput } = require('../lib/storylines/grounded-narrative-input');
const { createGroundedNarrativeRequest, validateGroundedNarrativeOutput }
  = require('../lib/storylines/grounded-narrative-generation');
const { createOrdinaryNarrativeRuntime } = require('../lib/server/ordinary-narrative-runtime');

const reviewer = { reviewer_id: 'lawyer-test' };
const requestId = digit => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${
  digit.repeat(3)}-${digit.repeat(12)}`;

async function publish(f, candidateIndex, digit, expectedHead = null) {
  const jobId = f.saved.job.ordinary_analysis_job_id;
  const batch = await f.runtime.createBatch({ job_id: jobId, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[candidateIndex].candidate_id],
    request_id: requestId(digit) }, reviewer);
  const item = batch.result.items[0];
  const scope = { job_id: jobId,
    selected_review_batch_id: batch.result.batch.selected_review_batch_id };
  const decided = await f.runtime.appendDecision({ ...scope, candidate_id: item.candidate_id,
    decision_request_id: requestId(String(Number(digit) + 1)),
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: expectedHead,
    decision: 'ACCEPT', reason: 'Synthetic boundary fixture only.' }, reviewer);
  const summary = (await f.runtime.getPublicationSummary(scope, reviewer)).result;
  const releaseId = (await f.runtime.publishReviewedVersion({ ...scope,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id }, reviewer)).result
    .storyline_release_id;
  return { releaseId, overlayHead: decided.result.overlay.review_overlay_id };
}

function generatedCommand(input, releaseId, digit, extra = {}) {
  const fact = input.facts[0];
  const output = { assertions: [{ text: `Synthetic narrative ${digit}.`, references: [{
    occurrence_id: fact.occurrence_id, revision_id: fact.revision_id,
    evidence_span_ids: fact.evidence_span_ids }] }] };
  const request = createGroundedNarrativeRequest(input);
  const response = { provider: 'synthetic-test', model: 'test-only', parameters: {},
    usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0 }, output };
  const modelBody = { schema: 'storylines-narrative-model-run/1.0.0',
    narrative_input_id: input.narrative_input_id, request, response,
    generated_at: '2026-09-12T20:00:00.000Z' };
  return { request_id: requestId(digit), expected_narrative_head_id: null,
    storyline_release_id: releaseId, narrative_input: input,
    model_run: { narrative_model_run_id: contentId('narrative-model-run', modelBody),
      ...modelBody }, draft: validateGroundedNarrativeOutput({ input, output }), ...extra };
}

async function reviewedSetup(t) {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const { releaseId } = await publish(f, 0, '1');
  const reader = createSavedStorylineReadScopeReader({
    directory: path.join(f.saved.root, 'selected-review-runtime-package'), reviewStore: f.memory });
  const input = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: releaseId });
  return { f, releaseId, reader, input };
}

test('saveGenerated rejects a coherently reidentified quotation that is not in the reviewed source', async t => {
  const fx = await reviewedSetup(t);
  const forgedInput = structuredClone(fx.input);
  const evidence = forgedInput.evidence[0];
  evidence.quotation = 'x'.repeat(evidence.end_byte - evidence.start_byte);
  delete forgedInput.narrative_input_id;
  forgedInput.narrative_input_id = contentId('narrative-input', forgedInput);
  const command = generatedCommand(forgedInput, fx.releaseId, '3');
  let writes = 0;
  const runtime = createOrdinaryNarrativeRuntime({ reviewer, reader: fx.reader, store: {
    readByStorylineReleaseId: fx.f.memory.readByStorylineReleaseId.bind(fx.f.memory),
    async compareAndSwap() { writes += 1; throw new Error('MUST_NOT_WRITE'); }
  } });
  await assert.rejects(runtime.saveGenerated(fx.releaseId, command),
    /ORDINARY_NARRATIVE_RUNTIME_VERIFIED_INPUT_MISMATCH/);
  assert.equal(writes, 0);
  assert.equal(Object.keys((await fx.f.memory.readVersioned(fx.input.analysis_snapshot_id)).state
    .narrative_revisions || {}).length, 0);
});

test('two reviewed releases return only their own narrative history and use the server reviewer', async t => {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const first = await publish(f, 0, '1');
  const second = await publish(f, 1, '3', first.overlayHead);
  const releaseOne = first.releaseId;
  const releaseTwo = second.releaseId;
  const reader = createSavedStorylineReadScopeReader({
    directory: path.join(f.saved.root, 'selected-review-runtime-package'), reviewStore: f.memory });
  const runtime = createOrdinaryNarrativeRuntime({ store: f.memory, reviewer, reader,
    now: () => '2026-09-12T20:01:00.000Z' });
  const inputOne = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: releaseOne });
  const inputTwo = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: releaseTwo });
  const savedOne = await runtime.saveGenerated(releaseOne,
    generatedCommand(inputOne, releaseOne, '5', { actor_id: 'attacker' }));
  const savedTwo = await runtime.saveGenerated(releaseTwo,
    generatedCommand(inputTwo, releaseTwo, '6'));
  assert.equal(savedOne.revision.actor_id, reviewer.reviewer_id);
  const readOne = await runtime.read(releaseOne);
  const readTwo = await runtime.read(releaseTwo);
  assert.equal(readOne.narrative_head_id, savedOne.revision.narrative_revision_id);
  assert.equal(readTwo.narrative_head_id, savedTwo.revision.narrative_revision_id);
  assert.deepEqual(Object.keys(readOne.narrative_revisions), [savedOne.revision.narrative_revision_id]);
  assert.deepEqual(Object.keys(readTwo.narrative_revisions), [savedTwo.revision.narrative_revision_id]);
});
