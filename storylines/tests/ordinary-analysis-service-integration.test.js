'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisWorker } = require('../lib/storylines/ordinary-analysis-worker');
const { createOrdinaryAnalysisWorkerExecutionCatalogue }
  = require('../lib/server/ordinary-analysis-worker-runtime');
const { createOrdinaryAnalysisResultPublisher }
  = require('../lib/server/ordinary-analysis-result-publisher');
const { createOrdinaryAnalysisServiceReconciler }
  = require('../lib/server/ordinary-analysis-service-reconciler');
const { createOrdinaryAnalysisResultDelivery }
  = require('../lib/server/ordinary-analysis-result-delivery');
const { RESULT_BUCKET, MAX_OBJECT_BYTES, createSupabaseOrdinaryAnalysisResultStorage }
  = require('../lib/server/ordinary-analysis-result-storage');
const { runOrdinaryAnalysisService } = require('../lib/server/ordinary-analysis-service');

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function observeAcknowledgements(worker, onAcknowledge) {
  return { withExclusiveSession(callback) {
    return worker.withExclusiveSession(session => callback(Object.freeze({
      inspect: session.inspect,
      runOneIteration: session.runOneIteration,
      recoverExpiredHostClaim: session.recoverExpiredHostClaim,
      acknowledgeFinalised(...args) {
        onAcknowledge();
        return session.acknowledgeFinalised(...args);
      }
    })));
  } };
}

class MemoryJobStore {
  constructor(job) { this.job = clone(job); }
  async ensureJob() { throw new Error('unused'); }
  async claimNext(input) {
    if (!['QUEUED', 'PAUSED'].includes(this.job.status)) return null;
    this.job = { ...this.job, status: 'RUNNING', version: this.job.version + 1,
      updated_at: input.claimed_at, claim: { claim_token: input.claim_token,
        worker_id: input.worker_id, host_id: input.host_id,
        provider_timeout_ms: input.provider_timeout_ms, claimed_at: input.claimed_at,
        lease_expires_at: input.lease_expires_at }, outcome: null };
    return clone(this.job);
  }
  async readJob(id) {
    return this.job.ordinary_analysis_job_id === id ? clone(this.job) : null;
  }
  async readJobByClaimToken(token) {
    return this.job.status === 'RUNNING' && this.job.claim?.claim_token === token
      ? clone(this.job) : null;
  }
  async listHostJobs({ host_id: hostId, status, after_job_id: afterJobId, limit }) {
    const included = this.job.request.binding.host_id === hostId && this.job.status === status
      && (afterJobId === null || this.job.ordinary_analysis_job_id > afterJobId);
    return { jobs: included ? [clone(this.job)].slice(0, limit) : [], next_after_job_id: null };
  }
  async compareAndSwapClaim(input) {
    if (this.job.version !== input.expected_version
      || this.job.claim?.claim_token !== input.claim_token) throw new Error('STALE');
    this.job = { ...this.job, ...clone(input.patch), version: this.job.version + 1 };
    return clone(this.job);
  }
  async recoverNextExpired() { return null; }
}

function scriptedBinary(root) {
  const binary = path.join(root, 'offline-codex-fixture');
  const calls = path.join(root, 'offline-codex-calls');
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const source = `#!${process.execPath}\n'use strict';\n`
    + `const fs=require('node:fs');const path=require('node:path');\n`
    + `let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',v=>input+=v);\n`
    + `process.stdin.on('end',()=>{if(!input)process.exit(2);`
    + `const output=${JSON.stringify(output)};const text=JSON.stringify(output);`
    + `const index=process.argv.indexOf('--output-last-message');if(index<0)process.exit(3);`
    + `fs.writeFileSync(process.argv[index+1],text);`
    + `fs.appendFileSync(${JSON.stringify(calls)},'1\\n');`
    + `const events=[{type:'thread.started',thread_id:'offline-thread'},`
    + `{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text}},`
    + `{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,`
    + `cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}];`
    + `process.stdout.write(events.map(JSON.stringify).join('\\n')+'\\n');});\n`;
  fs.writeFileSync(binary, source, { mode: 0o700 });
  return { binary, calls, count: () => fs.existsSync(calls)
    ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).length : 0 };
}

async function setup(t) {
  const source = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId,
    admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-service-integration-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDirectory = path.join(root, 'source');
  const stateDirectory = path.join(root, 'worker-state');
  const authDirectory = path.join(root, 'auth');
  const cacheDirectory = path.join(root, 'cache');
  fs.mkdirSync(stateDirectory, { mode: 0o700 });
  fs.mkdirSync(authDirectory, { mode: 0o700 });
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const transport = scriptedBinary(root);
  const rows = [{ selection_key: 'fixture', directory: sourceDirectory,
    assessment_partition: 'DEVELOPMENT',
    extraction_profile_key: 'phase2-disclosure/2.1',
    source_audit_profile_key: 'phase2-concept-fit/2.1', binary_path: transport.binary,
    codex_home: authDirectory, model: 'gpt-5.4', reasoning_effort: 'high',
    max_input_bytes: 131072, max_stdout_bytes: 1048576, max_stderr_bytes: 65536 }];
  const executionCatalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(JSON.stringify(rows), {
    hostId: 'test-host'
  });
  assert.equal(executionCatalogue.resolve('fixture').extraction_profile.version, '2.1.0');
  assert.equal(executionCatalogue.resolve('fixture').source_audit_profile.version, '2.1.0');
  const binding = executionCatalogue.bindingFor('fixture');
  const catalogue = { resolve: selectionKey => selectionKey === 'fixture' ? clone(binding) : null };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue,
  clock: () => '2026-09-06T12:00:00.000Z' });
  const store = new MemoryJobStore(queued);
  let token = 0;
  const randomUUID = () => `00000000-0000-4000-8000-${String(++token).padStart(12, '0')}`;
  const makeWorker = () => createOrdinaryAnalysisWorker({ store, catalogue, executionCatalogue,
    hostId: 'test-host', workerId: 'worker-one', providerTimeoutMs: 60_000,
    leaseMs: 120_000, stateDirectory, clock: () => '2026-09-06T12:00:01.000Z', randomUUID });
  const env = { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
    STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-key',
    STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cacheDirectory,
    STORYLINES_ANALYSIS_WORKER_HOST_ID: 'test-host',
    STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON: JSON.stringify(rows),
    STORYLINES_ANALYSIS_SELECTIONS_JSON: JSON.stringify([{ selection_key: 'fixture',
      label: 'Offline fixture', binding }]) };
  const objects = new Map();
  let uploadNumber = 0;
  let failUpload = false;
  let servingAttachment = null;
  const clientFactory = () => ({
    async rpc(name, input) {
      if (name === 'storyline_install_analysis_serving_attachment') {
        if (servingAttachment) assert.deepEqual(input.p_attachment, servingAttachment);
        else servingAttachment = clone(input.p_attachment);
        return { data: clone(servingAttachment), error: null };
      }
      if (name === 'storyline_read_analysis_serving_attachment') {
        return { data: servingAttachment
          && input.p_ordinary_analysis_job_id
            === servingAttachment.authority.ordinary_analysis_job_id
          && input.p_expected_version === servingAttachment.authority.job_version
          ? clone(servingAttachment) : null, error: null };
      }
      assert.fail(`Publisher queue mutation forbidden: ${name}`);
    },
    from(table) {
      assert.equal(table, 'storyline_analysis_jobs');
      let selected;
      return { select() { return this; }, eq(field, value) {
        assert.equal(field, 'ordinary_analysis_job_id'); selected = value; return this;
      }, async maybeSingle() {
        if (selected !== store.job.ordinary_analysis_job_id) return { data: null, error: null };
        const { schema, ...job } = clone(store.job);
        return { data: { schema_version: schema, ...job }, error: null };
      } };
    },
    storage: {
      async getBucket() { return { data: { id: RESULT_BUCKET, name: RESULT_BUCKET,
        public: false, file_size_limit: MAX_OBJECT_BYTES }, error: null }; },
      from(bucket) {
        assert.equal(bucket, RESULT_BUCKET);
        return {
          async download(key) {
            return objects.has(key) ? { data: new Blob([objects.get(key)]), error: null }
              : { data: null, error: { code: 'NoSuchKey', statusCode: '404' } };
          },
          async upload(key, bytes, options) {
            assert.deepEqual(options, { upsert: false, contentType: 'application/json', cacheControl: '0' });
            uploadNumber += 1;
            if (failUpload && uploadNumber === 2) {
              failUpload = false;
              throw new Error('offline upload failure');
            }
            objects.set(key, Buffer.from(bytes));
            return { data: { path: key }, error: null };
          }
        };
      }
    }
  });
  const makePublisher = () => createOrdinaryAnalysisResultPublisher({ env, clientFactory });
  const makeDelivery = () => createOrdinaryAnalysisResultDelivery({
    storage: createSupabaseOrdinaryAnalysisResultStorage({ env, clientFactory }), cacheDirectory
  });
  const makeReconciler = publisher => createOrdinaryAnalysisServiceReconciler({ store,
    hostId: 'test-host', delivery: makeDelivery(), publisher: publisher || makePublisher() });
  return { bundle, store, sourceDirectory, stateDirectory, transport, objects, makeWorker, makePublisher,
    makeReconciler,
    servingAttachment: () => clone(servingAttachment),
    failNextPublication() { uploadNumber = 0; failUpload = true; } };
}

test('real worker service resumes, publishes before acknowledgement and retries delivery only', async t => {
  const fixture = await setup(t);
  const noWait = async () => {};
  const total = fixture.bundle.source_units.length;
  const first = await runOrdinaryAnalysisService({ worker: fixture.makeWorker(),
    publisher: fixture.makePublisher(), maxTotalReservedCalls: total,
    maxIterations: 1, wait: noWait });
  assert.equal(first.reason, 'ITERATION_LIMIT');
  assert.equal(first.total_durable_reserved_calls, 1);
  assert.equal(fixture.transport.count(), 1);
  assert.equal(fixture.store.job.status, 'PAUSED');
  assert.equal(fixture.store.job.outcome.completed_source_units, 1);
  assert.equal(fs.existsSync(path.join(fixture.stateDirectory,
    'ordinary-analysis-worker-state.json')), false);

  const capped = await runOrdinaryAnalysisService({ worker: fixture.makeWorker(),
    publisher: fixture.makePublisher(), maxTotalReservedCalls: 1,
    maxIterations: 1, wait: noWait });
  assert.equal(capped.reason, 'RESERVATION_LIMIT');
  assert.equal(fixture.transport.count(), 1);
  assert.equal(fixture.store.job.status, 'PAUSED');

  fixture.failNextPublication();
  const stateFile = path.join(fixture.stateDirectory, 'ordinary-analysis-worker-state.json');
  const publishing = { async publish(jobId) {
    assert.equal(fs.existsSync(stateFile), true);
    return fixture.makePublisher().publish(jobId);
  } };
  await assert.rejects(runOrdinaryAnalysisService({ worker: fixture.makeWorker(),
    publisher: publishing, maxTotalReservedCalls: total,
    maxIterations: total, wait: noWait }), /ORDINARY_ANALYSIS_SERVICE_DELIVERY_FAILED/);
  assert.equal(fixture.store.job.status, 'READY');
  assert.equal(fs.existsSync(stateFile), true);
  assert.equal(fixture.transport.count(), total);
  assert.equal(JSON.parse(fs.readFileSync(stateFile, 'utf8')).result.status, 'READY');
  assert.equal([...fixture.objects.keys()].some(key => key.startsWith('jobs/')), false);
  assert.equal(fixture.servingAttachment(), null);
  const callsAtReady = fixture.transport.count();

  let publicationReturnedBeforeAcknowledgement = false;
  const retryPublisher = { async publish(jobId) {
    assert.equal(fs.existsSync(stateFile), true);
    const receipt = await fixture.makePublisher().publish(jobId);
    assert.equal(fs.existsSync(stateFile), true);
    assert.ok(fixture.servingAttachment());
    publicationReturnedBeforeAcknowledgement = true;
    return receipt;
  } };
  const delivered = await runOrdinaryAnalysisService({ worker: fixture.makeWorker(),
    publisher: retryPublisher, maxTotalReservedCalls: total,
    maxIterations: 1, wait: noWait });
  assert.equal(delivered.reason, 'ITERATION_LIMIT');
  assert.equal(delivered.total_durable_reserved_calls, total);
  assert.equal(publicationReturnedBeforeAcknowledgement, true);
  assert.equal(fixture.transport.count(), callsAtReady);
  assert.equal(fs.existsSync(stateFile), false);
  assert.equal(fs.readdirSync(path.join(fixture.sourceDirectory, 'cli-responses')).length, total);
  assert.equal(fs.readdirSync(fixture.stateDirectory)
    .filter(name => name.endsWith('.completed')).length, total);
  assert.equal([...fixture.objects.keys()].filter(key => key.startsWith('jobs/')).length, 1);
  assert.match(fixture.store.job.outcome.analysis_snapshot_id, /^analysis-snapshot:[a-f0-9]{64}$/);
  assert.match(fixture.store.job.outcome.candidate_source_audit_id,
    /^candidate-source-audit:[a-f0-9]{64}$/);

  const receiptKey = [...fixture.objects.keys()].find(key => key.startsWith('jobs/'));
  assert.ok(receiptKey);
  fixture.objects.delete(receiptKey);
  const archivesBeforeStartup = fs.readdirSync(fixture.stateDirectory)
    .filter(name => name.endsWith('.completed')).sort();
  let startupPublishes = 0;
  const acceptedPublisher = fixture.makePublisher();
  let startupAcknowledgements = 0;
  const lostResponsePublisher = { async publish(jobId) {
    startupPublishes += 1;
    await acceptedPublisher.publish(jobId);
    throw new Error('lost startup publication response');
  } };
  await assert.rejects(runOrdinaryAnalysisService({ worker: observeAcknowledgements(
    fixture.makeWorker(), () => { startupAcknowledgements += 1; }),
    publisher: fixture.makePublisher(), reconciler: fixture.makeReconciler(lostResponsePublisher),
    maxTotalReservedCalls: total, maxIterations: 1, wait: noWait }),
  /ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED/);
  assert.equal(startupPublishes, 1);
  assert.equal(startupAcknowledgements, 0);
  assert.equal(fixture.transport.count(), callsAtReady);
  assert.equal(fixture.store.job.status, 'READY');
  assert.equal(fs.existsSync(stateFile), false);
  assert.deepEqual(fs.readdirSync(fixture.stateDirectory)
    .filter(name => name.endsWith('.completed')).sort(), archivesBeforeStartup);

  const coldStartup = await runOrdinaryAnalysisService({ worker: observeAcknowledgements(
    fixture.makeWorker(), () => { startupAcknowledgements += 1; }),
    publisher: { publish() { assert.fail('saved startup receipt must be reused'); } },
    reconciler: fixture.makeReconciler({ publish() {
      assert.fail('saved startup receipt must be reused');
    } }), maxTotalReservedCalls: total, maxIterations: 1, wait: noWait });
  assert.equal(coldStartup.reason, 'RESERVATION_LIMIT');
  assert.equal(startupPublishes, 1);
  assert.equal(startupAcknowledgements, 0);
  assert.equal(fixture.transport.count(), callsAtReady);
  assert.equal(fs.existsSync(stateFile), false);
  assert.deepEqual(fs.readdirSync(fixture.stateDirectory)
    .filter(name => name.endsWith('.completed')).sort(), archivesBeforeStartup);

  const validReceipt = Buffer.from(fixture.objects.get(receiptKey));
  const corruptReceipt = Buffer.from('{}');
  fixture.objects.set(receiptKey, corruptReceipt);
  await assert.rejects(runOrdinaryAnalysisService({ worker: observeAcknowledgements(
    fixture.makeWorker(), () => { startupAcknowledgements += 1; }),
  publisher: { publish() { assert.fail('corrupt receipt must not be overwritten'); } },
  reconciler: fixture.makeReconciler({ publish() {
    assert.fail('corrupt receipt must not be overwritten');
  } }), maxTotalReservedCalls: total, maxIterations: 1, wait: noWait }),
  /ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED/);
  assert.deepEqual(fixture.objects.get(receiptKey), corruptReceipt);
  assert.equal(startupAcknowledgements, 0);
  assert.equal(fixture.transport.count(), callsAtReady);
  assert.equal(fixture.store.job.status, 'READY');
  fixture.objects.set(receiptKey, validReceipt);

  fixture.store.job = { ...fixture.store.job, status: 'RECOVERY_REQUIRED',
    version: fixture.store.job.version + 1, claim: null,
    outcome: { code: 'ORDINARY_ANALYSIS_LEASE_EXPIRED' } };
  const blocked = await runOrdinaryAnalysisService({ worker: observeAcknowledgements(
    fixture.makeWorker(), () => { startupAcknowledgements += 1; }),
    publisher: { publish() { assert.fail('orphan must block publication'); } },
    reconciler: fixture.makeReconciler({ publish() {
      assert.fail('orphan must block publication');
    } }), maxTotalReservedCalls: total + 1, maxIterations: 1, wait: noWait });
  assert.equal(blocked.reason, 'RECOVERY_REQUIRED');
  assert.equal(blocked.last_job_id, fixture.store.job.ordinary_analysis_job_id);
  assert.equal(startupAcknowledgements, 0);
  assert.equal(fixture.transport.count(), callsAtReady);
  assert.equal(fs.existsSync(stateFile), false);
});

test('unreaped source capture retains the real worker lock across a source-disabled restart', async t => {
  const fixture = await setup(t);
  const sourceIntakeDriver = { async runOneIteration() {
    throw new Error('ORDINARY_SOURCE_INTAKE_DRIVER_CAPTURE_NOT_REAPED');
  } };
  const stopped = await runOrdinaryAnalysisService({ worker: fixture.makeWorker(),
    publisher: fixture.makePublisher(), sourceIntakeDriver,
    maxTotalReservedCalls: 1, maxIterations: 1, wait: async () => {} });
  assert.equal(stopped.reason, 'SOURCE_RECOVERY_REQUIRED');
  assert.equal(fixture.transport.count(), 0);
  const lock = path.join(fixture.stateDirectory, 'ordinary-analysis-worker.lock');
  assert.equal(fs.existsSync(lock), true);
  const savedLock = fs.readFileSync(lock);
  await assert.rejects(runOrdinaryAnalysisService({ worker: fixture.makeWorker(),
    publisher: fixture.makePublisher(), maxTotalReservedCalls: 1,
    maxIterations: 1, wait: async () => {} }), /ORDINARY_ANALYSIS_SERVICE_SESSION_FAILED/);
  assert.equal(fixture.transport.count(), 0);
  assert.deepEqual(fs.readFileSync(lock), savedLock);
});
