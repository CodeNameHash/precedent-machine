'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createCodexCliModelProvider, createCodexCliTransport } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const { evaluate } = require('./run-field-support-development.cjs');
const { saveExclusive, buildArgs } = require('./run-metsera-output-pilot.cjs');
const ROOT = path.resolve(__dirname, '../..');
const PACKET = path.join(ROOT, '.extract-runs/metsera-currency-development-20261018');
const RESULTS = path.join(ROOT, '.extract-runs/metsera-currency-development-execution-20261018');
const FROZEN_SHA = 'b2949a7b2f8a4840184330a12f2a79aaf029e87be19c12de673e8ca643afbec7';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
function verifyPacket() {
  const bytes = fs.readFileSync(path.join(PACKET, 'frozen.json'));
  assert.equal(hash(bytes), FROZEN_SHA);
  const packet = JSON.parse(bytes);
  for (const [file, digest] of Object.entries(packet.files)) assert.equal(hash(fs.readFileSync(path.join(PACKET, file))), digest, file);
  for (const [file, digest] of Object.entries(packet.dependency_hashes)) assert.equal(hash(fs.readFileSync(path.join(ROOT, file))), digest, file);
  assert.equal(hash(fs.readFileSync(path.join(ROOT, packet.source_path))), packet.source_sha256);
  assert.equal(hash(fs.readFileSync(packet.command)), packet.command_sha256);
  assert.deepEqual(packet.cases, ['pfizer', 'party2']);
  assert.equal(packet.settings.max_calls, 2);
  assert.equal(packet.settings.calls_per_case, 1);
  assert.equal(packet.settings.request_retries, 0);
  assert.equal(packet.settings.stream_retries, 0);
  assert.equal(packet.profile.version, '2.3.0');
  assert.equal(packet.prompt_version, '1.3.0');
  return packet;
}
async function runCase(id, { directory = RESULTS, transport = createCodexCliTransport() } = {}) {
  assert(['pfizer', 'party2'].includes(id));
  assert(path.isAbsolute(directory));
  const packet = verifyPacket(), settings = packet.settings;
  const request = read(path.join(PACKET, id + '.request.json'));
  const execution = read(path.join(PACKET, id + '.execution.json'));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const caseDirectory = path.join(directory, id);
  fs.mkdirSync(caseDirectory, { mode: 0o700 });
  const save = (file, value) => saveExclusive(path.join(caseDirectory, file), value);
  save('authority.json', { authority: 'User instructed continued routine development without repeated permission. Root assigned exactly two fresh bounded Metsera cases, one call each, no retries.',
    frozen_sha256: FROZEN_SHA, executor_sha256: hash(fs.readFileSync(__filename)),
    case_id: id, max_calls: 1, retries: 0, fact_acceptance: false, publication: false,
    original_runs: 'UNCHANGED', source_form: packet.source_form, intake_profile_equivalence: false });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(caseDirectory, 'responses'), maxResponseBytes: settings.max_stdout_bytes });
  let calls = 0, elapsed = null;
  const provider = createCodexCliModelProvider({ model: settings.model, reasoningEffort: settings.reasoning_effort,
    binaryPath: packet.command, timeoutMs: settings.timeout_ms, maxInputBytes: settings.max_input_bytes,
    maxStdoutBytes: settings.max_stdout_bytes, maxStderrBytes: settings.max_stderr_bytes, journal,
    transport: async options => {
      verifyPacket();
      assert.equal(calls, 0, 'SECOND_CALL_REFUSED');
      assert.equal(hash(options.stdin), execution.request_digest);
      const finalFile = options.args[options.args.indexOf('--output-last-message') + 1];
      const args = buildArgs(options.cwd, finalFile);
      assert.deepEqual(buildArgs('/ISOLATED_WORK', '/ISOLATED_WORK/final.json'), packet.args_template);
      save('invocation.json', { command: options.command, args, stdin_sha256: hash(options.stdin), timeout_ms: options.timeoutMs });
      save('reservation.json', { started_at: new Date().toISOString(), calls: 1, retries: 0 });
      calls++;
      const start = Date.now();
      try {
        const result = await transport({ ...options, args });
        elapsed = Date.now() - start;
        save('transport.json', { ...result, elapsed_ms: elapsed });
        const events = result.stdout.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
        assert(!events.some(event => event.type === 'error'), 'RECONNECT_REFUSED');
        return result;
      } catch (error) {
        elapsed ??= Date.now() - start;
        save('transport-failure.json', { error: error.message, elapsed_ms: elapsed,
          ...(error.transportResult ? { transport: error.transportResult } : {}) });
        throw error;
      } finally {
        if (fs.existsSync(finalFile) && fs.statSync(finalFile).size <= settings.max_stdout_bytes) save('native-final.txt', fs.readFileSync(finalFile, 'utf8'));
      }
    } });
  assert.deepEqual(provider.describeRequestIdentity(request), execution);
  try {
    const response = await provider.complete(request);
    save('response.json', response);
    const result = { case_id: id, provider_calls: calls, elapsed_ms: elapsed, usage: response.usage,
      ...evaluate(response.output, request) };
    save('result.json', result);
    verifyPacket();
    return result;
  } catch (error) {
    const result = { case_id: id, provider_calls: calls, elapsed_ms: elapsed, failure: error.message,
      fact_acceptance: false, publication: false };
    save('failure.json', result);
    verifyPacket();
    return result;
  }
}
module.exports = { verifyPacket, runCase };
if (require.main === module) {
  const id = process.argv[2];
  runCase(id).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
