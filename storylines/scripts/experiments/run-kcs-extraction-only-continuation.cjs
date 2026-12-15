'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const settings = { model: 'gpt-6-astra', reasoningEffort: 'medium', timeoutMs: 600000,
  maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 131072 };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function save(file, value) {
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
}
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(file);
    assert(entry.isFile(), 'Runtime symlink refused'); return [file];
  });
}
function verify(directory) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'prepared.json')));
  const proof = JSON.parse(fs.readFileSync(path.join(directory, 'continuation-proof.json')));
  for (const [file, expected] of Object.entries(proof.original_files)) {
    assert.equal(hash(fs.readFileSync(path.join(proof.source, file))), expected, `Original changed: ${file}`);
  }
  assert.equal(hash(fs.readFileSync(__filename)), manifest.dependencies['scripts/experiments/run-kcs-extraction-only-continuation.cjs'], 'Execution driver changed');
  assert.deepEqual(manifest.settings, settings); assert.equal(manifest.prompt, '1.3.0');
  assert.equal(manifest.maximum_calls_per_batch, 4);
  for (const [file, expected] of Object.entries(manifest.dependencies)) assert.equal(hash(fs.readFileSync(path.join(directory, 'runtime', file))), expected, file);
  for (const file of [manifest.source, path.join(directory, 'local-source-bundle.json')]) assert.equal(hash(fs.readFileSync(file)), manifest.source_sha256);
  assert.equal(hash(fs.readFileSync(manifest.binary)), manifest.binary_sha256);
  assert.equal(hash(fs.readFileSync(path.join(directory, 'profile.json'))), manifest.profile_sha256);
  return manifest;
}
async function execute(directory) {
  const manifest = verify(directory), runtime = path.join(directory, 'runtime');
  const { runLocalStorylineAnalysis } = require(path.join(runtime, 'lib/storylines/local-analysis-runner'));
  const { createCodexCliModelProvider, createCodexCliTransport } = require(path.join(runtime, 'lib/storylines/codex-cli-model-provider'));
  const { createFileCodexCliResponseJournal } = require(path.join(runtime, 'lib/storylines/codex-cli-response-journal'));
  const { buildArgs } = require(path.join(runtime, 'scripts/experiments/run-metsera-output-pilot.cjs'));
  const batch = fs.mkdtempSync(path.join(directory, 'batch-')), transport = createCodexCliTransport();
  const abort = new AbortController(), stop = () => abort.abort(); let calls = 0;
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  save(path.join(batch, 'started.json'), { at: new Date().toISOString(), prepared_sha256: hash(fs.readFileSync(path.join(directory, 'prepared.json'))) });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'cli-responses'), maxResponseBytes: settings.maxStdoutBytes });
  const provider = createCodexCliModelProvider({ ...settings, binaryPath: manifest.binary, journal, signal: abort.signal,
    transport: async options => {
      verify(directory); assert(calls < 4); const number = ++calls;
      const finalFile = options.args[options.args.indexOf('--output-last-message') + 1], args = buildArgs(options.cwd, finalFile);
      assert(args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
      save(path.join(batch, `${number}-request.txt`), options.stdin);
      save(path.join(batch, `${number}-invocation.json`), { args, at: new Date().toISOString(), stdin_sha256: hash(options.stdin) });
      try { const result = await transport({ ...options, args }); save(path.join(batch, `${number}-transport.json`), result); return result; }
      catch (error) { save(path.join(batch, `${number}-failure.json`), { message: error.message,
        ...(error.transportResult ? { transport: error.transportResult } : {}) }); throw error; }
      finally { if (fs.existsSync(finalFile)) save(path.join(batch, `${number}-native-final.txt`), fs.readFileSync(finalFile, 'utf8')); }
    } });
  try {
    const result = await runLocalStorylineAnalysis({ directory, extractionProfile: JSON.parse(fs.readFileSync(path.join(directory, 'profile.json'))),
      extractionPromptVersion: '1.3.0', provider, maxModelCalls: 4, stopBeforeSourceAudit: true, signal: abort.signal, onProgress: row => console.log(JSON.stringify(row)) });
    verify(directory); save(path.join(batch, 'result.json'), { ...result, calls, human_acceptance: false }); console.log(JSON.stringify(result));
  } catch (error) { save(path.join(batch, 'failure.json'), { message: error.message, calls }); throw error; }
  finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
module.exports = { verify, execute };
