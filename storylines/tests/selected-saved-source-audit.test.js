const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createFileCandidateSourceAuditStore } = require('../lib/storylines/phase1c-candidate-source-audit-store');
const { runCandidateSourceAudit } = require('../lib/storylines/phase1c-candidate-source-audit-runner');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function fixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { assessmentPartition: 'DEVELOPMENT', extractionPromptVersion: '1.3.0' });
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const oldStore = createFileCandidateSourceAuditStore({ directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true });
  const old = oldStore.listRuns()[0], model = oldStore.listModelRuns(old.audit_run_id)[0];
  const directory = path.join(path.dirname(saved.sourceDirectory), 'selected-review'); fs.mkdirSync(directory, { mode: 0o700 });
  fs.mkdirSync(path.join(directory, 'analysis'), { mode: 0o700 });
  const store = createFileCandidateSourceAuditStore({ directory: path.join(directory, 'analysis') });
  const key = 'explicit-synthetic-pilot-review';
  const result = await runCandidateSourceAudit({ analysis_snapshot: snapshot, profile: old.profile, store, idempotency_key: key,
    provider: { complete: async request => ({ provider: 'offline-fixture', model: 'synthetic', parameters: model.parameters,
      output: structuredClone(old.batch_outputs[request.audit_batch_id]), usage: { input_tokens: 0, output_tokens: 0, cost_usd: null } }) } });
  assert.equal(result.status, 'ready');
  fs.writeFileSync(path.join(directory, 'snapshot.json'), JSON.stringify(snapshot));
  fs.writeFileSync(path.join(directory, 'prepared.json'), JSON.stringify({ schema: 'pilot-candidate-review/1', source: saved.sourceDirectory,
    snapshot_id: snapshot.analysis_snapshot_id, snapshot_sha256: hash(path.join(directory, 'snapshot.json')),
    candidates: snapshot.candidates.length, source_units: snapshot.source_units.length, profile: old.profile,
    batches: old.batch_ids.map(id => ({ id, targets: oldStore.listModelRuns(old.audit_run_id).find(row => row.audit_batch_id === id).request.target_candidate_ids })) }));
  const run = store.listRuns()[0];
  const selectedAudit = { directory, files: Object.fromEntries(['prepared.json', 'snapshot.json', 'analysis/candidate-source-audit.json'].map(name => [name, hash(path.join(directory, name))])),
    audit_run_id: run.audit_run_id, candidate_source_audit_id: run.candidate_source_audit_id, idempotency_key: key, profile: old.profile };
  return { snapshot, directory: saved.sourceDirectory, selectedAudit };
}
test('explicit local selection preserves the pilot key and audit identity, without changing default reads', async t => {
  const input = await fixture(t), before = readSavedCandidateSourceAudit(input);
  assert.equal(before.status, 'ready'); assert.equal(before.candidate_source_audit_id, input.selectedAudit.candidate_source_audit_id);
  const { selectedAudit, ...ordinary } = input;
  assert.throws(() => readSavedCandidateSourceAudit(ordinary), /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  assert.notEqual(selectedAudit.idempotency_key, require('../lib/storylines/local-analysis-runner').candidateSourceAuditInputKey(input.snapshot.analysis_snapshot_id, selectedAudit.profile));
  assert.equal(readSavedCandidateSourceAudit({ ...ordinary, sourceAuditProfile: selectedAudit.profile }).status, 'ready');
});
test('selected audit packages cold-reopen after relocation with original key and explicit receipt only', async t => {
  const input = await fixture(t);
  const { prepareProcessSourcePackage } = require('../lib/server/phase1c-preview-source-package');
  const output = path.join(path.dirname(input.directory), 'portable-package');
  const packaged = await prepareProcessSourcePackage({ sourceDirectory: input.directory,
    analysisSnapshot: input.snapshot, outputDirectory: output, selectedAudit: input.selectedAudit });
  const relocated = output + '-moved'; fs.renameSync(output, relocated);
  const args = { snapshot: input.snapshot, directory: relocated, selectedAudit: packaged.selectedAudit };
  assert.equal(readSavedCandidateSourceAudit(args).candidate_source_audit_id, input.selectedAudit.candidate_source_audit_id);
  const receiptFile = path.join(relocated, 'source-audit-selection.json');
  const receipt = JSON.parse(fs.readFileSync(receiptFile));
  assert.equal(receipt.idempotency_key, input.selectedAudit.idempotency_key);
  assert.equal(receipt.audit_run_id, input.selectedAudit.audit_run_id);
  const cold = require('node:child_process').spawnSync(process.execPath, ['-e', `
    const directory=process.argv[1], selector=JSON.parse(process.argv[2]);
    const receipt=require(directory+'/source-audit-selection.json');
    const snapshot=require('./lib/storylines/phase1a-store').createFilePhase1AStore({directory:directory+'/analysis',readOnly:true}).getSnapshot(receipt.analysis_snapshot_id);
    const result=require('./lib/server/phase1c-saved-source-audit').readSavedCandidateSourceAudit({snapshot,directory,selectedAudit:selector});
    process.stdout.write(JSON.stringify({status:result.status,id:result.candidate_source_audit_id}));
  `, relocated, JSON.stringify(packaged.selectedAudit)], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(cold.status, 0, cold.stderr);
  assert.deepEqual(JSON.parse(cold.stdout), { status: 'ready', id: input.selectedAudit.candidate_source_audit_id });
  assert.notEqual(readSavedCandidateSourceAudit({ snapshot: input.snapshot, directory: relocated,
    sourceAuditProfile: input.selectedAudit.profile }).status, 'ready');
  const changed = structuredClone(args); changed.snapshot.analysis_snapshot_id = 'wrong';
  assert.throws(() => readSavedCandidateSourceAudit(changed), /SELECTED_SOURCE_AUDIT_INVALID/);
  for (const field of ['analysis_run_id', 'analysis_snapshot_id', 'source_bundle_id', 'snapshot_digest',
    'audit_run_id', 'candidate_source_audit_id', 'idempotency_key']) {
    const altered = { ...receipt, [field]: 'wrong' };
    fs.writeFileSync(receiptFile, JSON.stringify(altered));
    assert.throws(() => readSavedCandidateSourceAudit({ ...args,
      selectedAudit: { ...args.selectedAudit, receipt_sha256: hash(receiptFile) } }), /SELECTED_SOURCE_AUDIT_INVALID/);
  }
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  fs.renameSync(receiptFile, receiptFile + '.saved');
  assert.throws(() => readSavedCandidateSourceAudit(args));
  fs.renameSync(receiptFile + '.saved', receiptFile);
  fs.appendFileSync(receiptFile, ' ');
  assert.throws(() => readSavedCandidateSourceAudit(args), /SELECTED_SOURCE_AUDIT_INVALID/);
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  fs.appendFileSync(path.join(relocated, 'analysis/candidate-source-audit.json'), ' ');
  assert.throws(() => readSavedCandidateSourceAudit(args), /SELECTED_SOURCE_AUDIT_INVALID/);
});
test('explicit original-review selection verifies its source-file pin, snapshot digest and execution key', async t => {
  const input = await fixture(t), selected = input.selectedAudit;
  const file = path.join(selected.directory, 'prepared.json');
  const pilot = JSON.parse(fs.readFileSync(file));
  const sourceFile = path.join(input.directory, 'analysis/phase1a-analysis.json');
  const sourceKey = path.relative(path.dirname(path.dirname(input.directory)), sourceFile);
  const prepared = { schema: 'inphi-full-source-review-preparation/1', snapshot_id: pilot.snapshot_id,
    snapshot_digest: require('../lib/storylines/phase0-analysis').contentId('candidate-source-audit-base-snapshot', input.snapshot),
    profile: pilot.profile, execution: { idempotency_key: selected.idempotency_key },
    coverage: { candidates: pilot.candidates, unique_targets: pilot.candidates,
      source_units: pilot.source_units, batches: pilot.batches.length },
    files: { [sourceKey]: hash(sourceFile) },
    batches: pilot.batches.map(b => ({ audit_batch_id: b.id, target_candidate_ids: b.targets })) };
  delete selected.files['snapshot.json'];
  const write = value => { fs.writeFileSync(file, JSON.stringify(value)); selected.files['prepared.json'] = hash(file); };
  write(prepared);
  assert.equal(readSavedCandidateSourceAudit(input).status, 'ready');
  for (const mutate of [
    p => { p.snapshot_digest = 'wrong'; },
    p => { p.execution.idempotency_key = 'wrong'; },
    p => { p.files[sourceKey] = '0'.repeat(64); },
    p => { p.files = { 'foreign/analysis/phase1a-analysis.json': hash(sourceFile) }; },
    p => { p.coverage.unique_targets++; },
    p => { p.coverage.source_units++; },
    p => { p.coverage.batches++; },
    p => { p.batches[0].target_candidate_ids = []; },
    p => { p.schema = 'unsupported/1'; }
  ]) {
    const changed = structuredClone(prepared); mutate(changed); write(changed);
    assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/);
  }
  write(prepared);
  fs.appendFileSync(sourceFile, ' ');
  assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/);
});
test('selected audit mutation during package preparation refuses and removes only the owned output', async t => {
  const input = await fixture(t), output = path.join(path.dirname(input.directory), 'raced-package');
  const original = fs.copyFileSync; let changed = false;
  fs.copyFileSync = function (...args) {
    const result = original.apply(this, args);
    if (!changed && String(args[1]).startsWith(output + path.sep)) {
      changed = true;
      fs.appendFileSync(path.join(input.selectedAudit.directory, 'analysis/candidate-source-audit.json'), ' ');
    }
    return result;
  };
  try {
    await assert.rejects(require('../lib/server/phase1c-preview-source-package').prepareProcessSourcePackage({
      sourceDirectory: input.directory, analysisSnapshot: input.snapshot, outputDirectory: output,
      selectedAudit: input.selectedAudit }), /SELECTED_SOURCE_AUDIT_INVALID/);
  } finally { fs.copyFileSync = original; }
  assert.equal(changed, true);
  assert.equal(fs.existsSync(output), false);
  assert.equal(fs.existsSync(input.selectedAudit.directory), true);
});
test('selection refuses wrong hashes, identities, profile, snapshot and path', async t => {
  const input = await fixture(t);
  for (const mutate of [
    x => { x.selectedAudit.files['prepared.json'] = '0'.repeat(64); },
    x => { x.selectedAudit.audit_run_id = 'wrong'; },
    x => { x.selectedAudit.candidate_source_audit_id = 'wrong'; },
    x => { x.selectedAudit.idempotency_key = 'ordinary-key'; },
    x => { x.selectedAudit.profile.limits.max_candidates_per_batch++; },
    x => { x.snapshot.candidates[0].value = {}; },
    x => { x.selectedAudit.directory = '.'; },
    x => { x.selectedAudit.directory = x.directory; }
  ]) { const changed = structuredClone(input); mutate(changed); assert.throws(() => readSavedCandidateSourceAudit(changed), /SELECTED_SOURCE_AUDIT_INVALID/); }
  fs.appendFileSync(path.join(input.selectedAudit.directory, 'analysis/candidate-source-audit.json'), ' ');
  assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/);
});
test('symlink review directory is not accepted', async t => {
  const input = await fixture(t), link = path.join(path.dirname(input.directory), 'selected-link');
  fs.symlinkSync(input.selectedAudit.directory, link); input.selectedAudit.directory = link;
  assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/);
});
test('resealed preparation cannot change the snapshot, source or target population', async t => {
  const input = await fixture(t), file = path.join(input.selectedAudit.directory, 'prepared.json');
  const original = JSON.parse(fs.readFileSync(file));
  for (const mutate of [
    p => { p.snapshot_sha256 = '0'.repeat(64); },
    p => { p.source = input.selectedAudit.directory; },
    p => { p.batches[0].targets = []; },
    p => { p.candidates++; }
  ]) {
    const changed = structuredClone(original); mutate(changed); fs.writeFileSync(file, JSON.stringify(changed));
    input.selectedAudit.files['prepared.json'] = hash(file);
    assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/);
  }
});
test('oversized selected files are refused before loading JSON', async t => {
  const input = await fixture(t), file = path.join(input.selectedAudit.directory, 'prepared.json');
  fs.truncateSync(file, 8 * 1024 * 1024 + 1);
  assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/);
});
test('pinned bytes are rechecked after the existing store reads them', async t => {
  const input = await fixture(t), file = path.join(input.selectedAudit.directory, 'analysis/candidate-source-audit.json');
  const original = fs.readFileSync; let changed = false;
  fs.readFileSync = function (...args) {
    const result = original.apply(this, args);
    if (typeof args[0] === 'number' && fs.fstatSync(args[0]).ino === fs.statSync(file).ino && !changed) {
      changed = true; fs.appendFileSync(file, ' ');
    }
    return result;
  };
  try { assert.throws(() => readSavedCandidateSourceAudit(input), /SELECTED_SOURCE_AUDIT_INVALID/); }
  finally { fs.readFileSync = original; }
  assert.equal(changed, true);
});
