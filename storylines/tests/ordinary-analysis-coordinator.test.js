const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisCoordinator }
  = require('../lib/storylines/ordinary-analysis-coordinator');

const binding = {
  host_id: 'ben-mac-studio',
  source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
  extraction_profile_identity: { profile_id: 'phase2-process', version: '2.1.0',
    contract_version: 'storylines-process-extraction/2.0.0', digest: 'b'.repeat(64) },
  source_audit_profile_identity: { profile_id: 'storylines-candidate-source-audit', version: '2.1.0',
    contract_version: 'storylines-candidate-source-audit/2.1.0', digest: 'c'.repeat(64) },
  runner_version: 'storylines-local-analysis-runner/1.0.0',
  provider_settings_digest: 'd'.repeat(64)
};
const request = { selection_key: 'metsera-process-development',
  request_nonce: '11111111-1111-4111-8111-111111111111' };

function memoryStore() {
  const rows = new Map();
  const clone = value => value == null ? value : structuredClone(value);
  return {
    ensureJob(job) {
      const prior = rows.get(job.ordinary_analysis_job_id);
      if (!prior) rows.set(job.ordinary_analysis_job_id, clone(job));
      else if (JSON.stringify(prior.request) !== JSON.stringify(job.request)) {
        throw new Error('MEMORY_JOB_ID_COLLISION');
      }
      return clone(rows.get(job.ordinary_analysis_job_id));
    },
    readJob(jobId) { return clone(rows.get(jobId) || null); },
    claimNext(input) {
      const candidate = [...rows.values()].filter(row => ['QUEUED', 'PAUSED'].includes(row.status)
        && row.request.binding.host_id === input.host_id)
        .sort((left, right) => left.created_at.localeCompare(right.created_at)
          || left.ordinary_analysis_job_id.localeCompare(right.ordinary_analysis_job_id))[0];
      if (!candidate) return null;
      const claimed = { ...candidate, status: 'RUNNING', version: candidate.version + 1,
        updated_at: input.claimed_at, claim: {
          claim_token: input.claim_token, worker_id: input.worker_id, host_id: input.host_id,
          provider_timeout_ms: input.provider_timeout_ms,
          claimed_at: input.claimed_at, lease_expires_at: input.lease_expires_at
        }, outcome: null };
      rows.set(candidate.ordinary_analysis_job_id, claimed);
      return clone(claimed);
    },
    compareAndSwapClaim(input) {
      const current = rows.get(input.ordinary_analysis_job_id);
      if (!current || current.version !== input.expected_version
        || current.status !== 'RUNNING' || current.claim?.claim_token !== input.claim_token) {
        throw new Error('ORDINARY_ANALYSIS_JOB_STALE_CLAIM');
      }
      if (Date.parse(current.claim.lease_expires_at) <= Date.parse(input.must_be_unexpired_at)) {
        throw new Error('ORDINARY_ANALYSIS_JOB_LEASE_EXPIRED');
      }
      const next = { ...current, ...clone(input.patch), version: current.version + 1 };
      rows.set(current.ordinary_analysis_job_id, next);
      return clone(next);
    }
  };
}

function fixture() {
  const store = memoryStore();
  let now = Date.parse('2026-09-07T12:00:00.000Z');
  let token = 0;
  const coordinator = createOrdinaryAnalysisCoordinator({ store,
    catalogue: { resolve: key => key === request.selection_key ? structuredClone(binding) : null },
    clock: () => new Date(now).toISOString(),
    randomUUID: () => `00000000-0000-4000-8000-${String(++token).padStart(12, '0')}` });
  return { coordinator, store, advance(milliseconds) { now += milliseconds; } };
}

function reorderObjectKeys(value) {
  if (Array.isArray(value)) return value.map(reorderObjectKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().reverse()
      .map(key => [key, reorderObjectKeys(value[key])]));
  }
  return value;
}

test('stored JSON key order does not alter enqueue, claim, renewal or finalisation', async () => {
  const { coordinator, store, advance } = fixture();
  for (const method of ['ensureJob', 'readJob', 'claimNext', 'compareAndSwapClaim']) {
    const original = store[method];
    store[method] = async (...args) => reorderObjectKeys(await original(...args));
  }
  const queued = await coordinator.enqueue(request);
  assert.deepEqual(await coordinator.enqueue(request), queued);
  const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 });
  advance(1_000);
  const renewed = await coordinator.renew({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: claimed.job.version, lease_ms: 360_000 });
  const outcome = { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
    total_source_units: 120 };
  const paused = await coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: renewed.claim_token, version: renewed.job.version, status: 'PAUSED', outcome });
  assert.deepEqual(paused.outcome, outcome);
  assert.deepEqual(await coordinator.read(queued.ordinary_analysis_job_id), paused);
});

test('reordered JSON with changed claim values still fails closed', async () => {
  const { coordinator, store } = fixture();
  await coordinator.enqueue(request);
  const original = store.claimNext;
  store.claimNext = input => {
    const row = reorderObjectKeys(original(input));
    row.claim.worker_id = 'different-worker';
    return row;
  };
  await assert.rejects(coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 }), /ORDINARY_ANALYSIS_JOB_STORE_CLAIM_INVALID/);
});

test('duplicate enqueue returns one job and public reads expose no execution secrets', async () => {
  const { coordinator } = fixture();
  const first = await coordinator.enqueue(request);
  const duplicate = await coordinator.enqueue(request);
  assert.deepEqual(duplicate, first);
  assert.deepEqual(Object.keys(first).sort(), [
    'created_at', 'ordinary_analysis_job_id', 'outcome', 'selection_key', 'status', 'updated_at', 'version'
  ]);
  const serialised = JSON.stringify(first);
  for (const privateValue of ['/tmp/source', 'prompt', 'evidence', 'raw_output', 'claim_token',
    binding.host_id, binding.provider_settings_digest]) assert.equal(serialised.includes(privateValue), false);
  assert.deepEqual(await coordinator.read(first.ordinary_analysis_job_id), first);
});

test('two workers race for one host-bound job and only one receives the claim', async () => {
  const { coordinator } = fixture();
  await coordinator.enqueue(request);
  const claims = await Promise.all([
    coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
      provider_timeout_ms: 300_000, lease_ms: 360_000 }),
    coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-two',
      provider_timeout_ms: 300_000, lease_ms: 360_000 })
  ]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(claims.find(Boolean).job.status, 'RUNNING');
  assert.match(claims.find(Boolean).claim_token, /^[a-f0-9-]{36}$/);
  assert.equal(await coordinator.claimNext({ host_id: 'wrong-host', worker_id: 'worker-three',
    provider_timeout_ms: 300_000, lease_ms: 360_000 }), null);
});

test('renew and finalise require the current token and version and refuse illegal transitions', async () => {
  const { coordinator, advance } = fixture();
  const queued = await coordinator.enqueue(request);
  const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 });
  await assert.rejects(coordinator.renew({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: '00000000-0000-4000-8000-999999999999', version: claimed.job.version,
    lease_ms: 360_000 }), /ORDINARY_ANALYSIS_JOB_STALE_CLAIM/);

  advance(1_000);
  const renewed = await coordinator.renew({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: claimed.job.version, lease_ms: 360_000 });
  assert.equal(renewed.job.version, claimed.job.version + 1);
  await assert.rejects(coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: claimed.job.version, status: 'READY', outcome: {
      analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
      completed_source_units: 120, total_source_units: 120
    } }), /ORDINARY_ANALYSIS_JOB_STALE_CLAIM/);

  const ready = await coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: renewed.job.version, status: 'READY', outcome: {
      analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
      completed_source_units: 120, total_source_units: 120
    } });
  assert.equal(ready.status, 'READY');
  assert.equal(Object.hasOwn(ready, 'claim'), false);
  await assert.rejects(coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: ready.version, status: 'FAILED',
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } }), /ORDINARY_ANALYSIS_JOB_NOT_RUNNING/);
});

test('lease must exceed the configured provider timeout and abort margin', async () => {
  const { coordinator } = fixture();
  await coordinator.enqueue(request);
  await assert.rejects(coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 330_000 }), /ORDINARY_ANALYSIS_JOB_LEASE_INVALID/);
});

test('failed and uncertain outcomes have separate terminal states with redacted codes', async () => {
  for (const status of ['FAILED', 'RECOVERY_REQUIRED']) {
    const { coordinator } = fixture();
    const queued = await coordinator.enqueue(request);
    const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
      provider_timeout_ms: 300_000, lease_ms: 360_000 });
    const result = await coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
      claim_token: claimed.claim_token, version: claimed.job.version, status,
      outcome: { code: status === 'FAILED' ? 'ORDINARY_ANALYSIS_RUN_FAILED'
        : 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' } });
    assert.equal(result.status, status);
    assert.deepEqual(result.outcome, { code: status === 'FAILED'
      ? 'ORDINARY_ANALYSIS_RUN_FAILED' : 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN' });
    assert.equal(JSON.stringify(result).includes(claimed.claim_token), false);
    assert.equal(await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-two',
      provider_timeout_ms: 300_000, lease_ms: 360_000 }), null);
  }
});

test('public read refuses a store row with private outcome fields', async () => {
  const { coordinator, store } = fixture();
  const queued = await coordinator.enqueue(request);
  const originalRead = store.readJob;
  store.readJob = jobId => ({ ...originalRead(jobId), status: 'FAILED',
    outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED', raw_output: 'private model response' } });
  await assert.rejects(coordinator.read(queued.ordinary_analysis_job_id),
    /ORDINARY_ANALYSIS_JOB_INVALID/);
});

test('claim refuses an adapter response that weakens the requested lease', async () => {
  const { coordinator, store } = fixture();
  await coordinator.enqueue(request);
  const originalClaim = store.claimNext;
  store.claimNext = input => {
    const claimed = originalClaim(input);
    claimed.claim.lease_expires_at = new Date(Date.parse(input.claimed_at) + 1_000).toISOString();
    return claimed;
  };
  await assert.rejects(coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 }), /ORDINARY_ANALYSIS_JOB_STORE_CLAIM_INVALID/);
});

test('ready requires every selected source unit and failure codes are allowlisted', async () => {
  for (const [status, outcome] of [
    ['READY', { analysis_run_id: `analysis-run:${'1'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
      completed_source_units: 119, total_source_units: 120 }],
    ['FAILED', { code: 'RAW_PROVIDER_ERROR_TEXT' }]
  ]) {
    const { coordinator } = fixture();
    const queued = await coordinator.enqueue(request);
    const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
      provider_timeout_ms: 300_000, lease_ms: 360_000 });
    await assert.rejects(coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
      claim_token: claimed.claim_token, version: claimed.job.version, status, outcome }),
    /ORDINARY_ANALYSIS_JOB_OUTCOME_INVALID/);
  }
});

test('expired owners cannot renew or finalise and the adapter checks the same time atomically', async () => {
  for (const operation of ['renew', 'finalise']) {
    const { coordinator, advance } = fixture();
    const queued = await coordinator.enqueue(request);
    const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
      provider_timeout_ms: 300_000, lease_ms: 360_000 });
    advance(360_001);
    const common = { ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
      claim_token: claimed.claim_token, version: claimed.job.version };
    await assert.rejects(operation === 'renew'
      ? coordinator.renew({ ...common, lease_ms: 360_000 })
      : coordinator.finalise({ ...common, status: 'RECOVERY_REQUIRED',
        outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } }),
    /ORDINARY_ANALYSIS_JOB_LEASE_EXPIRED/);
  }
});

test('reads refuse a valid row for a different requested job', async () => {
  const { coordinator, store } = fixture();
  const first = await coordinator.enqueue(request);
  const second = await coordinator.enqueue({ ...request,
    request_nonce: '22222222-2222-4222-8222-222222222222' });
  const originalRead = store.readJob;
  store.readJob = () => originalRead(second.ordinary_analysis_job_id);
  await assert.rejects(coordinator.read(first.ordinary_analysis_job_id),
    /ORDINARY_ANALYSIS_JOB_STORE_BINDING_MISMATCH/);
});

test('finalise refuses a QUEUED destination without changing the store', async () => {
  const { coordinator, store } = fixture();
  const queued = await coordinator.enqueue(request);
  const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 });
  const before = store.readJob(queued.ordinary_analysis_job_id);
  await assert.rejects(coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: claimed.job.version, status: 'QUEUED', outcome: null }),
  /ORDINARY_ANALYSIS_JOB_FINAL_STATUS_INVALID/);
  assert.deepEqual(store.readJob(queued.ordinary_analysis_job_id), before);
});

test('finalise refuses a RUNNING destination without changing the store', async () => {
  const { coordinator, store } = fixture();
  const queued = await coordinator.enqueue(request);
  const claimed = await coordinator.claimNext({ host_id: binding.host_id, worker_id: 'worker-one',
    provider_timeout_ms: 300_000, lease_ms: 360_000 });
  const before = store.readJob(queued.ordinary_analysis_job_id);
  await assert.rejects(coordinator.finalise({ ordinary_analysis_job_id: queued.ordinary_analysis_job_id,
    claim_token: claimed.claim_token, version: claimed.job.version, status: 'RUNNING', outcome: null }),
  /ORDINARY_ANALYSIS_JOB_FINAL_STATUS_INVALID/);
  assert.deepEqual(store.readJob(queued.ordinary_analysis_job_id), before);
});
