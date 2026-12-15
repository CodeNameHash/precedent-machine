'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
const { createLocalDevelopmentJobStore } = require('../scripts/experiments/local-development-job-store.cjs');
const { singleAttemptArguments, writeLauncher } = require('../scripts/experiments/local-single-attempt-launcher.cjs');
const { acquirePrivateKernelLock } = require('../lib/storylines/private-kernel-lock');
const { defaultHtml } = require('./helpers/background-section-structure-fixture');
const { createReleasedSharedSourceCore, OFFLINE_VERIFICATION_MODE } = require('../lib/storylines/released-shared-source-core');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function temporary(t) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-harness-')));
  fs.chmodSync(directory, 0o700);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
async function fixture(t, executionProfile) {
  const root = temporary(t), sourceDirectory = path.join(root, 'source');
  const rawBytes = Buffer.from(defaultHtml().replace(
    '<p>The board met and discussed several paths.</p>',
    '<p>The board met and discussed several paths.</p><p>The advisers considered alternatives.</p><p>The directors reviewed the process.</p>'));
  const source = { rawBytes, core: createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE, clock: () => new Date('2026-09-05T12:00:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(rawBytes, { status: 200, headers: {
      'content-type': 'text/html', 'content-length': String(rawBytes.length) } })
  }) };
  const transactionInput = { target_identity: '0000000001', transaction_anchor: { issuer_cik: '0000000001',
    accession_number: '0000000001-26-000002', document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 };
  source.transactionId = await source.core.registerTransaction(transactionInput);
  source.admissionSetId = await source.core.admitDealSources({ transaction_id: source.transactionId,
    sources: [{ sec_url: 'https://www.sec.gov/Archives/edgar/data/0000000001/000000000126000001/example.htm', source_role: 'MERGER_PROXY_DEFINITIVE' }] });
  source.document = (await source.core.getAdmissionSet(source.admissionSetId)).documents[0];
  source.canonicalBytes = await source.core.readCanonicalBytes(source.document.admitted_source_id);
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()].find(row => row.transaction_id === source.transactionId), sourceUnits: section.source_units, orderedSection: section.ordered_section });
  saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const binary = path.join(root, 'synthetic-cli');
  fs.writeFileSync(binary, `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path');
(async()=>{let text='';for await(const part of process.stdin)text+=part;
const request=JSON.parse(text.slice(text.lastIndexOf('REQUEST_JSON:')+13));
fs.appendFileSync(path.join(__dirname,'requests.jsonl'),JSON.stringify({request,args:process.argv.slice(2)})+'\\n');
const output={candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
console.log(JSON.stringify({type:'thread.started',thread_id:'synthetic'}));
console.log(JSON.stringify({type:'turn.started'}));
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}));})();
`, { mode: 0o700 });
  const auth = path.join(root, 'auth'); fs.mkdirSync(auth, { mode: 0o700 });
  const prepared = await harness.prepare({ directory: path.join(root, 'run'), sourceDirectory, executionProfile,
    sourceAdmission: {
      transaction_input: transactionInput,
      source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
      source_policy: { policy_id: 'synthetic-admitted-source', version: '1', digest: 'a'.repeat(64) },
      assessment_partition: 'DEVELOPMENT'
    }, providerOptions: { model: 'synthetic-no-model', reasoningEffort: 'medium', binaryPath: binary,
      parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 },
    providerTimeoutMs: 5000, leaseMs: 120000 });
  const copied = require(path.join(prepared.runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  return { root, prepared, copied, bundle };
}
test('local ordinary policy and coordinator run four real worker calls, then cold resume without a fifth call in the first batch', async t => {
  const f = await fixture(t), p = f.prepared;
  assert.equal(fs.existsSync(path.join(f.root, 'requests.jsonl')), false);
  const verified = await f.copied.verify(p.directory, p.frozen_sha256);
  assert.equal(verified.job.schema, 'storylines-ordinary-analysis-job/1.8.0');
  assert.equal(verified.config.policy.schema, 'storylines-ordinary-source-installed-execution-policy/1.8.0');
  assert.equal(verified.config.response_parser_version, 'storylines-codex-cli-jsonl/1.2.0');
  assert.equal(f.bundle.package_document.sec_identity.source_role, 'MERGER_PROXY_DEFINITIVE');
  assert.notEqual(f.bundle.package_document.sec_identity.accession_number, '0000000001-26-000002');
  await assert.rejects(harness.prepare({ directory: path.join(f.root, 'wrong-anchor'), sourceDirectory: path.join(f.root, 'source'),
    sourceAdmission: { assessment_partition: 'DEVELOPMENT', transaction_input: {
      target_identity: '0000000001', transaction_anchor: { issuer_cik: '0000000001',
        accession_number: '0000000001-26-000001', document_role: 'MERGER_PROXY_DEFINITIVE' },
      announced_transaction_ordinal: 0 } } }));
  assert.equal(fs.existsSync(path.join(f.root, 'wrong-anchor')), false);
  const first = await f.copied.execute(p.directory, p.frozen_sha256, 1);
  if(first.result.status!=='PAUSED'){
    const execution=verified.catalogues.resolve(verified.config.selection_key).execution;
    const journal=path.join(execution.directory,'cli-responses');
    t.diagnostic(JSON.stringify({result:first.result,journal:fs.existsSync(journal)?fs.readdirSync(journal).map(name=>JSON.parse(fs.readFileSync(path.join(journal,name)))):[]}));
  }
  assert.equal(first.result.status, 'PAUSED',JSON.stringify(first.result));
  assert.equal(first.final_reserved - first.initial_reserved, 4);
  const requests = () => fs.readFileSync(path.join(f.root, 'requests.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(requests().length, 4);
  for (const row of requests()) {
    assert.equal(row.request.prompt_template.version, '1.5.0');
    assert.equal(row.request.extraction_profile.version, '2.13.0');
    assert.equal(row.args.filter(value => value.includes('request_max_retries=0')).length, 1);
    assert.equal(row.args.filter(value => value === '--output-last-message').length, 1);
  }
  await assert.rejects(f.copied.execute(p.directory, p.frozen_sha256, 1), /BATCH_REUSE_OR_GAP/);
  await assert.rejects(f.copied.execute(p.directory, p.frozen_sha256, 2, '0'.repeat(64)), /PRIOR_REVIEW_REQUIRED/);
  const priorHash = sha(fs.readFileSync(path.join(p.directory, 'batches/1/result.json')));
  const iterationFile = path.join(p.directory, 'batches/1/iteration-00.json');
  const iterationBytes = fs.readFileSync(iterationFile);
  fs.appendFileSync(iterationFile, '\n');
  await assert.rejects(f.copied.execute(p.directory, p.frozen_sha256, 2, priorHash), /PRIOR_BATCH_CHANGED/);
  fs.writeFileSync(iterationFile, iterationBytes);
  const dependencyFile = path.join(p.runtime, 'node_modules/@precedent-machine/shared-source-core/index.js');
  const dependencyBytes = fs.readFileSync(dependencyFile);
  fs.appendFileSync(dependencyFile, '\n');
  await assert.rejects(f.copied.verify(p.directory, p.frozen_sha256));
  fs.writeFileSync(dependencyFile, dependencyBytes);
  assert.equal(requests().length, 4);
  const script = path.join(p.runtime, 'scripts/experiments/run-local-ordinary-development.cjs');
  const cold = spawnSync(process.execPath, [script, 'execute', p.directory, p.frozen_sha256, '2', priorHash], { encoding: 'utf8', timeout: 30000 });
  assert.equal(cold.status, 0, cold.stderr);
  const second = JSON.parse(cold.stdout);
  assert.equal(second.result.status, 'READY');
  assert.equal(requests().length, f.bundle.source_units.length);
  assert.equal(second.final_reserved, f.bundle.source_units.length);
  assert.equal((await f.copied.verify(p.directory, p.frozen_sha256)).job.status, 'READY');
  const saved = requests().length;
  await assert.rejects(f.copied.execute(p.directory, p.frozen_sha256, 3,
    sha(fs.readFileSync(path.join(p.directory, 'batches/2/result.json')))), /PRIOR_NOT_RESUMABLE/);
  assert.equal(requests().length, saved);
});
test('explicit meeting-owner context configuration uses job1.9 without changing the legacy default', async t => {
  await assert.rejects(harness.prepare({ executionProfile: 'unknown' }), /EXPLICIT_PROFILE_INVALID/);
  const f = await fixture(t, 'phase2-meeting-owner-context/2.14'), p = f.prepared;
  const checked = await f.copied.verify(p.directory, p.frozen_sha256);
  assert.equal(checked.config.schema, 'local-ordinary-development/2');
  assert.equal(checked.job.schema, 'storylines-ordinary-analysis-job/1.9.0');
  assert.equal(checked.config.policy.schema, 'storylines-ordinary-source-installed-execution-policy/1.9.0');
  const first = await f.copied.execute(p.directory, p.frozen_sha256, 1);
  assert.equal(first.result.status, 'PAUSED');
  assert.equal(first.final_reserved, 4);
  const requests = fs.readFileSync(path.join(f.root, 'requests.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(requests.length, 4);
  for (const row of requests) assert.equal(row.request.extraction_profile.version, '2.14.0');
  const second = await f.copied.execute(p.directory, p.frozen_sha256, 2,
    sha(fs.readFileSync(path.join(p.directory, 'batches/1/result.json'))));
  assert.equal(second.result.status, 'READY');
  assert.equal(second.final_reserved, f.bundle.source_units.length);
  const frozenFile = path.join(p.directory, 'frozen.json'), original = fs.readFileSync(frozenFile);
  const changed = JSON.parse(original); changed.schema = 'local-ordinary-development/1';
  fs.writeFileSync(frozenFile, JSON.stringify(changed));
  await assert.rejects(f.copied.verify(p.directory, sha(fs.readFileSync(frozenFile))));
  fs.writeFileSync(frozenFile, original);
  assert.equal((await f.copied.verify(p.directory, p.frozen_sha256)).job.status, 'READY');
});
test('local job store refuses concurrent ownership, changed request and stale token, version or lease', async t => {
  const f = await fixture(t), p = f.prepared, directory = path.join(p.directory, 'jobs');
  const store = createLocalDevelopmentJobStore({ directory }), job = await store.readJob(p.job_id);
  const lock = acquirePrivateKernelLock({ directory, name: '.job.kernel-lock', legacy_name: '.job.legacy-lock' });
  await assert.rejects(store.readJob(p.job_id), /LOCK_ACTIVE/); lock();
  const altered = structuredClone(job); altered.request.public.selection_key = 'foreign';
  await assert.rejects(store.ensureJob(altered), /REQUEST_CHANGED/);
  const claimedAt = new Date(Date.parse(job.updated_at) + 1000).toISOString();
  const claimed = await store.claimNext({ host_id: job.request.binding.host_id, worker_id: 'test-worker',
    claim_token: crypto.randomUUID(), provider_timeout_ms: 5000, claimed_at: claimedAt,
    lease_expires_at: new Date(Date.parse(claimedAt) + 120000).toISOString() });
  assert.equal((await createLocalDevelopmentJobStore({ directory }).readJob(p.job_id)).version, claimed.version);
  const change = { ordinary_analysis_job_id: p.job_id, expected_version: claimed.version,
    claim_token: claimed.claim.claim_token, must_be_unexpired_at: claimedAt,
    patch: { updated_at: claimedAt, claim: claimed.claim } };
  for (const patch of [{ expected_version: 0 }, { claim_token: crypto.randomUUID() },
    { must_be_unexpired_at: claimed.claim.lease_expires_at }]) {
    await assert.rejects(store.compareAndSwapClaim({ ...change, ...patch }), /STALE_CLAIM/);
  }
  await assert.rejects(store.compareAndSwapClaim({ ...change, patch: { ...change.patch, request: job.request } }), /STALE_CLAIM/);
  assert.equal((await store.readJob(p.job_id)).version, claimed.version);
  const batchLock = acquirePrivateKernelLock({ directory:p.directory, name:'.batch.kernel-lock', legacy_name:'.batch.legacy-lock' });
  await assert.rejects(f.copied.execute(p.directory,p.frozen_sha256,1),/LOCK_ACTIVE/); batchLock();
  fs.writeFileSync(path.join(directory, '00000002.json'), '{"schema":', { flag: 'wx', mode: 0o600 });
  await assert.rejects(store.readJob(p.job_id));
  await assert.rejects(f.copied.execute(p.directory, p.frozen_sha256, 1));
  assert.equal(fs.existsSync(path.join(f.root, 'requests.jsonl')), false);
});
test('single-attempt launcher preserves native output path and process status and refuses conflicting settings or changed executable', t => {
  const root = temporary(t), binary = path.join(root, 'capture'), launcher = path.join(root, 'launcher');
  fs.writeFileSync(binary, `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(path.join(root, 'args.json'))},JSON.stringify(process.argv.slice(2)));process.exit(7);\n`, { mode: 0o700 });
  writeLauncher(launcher, binary);
  const args = ['exec', '--output-last-message', path.join(root, 'native result.json'), '-'];
  const result = spawnSync(launcher, args, { encoding: 'utf8' });
  assert.equal(result.status, 7);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'args.json'))), singleAttemptArguments(args));
  for (const config of ['model_provider="other"', 'request_max_retries=1', 'stream_max_retries=2']) {
    assert.throws(() => singleAttemptArguments(['exec', '-c', config, ...args.slice(1)]), /ARGUMENTS_INVALID/);
  }
  fs.appendFileSync(binary, '\n');
  assert.equal(spawnSync(launcher, args).status, 126);
  const signalBinary = path.join(root, 'signal'), signalLauncher = path.join(root, 'signal-launcher');
  fs.writeFileSync(signalBinary, `#!${process.execPath}\nprocess.kill(process.pid,'SIGTERM');\n`, { mode: 0o700 });
  writeLauncher(signalLauncher, signalBinary);
  assert.equal(spawnSync(signalLauncher, args).signal, 'SIGTERM');
  const forwardedBinary = path.join(root, 'forwarded-signal'), forwardedLauncher = path.join(root, 'forwarded-launcher');
  const marker = path.join(root, 'signal-received');
  fs.writeFileSync(forwardedBinary, `#!${process.execPath}
process.on('SIGTERM',()=>{require('node:fs').writeFileSync(${JSON.stringify(marker)},'SIGTERM');process.removeAllListeners('SIGTERM');process.kill(process.pid,'SIGTERM');});
console.log('ready');setInterval(()=>{},1000);\n`, { mode: 0o700 });
  writeLauncher(forwardedLauncher, forwardedBinary);
  const controller = `const c=require('node:child_process').spawn(${JSON.stringify(forwardedLauncher)},${JSON.stringify(args)});
c.stdout.once('data',()=>c.kill('SIGTERM'));c.on('exit',(code,signal)=>{console.log(JSON.stringify({code,signal}));});`;
  const forwarded = spawnSync(process.execPath, ['-e', controller], { encoding: 'utf8', timeout: 5000 });
  assert.equal(forwarded.status, 0, forwarded.stderr);
  assert.deepEqual(JSON.parse(forwarded.stdout), { code: null, signal: 'SIGTERM' });
  assert.equal(fs.readFileSync(marker, 'utf8'), 'SIGTERM');
});
