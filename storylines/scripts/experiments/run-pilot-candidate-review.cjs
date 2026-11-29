'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const hash = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name); assert(!entry.isSymbolicLink());
    return entry.isDirectory() ? files(file) : [file];
  });
}
function modules(runtime) {
  return {
    audit: require(path.join(runtime, 'lib/storylines/phase1c-candidate-source-audit')),
    runner: require(path.join(runtime, 'lib/storylines/phase1c-candidate-source-audit-runner')),
    store: require(path.join(runtime, 'lib/storylines/phase1c-candidate-source-audit-store')),
    provider: require(path.join(runtime, 'lib/storylines/codex-cli-model-provider')),
    journal: require(path.join(runtime, 'lib/storylines/codex-cli-response-journal'))
  };
}
function prepare(source, destination) {
  assert(!fs.existsSync(destination), 'REVIEW_DESTINATION_EXISTS');
  const sourceStore = require('../../lib/storylines/phase1a-store').createFilePhase1AStore({
    directory: path.join(source, 'analysis'), readOnly: true });
  const runs = sourceStore.listRuns(); assert.equal(runs.length, 1);
  assert.equal(runs[0].status, 'ready', 'EXTRACTION_NOT_COMPLETE');
  const snapshot = sourceStore.getSnapshot(runs[0].analysis_snapshot_id);
  const prior = read(path.join(source, 'prepared.json'));
  fs.mkdirSync(destination, { mode: 0o700 });
  const runtime = path.join(destination, 'runtime'); fs.mkdirSync(runtime);
  for (const name of ['lib', 'scripts']) fs.cpSync(path.join(root, name), path.join(runtime, name), { recursive: true });
  const sharedCore = path.dirname(require.resolve('@precedent-machine/shared-source-core'));
  fs.cpSync(sharedCore, path.join(runtime, 'node_modules/@precedent-machine/shared-source-core'), { recursive: true });
  const m = modules(runtime), profile = structuredClone(m.audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  profile.limits.max_candidates_per_batch = 8;
  m.audit.assertCandidateSourceAuditSnapshotProfile(snapshot, profile);
  const batches = m.audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot, profile,
    target_candidate_ids: snapshot.candidates.map(candidate => candidate.candidate_id),
    rendered_prompt_byte_count: batch => m.runner.candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile, batch }) });
  const targets = batches.flatMap(batch => batch.target_candidate_ids);
  assert.equal(new Set(targets).size, snapshot.candidates.length);
  assert.equal(targets.length, snapshot.candidates.length);
  assert.deepEqual([...targets].sort(), snapshot.candidates.map(candidate => candidate.candidate_id).sort());
  save(path.join(destination, 'snapshot.json'), snapshot);
  const binary = fs.realpathSync(prior.binary);
  const dependencies = Object.fromEntries(['lib', 'scripts', 'node_modules'].flatMap(name => files(path.join(runtime, name)))
    .map(file => [path.relative(runtime, file), hash(fs.readFileSync(file))]));
  const prepared = { schema: 'pilot-candidate-review/1', source, snapshot_id: snapshot.analysis_snapshot_id,
    snapshot_sha256: hash(fs.readFileSync(path.join(destination, 'snapshot.json'))), profile,
    settings: prior.settings, binary, binary_sha256: hash(fs.readFileSync(binary)), dependencies,
    batches: batches.map(batch => ({ id: batch.audit_batch_id, targets: batch.target_candidate_ids,
      source_ids: batch.source_units.map(unit => unit.source_unit_id) })),
    candidates: snapshot.candidates.length, source_units: snapshot.source_units.length,
    retries: 0, maximum_calls_per_execution: 1, acceptance: false, publication: false };
  save(path.join(destination, 'prepared.json'), prepared);
  return { prepared_sha256: hash(fs.readFileSync(path.join(destination, 'prepared.json'))), batches: batches.length, candidates: targets.length };
}
function verify(destination, expected) {
  const file = path.join(destination, 'prepared.json'); assert.equal(hash(fs.readFileSync(file)), expected);
  const p = read(file), runtime = path.join(destination, 'runtime');
  assert.equal(hash(fs.readFileSync(__filename)), p.dependencies['scripts/experiments/run-pilot-candidate-review.cjs']);
  for (const [name, digest] of Object.entries(p.dependencies)) assert.equal(hash(fs.readFileSync(path.join(runtime, name))), digest, name);
  assert.equal(fs.realpathSync(p.binary), p.binary);
  assert.equal(hash(fs.readFileSync(p.binary)), p.binary_sha256);
  assert.equal(hash(fs.readFileSync(path.join(destination, 'snapshot.json'))), p.snapshot_sha256);
  return p;
}
async function execute(destination, expected) {
  const p = verify(destination, expected), runtime = path.join(destination, 'runtime'), m = modules(runtime);
  const snapshot = read(path.join(destination, 'snapshot.json'));
  const store = m.store.createFileCandidateSourceAuditStore({ directory: path.join(destination, 'analysis') });
  const native = m.provider.createCodexCliTransport();
  const provider = m.provider.createCodexCliModelProvider({ ...p.settings, binaryPath: p.binary,
    journal: m.journal.createFileCodexCliResponseJournal({ directory: path.join(destination, 'journal') }),
    transport: async input => {
      verify(destination, expected);
      const args = [...input.args], index = args.indexOf('project_doc_max_bytes=0'); assert(index > 0);
      args.splice(index - 1, 0, '-c', 'model_provider="storylines_single_attempt"', '-c',
        'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}');
      return native({ ...input, args });
    } });
  const checked = { ...provider, complete: async request => {
    const planned = p.batches.find(batch => batch.id === request.audit_batch_id); assert(planned);
    assert.deepEqual(request.target_candidate_ids, planned.targets);
    assert.deepEqual(request.source_units.map(unit => unit.source_unit_id), planned.source_ids);
    assert.deepEqual(request.source_audit_profile, p.profile);
    return provider.complete(request);
  } };
  const result = await m.runner.runCandidateSourceAudit({ analysis_snapshot: snapshot, profile: p.profile,
    store, provider: checked, idempotency_key: `pilot-candidate-review:${expected}`, max_model_calls: 1 });
  verify(destination, expected); assert(provider.liveCallCount <= 1);
  return { result, live_calls: provider.liveCallCount, acceptance: false, publication: false };
}
module.exports = { prepare, verify, execute };
if (require.main === module) Promise.resolve().then(async () => {
  const [action, first, second] = process.argv.slice(2);
  assert(['--prepare', '--execute', '--verify'].includes(action));
  assert(path.isAbsolute(first));
  if (action === '--prepare') { assert(path.isAbsolute(second)); return prepare(first, second); }
  assert.match(second, /^[a-f0-9]{64}$/);
  return action === '--execute' ? execute(first, second) : verify(first, second);
}).then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.message); process.exitCode = 1; });
