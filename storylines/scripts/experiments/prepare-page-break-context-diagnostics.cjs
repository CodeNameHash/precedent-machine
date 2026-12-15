'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const destination = path.join(root, '.extract-runs/page-break-context-diagnostics-20261019');
const hash = value => createHash('sha256').update(value).digest('hex');
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name); assert(!entry.isSymbolicLink());
    return entry.isDirectory() ? files(file) : [file];
  });
}
function save(file, value) { fs.writeFileSync(file, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 }); }
function sourceFiles(source) {
  return Object.fromEntries([...files(path.join(source, 'analysis')),
    path.join(source, 'local-source-bundle.json'), path.join(source, 'profile.json')]
    .map(file => [file, hash(fs.readFileSync(file))]));
}
async function main() {
  assert(!fs.existsSync(destination), 'DIAGNOSTIC_DESTINATION_EXISTS');
  fs.mkdirSync(destination, { mode: 0o700 });
  const runtime = path.join(destination, 'runtime'); fs.mkdirSync(runtime, { mode: 0o700 });
  for (const name of ['lib', 'scripts']) fs.cpSync(path.join(root, name), path.join(runtime, name), { recursive: true });
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),
    path.join(runtime, 'node_modules/@precedent-machine/shared-source-core'), { recursive: true });
  const dependencies = Object.fromEntries(['lib', 'scripts', 'node_modules'].flatMap(name => files(path.join(runtime, name)))
    .map(file => [path.relative(runtime, file), hash(fs.readFileSync(file))]));
  const { loadLocalSourceBundle } = require(path.join(runtime, 'lib/storylines/local-source-bundle'));
  const { createPhase1AAnalysis, createFilePhase1AStore } = require(path.join(runtime, 'lib/storylines/phase1a-analysis'));
  const { createModelProvider } = require(path.join(runtime, 'lib/storylines/phase1a-model-provider'));
  const cases = [
    { name: 'kcs-56', source: 'kcs-corrected-background-instruction13-20261019', index: 56, prior: 1,
      expected: [
        'The current financial-terms advice is connected to the April20,2021 board meeting.',
        'Morgan Stanley and BofA Securities are supported by the exact preceding source; do not invent a substantive recommendation.',
        'The CN and prior CP financial-terms comparison and synergy comparison remain distinct from a new offer.'
      ] },
    { name: 'kcs-72', source: 'kcs-corrected-background-instruction13-20261019', index: 72, prior: 1,
      expected: [
        'The opinions and current board decisions retain May21,2021 timing from the immediately preceding passage.',
        'Oral opinions confirmed in writing on the same date retain common-shareholder scope, excluded shares, financial-point-of-view limitation and all qualifications.',
        'The CN proposal remains superior; approval of CP termination, $700m termination payment and CN agreement remains distinct from actual later signing.',
        'Do not infer financial-adviser names: the adjacent source names Wachtell but does not identify the financial advisers. Names need separate exact supplied support.'
      ] },
    { name: 'tiffany-75', source: 'tiffany-amended-first-pass-instruction13-20261019-v2', index: 75, prior: 3,
      expected: [
        'The continued merger-approval statement retains the later November24,2019 board meeting.',
        'Trapani recusal and abstention qualify the approval continued from source72, not every separate board act in source75.',
        'Both intervening furniture units remain supplied; they are not extracted as transaction events.',
        'Current-source quotation and exact preceding-source field support are both required. No future passage or acceptance is permitted.'
      ] }
  ];
  const packets = [];
  for (const c of cases) {
    const source = path.join(root, '.extract-runs', c.source), originalFiles = sourceFiles(source);
    const loaded = loadLocalSourceBundle({ directory: source });
    const store = createFilePhase1AStore({ directory: path.join(source, 'analysis'), readOnly: true });
    const runs = store.listRuns(); assert.equal(runs.length, 1); assert.notEqual(runs[0].status, 'running');
    let calls = 0;
    const provider = createModelProvider({ provider: 'offline-diagnostic-preparation', model: 'no-model',
      complete: async () => { calls++; throw new Error('PROVIDER_FORBIDDEN_DURING_PREPARATION'); } });
    const analysis = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, store,
      extractionProfile: runs[0].extraction_profile });
    const diagnostic = await analysis.preparePriorSourceWindowDiagnostic({ analysisRunId: runs[0].analysis_run_id,
      sequenceIndex: c.index, priorSourceWindow: { version: '1.0.0', max_prior_units: c.prior, max_window_bytes: 65536 } });
    assert.equal(calls, 0);
    assert.deepEqual(sourceFiles(source), originalFiles);
    const originalSettings = JSON.parse(fs.readFileSync(path.join(source, 'prepared.json')));
    const packet = { schema: 'page-break-context-diagnostic-packet/1', case_name: c.name,
      source, source_bundle_id: loaded.bundle.bundle_id, original_files: originalFiles,
      diagnostic, expected_source_checks: c.expected,
      settings: originalSettings.settings, binary: originalSettings.binary,
      binary_sha256: originalSettings.binary_sha256,
      maximum_live_calls: 1, retries: 0, acceptance: false, publication: false };
    const file = path.join(destination, `${c.name}.json`); save(file, packet);
    packets.push({ name: c.name, file, sha256: hash(fs.readFileSync(file)),
      request_sha256: hash(Buffer.from(JSON.stringify(diagnostic.request))),
      request_bytes: diagnostic.request_bytes, prompt_version: diagnostic.request.prompt_template.version });
  }
  save(path.join(destination, 'prepared.json'), { schema: 'page-break-context-diagnostics/1',
    dependencies, packets, provider_calls: 0, maximum_calls_if_later_executed: 3,
    no_run_identity_reuse: true, original_records_changed: false, acceptance: false, publication: false });
  console.log(JSON.stringify({ destination, packets, provider_calls: 0 }));
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
