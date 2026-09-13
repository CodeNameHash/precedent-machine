'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinarySelectedReviewRuntimeFixture }
  = require('./helpers/ordinary-selected-review-runtime-fixture');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { prepareGroundedNarrativeInput } = require('../lib/storylines/grounded-narrative-input');
const { generateGroundedNarrative } = require('../lib/storylines/grounded-narrative-generation');
const { createOrdinaryNarrativeRuntime } = require('../lib/server/ordinary-narrative-runtime');

const reviewer = { reviewer_id: 'lawyer-test' };
const requestId = digit => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;

async function setup(t) {
  const f = await createOrdinarySelectedReviewRuntimeFixture(t);
  const jobId = f.saved.job.ordinary_analysis_job_id;
  const batch = await f.runtime.createBatch({ job_id: jobId, mode: 'CALIBRATION',
    selected_candidate_ids: [f.snapshot.candidates[0].candidate_id], request_id: requestId('1') }, reviewer);
  const item = batch.result.items[0];
  const scope = { job_id: jobId, selected_review_batch_id: batch.result.batch.selected_review_batch_id };
  await f.runtime.appendDecision({ ...scope, candidate_id: item.candidate_id,
    decision_request_id: requestId('2'), expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id, expected_overlay_head_id: null,
    decision: 'ACCEPT', reason: 'Synthetic integration fixture only.' }, reviewer);
  const summary = (await f.runtime.getPublicationSummary(scope, reviewer)).result;
  const published = await f.runtime.publishReviewedVersion({ ...scope,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: summary.expected_overlay_head_id,
    expected_active_release_id: summary.expected_active_release_id }, reviewer);
  const releaseId = published.result.storyline_release_id;
  const reader = createSavedStorylineReadScopeReader({
    directory: path.join(f.saved.root, 'selected-review-runtime-package'), reviewStore: f.memory });
  const input = await prepareGroundedNarrativeInput({ reader, storyline_release_id: releaseId });
  const fact = input.facts[0];
  let calls = 0;
  const generated = await generateGroundedNarrative({ input,
    generated_at: '2026-09-12T20:00:00.000Z', provider: { async complete() {
      calls++;
      return { provider: 'synthetic-test', model: 'test-only', parameters: {},
        usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0 },
        output: { assertions: [{ text: 'Synthetic wording for storage checks only.',
          references: [{ occurrence_id: fact.occurrence_id, revision_id: fact.revision_id,
            evidence_span_ids: fact.evidence_span_ids }] }] } };
    } } });
  const runtime = createOrdinaryNarrativeRuntime({ store: f.memory, reviewer, reader,
    now: () => '2026-09-12T20:01:00.000Z' });
  const command = { request_id: requestId('3'), expected_narrative_head_id: null,
    storyline_release_id: releaseId, narrative_input: input,
    model_run: generated.model_run, draft: generated.draft };
  return { f, runtime, releaseId, input, command, calls };
}

test('ordinary narrative uses a real reviewed input and saves, edits, accepts and reopens without changing facts', async t => {
  const fx = await setup(t);
  const before = await fx.f.memory.readVersioned(fx.input.analysis_snapshot_id);
  assert.equal(fx.calls, 1);
  assert.equal((await fx.runtime.read(fx.releaseId)).narrative_head_id, null);
  const saved = await fx.runtime.saveGenerated(fx.releaseId, fx.command);
  assert.equal(saved.revision.support_status, 'DRAFT');
  assert.equal(saved.revision.revision_kind, 'GENERATED');
  const firstId = saved.revision.narrative_revision_id;
  const replay = await fx.runtime.saveGenerated(fx.releaseId, fx.command);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.revision, saved.revision);
  const edited = await fx.runtime.edit(fx.releaseId, { request_id: requestId('4'),
    expected_narrative_head_id: firstId, parent_narrative_revision_id: firstId,
    assertions: fx.command.model_run.response.output.assertions.map(row => ({ ...row,
      text: 'Edited synthetic wording, not a factual evaluation.' })) });
  assert.equal(edited.revision.support_status, 'DRAFT');
  const editedId = edited.revision.narrative_revision_id;
  const accepted = await fx.runtime.accept(fx.releaseId, { request_id: requestId('5'),
    expected_narrative_head_id: editedId, parent_narrative_revision_id: editedId });
  assert.equal(accepted.revision.support_status, 'HUMAN_REVIEWED');
  assert.deepEqual(accepted.revision.assertions, edited.revision.assertions);
  const reopened = createOrdinaryNarrativeRuntime({ store: fx.f.memory, reviewer });
  assert.equal((await reopened.read(fx.releaseId)).narrative_head_id,
    accepted.revision.narrative_revision_id);
  const after = await fx.f.memory.readVersioned(fx.input.analysis_snapshot_id);
  for (const key of ['analysis_snapshot', 'review_overlays', 'reviewed_snapshots',
    'trust_envelopes', 'releases', 'release_pointer']) {
    assert.deepEqual(after.state[key], before.state[key]);
  }
});

test('narrative CAS refuses stale, foreign and invalid writes without changing saved state', async t => {
  const fx = await setup(t);
  const saved = await fx.runtime.saveGenerated(fx.releaseId, fx.command);
  const before = await fx.f.memory.readVersioned(fx.input.analysis_snapshot_id);
  await assert.rejects(fx.runtime.accept(fx.releaseId, { request_id: requestId('6'),
    expected_narrative_head_id: null, parent_narrative_revision_id: saved.revision.narrative_revision_id }));
  await assert.rejects(fx.runtime.saveGenerated(`storyline-release:${'f'.repeat(64)}`, fx.command));
  await assert.rejects(fx.runtime.saveGenerated([fx.releaseId], fx.command));
  assert.deepEqual(await fx.f.memory.readVersioned(fx.input.analysis_snapshot_id), before);
  const racing = createOrdinaryNarrativeRuntime({ reviewer, store: {
    readByStorylineReleaseId: fx.f.memory.readByStorylineReleaseId.bind(fx.f.memory),
    async compareAndSwap() { throw new Error('PHASE1B_STORE_STALE_VERSION'); }
  } });
  await assert.rejects(racing.accept(fx.releaseId, { request_id: requestId('7'),
    expected_narrative_head_id: saved.revision.narrative_revision_id,
    parent_narrative_revision_id: saved.revision.narrative_revision_id }), /STALE_VERSION/);
  assert.deepEqual(await fx.f.memory.readVersioned(fx.input.analysis_snapshot_id), before);
});

test('narrative runtime refuses active command data before reading storage', async () => {
  let reads = 0;
  let getterCalls = 0;
  const runtime = createOrdinaryNarrativeRuntime({ reviewer, store: {
    async readByStorylineReleaseId() { reads++; throw new Error('must not read'); },
    async compareAndSwap() { throw new Error('must not write'); }
  } });
  const command = {};
  Object.defineProperty(command, 'request_id', { enumerable: true,
    get() { getterCalls++; return requestId('1'); } });
  for (const invalid of [command, { toJSON() { getterCalls++; return {}; } },
    { assertions: new Array(1) }]) {
    await assert.rejects(runtime.edit(`storyline-release:${'1'.repeat(64)}`, invalid),
      /ORDINARY_NARRATIVE_RUNTIME_COMMAND_INVALID/);
  }
  assert.equal(reads, 0);
  assert.equal(getterCalls, 0);
});
