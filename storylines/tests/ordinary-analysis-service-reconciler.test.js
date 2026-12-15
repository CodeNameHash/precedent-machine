const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryAnalysisServiceReconciler }
  = require('../lib/server/ordinary-analysis-service-reconciler');
const { assertOrdinaryAnalysisJob, createOrdinaryAnalysisJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { ordinaryAnalysisProfileIdentity } = require('../lib/storylines/ordinary-analysis-worker');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/server/ordinary-analysis-profile-resolver');

function job(number = 1, status = 'READY',
  sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  sourceAuditIdentity = ordinaryAnalysisProfileIdentity(sourceAuditProfile)) {
  const binding = { host_id: 'host', source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(DISCLOSURE_PROCESS_PROFILE),
    source_audit_profile_identity: sourceAuditIdentity,
    runner_version: 'storylines-local-analysis-runner/1.0.0', provider_settings_digest: 'b'.repeat(64) };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'test',
    request_nonce: `11111111-1111-4111-8111-${String(number).padStart(12, '0')}` },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-06T10:00:00.000Z' });
  return { ...structuredClone(queued), status, version: 2,
    updated_at: '2026-09-06T10:01:00.000Z',
    claim: status === 'RUNNING' ? { claim_token: queued.request.public.request_nonce,
      host_id: 'host', worker_id: 'worker', provider_timeout_ms: 60000,
      claimed_at: '2026-09-06T10:00:00.000Z', lease_expires_at: '2026-09-06T10:02:00.000Z' } : null,
    outcome: status === 'READY' ? { analysis_run_id: `analysis-run:${'c'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'e'.repeat(64)}`,
      completed_source_units: 1, total_source_units: 1 }
      : status === 'RECOVERY_REQUIRED' ? { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } : null };
}

function fixture(rows = [job()]) {
  const events = [];
  const published = new Set();
  const ids = value => Object.fromEntries(['analysis_run_id', 'analysis_snapshot_id',
    'candidate_source_audit_id'].map(key => [key, value.outcome[key]]));
  const store = {
    async listHostJobs(input) {
      events.push(['list', input.status, input.after_job_id]);
      const selected = rows.filter(row => row.status === input.status
        && (!input.after_job_id || row.ordinary_analysis_job_id > input.after_job_id))
        .sort((a, b) => a.ordinary_analysis_job_id.localeCompare(b.ordinary_analysis_job_id));
      return { jobs: structuredClone(selected.slice(0, input.limit)),
        next_after_job_id: selected.length > input.limit
          ? selected[input.limit - 1].ordinary_analysis_job_id : null };
    },
    async readJob(id) { events.push(['read', id]);
      return structuredClone(rows.find(row => row.ordinary_analysis_job_id === id)); }
  };
  const delivery = { async open({ job: value }) {
    events.push(['open', value.ordinary_analysis_job_id]);
    return published.has(value.ordinary_analysis_job_id) ? { ...ids(value),
      release() { events.push(['release', value.ordinary_analysis_job_id]); } } : null;
  } };
  const publisher = { async publish(id) {
    events.push(['publish', id]); published.add(id);
    const value = rows.find(row => row.ordinary_analysis_job_id === id);
    return { state: 'DELIVERED', ordinary_analysis_job_id: id, job_version: value.version,
      receipt_id: `ordinary-analysis-result-package-receipt:${'f'.repeat(64)}`, ...ids(value) };
  } };
  const session = { inspect: () => ({ phase: null }), async recoverExpiredHostClaim() {
    events.push(['recover']); return null;
  } };
  const make = () => createOrdinaryAnalysisServiceReconciler({ store, hostId: 'host', delivery, publisher });
  return { rows, events, published, store, delivery, publisher, session, make };
}

test('startup delivery reads exact READY before publishing and never acknowledges or claims', async () => {
  const saved = fixture();
  const reconciler = saved.make();
  assert.deepEqual(await reconciler.reconcile({ session: saved.session }),
    { state: 'CLEAR', ordinary_analysis_job_id: null });
  assert.deepEqual(saved.events.map(event => event[0]),
    ['recover', 'list', 'list', 'list', 'read', 'open', 'publish', 'recover', 'list', 'list']);
  saved.events.length = 0;
  await reconciler.reconcile({ session: saved.session });
  assert.deepEqual(saved.events.map(event => event[0]), ['recover', 'list', 'list']);
});

test('cold restart verifies old delivery without republishing or needing current execution binding', async () => {
  const saved = fixture();
  await saved.make().reconcile({ session: saved.session });
  saved.events.length = 0;
  saved.publisher.publish = () => { throw new Error('Current execution no longer exists'); };
  await saved.make().reconcile({ session: saved.session });
  assert.equal(saved.events.filter(event => event[0] === 'release').length, 1);
  assert.equal(saved.events.some(event => event[0] === 'publish'), false);
});

test('READY restart resolves both exact audit profiles and refuses an unknown identity before delivery',
  async () => {
    for (const [number, sourceAuditProfile, expectedCandidates] of [
      [1, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, 32],
      [2, BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, 6]
    ]) {
      const saved = fixture([job(number, 'READY', sourceAuditProfile)]);
      let openedProfile;
      saved.delivery.open = async input => {
        openedProfile = input.sourceAuditProfile;
        return null;
      };
      assert.deepEqual(await saved.make().reconcile({ session: saved.session }),
        { state: 'CLEAR', ordinary_analysis_job_id: null });
      assert.equal(openedProfile.limits.max_candidates_per_batch, expectedCandidates);
      assert.equal(saved.events.filter(event => event[0] === 'publish').length, 1);
    }

    const mismatched = job(3, 'READY', PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, {
      ...ordinaryAnalysisProfileIdentity(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
      digest: '0'.repeat(64)
    });
    assert.doesNotThrow(() => assertOrdinaryAnalysisJob(mismatched));
    const refused = fixture([mismatched]);
    await assert.rejects(refused.make().reconcile({ session: refused.session }),
      /^Error: ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED$/);
    assert.equal(refused.events.some(event => ['open', 'publish'].includes(event[0])), false);
  });

test('startup backlog is bounded at 100 rows per tick, no skips, cold start uses null cursor', async () => {
  const saved = fixture(Array.from({ length: 101 }, (_, index) => job(index + 1)));
  const reconciler = saved.make();
  assert.equal((await reconciler.reconcile({ session: saved.session })).state, 'MORE');
  assert.equal(saved.published.size, 100);
  assert.equal((await reconciler.reconcile({ session: saved.session })).state, 'CLEAR');
  assert.equal(saved.published.size, 101);
  saved.events.length = 0;
  assert.equal((await saved.make().reconcile({ session: saved.session })).state, 'MORE');
  assert.equal(saved.events.find(event => event[0] === 'list' && event[1] === 'READY')[2], null);
  assert.equal(saved.events.filter(event => event[0] === 'release').length, 100);
});

test('active local state blocks all sweeping and foreign orphan states block new work', async () => {
  const active = fixture();
  active.session.inspect = () => ({ phase: 'CLAIMED' });
  await assert.rejects(active.make().reconcile({ session: active.session }), /RECONCILIATION_FAILED/);
  assert.deepEqual(active.events, []);
  for (const status of ['RUNNING', 'RECOVERY_REQUIRED']) {
    const saved = fixture([job(1, status), job(2)]);
    const result = await saved.make().reconcile({ session: saved.session });
    assert.deepEqual(result, { state: 'BLOCKED', ordinary_analysis_job_id: saved.rows[0].ordinary_analysis_job_id });
    assert.equal(saved.events.some(event => event[0] === 'open'), false);
  }
});

test('database-clock expiry recovery returns a blocker without requeue or publication', async () => {
  const saved = fixture();
  saved.session.recoverExpiredHostClaim = async () => ({ status: 'RECOVERY_REQUIRED',
    ordinary_analysis_job_id: saved.rows[0].ordinary_analysis_job_id });
  assert.equal((await saved.make().reconcile({ session: saved.session })).state, 'BLOCKED');
  assert.deepEqual(saved.events, []);
});

test('missing, changed, malformed and unordered queue reads fail closed', async () => {
  for (const transform of [() => null, value => ({ ...value, version: value.version + 1 })]) {
    const saved = fixture();
    saved.store.readJob = async () => transform(saved.rows[0]);
    await assert.rejects(saved.make().reconcile({ session: saved.session }), /^Error: ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED$/);
    assert.equal(saved.events.some(event => event[0] === 'open'), false);
  }
  for (const response of [null, { jobs: [], next_after_job_id: 'bad' },
    { jobs: [job(1, 'RUNNING'), job(2, 'RUNNING')], next_after_job_id: null }]) {
    const saved = fixture(); saved.store.listHostJobs = async () => response;
    await assert.rejects(saved.make().reconcile({ session: saved.session }), /RECONCILIATION_FAILED/);
  }
});

test('corrupt delivery never republishes and wrong reopened identities release before refusing', async () => {
  const corrupt = fixture();
  corrupt.delivery.open = async () => { throw new Error('Private storage bytes'); };
  await assert.rejects(corrupt.make().reconcile({ session: corrupt.session }), /^Error: ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED$/);
  assert.equal(corrupt.published.size, 0);
  const wrong = fixture(); let released = false;
  wrong.delivery.open = async () => ({ analysis_run_id: 'wrong', release() { released = true; } });
  await assert.rejects(wrong.make().reconcile({ session: wrong.session }), /RECONCILIATION_FAILED/);
  assert.equal(released, true);
  assert.equal(wrong.published.size, 0);
});

test('wrong publication identity stops and uncertain publication can be verified on cold restart', async () => {
  const wrong = fixture(); const publish = wrong.publisher.publish;
  wrong.publisher.publish = async id => ({ ...await publish(id), job_version: 99 });
  await assert.rejects(wrong.make().reconcile({ session: wrong.session }), /RECONCILIATION_FAILED/);
  const lost = fixture(); const accepted = lost.publisher.publish;
  lost.publisher.publish = async id => { await accepted(id); throw new Error('Lost response'); };
  await assert.rejects(lost.make().reconcile({ session: lost.session }), /RECONCILIATION_FAILED/);
  assert.equal((await lost.make().reconcile({ session: lost.session })).state, 'CLEAR');
  assert.equal(lost.events.filter(event => event[0] === 'publish').length, 1);
});

test('stop before work and during delivery drains one result then stops before another row', async () => {
  const controller = new AbortController(); controller.abort();
  const before = fixture();
  assert.equal((await before.make().reconcile({ session: before.session, signal: controller.signal })).state, 'STOPPED');
  assert.deepEqual(before.events, []);
  const during = fixture([job(1), job(2)]); const stop = new AbortController();
  const publish = during.publisher.publish;
  during.publisher.publish = async id => { const value = await publish(id); stop.abort(); return value; };
  assert.equal((await during.make().reconcile({ session: during.session, signal: stop.signal })).state, 'STOPPED');
  assert.equal(during.published.size, 1);
});

test('concurrent reconciliation is refused while the first delivery finishes normally', async () => {
  const saved = fixture();
  let release;
  let entered;
  const held = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const open = saved.delivery.open;
  saved.delivery.open = async input => {
    entered();
    await held;
    return open(input);
  };
  const reconciler = saved.make();
  const first = reconciler.reconcile({ session: saved.session });
  try {
    await started;
    await assert.rejects(reconciler.reconcile({ session: saved.session }),
      /^Error: ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED$/);
    assert.equal(saved.published.size, 0);
  } finally { release(); }
  assert.deepEqual(await first, { state: 'CLEAR', ordinary_analysis_job_id: null });
  assert.equal(saved.events.filter(event => event[0] === 'read').length, 1);
  assert.equal(saved.events.filter(event => event[0] === 'publish').length, 1);
  assert.equal((await reconciler.reconcile({ session: saved.session })).state, 'CLEAR');
});

test('same-instance retry resumes at failed row 26 without repeating the first 25 deliveries', async () => {
  const saved = fixture(Array.from({ length: 60 }, (_, index) => job(index + 1)));
  const orderedIds = saved.rows.map(row => row.ordinary_analysis_job_id).sort();
  const failedId = orderedIds[25];
  const attempts = new Map();
  const publish = saved.publisher.publish;
  saved.publisher.publish = async id => {
    attempts.set(id, (attempts.get(id) || 0) + 1);
    if (id === failedId && attempts.get(id) === 1) throw new Error('Temporary delivery failure');
    return publish(id);
  };
  const reconciler = saved.make();
  await assert.rejects(reconciler.reconcile({ session: saved.session }),
    /^Error: ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED$/);
  assert.deepEqual([...saved.published], orderedIds.slice(0, 25));
  assert.equal(attempts.get(failedId), 1);
  saved.events.length = 0;

  assert.deepEqual(await reconciler.reconcile({ session: saved.session }),
    { state: 'CLEAR', ordinary_analysis_job_id: null });
  assert.equal(saved.events.find(event => event[0] === 'list' && event[1] === 'READY')[2],
    orderedIds[24]);
  assert.deepEqual(saved.events.filter(event => event[0] === 'publish').map(event => event[1]),
    orderedIds.slice(25));
  assert.deepEqual([...saved.published], orderedIds);
  for (const id of orderedIds) assert.equal(attempts.get(id), id === failedId ? 2 : 1);
});

test('an orphan appearing after backlog delivery blocks the composer before any new claim', async () => {
  const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');
  for (const status of ['RUNNING', 'RECOVERY_REQUIRED']) {
    const saved = fixture();
    const orphan = job(2, status);
    const publish = saved.publisher.publish;
    saved.publisher.publish = async id => {
      const delivered = await publish(id);
      saved.rows.push(orphan);
      return delivered;
    };
    saved.session.inspect = () => ({ phase: null, terminal_result: null,
      active_record_reserved_call: false, total_durable_reserved_calls: 0 });
    let claims = 0;
    let acknowledgements = 0;
    saved.session.runOneIteration = async () => { claims += 1; throw new Error('Unexpected claim'); };
    saved.session.acknowledgeFinalised = () => {
      acknowledgements += 1;
      throw new Error('Unexpected acknowledgement');
    };
    const outcome = await runOrdinaryAnalysisService({
      worker: { withExclusiveSession: callback => callback(saved.session) },
      publisher: saved.publisher, reconciler: saved.make(), maxTotalReservedCalls: 0,
      maxIterations: 2
    });
    assert.deepEqual(outcome, { status: 'STOPPED', reason: 'RECOVERY_REQUIRED', iterations: 0,
      total_durable_reserved_calls: 0, last_job_id: orphan.ordinary_analysis_job_id });
    assert.equal(saved.published.size, 1);
    assert.equal(claims, 0);
    assert.equal(acknowledgements, 0);
  }
});
