'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinaryNarrativeGenerationJob, transitionOrdinaryNarrativeGenerationJob }
  = require('../lib/storylines/ordinary-narrative-generation-job');
const { createSupabaseOrdinaryNarrativeGenerationJobStore }
  = require('../lib/server/ordinary-narrative-generation-job-store');

const id = (prefix, digit) => `${prefix}:${digit.repeat(64)}`;
const now = '2026-09-13T12:00:00.000Z';
function job() { return createOrdinaryNarrativeGenerationJob({ clock: () => now, request: {
  ordinary_analysis_job_id: id('ordinary-analysis-job', '1'), analysis_snapshot_id: id('analysis-snapshot', '2'),
  source_bundle_id: id('local-source-bundle', '3'),
  ordinary_result_receipt_id: id('ordinary-analysis-result-package-receipt', '4'),
  storyline_release_id: id('storyline-release', '5'), reviewed_snapshot_id: id('reviewed-snapshot', '6'),
  narrative_input_id: id('narrative-input', '7'), expected_narrative_head_id: null,
  operation_id: '11111111-1111-4111-8111-111111111111', host_id: 'local',
  provider_settings_digest: '8'.repeat(64) } }); }
function clientFixture() {
  const rows = new Map();
  const client = { async rpc(name, params) {
    if (name === 'storyline_list_claimable_narrative_generation_jobs') {
      return { data: [...rows.values()].filter(row => row.request.host_id === params.p_host_id
        && ['QUEUED', 'RUNNING'].includes(row.status)), error: null };
    }
    assert.equal(name, 'storyline_save_narrative_generation_job');
    const current = rows.get(params.p_job_id);
    if (params.p_expected_version === null) {
      if (!current) rows.set(params.p_job_id, structuredClone(params.p_next_state));
      return { data: structuredClone(rows.get(params.p_job_id)), error: null };
    }
    if (current && current.version === params.p_expected_version + 1
      && JSON.stringify(current) === JSON.stringify(params.p_next_state)) {
      return { data: structuredClone(current), error: null };
    }
    if (!current || current.version !== params.p_expected_version) return { data: null, error: null };
    rows.set(params.p_job_id, structuredClone(params.p_next_state));
    return { data: structuredClone(params.p_next_state), error: null };
  }, from() { let ordinary = null; let selected = null; let release = null;
    return { select() { return this; },
    eq(field, value) { if (field === 'ordinary_analysis_job_id') ordinary = value;
      else if (field === 'state->request->>storyline_release_id') release = value;
      else selected = value; return this; }, order() { return this; }, limit() { return this; },
    async maybeSingle() { const value = selected ? rows.get(selected) : [...rows.values()]
      .find(row => row.request.ordinary_analysis_job_id === ordinary
        && row.request.storyline_release_id === release);
      return { data: value ? { state: structuredClone(value) } : null, error: null }; },
    then(resolve, reject) { return Promise.resolve({ data: [...rows.values()]
      .filter(row => row.request.ordinary_analysis_job_id === ordinary)
      .map(state => ({ state: structuredClone(state) })), error: null }).then(resolve, reject); } }; } };
  return { client, rows };
}

test('narrative queue create is idempotent and CAS retains exact ownership', async () => {
  const f = clientFixture();
  const store = createSupabaseOrdinaryNarrativeGenerationJobStore({ client: f.client });
  const queued = job();
  assert.deepEqual(await store.create(queued), queued);
  assert.deepEqual(await store.create(queued), queued);
  const claim = { claim_token: '22222222-2222-4222-8222-222222222222', worker_id: 'worker',
    host_id: 'local', provider_timeout_ms: 600000, claimed_at: now,
    lease_expires_at: '2026-09-13T12:11:00.000Z' };
  const running = transitionOrdinaryNarrativeGenerationJob({ job: queued, status: 'RUNNING',
    claim, clock: () => now });
  assert.deepEqual(await store.compareAndSwap({ jobId: queued.narrative_generation_job_id,
    expectedVersion: 0, nextState: running }), running);
  assert.deepEqual(await store.compareAndSwap({ jobId: queued.narrative_generation_job_id,
    expectedVersion: 0, nextState: running }), running);
  assert.equal((await store.listClaimable({ hostId: 'local' })).length, 1);
  assert.equal((await store.listForOrdinaryJob({ ordinaryAnalysisJobId:
    queued.request.ordinary_analysis_job_id })).length, 1);
  assert.deepEqual(await store.latestForRelease({ ordinaryAnalysisJobId:
    queued.request.ordinary_analysis_job_id,
  storylineReleaseId: queued.request.storyline_release_id }), running);
});

test('lost admission reply recovers only the exact deterministic operation', async () => {
  const f = clientFixture();
  const original = f.client.rpc;
  let lost = true;
  f.client.rpc = async (...args) => {
    const reply = await original(...args);
    if (lost) { lost = false; throw new Error('reply lost'); }
    return reply;
  };
  const store = createSupabaseOrdinaryNarrativeGenerationJobStore({ client: f.client });
  const admitted = await store.create(job());
  assert.deepEqual(admitted, job());
  lost = true;
  const base = job();
  const reorderedRequest = Object.fromEntries(Object.entries(base.request).reverse());
  const reordered = createOrdinaryNarrativeGenerationJob({ request: reorderedRequest,
    clock: () => '2026-09-13T12:00:01.000Z' });
  assert.equal(reordered.narrative_generation_job_id, base.narrative_generation_job_id);
  assert.deepEqual(await store.create(reordered), admitted);
});
