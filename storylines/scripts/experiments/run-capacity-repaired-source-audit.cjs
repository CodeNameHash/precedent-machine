'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sha = value => createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const SCRIPT = 'audit-driver.cjs';
function assertControls(f) {
  assert.equal(f.schema, 'capacity-source-audit/3');
  assert.equal(f.response_parser, 'storylines-codex-cli-jsonl/1.2.0');
  assert.equal(f.maximum_calls_per_batch, 4); assert.equal(f.retries, 0);
  assert.equal(f.profile_version, '2.11.0'); assert.equal(f.extraction_mutation, false);
  assert.equal(f.cold_proof_verification, 'EVERY_BATCH');
  assert.equal(f.human_acceptance, false); assert.equal(f.publication, false);
}
function modules(runtime) {
  const from = file => require(path.join(runtime, file));
  return {
    capacity: from('scripts/experiments/run-capacity-repaired-development-run.cjs'),
    normal: from('scripts/experiments/run-normal-development-run.cjs'),
    io: from('scripts/experiments/run-metsera-output-pilot.cjs'),
    engine: from('lib/storylines/phase1a-analysis.js'),
    source: from('lib/storylines/local-source-bundle.js'),
    proof: from('lib/storylines/source-capacity-recovery-verification.js'),
    audit: from('lib/storylines/phase1c-candidate-source-audit-runner.js'),
    stores: from('lib/storylines/phase1c-candidate-source-audit-store.js'),
    profile: from('lib/server/ordinary-analysis-profile-resolver.js').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE,
    native: from('lib/storylines/codex-cli-model-provider.js'),
    journal: from('lib/storylines/codex-cli-response-journal.js')
  };
}
function runtimeFor(directory, hash) {
  assert.match(hash || '', /^[a-f0-9]{64}$/);
  const file = path.join(directory, 'frozen.json');
  assert.equal(sha(fs.readFileSync(file)), hash, 'AUDIT_EXTRACTION_FREEZE_CHANGED');
  const f = read(file); assert.equal(f.schema, 'capacity-repaired-development-run/1');
  assert.equal(path.resolve(f.runtime), path.resolve(directory, 'runtime'));
  for (const [name, digest] of Object.entries(f.dependencies))
    assert.equal(sha(fs.readFileSync(path.join(f.runtime, name))), digest, name);
  return f.runtime;
}
function extractionInput(directory, f, m) {
  const originalStore = m.engine.createFilePhase1AStore({ directory: path.join(f.original_directory, 'work/analysis'), readOnly: true });
  const store = m.engine.createFilePhase1AStore({ directory: path.join(directory, 'work/analysis'), readOnly: true });
  const originals = originalStore.listRuns(), runs = store.listRuns();
  assert.equal(originals.length, 1); assert.equal(runs.length, 1);
  const originalRun = originals[0], run = runs[0];
  assert.equal(run.status, 'ready', 'AUDIT_COMPLETE_EXTRACTION_REQUIRED');
  const loaded = m.source.loadLocalSourceBundle({ directory: path.join(directory, 'work') });
  return { originalRun, originalModelRuns: originalStore.listModelRuns(originalRun.analysis_run_id)
    .filter(record => record.status === 'COMPLETED'), run, snapshot: store.getSnapshot(run.analysis_snapshot_id),
  modelRuns: store.listModelRuns(run.analysis_run_id), sourceCore: loaded.sourceCore,
  boundary: f.boundary, preparationReceipt: read(path.join(directory, 'preparation.json')),
  repairParentRun: read(path.join(directory, 'repair-parent-run.json')),
  repairParentModelRuns: read(path.join(directory, 'repair-parent-models.json')) };
}
function assertAuditRequest(request) {
  assert.equal(request.purpose, 'candidate-source-audit', 'AUDIT_ONLY_REQUEST_REQUIRED');
}
async function runAuditBatch({ m, snapshot, context, store, provider, idempotencyKey, signal }) {
  return m.audit.runCandidateSourceAudit({ analysis_snapshot: snapshot, candidate_proof_context: context,
    store, provider: { complete: request => { assertAuditRequest(request); return provider.complete(request); } },
    idempotency_key: idempotencyKey, profile: m.profile, max_model_calls: 4, signal });
}
function batchResult(audit, native) {
  return { source_audit: audit, live_calls: native.liveCallCount, replay_calls: native.replayCallCount,
    paused: audit.status === 'partial' && audit.pause_reason === 'MODEL_CALL_BUDGET_REACHED',
    human_acceptance: false, publication: false };
}
async function prepare({ extractionDirectory, extractionHash, directory }) {
  extractionDirectory = fs.realpathSync(extractionDirectory); directory = path.resolve(directory);
  assert(!fs.existsSync(directory), 'DESTINATION_EXISTS');
  const runtime = runtimeFor(extractionDirectory, extractionHash), m = modules(runtime);
  const extraction = m.capacity.verify(extractionDirectory, extractionHash);
  assert.equal(extraction.response_parser, m.native.RESPONSE_PARSER_VERSION_V1_2);
  const before = m.normal.savedState(extractionDirectory);
  const input = extractionInput(extractionDirectory, extraction, m);
  const checked = await m.proof.prepareRepairedCapacityRecoveryProofContext(input);
  const idempotency = `capacity-repaired-source-audit:${input.snapshot.analysis_snapshot_id}`;
  const planned = await m.audit.runCandidateSourceAudit({ analysis_snapshot: input.snapshot,
    candidate_proof_context: checked.context, store: m.stores.createMemoryCandidateSourceAuditStore(),
    idempotency_key: idempotency, profile: m.profile, max_model_calls: 0,
    provider: { complete: async () => { throw Error('AUDIT_PREPARATION_TRANSPORT_FORBIDDEN'); } } });
  assert.deepEqual(m.normal.savedState(extractionDirectory), before, 'AUDIT_EXTRACTION_MUTATED');
  fs.mkdirSync(directory, { mode: 0o700 });
  fs.copyFileSync(__filename, path.join(directory, SCRIPT), fs.constants.COPYFILE_EXCL);
  fs.chmodSync(path.join(directory, SCRIPT), 0o600);
  for (const [name, value] of Object.entries({ 'audit-profile.json': m.profile,
    'proof-verification.json': checked.verification, 'plan.json': planned })) m.io.saveExclusive(path.join(directory, name), value);
  const inputs = Object.fromEntries([SCRIPT, 'audit-profile.json', 'proof-verification.json', 'plan.json']
    .map(name => [name, sha(fs.readFileSync(path.join(directory, name)))]));
  const f = { schema: 'capacity-source-audit/3', maximum_calls_per_batch: 4, retries: 0,
    response_parser: m.native.RESPONSE_PARSER_VERSION_V1_2,
    profile_version: '2.11.0', extraction_mutation: false, cold_proof_verification: 'EVERY_BATCH',
    human_acceptance: false, publication: false, runtime, extraction_directory: extractionDirectory,
    extraction_frozen_sha256: extractionHash, extraction_saved_state: before, inputs,
    analysis_run_id: input.run.analysis_run_id, analysis_snapshot_id: input.snapshot.analysis_snapshot_id,
    idempotency_key: idempotency, provider_calls: 0 };
  assertControls(f); m.io.saveExclusive(path.join(directory, 'frozen.json'), f);
  const hash = sha(fs.readFileSync(path.join(directory, 'frozen.json'))); verify(directory, hash);
  return { directory, frozen_sha256: hash, planned, provider_calls: 0 };
}
function verify(directory, hash) {
  assert.match(hash || '', /^[a-f0-9]{64}$/);
  assert.equal(sha(fs.readFileSync(path.join(directory, 'frozen.json'))), hash, 'AUDIT_FREEZE_CHANGED');
  const f = read(path.join(directory, 'frozen.json')); assertControls(f);
  for (const [name, digest] of Object.entries(f.inputs))
    assert.equal(sha(fs.readFileSync(path.join(directory, name))), digest, name);
  assert.equal(runtimeFor(f.extraction_directory, f.extraction_frozen_sha256), f.runtime);
  const m = modules(f.runtime), extraction = m.capacity.verify(f.extraction_directory, f.extraction_frozen_sha256);
  assert.deepEqual(m.normal.savedState(f.extraction_directory), f.extraction_saved_state, 'AUDIT_EXTRACTION_STATE_CHANGED');
  assert.deepEqual(read(path.join(directory, 'audit-profile.json')), m.profile);
  return { f, m, extraction };
}
async function execute(directory, hash, number, reviewed) {
  directory = fs.realpathSync(directory); const { f, m, extraction } = verify(directory, hash);
  assert.equal(fs.realpathSync(__filename), fs.realpathSync(path.join(directory, SCRIPT)), 'EXECUTE_PINNED_AUDIT_DRIVER_ONLY');
  const input = extractionInput(f.extraction_directory, extraction, m);
  assert.equal(input.run.analysis_run_id, f.analysis_run_id); assert.equal(input.snapshot.analysis_snapshot_id, f.analysis_snapshot_id);
  const checked = await m.proof.prepareRepairedCapacityRecoveryProofContext(input);
  assert.deepEqual(checked.verification, read(path.join(directory, 'proof-verification.json')), 'AUDIT_PROOF_VERIFICATION_CHANGED');
  verify(directory, hash);
  const batch = m.normal.openBatch(directory, number, hash, reviewed);
  const abort = new AbortController(), stop = () => abort.abort(); let active;
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  const transport = m.native.createCodexCliTransport();
  const native = m.native.createCodexCliModelProvider({ ...extraction.settings, binaryPath: extraction.binary, signal: abort.signal,
    responseParser: m.native.parseCodexJsonLinesV1_2, parserVersion: m.native.RESPONSE_PARSER_VERSION_V1_2,
    journal: m.journal.createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal'), maxResponseBytes: extraction.settings.maxStdoutBytes }),
    transport: async invocation => {
      verify(directory, hash); assert(active);
      const final = invocation.args[invocation.args.indexOf('--output-last-message') + 1], args = m.io.buildArgs(invocation.cwd, final);
      assert(args.includes(extraction.settings.model)); assert(args.includes(`model_reasoning_effort="${extraction.settings.reasoningEffort}"`));
      assert(args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
      fs.mkdirSync(path.join(directory, 'dispatches'), { recursive: true, mode: 0o700 });
      m.io.saveExclusive(path.join(directory, 'dispatches', `${active}.json`), { request_sha256: active,
        encoded_sha256: sha(invocation.stdin), args, batch: number });
      m.io.saveExclusive(path.join(batch, `${active}.encoded.txt`), invocation.stdin);
      try { const result = await transport({ ...invocation, args }); m.io.saveExclusive(path.join(batch, `${active}.transport.json`), result); return result; }
      finally { if (fs.existsSync(final)) m.io.saveExclusive(path.join(batch, `${active}.native-final.txt`), fs.readFileSync(final, 'utf8')); }
    } });
  try {
    const provider = { complete: async request => {
      verify(directory, hash); assertAuditRequest(request);
      if (abort.signal.aborted) throw Error('AUDIT_ABORTED');
      active = m.normal.reserveRequest(batch, request, 4);
      const response = await native.complete(request); m.io.saveExclusive(path.join(batch, `${active}.response.json`), response); return response;
    } };
    const auditDirectory = path.join(directory, 'work/audit');
    fs.mkdirSync(auditDirectory, { recursive: true, mode: 0o700 });
    const store = m.stores.createFileCandidateSourceAuditStore({ directory: auditDirectory });
    const audit = await runAuditBatch({ m, snapshot: input.snapshot, context: checked.context, store,
      provider, idempotencyKey: f.idempotency_key, signal: abort.signal });
    const checkedAudit = m.audit.readCandidateSourceAuditResult({ analysis_snapshot: input.snapshot,
      candidate_proof_context: checked.context, store, idempotency_key: f.idempotency_key, profile: m.profile });
    assert.deepEqual(checkedAudit.candidate_proof_holds, checked.verification.holds, 'AUDIT_PROOF_HOLDS_CHANGED');
    const result = batchResult(audit, native);
    verify(directory, hash);
    const receipt = { frozen_sha256: hash, batch: number, result, saved_state: m.normal.savedState(directory), batch_artifacts: m.normal.batchArtifacts(batch) };
    m.io.saveExclusive(path.join(batch, 'result.json'), receipt); return receipt;
  } catch (error) { m.io.saveExclusive(path.join(batch, 'failure.json'), { frozen_sha256: hash, message: error.message }); throw error; }
  finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
module.exports = { prepare, verify, execute, assertControls, assertAuditRequest, runAuditBatch, batchResult, runtimeFor, extractionInput };
if (require.main === module) {
  const [action, directory, hash, number, reviewed] = process.argv.slice(2);
  assert(['verify', 'execute'].includes(action));
  Promise.resolve(action === 'verify' ? verify(path.resolve(directory), hash).f : execute(directory, hash, Number(number), reviewed))
    .then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
