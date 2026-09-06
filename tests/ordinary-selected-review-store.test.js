'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { initialState, createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { prepareOrdinaryAnalysisResultPackage } = require('../lib/server/ordinary-analysis-result-package');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { prepareSelectedReviewBatch } = require('../lib/storylines/ordinary-selected-review-batch');
const { createSupabasePhase1BStore } = require('../lib/server/phase1b-review-store');

const migration = path.join(__dirname,
  '../supabase/migrations/20260906132953_ordinary_selected_review_batches.sql');
const snapshotId = `analysis-snapshot:${'a'.repeat(64)}`;
const candidateId = `candidate:${'b'.repeat(64)}`;
const revisionId = `revision:${'c'.repeat(64)}`;
const evidenceId = `evidence-span:${'d'.repeat(64)}`;

function sqlInput() {
  const snapshot = { analysis_snapshot_id: snapshotId, transaction_id: 'transaction:fixture',
    analysis_run_id: `analysis-run:${'e'.repeat(64)}`,
    candidates: [{ candidate_id: candidateId, value: { subject: 'original' },
      review_state: 'PROPOSED', evidence: { evidence_span_id: evidenceId }, supporting_evidence: [] }],
    revisions: [{ candidate_id: candidateId, revision_id: revisionId,
      proposed_value: { subject: 'original' }, review_state: 'PROPOSED', evidence_span_ids: [evidenceId] }] };
  const batch = { schema: 'storylines-ordinary-selected-review-batch/1.0.0',
    selected_review_batch_id: `ordinary-selected-review-batch:${'1'.repeat(64)}`,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    request_id: '11111111-1111-4111-8111-111111111111',
    request_fingerprint: `ordinary-selected-review-request:${'2'.repeat(64)}`,
    ordinary_analysis_job_id: `ordinary-analysis-job:${'3'.repeat(64)}`,
    result_package_receipt_id: `ordinary-analysis-result-package-receipt:${'4'.repeat(64)}`,
    source_bundle_id: `local-source-bundle:${'5'.repeat(64)}`,
    analysis_run_id: snapshot.analysis_run_id, analysis_snapshot_id: snapshotId,
    candidate_source_audit_id: `candidate-source-audit:${'6'.repeat(64)}`,
    reviewer_id: 'test-reviewer', created_at: '2026-09-06T12:00:00.000Z',
    items: [{ candidate_id: candidateId, selected_revision_id: revisionId,
      selected_value_id: `ordinary-draft-value:${'7'.repeat(64)}`, evidence_span_ids: [evidenceId] }] };
  return { snapshot, batch };
}

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(fs.readFileSync(path.join(__dirname,
    '../migrations/20260905135935_phase1b_review_store.sql'), 'utf8'));
  await db.exec(fs.readFileSync(migration, 'utf8'));
  return db;
}

async function append(db, snapshot, batch) {
  return (await db.query('select public.storyline_append_selected_review_batch($1::jsonb,$2::jsonb) as result',
    [JSON.stringify(initialState(snapshot)), JSON.stringify(batch)])).rows[0].result;
}

async function actualInput(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: snapshot.analysis_run_id });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: path.join(saved.root, 'batch-store-package'),
    extractionProfile: DISCLOSURE_PROCESS_PROFILE, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  return { snapshot, makeBatch: (overrides = {}) => prepareSelectedReviewBatch({ snapshot,
    job: saved.job, audit, draft, receipt, mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [snapshot.candidates[0].candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111', reviewer_id: 'test-reviewer',
    created_at: '2026-09-06T12:00:00.000Z', ...overrides }) };
}

test('memory store creates and retries an actual selected batch without altering the original snapshot', async t => {
  const { snapshot, makeBatch } = await actualInput(t);
  const batch = makeBatch();
  const store = createMemoryPhase1BStore();
  assert.equal(await store.readVersioned(snapshot.analysis_snapshot_id), null);
  const first = await store.appendSelectedReviewBatch({ snapshot, batch });
  assert.equal(first.version, 1);
  assert.deepEqual(first.batch, batch);
  const state = await store.readVersioned(snapshot.analysis_snapshot_id);
  assert.deepEqual(state.state.analysis_snapshot, snapshot);
  assert.deepEqual(state.state.review_overlays, []);
  assert.deepEqual(state.state.selected_review_batches, [batch]);
  assert.deepEqual(await store.appendSelectedReviewBatch({ snapshot,
    batch: makeBatch({ created_at: '2026-09-06T12:01:00.000Z' }) }), first);
  assert.deepEqual(await store.readVersioned(snapshot.analysis_snapshot_id), state);
});

test('Supabase batch adapter runs the atomic SQL and recovers a lost response by the same request', async t => {
  const db = await database(t);
  await db.exec('set role service_role');
  const { snapshot, makeBatch } = await actualInput(t);
  let loseReply = true;
  const client = { from() { throw new Error('batch append must use one atomic operation'); },
    async rpc(name, params) {
      assert.equal(name, 'storyline_append_selected_review_batch');
      const result = (await db.query('select public.storyline_append_selected_review_batch($1::jsonb,$2::jsonb) as result',
        [JSON.stringify(params.p_initial_state), JSON.stringify(params.p_batch)])).rows[0].result;
      if (loseReply) { loseReply = false; throw new Error('offline lost reply'); }
      return { data: result, error: null };
    } };
  const store = createSupabasePhase1BStore({ client });
  const batch = makeBatch();
  await assert.rejects(store.appendSelectedReviewBatch({ snapshot, batch }));
  const saved = (await db.query('select * from public.storyline_review_workspaces')).rows;
  assert.equal(saved.length, 1);
  const result = await store.appendSelectedReviewBatch({ snapshot,
    batch: makeBatch({ created_at: '2026-09-06T12:05:00.000Z' }) });
  assert.equal(result.version, 1);
  assert.deepEqual(result.batch, batch);
  assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, saved);
});

test('memory store refuses a legacy workspace and corrupted saved batch state without changes', async t => {
  const { snapshot, makeBatch } = await actualInput(t);
  const batch = makeBatch();
  const legacy = createMemoryPhase1BStore({ analysisSnapshots: [snapshot] });
  const original = await legacy.readVersioned(snapshot.analysis_snapshot_id);
  await assert.rejects(legacy.appendSelectedReviewBatch({ snapshot, batch }), /WORKSPACE_CONFLICT/);
  assert.deepEqual(await legacy.readVersioned(snapshot.analysis_snapshot_id), original);
  const store = createMemoryPhase1BStore();
  await store.appendSelectedReviewBatch({ snapshot, batch });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  entry.state.selected_review_batches = null;
  await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, entry.state);
  const before = await store.readVersioned(snapshot.analysis_snapshot_id);
  await assert.rejects(store.appendSelectedReviewBatch({ snapshot, batch }), /STATE_INVALID/);
  assert.deepEqual(await store.readVersioned(snapshot.analysis_snapshot_id), before);
  const missingOverlays = createMemoryPhase1BStore();
  await missingOverlays.appendSelectedReviewBatch({ snapshot, batch });
  const corrupt = await missingOverlays.readVersioned(snapshot.analysis_snapshot_id);
  delete corrupt.state.review_overlays;
  await missingOverlays.compareAndSwap(snapshot.analysis_snapshot_id, corrupt.version, corrupt.state);
  const originalCorrupt = await missingOverlays.readVersioned(snapshot.analysis_snapshot_id);
  await assert.rejects(missingOverlays.appendSelectedReviewBatch({ snapshot, batch }), /STATE_INVALID/);
  assert.deepEqual(await missingOverlays.readVersioned(snapshot.analysis_snapshot_id), originalCorrupt);
});

test('Supabase adapter refuses malformed or wrong-request success replies', async t => {
  const { snapshot, makeBatch } = await actualInput(t);
  const batch = makeBatch();
  const valid = { workspace_key: `ordinary-review:${snapshot.analysis_snapshot_id.split(':')[1]}`,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, version: 1, batch };
  for (const change of [
    reply => { reply.version = '1'; },
    reply => { reply.version = Number.MAX_SAFE_INTEGER + 1; },
    reply => { reply.workspace_key = 'metsera-phase1b'; },
    reply => { reply.extra = true; },
    reply => { reply.batch = makeBatch({ request_id: '22222222-2222-4222-8222-222222222222' }); },
    reply => { reply.batch.items[0].selected_value_id = `ordinary-draft-value:${'f'.repeat(64)}`; }
  ]) {
    const reply = structuredClone(valid);
    change(reply);
    const store = createSupabasePhase1BStore({ client: { from() {},
      async rpc() { return { data: reply, error: null }; } } });
    await assert.rejects(store.appendSelectedReviewBatch({ snapshot, batch }),
      /SELECTED_REVIEW_BATCH_RESPONSE_INVALID/);
  }
});

test('saved ownership or partition corruption refuses even an exact retry without changing history', async t => {
  const { snapshot, makeBatch } = await actualInput(t);
  const first = makeBatch();
  for (const corruption of ['ownership', 'partition']) {
    await t.test(corruption, async child => {
      const second = makeBatch({ request_id: '22222222-2222-4222-8222-222222222222',
        selected_candidate_ids: [snapshot.candidates[corruption === 'ownership' ? 0 : 1].candidate_id],
        assessment_partition: corruption === 'partition' ? 'EVALUATION' : 'DEVELOPMENT' });
      const store = createMemoryPhase1BStore();
      await store.appendSelectedReviewBatch({ snapshot, batch: first });
      const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
      entry.state.selected_review_batches.push(second);
      await store.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, entry.state);
      const before = await store.readVersioned(snapshot.analysis_snapshot_id);
      await assert.rejects(store.appendSelectedReviewBatch({ snapshot, batch: first }), /STATE_INVALID/);
      assert.deepEqual(await store.readVersioned(snapshot.analysis_snapshot_id), before);
      const db = await database(child);
      await append(db, snapshot, first);
      await db.query("update public.storyline_review_workspaces set state = jsonb_set(state, '{selected_review_batches}', $1::jsonb)",
        [JSON.stringify([first, second])]);
      const saved = (await db.query('select * from public.storyline_review_workspaces')).rows;
      await assert.rejects(append(db, snapshot, first), /SELECTED_REVIEW_BATCH_STATE_INVALID/);
      assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, saved);
    });
  }
});

test('saved batch field corruption refuses a disjoint append without changing history', async t => {
  const { snapshot, makeBatch } = await actualInput(t);
  const first = makeBatch();
  const second = makeBatch({ request_id: '22222222-2222-4222-8222-222222222222',
    selected_candidate_ids: [snapshot.candidates[1].candidate_id] });
  const memory = createMemoryPhase1BStore();
  await memory.appendSelectedReviewBatch({ snapshot, batch: first });
  const entry = await memory.readVersioned(snapshot.analysis_snapshot_id);
  entry.state.selected_review_batches[0].qualification_effect = 'AUTO_CHECKED';
  await memory.compareAndSwap(snapshot.analysis_snapshot_id, entry.version, entry.state);
  const memoryBefore = await memory.readVersioned(snapshot.analysis_snapshot_id);
  await assert.rejects(memory.appendSelectedReviewBatch({ snapshot, batch: second }), /STATE_INVALID|BATCH_INVALID/);
  assert.deepEqual(await memory.readVersioned(snapshot.analysis_snapshot_id), memoryBefore);

  const db = await database(t);
  await append(db, snapshot, first);
  await db.query("update public.storyline_review_workspaces set state = jsonb_set(state, '{selected_review_batches,0,qualification_effect}', '\"AUTO_CHECKED\"'::jsonb)");
  const databaseBefore = (await db.query('select * from public.storyline_review_workspaces')).rows;
  await assert.rejects(append(db, snapshot, second), /SELECTED_REVIEW_BATCH_STATE_INVALID/);
  assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, databaseBefore);
});

test('SQL atomically creates the selected workspace and preserves one exact batch on retry', async t => {
  const db = await database(t);
  const { snapshot, batch } = sqlInput();
  const first = await append(db, snapshot, batch);
  assert.equal(first.version, 1);
  assert.equal(first.workspace_key, `ordinary-review:${'a'.repeat(64)}`);
  assert.deepEqual(first.batch, batch);
  const before = (await db.query('select * from public.storyline_review_workspaces')).rows;
  assert.equal(before.length, 1);
  assert.deepEqual(before[0].state.analysis_snapshot, snapshot);
  assert.deepEqual(before[0].state.review_overlays, []);
  assert.deepEqual(before[0].state.selected_review_batches, [batch]);
  const retry = structuredClone(batch);
  retry.created_at = '2026-09-06T12:01:00.000Z';
  retry.selected_review_batch_id = `ordinary-selected-review-batch:${'8'.repeat(64)}`;
  assert.deepEqual(await append(db, snapshot, retry), first);
  assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, before);
});

test('SQL refuses malformed batch scope and nonempty initial review state without creating a row', async t => {
  const db = await database(t);
  for (const change of [
    (state, batch) => { batch.items = []; },
    (state, batch) => { batch.items.push(structuredClone(batch.items[0])); },
    (state, batch) => { batch.items[0].candidate_id = `candidate:${'f'.repeat(64)}`; },
    (state, batch) => { batch.items[0].selected_revision_id = `revision:${'f'.repeat(64)}`; },
    (state, batch) => { batch.items[0].evidence_span_ids = []; },
    (state, batch) => { batch.qualification_effect = 'AUTO_CHECKED'; },
    (state, batch) => { batch.analysis_run_id = `analysis-run:${'f'.repeat(64)}`; },
    (state, batch) => { batch.mode = null; },
    (state, batch) => { batch.reviewer_id = 123; },
    (state, batch) => { batch.private_extra = true; },
    state => { state.review_overlays.push({ decision: 'ACCEPT' }); },
    state => { state.base_release_ref = { storyline_release_id: 'not-authorised' }; }
  ]) {
    const { snapshot, batch } = sqlInput();
    const state = initialState(snapshot);
    change(state, batch);
    await assert.rejects(db.query('select public.storyline_append_selected_review_batch($1::jsonb,$2::jsonb)',
      [JSON.stringify(state), JSON.stringify(batch)]), /SELECTED_REVIEW_/);
    assert.equal((await db.query('select count(*)::int as n from public.storyline_review_workspaces')).rows[0].n, 0);
  }
});

test('SQL refuses overlapping selections and changed retry or assessment partition without changing history', async t => {
  const db = await database(t);
  const { snapshot, batch } = sqlInput();
  await append(db, snapshot, batch);
  const before = (await db.query('select * from public.storyline_review_workspaces')).rows;
  for (const change of [
    row => { row.request_id = '22222222-2222-4222-8222-222222222222'; },
    row => { row.mode = 'EXCEPTION'; },
    row => { row.assessment_partition = 'EVALUATION'; },
    row => { row.reviewer_id = 'other-reviewer'; }
  ]) {
    const altered = structuredClone(batch);
    change(altered);
    await assert.rejects(append(db, snapshot, altered), /SELECTED_REVIEW_/);
    assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, before);
  }
});

test('SQL refuses ambiguous saved requests and a workspace without an overlay array', async t => {
  await t.test('duplicate request ids', async child => {
    const db = await database(child);
    const { snapshot, batch } = sqlInput();
    await append(db, snapshot, batch);
    await db.query("update public.storyline_review_workspaces set state = jsonb_set(state, '{selected_review_batches}', $1::jsonb)",
      [JSON.stringify([batch, { ...batch,
        selected_review_batch_id: `ordinary-selected-review-batch:${'8'.repeat(64)}` }])]);
    const before = (await db.query('select * from public.storyline_review_workspaces')).rows;
    await assert.rejects(append(db, snapshot, batch), /SELECTED_REVIEW_BATCH_STATE_INVALID/);
    assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, before);
  });
  await t.test('missing overlay array', async child => {
    const db = await database(child);
    const { snapshot, batch } = sqlInput();
    const state = initialState(snapshot);
    delete state.review_overlays;
    await db.query('insert into public.storyline_review_workspaces(workspace_key,analysis_snapshot_id,transaction_id,state) values($1,$2,$3,$4::jsonb)',
      [`ordinary-review:${'a'.repeat(64)}`, snapshot.analysis_snapshot_id,
        snapshot.transaction_id, JSON.stringify(state)]);
    const before = (await db.query('select * from public.storyline_review_workspaces')).rows;
    await assert.rejects(append(db, snapshot, batch), /SELECTED_REVIEW_BATCH_STATE_INVALID/);
    assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, before);
  });
});

test('SQL accepts the exact union of singular and plural base evidence', async t => {
  const db = await database(t);
  const { snapshot, batch } = sqlInput();
  const additional = `evidence-span:${'c'.repeat(64)}`;
  snapshot.revisions[0].evidence_span_id = additional;
  batch.items[0].evidence_span_ids = [additional, evidenceId].sort();
  const saved = await append(db, snapshot, batch);
  assert.deepEqual(saved.batch, batch);
});

test('actual disjoint batches append once each and serial overlapping requests have one winner', async t => {
  const db = await database(t);
  const { snapshot, makeBatch } = await actualInput(t);
  const stores = [createMemoryPhase1BStore(), createSupabasePhase1BStore({ client: {
    from() { throw new Error('not used'); },
    async rpc(name, params) {
      try {
        return { data: (await db.query('select public.storyline_append_selected_review_batch($1::jsonb,$2::jsonb) as result',
          [JSON.stringify(params.p_initial_state), JSON.stringify(params.p_batch)])).rows[0].result, error: null };
      } catch (error) { return { data: null, error: { message: error.message } }; }
    }
  } })];
  const first = makeBatch();
  const second = makeBatch({ selected_candidate_ids: [snapshot.candidates[1].candidate_id],
    request_id: '22222222-2222-4222-8222-222222222222' });
  for (const store of stores) {
    const both = await Promise.all([first, second].map(batch => store.appendSelectedReviewBatch({ snapshot, batch })));
    assert.deepEqual(both.map(row => row.version).sort(), [1, 2]);
    assert.deepEqual((await store.appendSelectedReviewBatch({ snapshot, batch: first })).batch, first);
    const attempts = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444']
      .map(request_id => makeBatch({ request_id, selected_candidate_ids: [snapshot.candidates[2].candidate_id] }));
    const results = await Promise.allSettled(attempts.map(batch => store.appendSelectedReviewBatch({ snapshot, batch })));
    assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
    assert.match(results.find(row => row.status === 'rejected').reason.message, /OVERLAP/);
  }
  assert.equal((await db.query('select version from public.storyline_review_workspaces')).rows[0].version, 3);
});

test('SQL preserves legacy rows, denies browser roles, and rollback removes only the new function', async t => {
  const db = await database(t);
  const { snapshot, batch } = sqlInput();
  await db.query('insert into public.storyline_review_workspaces(workspace_key,analysis_snapshot_id,transaction_id,state) values($1,$2,$3,$4::jsonb)',
    ['metsera-phase1b', snapshot.analysis_snapshot_id, snapshot.transaction_id, JSON.stringify(initialState(snapshot))]);
  const before = (await db.query('select * from public.storyline_review_workspaces')).rows;
  await assert.rejects(append(db, snapshot, batch), /SELECTED_REVIEW_WORKSPACE_CONFLICT/);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await assert.rejects(append(db, snapshot, batch), /permission denied/);
    await db.exec('reset role');
  }
  assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, before);
  await db.exec(fs.readFileSync(migration.replace(/\.sql$/, '_down'), 'utf8'));
  await assert.rejects(append(db, snapshot, batch), /does not exist/);
  assert.deepEqual((await db.query('select * from public.storyline_review_workspaces')).rows, before);
  await db.exec(fs.readFileSync(migration, 'utf8'));
  const privileges = (await db.query(`select prosecdef, proconfig,
    has_function_privilege('anon', oid, 'EXECUTE') as anon,
    has_function_privilege('authenticated', oid, 'EXECUTE') as authenticated,
    has_function_privilege('service_role', oid, 'EXECUTE') as server
    from pg_proc where proname = 'storyline_append_selected_review_batch'`)).rows[0];
  assert.equal(privileges.prosecdef, false);
  assert.deepEqual(privileges.proconfig, ['search_path=""']);
  assert.equal(privileges.anon, false);
  assert.equal(privileges.authenticated, false);
  assert.equal(privileges.server, true);
});
