const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createOrdinaryAnalysisWorkerExecutionCatalogue } = require('../lib/server/ordinary-analysis-worker-runtime');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisResultPublisher } = require('../lib/server/ordinary-analysis-result-publisher');
const { RESULT_BUCKET, MAX_OBJECT_BYTES } = require('../lib/server/ordinary-analysis-result-storage');
const { main } = require('../scripts/publish-ordinary-analysis-result');

async function setup(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const auth = path.join(saved.root, 'auth');
  const cache = path.join(saved.root, 'cache');
  fs.mkdirSync(auth, { mode: 0o700 });
  fs.mkdirSync(cache, { mode: 0o700 });
  const binary = path.join(saved.root, 'never-run');
  fs.writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const rows = [{ selection_key: 'fixture', directory: saved.sourceDirectory,
    assessment_partition: 'DEVELOPMENT',
    extraction_profile_key: 'phase2-disclosure/2.1', source_audit_profile_key: 'phase2-concept-fit/2.1',
    binary_path: binary, codex_home: auth, model: 'gpt-5.4', reasoning_effort: 'high',
    max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
  const catalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify(rows), { hostId: 'test-host' });
  const binding = catalogue.bindingFor('fixture');
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => binding } });
  let job = { ...structuredClone(queued), status: 'READY', version: 3, outcome: saved.job.outcome };
  const env = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-key',
    STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cache, STORYLINES_ANALYSIS_WORKER_HOST_ID: 'test-host',
    STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(rows),
    STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{ selection_key: 'fixture', label: 'Fixture', binding }]) };
  const objects = new Map();
  const writes = [];
  let reads = 0;
  let attachment = null;
  let servingRpcCalls = 0;
  let attachmentReply = 'normal';
  let uploadMode = 'normal';
  const clientFactory = (url, key, options) => {
    assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
    assert.equal(key, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
    assert.deepEqual(options, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    return {
      async rpc(name, input) {
        servingRpcCalls++;
        if (name === 'storyline_install_analysis_serving_attachment') {
          if (attachment) assert.deepEqual(input.p_attachment, attachment);
          else attachment = structuredClone(input.p_attachment);
          return attachmentReply === 'lost'
            ? { data: null, error: { code: 'lost' } }
            : { data: structuredClone(attachment), error: null };
        }
        if (name === 'storyline_read_analysis_serving_attachment') {
          return { data: attachment && input.p_ordinary_analysis_job_id
            === attachment.authority.ordinary_analysis_job_id
            && input.p_expected_version === attachment.authority.job_version
            ? structuredClone(attachment) : null, error: null };
        }
        assert.fail(`Queue write forbidden: ${name}`);
      },
      from(table) {
        assert.equal(table, 'storyline_analysis_jobs');
        return { select() { return this; }, eq() { return this; }, async maybeSingle() {
          reads++;
          if (job === null) return { data: null, error: null };
          const { schema, ...rest } = structuredClone(job);
          return { data: { schema_version: schema, ...rest }, error: null };
        } };
      },
      storage: {
        async getBucket() { return { data: { id: RESULT_BUCKET, name: RESULT_BUCKET,
          public: false, file_size_limit: MAX_OBJECT_BYTES }, error: null }; },
        from() { return {
          async download(key) { return objects.has(key) ? { data: new Blob([objects.get(key)]), error: null }
            : { data: null, error: { code: 'NoSuchKey', statusCode: '404' } }; },
          async upload(key, bytes, options) {
            assert.equal(options.upsert, false);
            writes.push(key);
            if (uploadMode === 'fail-second' && writes.length === 2) throw new Error('offline upload failure');
            objects.set(key, Buffer.from(bytes));
            if (uploadMode === 'lost-receipt' && key.startsWith('jobs/')) throw new Error('lost reply');
            return { data: { path: key }, error: null };
          }
        }; }
      }
    };
  };
  return { saved, cache, env, writes, objects, clientFactory,
    setUploadMode: value => { uploadMode = value; },
    setAttachmentReply: value => { attachmentReply = value; },
    job: () => structuredClone(job), setJob: value => { job = value; }, reads: () => reads,
    attachment: () => structuredClone(attachment), servingRpcCalls: () => servingRpcCalls };
}

test('publisher command delivers an exact saved READY job with no model or queue write', async t => {
  const f = await setup(t);
  const calls = f.saved.provider.callCount;
  const publisher = createOrdinaryAnalysisResultPublisher({ env: f.env, clientFactory: f.clientFactory });
  const result = await publisher.publish(f.job().ordinary_analysis_job_id);
  assert.equal(result.state, 'DELIVERED');
  assert.equal(result.analysis_snapshot_id, f.saved.job.outcome.analysis_snapshot_id);
  assert.ok(f.writes.length > 4);
  assert.equal(f.writes.filter(key => key.startsWith('jobs/')).length, 1);
  assert.ok(f.attachment());
  assert.equal(JSON.stringify(result).includes(f.saved.root), false);
  assert.deepEqual(fs.readdirSync(f.cache), []);
  const firstWriteCount = f.writes.length;
  await publisher.publish(f.job().ordinary_analysis_job_id);
  assert.equal(f.writes.length, firstWriteCount);
  assert.equal(f.saved.provider.callCount, calls);
  let output = '';
  await main(['--job-id', f.job().ordinary_analysis_job_id], {
    publisherFactory: () => publisher, stdout: { write: value => { output += value; } }
  });
  assert.deepEqual(JSON.parse(output), result);
});

test('publisher refuses unknown, non-ready and mismatched jobs before writing result objects', async t => {
  const f = await setup(t);
  const publisher = createOrdinaryAnalysisResultPublisher({ env: f.env, clientFactory: f.clientFactory });
  const job = f.job();
  await assert.rejects(publisher.publish('../other'), /JOB_ID_INVALID/);
  assert.equal(f.reads(), 0);
  f.setJob(null);
  await assert.rejects(publisher.publish(job.ordinary_analysis_job_id), /JOB_NOT_FOUND/);
  f.setJob({ ...job, status: 'QUEUED', outcome: null });
  await assert.rejects(publisher.publish(job.ordinary_analysis_job_id), /JOB_NOT_READY/);
  f.setJob(job);
  await assert.rejects(publisher.publish(`ordinary-analysis-job:${'f'.repeat(64)}`), /JOB_MISMATCH/);
  assert.equal(f.writes.length, 0);
  assert.deepEqual(fs.readdirSync(f.cache), []);
});

test('publisher refuses changed execution binding and unsafe environment before client construction', async t => {
  const f = await setup(t);
  const selections = JSON.parse(f.env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  selections[0].binding.provider_settings_digest = 'a'.repeat(64);
  assert.throws(() => createOrdinaryAnalysisResultPublisher({
    env: { ...f.env, STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify(selections) },
    clientFactory: () => assert.fail('no client construction') }), /SELECTION_BINDING_MISMATCH/);
  assert.throws(() => createOrdinaryAnalysisResultPublisher({ env: { ...f.env, VERCEL_ENV: 'production' },
    clientFactory: () => assert.fail('no client construction') }), /PRODUCTION_FORBIDDEN/);
});

test('publisher uses separate queue and storage client factories', async t => {
  const f = await setup(t);
  let queueClients = 0;
  let storageClients = 0;
  const publisher = createOrdinaryAnalysisResultPublisher({ env: f.env,
    clientFactory(...args) { queueClients += 1; return f.clientFactory(...args); },
    storageClientFactory(...args) { storageClients += 1; return f.clientFactory(...args); } });
  assert.equal(queueClients, 1);
  assert.equal(storageClients, 1);
  assert.equal((await publisher.publish(f.job().ordinary_analysis_job_id)).state, 'DELIVERED');
  let constructed = 0;
  assert.throws(() => createOrdinaryAnalysisResultPublisher({ env: f.env,
    clientFactory() { constructed += 1; }, storageClientFactory: null }), /CLIENT_INVALID/);
  assert.equal(constructed, 0);
});

test('publisher recovers a lost serving-attachment reply without a second install', async t => {
  const f = await setup(t);
  f.setAttachmentReply('lost');
  const publisher = createOrdinaryAnalysisResultPublisher({ env: f.env,
    clientFactory: f.clientFactory });
  const result = await publisher.publish(f.job().ordinary_analysis_job_id);
  assert.equal(result.state, 'DELIVERED');
  assert.ok(f.attachment());
  assert.equal(f.servingRpcCalls(), 2);
});

test('publisher resolves a dynamic intake job through the exact additional catalogues', async t => {
  const f = await setup(t);
  const staticExecution = createOrdinaryAnalysisWorkerExecutionCatalogue(
    f.env.STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON, { hostId: 'test-host' });
  const key = `intake/${'a'.repeat(64)}`;
  const binding = staticExecution.bindingFor('fixture');
  const execution = staticExecution.resolve('fixture');
  const selectionCatalogue = { resolve: value => value === key ? structuredClone(binding) : null,
    listSelections: () => [{ selection_key: key, label: 'Dynamic intake' }] };
  const executionCatalogue = { resolve: value => value === key ? structuredClone(execution) : null,
    bindingFor: value => value === key ? structuredClone(binding) : null,
    assertSelectionCatalogue(value) {
      assert.equal(value, selectionCatalogue);
      return value;
    } };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: key,
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: selectionCatalogue });
  f.setJob({ ...queued, status: 'READY', version: 3, outcome: f.saved.job.outcome });
  const publisher = createOrdinaryAnalysisResultPublisher({ env: f.env,
    clientFactory: f.clientFactory, additionalSelectionCatalogue: selectionCatalogue,
    additionalExecutionCatalogue: executionCatalogue });
  assert.equal((await publisher.publish(f.job().ordinary_analysis_job_id)).state, 'DELIVERED');
  assert.ok(f.writes.length > 4);
});

test('publisher rejects a half dynamic catalogue pair before client construction', async t => {
  const f = await setup(t);
  let clients = 0;
  assert.throws(() => createOrdinaryAnalysisResultPublisher({ env: f.env,
    clientFactory() { clients += 1; },
    additionalSelectionCatalogue: { resolve() { return null; }, listSelections() { return []; } } }),
  /BINDING_MISMATCH/);
  assert.equal(clients, 0);
});

test('publisher command rejects browser-style controls and malformed output before printing', async () => {
  let output = '';
  let constructed = 0;
  for (const argv of [[], ['--path', '/somewhere'], ['--job-id', 'bad'],
    ['--job-id', `ordinary-analysis-job:${'a'.repeat(64)}`, '--retry']]) {
    await assert.rejects(main(argv, { publisherFactory: () => { constructed++; } }), /ARGUMENT_INVALID/);
  }
  assert.equal(constructed, 0);
  await assert.rejects(main(['--job-id', `ordinary-analysis-job:${'a'.repeat(64)}`], {
    publisherFactory: () => ({ publish: async () => ({ secret: 'must not print' }) }),
    stdout: { write: value => { output += value; } } }), /RESULT_INVALID/);
  assert.equal(output, '');
});

test('publisher cleans partial failures and recovers exact receipt readback without another upload', async t => {
  for (const mode of ['fail-second', 'lost-receipt']) {
    const f = await setup(t);
    const calls = f.saved.provider.callCount;
    f.setUploadMode(mode);
    const publisher = createOrdinaryAnalysisResultPublisher({ env: f.env, clientFactory: f.clientFactory });
    if (mode === 'fail-second') {
      await assert.rejects(publisher.publish(f.job().ordinary_analysis_job_id), /UPLOAD_UNCONFIRMED/);
      assert.equal(f.writes.length, 2);
      assert.equal([...f.objects.keys()].some(key => key.startsWith('jobs/')), false);
      assert.equal(f.attachment(), null);
    } else {
      const delivered = await publisher.publish(f.job().ordinary_analysis_job_id);
      assert.equal(delivered.state, 'DELIVERED');
      assert.ok(f.writes.length > 4);
      assert.equal(f.writes.filter(key => key.startsWith('jobs/')).length, 1);
      assert.ok(f.attachment());
    }
    assert.deepEqual(fs.readdirSync(f.cache), []);
    assert.equal(f.saved.provider.callCount, calls);
  }
});
