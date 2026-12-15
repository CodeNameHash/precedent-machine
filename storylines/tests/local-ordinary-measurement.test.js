'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { createBackgroundSourceFixture, defaultHtml } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
const { measureLocalOrdinaryDevelopment } = require('../scripts/experiments/measure-local-ordinary-development.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

async function fixture(t, paused = false, prose = false, governed = false) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-measurement-')));
  fs.chmodSync(root, 0o700);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = await createBackgroundSourceFixture(paused ? { html: defaultHtml()
    .replace('The board met and discussed several paths.</p>',
      'The board met and discussed several paths.</p><p>Another discussion followed.</p><p>The process continued.</p>') } : {});
  const section = buildBackgroundSection(source);
  const bundle = createLocalSourceBundle({ transactionId: source.transactionId, admissionSetId: source.admissionSetId,
    packageDocument: [...source.core.store.documents.values()][0], sourceUnits: section.source_units,
    orderedSection: section.ordered_section });
  const sourceDirectory = path.join(root, 'source');
  saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const binary = path.join(root, 'synthetic-cli'), calls = path.join(root, 'calls');
  fs.writeFileSync(binary, `#!${process.execPath}
const fs=require('node:fs');(async()=>{let text='';for await(const part of process.stdin)text+=part;
const request=JSON.parse(text.slice(text.lastIndexOf('REQUEST_JSON:')+13));
fs.appendFileSync(${JSON.stringify(calls)},'call\\n');
const quote='The board met and discussed several paths.';
const candidate={concept_id:'meeting.occurrence',quotation:quote,
value:{meeting_date:null,meeting_label:'Board meeting'},
field_evidence:{meeting_date:{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]},
meeting_label:{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}}};
const candidates=request.source_unit?.text.includes(quote)?[candidate]:[];
const output=request.purpose==='candidate-source-audit'?{
audit_batch_id:request.audit_batch_id,target_process_profile_binding:request.target_process_profile_binding,
findings:request.candidates.map(c=>({candidate_id:c.candidate_id,
field_support:[{json_pointer:'/meeting_label',origin:'CANDIDATE_QUOTATION',
citations:[{source_unit_id:c.source_unit_id,quotation:c.evidence.quotation}]}],source_findings:[],
concept_fit:{state:'SUPPORTED',reason:'Synthetic fixture.',citations:[{source_unit_id:c.source_unit_id,
quotation:c.evidence.quotation}]}})),audit_proposals:[]}
:{candidates,unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:candidates.length?['meeting.occurrence']:[]}};
fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message')+1],JSON.stringify(output));
for(const row of [{type:'thread.started',thread_id:'offline'},{type:'turn.started'},
{type:'item.completed',item:{type:'agent_message',text:JSON.stringify(output)}},
{type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:2,cache_write_input_tokens:0,output_tokens:3,reasoning_output_tokens:1}}])
console.log(JSON.stringify(row));})();\n`, { mode: 0o700 });
  const auth = path.join(root, 'auth'); fs.mkdirSync(auth, { mode: 0o700 });
  let originalAdmission;
  if (governed) {
    const binding = { transaction_input: { target_identity: '0000000001',
      transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
        document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
      source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
      source_policy: { policy_id: 'synthetic-source', version: '1', digest: 'a'.repeat(64) },
      assessment_partition: 'EVALUATION', execution_policy: { policy_id: 'prior', version: '1', digest: 'b'.repeat(64) } };
    const request = require('../lib/storylines/ordinary-source-intake-request').createOrdinarySourceIntakeRequest({
      request: { source_selection_key: 'prior', source_url: bundle.package_document.requested_url,
        request_nonce: crypto.randomUUID() }, catalogue: { resolve: () => binding } });
    const records = new Map(), bodies = new Map(), core = Object.create(source.core.store);
    const document = bundle.package_document, admission = [...source.core.store.admissions.values()][0],
      transaction = [...source.core.store.transactions.values()][0];
    core.getDocument = async id => id === document.document_id ? document : null;
    core.getAdmission = async id => id === admission.admission_set_id ? admission : null;
    const journal = require('../lib/storylines/ordinary-source-package-journal').createOrdinarySourcePackageJournal({
      core_store: core, intake_request: request, requested_at: '2026-10-20T12:00:00.000Z',
      journal_store: { get: async id => records.get(id) || null,
        putIfAbsent: async (id, value) => { if (!records.has(id)) records.set(id, value); },
        compareAndSwap: async (id, version, value) => { assert.equal(records.get(id).version, version); records.set(id, value); } },
      body_storage: { put: async ({key,bytes}) => { bodies.set(key,bytes); return {key,sha256:sha(bytes),byte_length:bytes.length}; },
        read: async ({key}) => bodies.get(key) } });
    await journal.store.writeBatch({ transactions: [transaction] });
    await journal.store.writeBatch({ documents: [document], admissions: [admission] });
    await journal.confirmCoreResult({ admission_set_id: admission.admission_set_id });
    const body = { schema: 'storylines-private-admitted-source-capture/1.0.0', intake_request: request,
      document, admission, transaction, journal_record: [...records.values()][0] };
    const codec = require('../lib/storylines/shared-source-record-codec').createSharedSourceRecordCodec();
    const file = path.join(root, 'original-admission.json');
    fs.writeFileSync(file, JSON.stringify({ ...body, record_sha256: sha(codec.canonicalJson(body)) }));
    originalAdmission = { file, sha256: sha(fs.readFileSync(file)) };
    const descriptor = require('../lib/storylines/ordinary-governed-source-descriptor').createOrdinaryGovernedSourceDescriptor({
      scope: { ordinary_source_intake_id: request.ordinary_source_intake_id, request_digest: request.request_digest,
        transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id, source_policy: binding.source_policy,
        expected_source_roles: binding.expected_source_roles, present_source_roles: [binding.source_role], source_gaps: [],
        status: 'SOURCE_SCOPE_SATISFIED' }, packageDocument: document, sourceUnits: section.source_units, orderedSection: section.ordered_section });
    const governedBundle = createLocalSourceBundle({ transactionId: bundle.transaction_id, admissionSetId: bundle.admission_set_id,
      packageDocument: document, sourceUnits: section.source_units, orderedSection: section.ordered_section,
      governedSourceDescriptor: descriptor });
    fs.writeFileSync(path.join(sourceDirectory, 'local-source-bundle.json'), JSON.stringify(governedBundle) + '\n');
  }
  const prepared = await harness.prepare({ directory: path.join(root, 'run'), sourceDirectory,
    ...(governed ? { originalAdmission } : {}),
    executionProfile: 'phase2-meeting-owner-context/2.14',
    ...(prose ? { sourceAuditProfile: 'phase2-prose-support/development-six-candidate-96k-sixteen-source/2.7' } : {}),
    sourceAdmission: { transaction_input: { target_identity: '0000000001',
      transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
        document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'synthetic-source', version: '1', digest: 'a'.repeat(64) },
    assessment_partition: 'DEVELOPMENT' },
    providerOptions: { model: 'synthetic-no-model', reasoningEffort: 'medium', binaryPath: binary,
      parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 },
    providerTimeoutMs: 5000, leaseMs: 120000 });
  const input = { runDirectory: prepared.directory, frozenSha256: prepared.frozen_sha256,
    batch: 1, resultSha256: '0'.repeat(64) };
  assert.throws(() => measureLocalOrdinaryDevelopment(input), /ENOENT/);
  const copied = require(path.join(prepared.runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  const result = await copied.execute(prepared.directory, prepared.frozen_sha256, 1);
  assert.equal(result.result.status, paused ? 'PAUSED' : 'READY');
  const resultFile = path.join(prepared.directory, 'batches/1/result.json');
  input.resultSha256 = sha(fs.readFileSync(resultFile));
  return { root, prepared, input, resultFile, calls, copied, originalAdmission };
}

test('historical READY inputs remain readable after machine drift without returning execution authority', async t => {
  const f = await fixture(t), calls = fs.readFileSync(f.calls);
  const api = require('../scripts/experiments/measure-local-ordinary-development.cjs');
  const ready = await require('../scripts/experiments/verify-local-ordinary-ready-package.cjs').verifyReadyPackage({
    runDirectory: f.prepared.directory, frozenSha256: f.input.frozenSha256,
    readyBatch: 1, readyReceiptSha256: f.input.resultSha256, outputDirectory: path.join(f.root, 'package') });
  const frozenFile = path.join(f.prepared.directory, 'frozen.json'), frozenBytes = fs.readFileSync(frozenFile);
  const config = JSON.parse(frozenBytes), launcherBytes = fs.readFileSync(config.launcher);
  const replacement = path.join(f.root, 'new-inode');
  fs.writeFileSync(replacement, launcherBytes, { mode: 0o700 }); fs.renameSync(replacement, config.launcher);
  await assert.rejects(() => f.copied.verify(f.prepared.directory, f.input.frozenSha256));
  const oldLang = process.env.LANG; process.env.LANG = 'historical-verification-fixture';
  try {
    const checked = api.readRetainedOrdinaryDevelopmentInputs(f.input);
    assert.equal(checked.job.status, 'READY');
    assert.deepEqual(Object.keys(checked).sort(), ['config', 'directory', 'job', 'receipt', 'selectionDirectory'].sort());
    const input = { verificationFile: ready.report_file, verificationSha256: ready.report_sha256,
      frozenSha256: f.input.frozenSha256, readyReceiptSha256: f.input.resultSha256 };
    const reopen = require('../scripts/experiments/reopen-immutable-observation-grouping.cjs');
    const first = await reopen.readRetainedReadyPackageInput(input);
    assert.deepEqual(first.checked.job, ready.job);
    assert.equal(first.checked.selectionDirectory, checked.selectionDirectory);
    assert.throws(() => api.readRetainedOrdinaryDevelopmentInputs({ ...f.input, transport: () => {} }), /INPUT_FIELDS_INVALID/);
    const reportBytes = fs.readFileSync(ready.report_file), changedReport = JSON.parse(reportBytes);
    changedReport.job.version++;
    fs.writeFileSync(ready.report_file, JSON.stringify(changedReport));
    await assert.rejects(() => reopen.readRetainedReadyPackageInput({ ...input,
      verificationSha256: sha(fs.readFileSync(ready.report_file)) }), /READY_JOB_CHANGED/);
    fs.writeFileSync(ready.report_file, reportBytes);
    const moved = path.join(f.root, 'saved-launcher'); fs.renameSync(config.launcher, moved);
    fs.symlinkSync(moved, config.launcher);
    await assert.rejects(() => reopen.readRetainedReadyPackageInput(input), /UNSAFE_FILE/);
    fs.unlinkSync(config.launcher); fs.renameSync(moved, config.launcher);
    const alteredLauncher = Buffer.from(launcherBytes); alteredLauncher[0] ^= 1;
    fs.writeFileSync(config.launcher, alteredLauncher);
    await assert.rejects(() => reopen.readRetainedReadyPackageInput(input), /PIN_CHANGED/);
    fs.writeFileSync(config.launcher, launcherBytes);
    const second = await reopen.readRetainedReadyPackageInput(input);
    assert.deepEqual(second.checked, first.checked);
    assert.deepEqual(fs.readFileSync(frozenFile), frozenBytes);
    assert.deepEqual(fs.readFileSync(f.calls), calls);
  } finally { if (oldLang === undefined) delete process.env.LANG; else process.env.LANG = oldLang; }
});

test('schema3 measures job1.10 audit2.7 and rejects mixed version or audit bindings', async t => {
  const f = await fixture(t, false, true), before = fs.readFileSync(f.calls);
  const value = measureLocalOrdinaryDevelopment(f.input);
  assert.equal(value.measurement.calls.native_attempts, 4);
  assert.equal(value.measurement.timings.per_call.filter(row => row.stage === 'SOURCE_AUDIT').length, 1);
  assert(value.measurement.calls.planned_zero_dispatch_pauses > 0);
  const file = path.join(f.prepared.directory, 'frozen.json'), original = fs.readFileSync(file);
  for (const change of [
    config => { config.schema = 'local-ordinary-development/4'; },
    config => { config.policy.schema = 'storylines-ordinary-source-installed-execution-policy/1.9.0'; },
    config => { config.policy.source_audit_profile_key = 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1'; },
    config => { config.request.binding.source_audit_profile_identity.digest = '0'.repeat(64); }
  ]) {
    const config = JSON.parse(original); change(config);
    fs.writeFileSync(file, JSON.stringify(config));
    assert.throws(() => measureLocalOrdinaryDevelopment({ ...f.input, frozenSha256: sha(fs.readFileSync(file)) }));
  }
  fs.writeFileSync(file, original);
  assert(fs.readFileSync(f.calls).equals(before));
});

test('governed schema3 measurement rechecks admission and historical launcher identity without calls', async t => {
  const f = await fixture(t, false, true, true), calls = fs.readFileSync(f.calls);
  const config = JSON.parse(fs.readFileSync(path.join(f.prepared.directory, 'frozen.json')));
  const launcherBytes = fs.readFileSync(config.launcher), oldIdentity = fs.statSync(config.launcher);
  const replacement = path.join(f.root, 'replacement-launcher');
  fs.writeFileSync(replacement, launcherBytes, { mode: 0o700 });
  fs.renameSync(replacement, config.launcher);
  assert.notEqual(fs.statSync(config.launcher).ino, oldIdentity.ino);
  await assert.rejects(() => f.copied.verify(f.prepared.directory, f.prepared.frozen_sha256));
  const result = measureLocalOrdinaryDevelopment(f.input);
  assert.equal(result.measurement.calls.native_attempts, 4);
  assert.equal(result.model_calls, 0);
  assert.equal(result.source_writes, false);
  fs.appendFileSync(config.launcher, '\n');
  assert.throws(() => measureLocalOrdinaryDevelopment(f.input));
  fs.writeFileSync(config.launcher, launcherBytes);
  fs.appendFileSync(f.originalAdmission.file, ' ');
  assert.throws(() => measureLocalOrdinaryDevelopment(f.input), /PIN_CHANGED/);
  assert(fs.readFileSync(f.calls).equals(calls));
});

test('read-only command measures actual ordinary extraction and audit journals, then cold reopens', async t => {
  const f = await fixture(t);
  const before = f.copied.inventory(f.prepared.directory), callBytes = fs.readFileSync(f.calls);
  const result = measureLocalOrdinaryDevelopment(f.input);
  assert.equal(result.measurement.source_checks.completed, 1);
  assert.equal(result.measurement.calls.native_attempts, 4);
  assert.equal(result.measurement.calls.completed, 4);
  assert.equal(result.measurement.tokens.reported.input_tokens, 40);
  assert.equal(result.measurement.timings.per_call.filter(row => row.stage === 'SOURCE_AUDIT').length, 1);
  assert.equal(result.measurement.semantic_error_rate.rate, null);
  const cold = spawnSync(process.execPath, [path.resolve('scripts/experiments/measure-local-ordinary-development.cjs'),
    f.input.runDirectory, f.input.frozenSha256, '1', f.input.resultSha256], { encoding: 'utf8' });
  assert.equal(cold.status, 0, cold.stderr);
  assert.deepEqual(JSON.parse(cold.stdout), result);
  assert.deepEqual(fs.readFileSync(f.calls), callBytes);
  assert.deepEqual(f.copied.inventory(f.prepared.directory), before);
  assert.equal(result.model_calls, 0);
  assert.equal(result.source_writes, false);
});

test('measurement command refuses stale, changed, unfinished and unmatched inputs without dispatch', async t => {
  const f = await fixture(t), callBytes = fs.readFileSync(f.calls);
  assert.throws(() => measureLocalOrdinaryDevelopment({ ...f.input, frozenSha256: '0'.repeat(64) }), /PIN_CHANGED/);
  assert.throws(() => measureLocalOrdinaryDevelopment({ ...f.input, resultSha256: '0'.repeat(64) }), /PIN_CHANGED/);
  const original = fs.readFileSync(f.resultFile), receipt = JSON.parse(original);
  function changedReceipt(change, pattern) {
    const changed = structuredClone(receipt); change(changed);
    fs.writeFileSync(f.resultFile, JSON.stringify(changed));
    try {
      assert.throws(() => measureLocalOrdinaryDevelopment({ ...f.input,
        resultSha256: sha(fs.readFileSync(f.resultFile)) }), pattern);
    } finally { fs.writeFileSync(f.resultFile, original); }
  }
  changedReceipt(row => { row.result.status = 'RUNNING'; }, /BATCH_NOT_COMMITTED/);
  changedReceipt(row => { row.final_reserved++; }, /RESERVATION_COUNT_MISMATCH/);
  const next = path.join(f.prepared.directory, 'batches/2');
  fs.mkdirSync(next);
  assert.throws(() => measureLocalOrdinaryDevelopment(f.input), /STALE_BATCH/);
  fs.rmdirSync(next);
  const runtimeFile = path.join(f.prepared.runtime, 'lib/storylines/retained-run-call-measurement.js');
  const runtimeBytes = fs.readFileSync(runtimeFile);
  fs.appendFileSync(runtimeFile, '\n');
  assert.throws(() => measureLocalOrdinaryDevelopment(f.input), /RUNTIME_CHANGED/);
  fs.writeFileSync(runtimeFile, runtimeBytes);
  const journalFile = Object.keys(receipt.saved_files).find(file => file.includes('/cli-responses/') && file.endsWith('.json'));
  const fullJournal = path.join(f.prepared.directory, journalFile), journalBytes = fs.readFileSync(fullJournal);
  fs.appendFileSync(fullJournal, '\n');
  assert.throws(() => measureLocalOrdinaryDevelopment(f.input), /SAVED_STATE_CHANGED/);
  fs.writeFileSync(fullJournal, journalBytes);
  const auditFile = Object.keys(receipt.saved_files).find(file => file.endsWith('/candidate-source-audit.json'));
  const hiddenAudit = path.join(f.root, 'withheld-audit.json');
  fs.renameSync(path.join(f.prepared.directory, auditFile), hiddenAudit);
  try {
    changedReceipt(row => { delete row.saved_files[auditFile]; }, /RETAINED_RUN_CALL_MEASUREMENT_INVALID/);
  } finally { fs.renameSync(hiddenAudit, path.join(f.prepared.directory, auditFile)); }
  assert.deepEqual(fs.readFileSync(f.calls), callBytes);
});

test('committed PAUSED measurement includes only completed calls and keeps source review unknown', async t => {
  const f = await fixture(t, true);
  const result = measureLocalOrdinaryDevelopment(f.input);
  assert.equal(result.measurement.calls.native_attempts, 4);
  assert.equal(result.measurement.calls.completed, 4);
  assert.equal(result.measurement.source_checks.state, 'NOT_PROVIDED');
  assert.equal(result.measurement.semantic_error_rate.rate, null);
  assert.equal(result.measurement.calls.failed_model_rows, 0);
  assert(result.measurement.calls.planned_zero_dispatch_pauses > 0);
});

test('measurement refuses an advancing batch detected after the saved records are read', async t => {
  const f = await fixture(t), readFileSync = fs.readFileSync;
  const next = path.join(f.prepared.directory, 'batches/2');
  let fired = false, catalogues = 0;
  fs.readFileSync = function(file, ...args) {
    const value = readFileSync.call(fs, file, ...args);
    if (!fired && typeof file === 'number') {
      const text = Buffer.isBuffer(value) ? value.toString('utf8') : String(value);
      if (text.includes('"schema":"storylines-phase1a-content-addressed-store/2.0.0"')
        && ++catalogues === 2) { fired = true; fs.mkdirSync(next); }
    }
    return value;
  };
  try { assert.throws(() => measureLocalOrdinaryDevelopment(f.input), /STALE_BATCH/); }
  finally { fs.readFileSync = readFileSync; if (fs.existsSync(next)) fs.rmdirSync(next); }
  assert(fired, 'race fixture must run');
});
