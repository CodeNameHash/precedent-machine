'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createOrdinarySelectedReviewRuntime }
  = require('../lib/server/ordinary-selected-review-runtime');
const { createOrdinarySelectedReviewHandler }
  = require('../lib/server/ordinary-selected-review-route');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');

const reviewer = { reviewer_id: 'lawyer-ben' };
const routeEnv = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: reviewer.reviewer_id, secret: 'test-only-replay-secret-value' }
]) };

function readyJob(source, requestNonce, snapshot, assessmentPartition = 'DEVELOPMENT', bindingPatch = {}) {
  const binding = { ...structuredClone(source.request.binding), assessment_partition: assessmentPartition,
    ...bindingPatch };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'replay-integration',
    request_nonce: requestNonce }, catalogue: { resolve: () => binding },
  clock: () => '2026-09-08T12:00:00.000Z' });
  return { ...queued, status: 'READY', version: 3, updated_at: '2026-09-08T12:05:00.000Z',
    outcome: { analysis_run_id: snapshot.analysis_run_id,
      analysis_snapshot_id: snapshot.analysis_snapshot_id,
      candidate_source_audit_id: source.outcome.candidate_source_audit_id,
      completed_source_units: source.outcome.completed_source_units,
      total_source_units: source.outcome.total_source_units } };
}

function selectedBatch(snapshot, job, receiptId, candidateIndex, requestId, createdAt) {
  const candidate = snapshot.candidates[candidateIndex];
  const revision = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && row.prior_revision_id == null);
  const evidence = [...new Set([candidate.evidence.evidence_span_id,
    ...(candidate.supporting_evidence || []).map(row => row.evidence_span_id),
    revision.evidence_span_id, ...(revision.evidence_span_ids || [])].filter(Boolean))].sort();
  const item = { candidate_id: candidate.candidate_id, selected_revision_id: revision.revision_id,
    selected_value_id: contentId('ordinary-draft-value', candidate.value), evidence_span_ids: evidence };
  const body = { schema: 'storylines-ordinary-selected-review-batch/1.0.0', mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE', request_id: requestId,
    request_fingerprint: null, ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    result_package_receipt_id: receiptId, source_bundle_id: job.request.binding.source_bundle_id,
    analysis_run_id: snapshot.analysis_run_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: job.outcome.candidate_source_audit_id,
    reviewer_id: reviewer.reviewer_id, created_at: createdAt, items: [item] };
  const fingerprint = { schema: body.schema, mode: body.mode,
    assessment_partition: body.assessment_partition, qualification_effect: body.qualification_effect,
    request_id: body.request_id, ordinary_analysis_job_id: body.ordinary_analysis_job_id,
    result_package_receipt_id: body.result_package_receipt_id, source_bundle_id: body.source_bundle_id,
    analysis_run_id: body.analysis_run_id, analysis_snapshot_id: body.analysis_snapshot_id,
    candidate_source_audit_id: body.candidate_source_audit_id, reviewer_id: body.reviewer_id,
    items: structuredClone(body.items) };
  body.request_fingerprint = contentId('ordinary-selected-review-request', fingerprint);
  return { selected_review_batch_id: contentId('ordinary-selected-review-batch', body), ...body };
}

function databaseClient(memory, jobs) {
  function query(table) {
    let selectedId;
    let expectedVersion;
    let update;
    return { select() { return this; }, update(value) { update = structuredClone(value); return this; },
      eq(field, value) {
        if (field === 'ordinary_analysis_job_id' || field === 'analysis_snapshot_id') selectedId = value;
        if (field === 'version') expectedVersion = value;
        return this;
      },
      async maybeSingle() {
        if (table === 'storyline_analysis_jobs') {
          const job = jobs.get(selectedId);
          if (!job) return { data: null, error: null };
          const { schema, ...row } = structuredClone(job);
          return { data: { schema_version: schema, ...row }, error: null };
        }
        if (table !== 'storyline_review_workspaces') throw new Error(`unexpected table ${table}`);
        if (update) {
          const current = await memory.readVersioned(selectedId);
          if (!current || current.version !== expectedVersion) return { data: null, error: null };
          const version = await memory.compareAndSwap(selectedId, expectedVersion, update.state);
          return { data: { version }, error: null };
        }
        const current = await memory.readVersioned(selectedId);
        return { data: current && { version: current.version, state: current.state }, error: null };
      } };
  }
  return { from: query, async rpc(name, params) {
    assert.equal(name, 'storyline_replay_compare_and_swap');
    const version = await memory.compareAndSwapPair({ sourceKey: params.p_source_id,
      expectedSourceVersion: params.p_expected_source_version, targetKey: params.p_target_id,
      expectedTargetVersion: params.p_expected_target_version,
      nextTargetState: params.p_next_target_state });
    return { data: version, error: null };
  }, storage: { async getBucket() { return { data: null, error: null }; }, from() {
    return { async download() { throw new Error('storage access forbidden'); },
      async upload() { throw new Error('storage access forbidden'); } };
  } } };
}

async function setup(t, { targetCandidateIndex = 0 } = {}) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { assessmentPartition: 'DEVELOPMENT' });
  const sourceSnapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const targetBody = structuredClone(sourceSnapshot);
  delete targetBody.analysis_snapshot_id;
  targetBody.analysis_run_id = contentId('analysis-run', { predecessor: sourceSnapshot.analysis_run_id });
  targetBody.admission_lineage = { prior_admission_set_ids: [sourceSnapshot.admission_set_id] };
  const targetSnapshot = { analysis_snapshot_id: contentId('analysis-snapshot', targetBody), ...targetBody };
  const sourceJob = readyJob(saved.job, '11111111-1111-4111-8111-111111111111', sourceSnapshot);
  const targetJob = readyJob(saved.job, '22222222-2222-4222-8222-222222222222', targetSnapshot);
  const packageRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-replay-pair-')));
  fs.chmodSync(packageRoot, 0o700);
  t.after(() => fs.rmSync(packageRoot, { recursive: true, force: true }));
  const sourceDirectory = path.join(packageRoot, 'source');
  const targetDirectory = path.join(packageRoot, 'target');
  createFilePhase1AStore({ directory: path.join(sourceDirectory, 'analysis'), format: 'legacy-v1' })
    .putSnapshot(sourceSnapshot);
  createFilePhase1AStore({ directory: path.join(targetDirectory, 'analysis'), format: 'legacy-v1' })
    .putSnapshot(targetSnapshot);
  const sourceReceiptId = `ordinary-analysis-result-package-receipt:${'1'.repeat(64)}`;
  const targetReceiptId = `ordinary-analysis-result-package-receipt:${'2'.repeat(64)}`;
  const sourceBatch = selectedBatch(sourceSnapshot, sourceJob, sourceReceiptId, 0,
    '33333333-3333-4333-8333-333333333333', '2026-09-08T12:10:00.000Z');
  const targetBatch = selectedBatch(targetSnapshot, targetJob, targetReceiptId, targetCandidateIndex,
    '44444444-4444-4444-8444-444444444444', '2026-09-08T12:11:00.000Z');
  const memory = createMemoryPhase1BStore();
  await memory.appendSelectedReviewBatch({ snapshot: sourceSnapshot, batch: sourceBatch });
  await memory.appendSelectedReviewBatch({ snapshot: targetSnapshot, batch: targetBatch });
  const jobs = new Map([[sourceJob.ordinary_analysis_job_id, sourceJob],
    [targetJob.ordinary_analysis_job_id, targetJob]]);
  const opened = new Map([
    [sourceJob.ordinary_analysis_job_id, { directory: sourceDirectory, receipt: {
      receipt_id: sourceReceiptId, ordinary_analysis_job_id: sourceJob.ordinary_analysis_job_id },
    analysis_run_id: sourceSnapshot.analysis_run_id, analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id,
    candidate_source_audit_id: sourceJob.outcome.candidate_source_audit_id,
    source_bundle_id: sourceJob.request.binding.source_bundle_id }],
    [targetJob.ordinary_analysis_job_id, { directory: targetDirectory, receipt: {
      receipt_id: targetReceiptId, ordinary_analysis_job_id: targetJob.ordinary_analysis_job_id },
    analysis_run_id: targetSnapshot.analysis_run_id, analysis_snapshot_id: targetSnapshot.analysis_snapshot_id,
    candidate_source_audit_id: targetJob.outcome.candidate_source_audit_id,
    source_bundle_id: targetJob.request.binding.source_bundle_id }]
  ]);
  let releases = 0;
  const client = databaseClient(memory, jobs);
  const env = { VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-service-key',
    STORYLINES_REVIEW_STORE_ENV: 'preview',
    STORYLINES_REVIEW_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY: 'test-only-review-key',
    STORYLINES_ANALYSIS_RESULT_CACHE_DIR: packageRoot };
  const runtime = createOrdinarySelectedReviewRuntime({ env, clientFactory: () => client,
    deliveryFactory: () => ({ async open({ job }) {
      const value = opened.get(job.ordinary_analysis_job_id);
      return value && { ...structuredClone(value), release() { releases++; } };
    } }), clock: () => '2026-09-08T12:30:00.000Z' });
  const handler = createOrdinarySelectedReviewHandler({ env: routeEnv, runtimeProvider: () => runtime });
  return { sourceSnapshot, targetSnapshot, sourceJob, targetJob, sourceBatch, targetBatch,
    memory, jobs, opened, runtime, handler, get releases() { return releases; } };
}

async function invoke(handler, body) {
  const req = { method: 'POST', query: {}, body,
    headers: { authorization: `Basic ${Buffer.from('test-user:test-only-replay-secret-value').toString('base64')}`,
      origin: 'https://preview.example', host: 'preview.example', 'x-forwarded-proto': 'https',
      'sec-fetch-site': 'same-origin', 'content-type': 'application/json' } };
  const res = { headers: {}, statusCode: null, body: null, setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; return this; } };
  await handler(req, res);
  return res;
}

function replayBody(f, overlay, replayRequestId = '66666666-6666-4666-8666-666666666666') {
  return { action: 'replay_correction', source_job_id: f.sourceJob.ordinary_analysis_job_id,
    target_job_id: f.targetJob.ordinary_analysis_job_id,
    source_selected_review_batch_id: f.sourceBatch.selected_review_batch_id,
    target_selected_review_batch_id: f.targetBatch.selected_review_batch_id,
    source_review_overlay_id: overlay.review_overlay_id, replay_request_id: replayRequestId,
    expected_source_overlay_head_id: overlay.review_overlay_id, expected_target_overlay_head_id: null };
}

async function sourceEdit(f) {
  const read = await f.runtime.readBatch({ job_id: f.sourceJob.ordinary_analysis_job_id,
    selected_review_batch_id: f.sourceBatch.selected_review_batch_id }, reviewer);
  const item = read.result.items[0];
  return (await f.runtime.appendDecision({ job_id: f.sourceJob.ordinary_analysis_job_id,
    selected_review_batch_id: f.sourceBatch.selected_review_batch_id,
    candidate_id: item.candidate_id, decision_request_id: '55555555-5555-4555-8555-555555555555',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'EDIT',
    edited_value: { ...item.current_value, subject: `${item.current_value.subject} corrected` },
    reason: 'Corrected against the cited source.' }, reviewer)).result.overlay;
}

test('protected replay copies one EDIT across two package-bound groups and retries exactly', async t => {
  const f = await setup(t);
  const sourceOverlay = await sourceEdit(f);
  const input = replayBody(f, sourceOverlay);
  const first = await invoke(f.handler, input);
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(first.body.result.disposition, 'REPLAYED');
  assert.equal(first.body.result.replay_request_id, input.replay_request_id);
  assert.equal(first.body.result.source_review_overlay_id, sourceOverlay.review_overlay_id);
  assert.deepEqual(first.body.result.overlay.reviewed_value, sourceOverlay.reviewed_value);
  assert.equal(first.body.result.overlay.reviewed_at, sourceOverlay.reviewed_at);
  const afterFirst = await f.memory.readVersioned(f.targetSnapshot.analysis_snapshot_id);
  assert.equal(afterFirst.state.review_overlays[0].reviewer_id, sourceOverlay.reviewer_id);
  const second = await invoke(f.handler, input);
  assert.deepEqual(second.body, first.body);
  assert.deepEqual(await f.memory.readVersioned(f.targetSnapshot.analysis_snapshot_id), afterFirst);
  assert.equal(afterFirst.state.review_overlays.length, 1);
  assert.equal(f.releases, 6);
});

test('a match outside the selected target group is durable and idempotent', async t => {
  const f = await setup(t, { targetCandidateIndex: 1 });
  const sourceOverlay = await sourceEdit(f);
  const input = replayBody(f, sourceOverlay, '77777777-7777-4777-8777-777777777777');
  const first = await invoke(f.handler, input);
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(first.body.result.disposition, 'review_queue');
  assert.equal(first.body.result.reason, 'MATCH_OUTSIDE_SELECTED_BATCH');
  assert.equal(first.body.result.match_count, 1);
  const saved = await f.memory.readVersioned(f.targetSnapshot.analysis_snapshot_id);
  assert.equal(saved.state.replay_issues.length, 1);
  assert.equal(saved.state.review_overlays.length, 0);
  const retry = await invoke(f.handler, input);
  assert.deepEqual(retry.body, first.body);
  assert.deepEqual(await f.memory.readVersioned(f.targetSnapshot.analysis_snapshot_id), saved);
  assert.equal(f.releases, 6);
});

test('package-pair mismatches release both handles and write nothing', async t => {
  for (const kind of ['transaction', 'profile', 'partition']) {
    const f = await setup(t);
    const sourceOverlay = await sourceEdit(f);
    const baseline = await f.memory.readVersioned(f.targetSnapshot.analysis_snapshot_id);
    const targetOpened = f.opened.get(f.targetJob.ordinary_analysis_job_id);
    let targetJobId = f.targetJob.ordinary_analysis_job_id;
    let expected = /ORDINARY_SELECTED_REVIEW_RUNTIME_PACKAGE_PAIR_MISMATCH/;
    if (kind === 'transaction') {
      const body = structuredClone(f.targetSnapshot); delete body.analysis_snapshot_id;
      body.transaction_id = `${body.transaction_id}-different`;
      const changed = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
      createFilePhase1AStore({ directory: path.join(targetOpened.directory, 'analysis') }).putSnapshot(changed);
      targetOpened.analysis_snapshot_id = changed.analysis_snapshot_id;
      const changedJob = structuredClone(f.targetJob);
      changedJob.outcome.analysis_snapshot_id = changed.analysis_snapshot_id;
      f.jobs.set(targetJobId, changedJob);
    } else if (kind === 'profile') {
      const file = path.join(targetOpened.directory, 'analysis', 'phase1a-analysis.json');
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      state.snapshots[f.targetSnapshot.analysis_snapshot_id].extraction_profile
        = structuredClone(require('../lib/storylines/phase2-process-profile').PHASE2_PROCESS_PROFILE);
      fs.writeFileSync(file, `${JSON.stringify(state)}\n`);
      expected = /ORDINARY_SELECTED_REVIEW_RUNTIME_WORKSPACE_SNAPSHOT_MISMATCH/;
    } else {
      const job = readyJob(f.targetJob, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', f.targetSnapshot,
        'EVALUATION');
      targetJobId = job.ordinary_analysis_job_id;
      f.jobs.set(targetJobId, job);
      f.opened.set(targetJobId, { ...structuredClone(targetOpened), receipt: {
        ...structuredClone(targetOpened.receipt), ordinary_analysis_job_id: targetJobId } });
      expected = /ORDINARY_SELECTED_REVIEW_RUNTIME_JOB_NOT_DESIGNATED/;
    }
    const priorReleases = f.releases;
    const { action: omittedAction, ...request } = replayBody(f, sourceOverlay);
    void omittedAction;
    await assert.rejects(f.runtime.replayCorrection({ ...request, target_job_id: targetJobId }, reviewer), expected);
    assert.equal(f.releases, priorReleases + 2, kind);
    assert.deepEqual(await f.memory.readVersioned(f.targetSnapshot.analysis_snapshot_id), baseline, kind);
  }
});
