'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
const { verifyReadyPackage } = require('../scripts/experiments/verify-local-ordinary-ready-package.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

for (const executionProfile of [undefined, 'phase2-meeting-owner-context/2.14']) {
test(`post-READY utility refuses early or changed receipts and cold-reads ${executionProfile || 'legacy default'} without calls`, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-ready-package-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = await createBackgroundSourceFixture(), section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0], sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const sourceDirectory = path.join(root, 'source');
  saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const binary = path.join(root, 'synthetic-cli'), calls = path.join(root, 'calls');
  fs.writeFileSync(binary, `#!${process.execPath}
const fs=require('node:fs');(async()=>{for await(const part of process.stdin){}
fs.appendFileSync(${JSON.stringify(calls)},'call\\n');
const output={candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
for(const row of [{type:'thread.started',thread_id:'offline'},{type:'turn.started'},
{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},
{type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}])
console.log(JSON.stringify(row));})();\n`, { mode: 0o700 });
  const auth = path.join(root, 'auth'); fs.mkdirSync(auth, { mode: 0o700 });
  const prepared = await harness.prepare({ directory: path.join(root, 'run'), sourceDirectory, executionProfile,
    sourceAdmission: { transaction_input: { target_identity: '0000000001',
      transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
        document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'synthetic-source', version: '1', digest: 'a'.repeat(64) }, assessment_partition: 'DEVELOPMENT' },
    providerOptions: { model: 'synthetic-no-model', reasoningEffort: 'medium', binaryPath: binary,
      parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 },
    providerTimeoutMs: 5000, leaseMs: 120000 });
  const input = { runDirectory: prepared.directory, frozenSha256: prepared.frozen_sha256,
    readyBatch: 1, readyReceiptSha256: '0'.repeat(64), outputDirectory: path.join(root, 'package') };
  await assert.rejects(verifyReadyPackage(input), /JOB_NOT_READY/);
  assert(!fs.existsSync(input.outputDirectory));
  const copied = require(path.join(prepared.runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  const result = await copied.execute(prepared.directory, prepared.frozen_sha256, 1);
  assert.equal(result.result.status, 'READY');
  const callBytes = fs.readFileSync(calls), before = copied.inventory(prepared.directory);
  await assert.rejects(verifyReadyPackage(input), /READY_RECEIPT_CHANGED/);
  assert(!fs.existsSync(input.outputDirectory));
  input.readyReceiptSha256 = sha(fs.readFileSync(path.join(prepared.directory, 'batches/1/result.json')));
  await assert.rejects(verifyReadyPackage({ ...input, outputDirectory: path.join(prepared.directory, 'package') }), /NEW_SIBLING_REQUIRED/);
  const verified = await verifyReadyPackage(input);
  assert.equal(verified.receipt.schema, executionProfile
    ? 'storylines-ordinary-analysis-result-package/1.5.0' : 'storylines-ordinary-analysis-result-package/1.4.0');
  assert.equal(verified.file_count, 5);
  assert.equal(verified.preparation.full_snapshot_rebuilds, 1);
  assert.equal(verified.reopen.full_snapshot_rebuilds, 1);
  assert.equal(verified.counts.source_units, bundle.source_units.length);
  assert.equal(verified.counts.qualification, 'UNQUALIFIED_DRAFT');
  assert.equal(verified.model_calls, 0);
  assert.equal(verified.registration_changes, false);
  assert.equal(verified.publication, false);
  assert.notEqual(verified.cold_process_id, process.pid);
  assert.deepEqual(fs.readFileSync(calls), callBytes);
  assert.deepEqual(copied.inventory(prepared.directory), before);
  assert.equal(sha(fs.readFileSync(verified.report_file)), verified.report_sha256);
  assert.equal(verified.package_bytes, verified.receipt.files.reduce((sum, file) => sum + file.byte_length, 0));
  await assert.rejects(verifyReadyPackage(input), /OUTPUT_EXISTS/);
});
}
