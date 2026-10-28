'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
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

test('selected support view returns exact saved checks without provider records or promotion', async t => {
  const f = await setup(t);
  const published = await publishOne(f), releaseId = published.result.storyline_release_id;
  const generated = await seedGeneratedNarrative(f, releaseId);
  const { prepareNarrativeSupportReview, recordNarrativeSupportReview } = require('../lib/storylines/narrative-support-review');
  const { createNarrativeSupportAssessmentRuntime } = require('../lib/server/narrative-support-assessment-runtime');
  const entry = await f.memory.readByStorylineReleaseId(releaseId);
  const request = prepareNarrativeSupportReview({ state: entry.state,
    narrative_revision_id: generated.revision.narrative_revision_id });
  const response = { request_digest: request.request_digest, provider: 'synthetic', model: 'synthetic',
    parameters: {}, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 }, output: {
      assertion_checks: request.assertions.map(a => ({ assertion_id: a.assertion_id,
        outcome: 'UNCERTAIN', explanation: 'Synthetic test, no model check.', references: a.references })),
      fact_coverage: request.narrative_input.facts.map(fact => ({ occurrence_id: fact.occurrence_id,
        revision_id: fact.revision_id, outcome: 'UNCERTAIN', assertion_ids: [],
        evidence_span_ids: fact.evidence_span_ids, explanation: 'Synthetic test.' })) } };
  const assessment = recordNarrativeSupportReview({ state: entry.state, request, response,
    reviewed_at: '2026-10-18T23:00:00.000Z' });
  await createNarrativeSupportAssessmentRuntime({ store: f.memory, reviewer }).save(releaseId, assessment);
  const input = { job_id: f.saved.job.ordinary_analysis_job_id, storyline_release_id: releaseId,
    narrative_revision_id: generated.revision.narrative_revision_id };
  const result = await f.runtime.readNarrativeSupport(input, reviewer);
  assert.equal(result.result.assessments[0].outcome, 'UNCERTAIN');
  assert.equal(result.result.is_current_head, true);
  assert.equal(JSON.stringify(result).includes('parameters'), false);
  assert.equal(JSON.stringify(result).includes('prompt_template'), false);
  const view = require('../lib/client/narrative-support-view');
  assert.doesNotThrow(() => view.assertNarrativeSupportView(result.result, input));
  assert.equal((await f.memory.readByStorylineReleaseId(releaseId)).state.narrative_revisions[
    input.narrative_revision_id].support_status, 'DRAFT');
  await assert.rejects(f.runtime.readNarrativeSupport({ ...input,
    narrative_revision_id: 'narrative-revision:' + 'f'.repeat(64) }, reviewer));
});

async function publishOne(f) {
  const created = await f.runtime.createBatch({ job_id: f.saved.job.ordinary_analysis_job_id,
    mode: 'CALIBRATION', selected_candidate_ids: [f.snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111' }, reviewer);
  const item = created.result.items[0];
  const decided = await f.runtime.appendDecision({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    candidate_id: item.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT',
    reason: 'Checked against the cited source.' }, reviewer);
  const summary = await f.runtime.getPublicationSummary({
    job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id }, reviewer);
  return f.runtime.publishReviewedVersion({ job_id: f.saved.job.ordinary_analysis_job_id,
    selected_review_batch_id: created.result.batch.selected_review_batch_id,
    publication_confirmation_id: summary.result.publication_confirmation_id,
    expected_store_version: summary.result.expected_store_version,
    expected_overlay_head_id: decided.result.overlay.review_overlay_id,
    expected_active_release_id: summary.result.expected_active_release_id }, reviewer);
}

async function seedGeneratedNarrative(f, releaseId) {
  const reader = createSavedStorylineReadScopeReader({
    directory: path.join(f.saved.root, 'selected-review-runtime-package'),
    reviewStore: f.memory });
  const input = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: releaseId });
  const fact = input.facts[0];
  const output = { assertions: [{ text: 'The accepted event occurred.', references: [{
    occurrence_id: fact.occurrence_id, revision_id: fact.revision_id,
    evidence_span_ids: fact.evidence_span_ids }] }] };
  const generated = await generateGroundedNarrative({ input,
    generated_at: '2026-09-12T21:00:00.000Z', provider: {
      provider: 'recorded-test', model: 'recorded-test-model', async complete() {
        return { provider: this.provider, model: this.model, parameters: {}, output,
          usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0 } };
      } } });
  const runtime = createOrdinaryNarrativeRuntime({ store: f.memory, reviewer,
    reader, now: () => '2026-09-12T21:01:00.000Z' });
  return runtime.saveGenerated(releaseId, {
    request_id: '33333333-3333-4333-8333-333333333333',
    expected_narrative_head_id: null, storyline_release_id: releaseId, narrative_input: input,
    model_run: generated.model_run, draft: generated.draft });
}

test('selected runtime binds an honest empty narrative to the verified package and release', async t => {
  const f = await setup(t);
  const published = await publishOne(f);
  const input = { job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: published.result.storyline_release_id };
  const result = await f.runtime.readNarrative(input, reviewer);
  assert.deepEqual(result, { state: 'READY',
    ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    result: { schema: 'storylines-ordinary-narrative/1.0.0',
      storyline_release_id: published.result.storyline_release_id,
      transaction_id: f.snapshot.transaction_id, narrative_head_id: null, revisions: [] } });
  await assert.rejects(() => f.runtime.readNarrative({ ...input,
    storyline_release_id: `storyline-release:${'f'.repeat(64)}` }, reviewer));
});

test('selected runtime edits and accepts an existing generated draft without exposing private data', async t => {
  const f = await setup(t);
  const published = await publishOne(f);
  const releaseId = published.result.storyline_release_id;
  const generated = await seedGeneratedNarrative(f, releaseId);
  const job_id = f.saved.job.ordinary_analysis_job_id;
  const read = await f.runtime.readNarrative({ job_id, storyline_release_id: releaseId }, reviewer);
  assert.equal(read.result.narrative_head_id, generated.revision.narrative_revision_id);
  assert.equal(read.result.revisions.length, 1);
  assert.equal(JSON.stringify(read).includes('prompt_template'), false);
  assert.equal(JSON.stringify(read).includes('reviewer_id'), false);
  const source = read.result.revisions[0].assertions[0].references[0];
  const editInput = { job_id, storyline_release_id: releaseId,
    request_id: '44444444-4444-4444-8444-444444444444',
    expected_narrative_head_id: generated.revision.narrative_revision_id,
    parent_narrative_revision_id: generated.revision.narrative_revision_id,
    assertions: [{ text: 'The accepted event took place.', references: [source] }] };
  const edited = await f.runtime.editNarrative(editInput, reviewer);
  assert.equal(edited.result.revisions.length, 2);
  assert.equal(edited.result.revisions.at(-1).revision_kind, 'EDITED');
  assert.equal(edited.result.revisions.at(-1).support_status, 'DRAFT');
  const accepted = await f.runtime.acceptNarrative({ job_id, storyline_release_id: releaseId,
    request_id: '55555555-5555-4555-8555-555555555555',
    expected_narrative_head_id: edited.result.narrative_head_id,
    parent_narrative_revision_id: edited.result.narrative_head_id }, reviewer);
  assert.equal(accepted.result.revisions.length, 3);
  assert.equal(accepted.result.revisions.at(-1).revision_kind, 'ACCEPTED');
  assert.equal(accepted.result.revisions.at(-1).support_status, 'HUMAN_REVIEWED');
  assert.deepEqual(accepted.result.revisions.at(-1).assertions,
    edited.result.revisions.at(-1).assertions);
  assert.equal(JSON.stringify(accepted).includes('generation_provenance'), false);
  await assert.rejects(() => f.runtime.editNarrative({ ...editInput,
    request_id: '66666666-6666-4666-8666-666666666666' }, reviewer),
  /NARRATIVE_HEAD_STALE/);
});

test('narrative inputs and reviewer identity are closed before package access', async t => {
  const f = await setup(t);
  const before = f.opens;
  const releaseId = `storyline-release:${'a'.repeat(64)}`;
  for (const input of [{ job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: releaseId, reviewer_id: 'browser-user' },
  { job_id: f.saved.job.ordinary_analysis_job_id, storyline_release_id: [releaseId] },
  { job_id: f.saved.job.ordinary_analysis_job_id }]) {
    await assert.rejects(() => f.runtime.readNarrative(input, reviewer),
      /ORDINARY_SELECTED_REVIEW_RUNTIME_INPUT_INVALID/);
  }
  await assert.rejects(() => f.runtime.readNarrative({
    job_id: f.saved.job.ordinary_analysis_job_id, storyline_release_id: releaseId },
  { reviewer_id: '' }), /ORDINARY_SELECTED_REVIEW_RUNTIME_AUTH_INVALID/);
  assert.equal(f.opens, before);
});

test('ordinary product admits one exact narrative draft job without running a model', async t => {
  const f = await setup(t);
  const published = await publishOne(f);
  const releaseId = published.result.storyline_release_id;
  const runtime = f.createRuntime({ ...f.env, STORYLINES_NARRATIVE_GENERATION_ENABLED: 'true' });
  const command = { job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: releaseId,
    operation_id: '77777777-7777-4777-8777-777777777777',
    expected_narrative_head_id: null };
  const admitted = await runtime.prepareNarrativeGeneration(command, reviewer);
  assert.equal(admitted.result.status, 'QUEUED');
  assert.match(admitted.result.narrative_generation_job_id,
    /^ordinary-narrative-generation-job:[a-f0-9]{64}$/);
  assert.deepEqual(await runtime.prepareNarrativeGeneration(command, reviewer), admitted);
  assert.deepEqual(await runtime.getNarrativeGenerationStatus({ job_id: command.job_id,
    storyline_release_id: releaseId }, reviewer), admitted);
  await assert.rejects(runtime.getNarrativeGenerationStatus({ job_id: command.job_id,
    storyline_release_id: `storyline-release:${'f'.repeat(64)}` }, reviewer),
  /NARRATIVE_RELEASE_MISMATCH/);
  assert.equal((await runtime.readNarrative({ job_id: command.job_id,
    storyline_release_id: releaseId }, reviewer)).result.narrative_head_id, null);
});

test('narrative generation admission is closed when its queue is disabled', async t => {
  const f = await setup(t);
  const releaseId = (await publishOne(f)).result.storyline_release_id;
  const input = { job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: releaseId };
  assert.deepEqual(await f.runtime.getNarrativeGenerationStatus(input, reviewer), {
    state: 'UNAVAILABLE', ordinary_analysis_job_id: input.job_id,
    analysis_snapshot_id: null, result: null });
  await assert.rejects(f.runtime.prepareNarrativeGeneration({ ...input,
    operation_id: '77777777-7777-4777-8777-777777777777',
    expected_narrative_head_id: null }, reviewer), /NARRATIVE_GENERATION_DISABLED/);
});
