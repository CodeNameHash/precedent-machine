'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const sources = { taleo: 'taleo-background-v14-20261019',
  'tiffany-original': 'tiffany-original-frozen-source-20261019',
  'tiffany-amended': 'tiffany-amended-background-v14-20261019' };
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
function prepare(key, directory) {
  assert(!fs.existsSync(directory));
  const source = path.join(root, '.extract-runs', sources[key], 'local-source-bundle.json');
  const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
  const checked = loadLocalSourceBundle({ directory: path.dirname(source) });
  assert.match(checked.bundle.ordered_section.structural_provenance.end_heading.label, /^Reasons for the Merger/);
  fs.mkdirSync(directory, { mode: 0o700 });
  fs.copyFileSync(source, path.join(directory, 'local-source-bundle.json'), fs.constants.COPYFILE_EXCL);
  const runtime = path.join(directory, 'runtime'); fs.mkdirSync(runtime);
  for (const name of ['lib', 'scripts']) fs.cpSync(path.join(root, name), path.join(runtime, name), { recursive: true, errorOnExist: true, force: false });
  fs.symlinkSync(fs.realpathSync(path.join(root, 'node_modules')), path.join(runtime, 'node_modules'), 'dir');
  save(path.join(directory, 'profile.json'), require('../../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE);
  const tested = JSON.parse(fs.readFileSync(path.join(root, '.extract-runs/kcs-qts-field-support-development-20261018/frozen.json')));
  const binary = tested.cases.find(row => row.id === 'qts').execution.command;
  const dependencies = Object.fromEntries([...files(path.join(runtime, 'lib')), ...files(path.join(runtime, 'scripts'))]
    .sort().map(file => [path.relative(runtime, file), hash(fs.readFileSync(file))]));
  const manifest = { schema: 'released-pilot-first-pass/1', key, settings, source,
    source_sha256: hash(fs.readFileSync(source)), source_units: checked.bundle.source_units.length,
    binary, binary_sha256: hash(fs.readFileSync(binary)), dependencies,
    profile_sha256: hash(fs.readFileSync(path.join(directory, 'profile.json'))), prompt: '1.3.0',
    maximum_calls_per_batch: 4, retries: 0, human_acceptance: false, production_changes: false };
  save(path.join(directory, 'prepared.json'), manifest); return manifest;
}
function verify(directory) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'prepared.json')));
  assert.equal(hash(fs.readFileSync(__filename)), manifest.dependencies['scripts/experiments/run-released-pilot-first-pass.cjs'], 'Execution driver changed');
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
      extractionPromptVersion: '1.3.0', provider, maxModelCalls: 4, signal: abort.signal, onProgress: row => console.log(JSON.stringify(row)) });
    verify(directory); save(path.join(batch, 'result.json'), { ...result, calls, human_acceptance: false }); console.log(JSON.stringify(result));
  } catch (error) { save(path.join(batch, 'failure.json'), { message: error.message, calls }); throw error; }
  finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
if (require.main === module) {
  const [key, action] = process.argv.slice(2); assert(Object.hasOwn(sources, key));
  const directory = path.join(root, '.extract-runs', `${key}-first-pass-instruction13-20261019-v2`);
  assert(['--prepare', '--verify', '--execute'].includes(action));
  Promise.resolve(action === '--prepare' ? prepare(key, directory) : action === '--verify' ? verify(directory) : execute(directory))
    .then(() => { if (action !== '--execute') console.log(JSON.stringify({ key, action, provider_calls: 0 })); })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { prepare, verify, execute };
