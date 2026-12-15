'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), { createHash } = require('node:crypto');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { prepareJointAttributionRepair, applyJointAttributionRepair } = require('../../lib/storylines/joint-attribution-response-repair');
const { createCodexCliTransport, parseCodexJsonLines } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const { buildArgs, saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const originalDirectory = path.join(root, '.extract-runs/taleo-first-pass-instruction13-boundfix-20261019');
const directory = path.join(root, '.extract-runs/taleo-joint-attribution-correction-20261019');
const originalId = 'model-run:92733259e2cd3835be903d2b637de825b95006f2264a0820885fe09a90633d12';
const settings = { model: 'gpt-6-astra', reasoning_effort: 'medium', timeout_ms: 900000,
  max_input_bytes: 262144, max_output_bytes: 1048576, max_stderr_bytes: 131072, request_retries: 0, stream_retries: 0 };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (name, value) => saveExclusive(path.join(directory, name), value);
function files(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const file = path.join(dir, e.name); assert(!e.isSymbolicLink(), 'CORRECTION_SYMLINK');
  return e.isDirectory() ? files(file) : [file];
}); }
function original() {
  const store = createFilePhase1AStore({ directory: path.join(originalDirectory, 'analysis'), readOnly: true });
  const run = store.listRuns().find(r => r.failed_source_unit_ids.includes('source-unit:fa2e344f4d84104727aea132180889c8cc4237c7973b57c5ff43032e9cd7d2a3'));
  assert(run && run.completed_source_unit_ids.length === 35, 'CORRECTION_ORIGINAL_STATE');
  const record = store.listModelRuns(run.analysis_run_id).find(m => m.model_run_id === originalId);
  assert(record && record.request.sequence_index === 35, 'CORRECTION_ORIGINAL_RECORD');
  return record;
}
function targets(record) {
  return [[5,'Wilson Sonsini','Wilson Sonsini'],[6,'Qatalyst Partners','representatives of Qatalyst Partners'],[7,'Wilson Sonsini','Wilson Sonsini']].map(([candidate_index,adviser,duplicate_joint_label])=>({
    candidate_index,adviser,duplicate_joint_label,source_quotation:record.response.output.candidates[candidate_index].quotation
  }));
}
function prepare() {
  assert(!fs.existsSync(directory), 'CORRECTION_ALREADY_PREPARED');
  const record = original(), request = prepareJointAttributionRepair({ original_model_run: record, targets: targets(record) });
  const binary = read(path.join(originalDirectory, 'prepared.json')).binary;
  const originalFiles = files(path.join(originalDirectory, 'analysis')).concat(files(path.join(originalDirectory, 'cli-responses')),
    ['2-native-final.txt', '2-request.txt', 'result.json'].map(n => path.join(originalDirectory, 'batch-CZxLw1', n)));
  const dependencies = [...files(path.join(root, 'lib')), ...files(path.join(root, 'scripts'))];
  fs.mkdirSync(directory, { mode: 0o700 });
  save('original-model-run.json', record); save('request.json', request);
  save('proposed-next-profile-wording.json',{status:'PROPOSED_NOT_ACTIVE',instruction:'joint_attributors lists only OTHER joint speakers. Exclude the named adviser and source-identified representatives of that adviser. Retain management and every other source-attributed speaker. Do not infer adviser identities from names alone.',original_profile_changed:false});
  save('frozen.json', { schema: 'taleo-joint-attribution-correction/1', authorised_calls: 1, settings,
    binary, binary_sha256: sha(fs.readFileSync(binary)), request_sha256: sha(fs.readFileSync(path.join(directory, 'request.json'))),
    original_model_sha256: sha(fs.readFileSync(path.join(directory, 'original-model-run.json'))),
    original_files: Object.fromEntries(originalFiles.map(f => [path.relative(originalDirectory, f), sha(fs.readFileSync(f))])),
    dependencies: Object.fromEntries(dependencies.map(f => [path.relative(root, f), sha(fs.readFileSync(f))])),
    source_review_required: true, continuation_authorised_by_this_packet: false, acceptance: false, publication: false });
  return { directory, bytes: Buffer.byteLength(JSON.stringify(request)), targets: request.targets, model_calls: 0 };
}
function verify() {
  const frozen = read(path.join(directory, 'frozen.json'));
  assert.deepEqual(frozen.settings, settings); assert.equal(frozen.authorised_calls, 1);
  for (const [file, digest] of Object.entries(frozen.dependencies)) assert.equal(sha(fs.readFileSync(path.join(root, file))), digest, 'CORRECTION_DEPENDENCY_CHANGED:' + file);
  for (const [file, digest] of Object.entries(frozen.original_files)) assert.equal(sha(fs.readFileSync(path.join(originalDirectory, file))), digest, 'CORRECTION_ORIGINAL_CHANGED:' + file);
  assert.equal(sha(fs.readFileSync(frozen.binary)), frozen.binary_sha256);
  assert.equal(sha(fs.readFileSync(path.join(directory, 'request.json'))), frozen.request_sha256);
  assert.equal(sha(fs.readFileSync(path.join(directory, 'original-model-run.json'))), frozen.original_model_sha256);
  assert.deepEqual(read(path.join(directory, 'original-model-run.json')), original());
  assert.deepEqual(read(path.join(directory, 'request.json')), prepareJointAttributionRepair({ original_model_run: original(), targets: targets(original()) }));
  return frozen;
}
async function execute() {
  const frozen = verify(), request = read(path.join(directory, 'request.json'));
  const prompt = JSON.stringify(request); assert(Buffer.byteLength(prompt) <= settings.max_input_bytes);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'taleo-correction-')); fs.chmodSync(work, 0o700);
  const finalFile = path.join(work, 'final.json'), args = buildArgs(work, finalFile);
  assert(args.some(a => a.includes('request_max_retries=0,stream_max_retries=0')));
  const invocation = { command: frozen.binary, args, settings }, started = Date.now();
  save('reservation.json', { request_id: request.request_id, frozen_sha256: sha(fs.readFileSync(path.join(directory, 'frozen.json'))), invocation, started_at: new Date(started).toISOString() });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal'), maxResponseBytes: settings.max_output_bytes });
  const attempt = journal.prepareAttempt({ request_digest: sha(prompt), provider_invocation: invocation });
  assert.equal(attempt.action, 'EXECUTE', 'CORRECTION_REPEAT_REFUSED');
  const env = Object.fromEntries(['HOME', 'CODEX_HOME', 'PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  env.NO_COLOR = '1'; let received = false;
  try {
    const transport = await createCodexCliTransport()({ command: frozen.binary, args, cwd: work, env, stdin: prompt,
      timeoutMs: settings.timeout_ms, maxStdoutBytes: settings.max_output_bytes, maxStderrBytes: settings.max_stderr_bytes });
    save('transport.json', transport);
    const final = fs.existsSync(finalFile) ? fs.readFileSync(finalFile, 'utf8') : null;
    if (final !== null) save('native-final.txt', final);
    journal.recordReceived({ attempt_id: attempt.attempt_id, stdout: transport.stdout, final_response: final,
      exit_code: transport.exitCode, exit_signal: transport.exitSignal || null, exit_classification: transport.exitCode === 0 ? null : 'CODEX_CLI_NONZERO_EXIT' }); received = true;
    assert.equal(transport.exitCode, 0);
    assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line => JSON.parse(line).type === 'error'), 'CORRECTION_TRANSPORT_ERROR');
    const parsed = parseCodexJsonLines(transport.stdout, { nativeFinalState: final === null ? 'MISSING' : 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
    const response = { provider: 'codex-cli', model: settings.model, parameters: invocation, output: parsed.output, usage: parsed.usage };
    save('correction-response.json', response);
    const derived = applyJointAttributionRepair({ original_model_run: original(), request, correction_response: response });
    verify(); save('derived.json', derived);
    save('result.json', { state: 'STRUCTURE_VALID_SOURCE_REVIEW_REQUIRED', calls: 1, elapsed_ms: Date.now() - started,
      request_id: request.request_id, usage: response.usage, acceptance: false, publication: false });
    journal.recordValidation({ attempt_id: attempt.attempt_id, parser_version: 'extraction-response-repair/1', state: 'ACCEPTED', result_code: 'STRUCTURE_VALID_NOT_FACT_ACCEPTANCE' });
    return read(path.join(directory, 'result.json'));
  } catch (error) {
    if (received) journal.recordValidation({ attempt_id: attempt.attempt_id, parser_version: 'extraction-response-repair/1', state: 'REFUSED', result_code: 'OUTPUT_REFUSED' });
    else journal.recordTransportFailure({ attempt_id: attempt.attempt_id, failure_code: 'CORRECTION_TRANSPORT_FAILED', stdout: error.transportResult?.stdout || null,
      final_response: fs.existsSync(finalFile) ? fs.readFileSync(finalFile, 'utf8') : null });
    save('failure.json', { error: error.message, elapsed_ms: Date.now() - started, acceptance: false }); throw error;
  }
}
module.exports = { prepare, verify, execute, directory };
if (require.main === module) Promise.resolve().then(() => {
  assert(['--prepare', '--verify', '--execute'].includes(process.argv[2]));
  return process.argv[2] === '--prepare' ? prepare() : process.argv[2] === '--verify' ? verify() : execute();
}).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
