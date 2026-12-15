'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const save = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
function runtimeFiles(directory){return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{assert(!entry.isSymbolicLink());const file=path.join(directory,entry.name);return entry.isDirectory()?runtimeFiles(file):[file];});}
function parent(directory, expected) {
  const verifier = require(path.join(directory, 'runtime/scripts/experiments/run-pilot-candidate-review.cjs'));
  return verifier.verify(directory, expected);
}
function modules(directory) {
  const base = path.join(directory, 'runtime/lib/storylines');
  return {
    audit: require(path.join(base, 'phase1c-candidate-source-audit')),
    runner: require(path.join(base, 'phase1c-candidate-source-audit-runner')),
    format: require(path.join(base, 'phase1c-candidate-source-audit-format')),
    provider: require(path.join(base, 'codex-cli-model-provider')),
    journal: require(path.join(base, 'codex-cli-response-journal')),
    digest: require(path.join(base, 'phase1a-model-provider')).modelRequestDigest,
    contentId: require(path.join(base, 'phase0-analysis')).contentId
  };
}
function prepare(candidateDirectory, destination, candidateSha) {
  assert(!fs.existsSync(destination), 'OMISSION_DESTINATION_EXISTS');
  const prior = parent(candidateDirectory, candidateSha);
  const root=path.resolve(__dirname,'../..');
  fs.mkdirSync(destination,{mode:0o700});
  const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime);
  for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
  const m=modules(destination);
  const snapshot = read(path.join(candidateDirectory, 'snapshot.json'));
  const profile = structuredClone(m.audit.PHASE2_DENSE_OMISSION_SOURCE_AUDIT_PROFILE);
  m.audit.assertCandidateSourceAuditSnapshotProfile(snapshot, profile);
  const size = batch => m.runner.candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot, profile, batch });
  const batches = m.audit.planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [], profile, rendered_prompt_byte_count: size });
  const targets = batches.flatMap(batch => batch.omission_target_source_unit_ids);
  assert.equal(new Set(targets).size, targets.length);
  assert.deepEqual([...targets].sort(), snapshot.source_units.map(unit => unit.source_unit_id).sort());
  assert.deepEqual([...new Set(batches.flatMap(batch => batch.omission_existing_candidate_inventory.map(c => c.candidate_id)))].sort(),
    snapshot.candidates.map(c => c.candidate_id).sort());
  const packets = batches.map((batch, index) => {
    assert.equal(batch.target_candidate_ids.length, 0);
    const request = { purpose: 'candidate-source-audit', contract_version: profile.contract_version,
      source_audit_profile: profile, prompt: m.runner.SOURCE_AUDIT_PROMPT,
      base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
      base_analysis_snapshot_digest: m.contentId('candidate-source-audit-base-snapshot', snapshot),
      target_scope: profile.target_scope, ...batch };
    request.request_digest = m.digest(request);
    const file = `packet-${String(index + 1).padStart(2, '0')}.json`;
    save(path.join(destination, file), { batch, request });
    return { file, sha256: hash(fs.readFileSync(path.join(destination, file))),
      audit_batch_id: batch.audit_batch_id, target_source_unit_ids: batch.omission_target_source_unit_ids,
      rendered_prompt_bytes: size(batch) };
  });
  save(path.join(destination, 'frozen.json'), { schema: 'pilot-dense-omission-review/1',
    runtime_hashes:Object.fromEntries(runtimeFiles(runtime).map(file=>[path.relative(runtime,file),hash(fs.readFileSync(file))])),
    candidate_directory: candidateDirectory, candidate_prepared_sha256: candidateSha,
    driver_sha256: hash(fs.readFileSync(__filename)), snapshot_id: snapshot.analysis_snapshot_id,
    process_contract_version: snapshot.extraction_profile.process_contract_version,
    source_units: snapshot.source_units.length, candidates: snapshot.candidates.length,
    profile, settings: prior.settings, binary: prior.binary, packets,
    maximum_calls: packets.length, retries: 0, combined_audit_completion: false,
    acceptance: false, qualification: false, publication: false });
  return { frozen_sha256: hash(fs.readFileSync(path.join(destination, 'frozen.json'))),
    packets: packets.length, source_units: targets.length, provider_calls: 0 };
}
function verify(directory, expected) {
  const file = path.join(directory, 'frozen.json');
  assert.equal(hash(fs.readFileSync(file)), expected);
  const frozen = read(file);
  assert.equal(hash(fs.readFileSync(__filename)), frozen.driver_sha256);
  for(const [name,digest]of Object.entries(frozen.runtime_hashes))assert.equal(hash(fs.readFileSync(path.join(directory,'runtime',name))),digest,name);
  const prior = parent(frozen.candidate_directory, frozen.candidate_prepared_sha256);
  assert.equal(frozen.binary, prior.binary);
  assert.deepEqual(frozen.settings, prior.settings);
  for (const packet of frozen.packets) assert.equal(hash(fs.readFileSync(path.join(directory, packet.file))), packet.sha256);
  return frozen;
}
async function execute(directory, expected) {
  const frozen = verify(directory, expected), m = modules(directory);
  const candidateStore = read(path.join(frozen.candidate_directory, 'analysis/candidate-source-audit.json'));
  const runs = Object.values(candidateStore.runs);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, 'ready', 'CANDIDATE_REVIEW_NOT_COMPLETE');
  assert.equal(runs[0].base_analysis_snapshot_id, frozen.snapshot_id);
  assert.equal(runs[0].base_analysis_snapshot_digest,m.contentId('candidate-source-audit-base-snapshot',read(path.join(frozen.candidate_directory,'snapshot.json'))));
  assert.equal(Object.keys(runs[0].batch_claims).length, 0);
  const next = frozen.packets.find(p => !fs.existsSync(path.join(directory, p.file + '.result.json')));
  if (!next) return { status: 'OMISSION_PACKETS_RECORDED_NOT_QUALIFICATION' };
  for (const packet of frozen.packets) {
    const resultFile = path.join(directory, packet.file + '.result.json');
    if (fs.existsSync(resultFile)) assert.equal(read(resultFile).status, 'VALIDATED', 'Previous failure requires separate inspection');
  }
  const { batch, request } = read(path.join(directory, next.file));
  assert.equal(request.request_digest, m.digest(request));
  save(path.join(directory, next.file + '.reservation.json'), {
    frozen_sha256: expected, request_digest: request.request_digest, maximum_calls: 1, retries: 0 });
  const native = m.provider.createCodexCliTransport();
  const provider = m.provider.createCodexCliModelProvider({ ...frozen.settings, binaryPath: frozen.binary,
    journal: m.journal.createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal') }),
    transport: async input => {
      verify(directory, expected);
      const args = [...input.args], at = args.indexOf('project_doc_max_bytes=0'); assert(at > 0);
      args.splice(at - 1, 0, '-c', 'model_provider="storylines_single_attempt"', '-c',
        'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}');
      return native({ ...input, args });
    } });
  let result; const started = Date.now();
  try {
    const response = await provider.complete(request);
    save(path.join(directory, next.file + '.response.json'), response);
    const derived = m.format.deriveCandidateSourceAuditOutput({ batch, raw_output: response.output,
      output_contract_version: response.parameters?.output_contract_version,
      output_contract_digest: response.parameters?.output_contract_digest });
    const checked = m.audit.validateCandidateSourceAuditOutput({ batch, output: derived.output });
    assert(Array.isArray(checked.missing_omission_source_unit_ids));
    assert.equal(checked.missing_omission_source_unit_ids.length, 0);
    assert(Array.isArray(checked.missing_candidate_ids));
    assert.equal(checked.missing_candidate_ids.length, 0);
    save(path.join(directory, next.file + '.checked.json'), checked);
    result = { status: 'VALIDATED' };
  } catch (error) { result = { status: 'FAILED', failure: error.message }; }
  verify(directory, expected);
  const receipt = { packet: next.file, ...result, elapsed_ms: Date.now() - started,
    calls: provider.liveCallCount, retries: 0, combined_audit_completion: false,
    acceptance: false, qualification: false, publication: false };
  save(path.join(directory, next.file + '.result.json'), receipt);
  return receipt;
}
module.exports = { prepare, verify, execute };
if (require.main === module) Promise.resolve().then(async () => {
  const [action, first, second, third] = process.argv.slice(2);
  assert(['--prepare', '--verify', '--execute'].includes(action)); assert(path.isAbsolute(first));
  if (action === '--prepare') { assert(path.isAbsolute(second)); assert.match(third, /^[a-f0-9]{64}$/); return prepare(first, second, third); }
  assert.match(second, /^[a-f0-9]{64}$/);
  return action === '--verify' ? verify(first, second) : execute(first, second);
}).then(value => { console.log(JSON.stringify(value)); if (value.status === 'FAILED') process.exitCode = 1; })
  .catch(error => { console.error(error.message); process.exitCode = 1; });
