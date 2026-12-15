'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { sha, installCompletedReading, verifyReadingReview } = require('./install-completed-reading.cjs');
const ROOT = path.resolve(__dirname, '..');
const read = file => JSON.parse(fs.readFileSync(file));
const hashFile = file => sha(fs.readFileSync(file));
function inventory(directory) {
  const result = {};
  for (const name of fs.readdirSync(directory).sort()) {
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink(), 'CONTROLLER_SYMLINK_REFUSED');
    if (stat.isDirectory()) Object.assign(result, inventory(file));
    else { assert(stat.isFile()); result[file] = hashFile(file); }
  }
  return result;
}
function services() {
  return { root: ROOT,
    verifyReady: require('./experiments/verify-local-ordinary-ready-package.cjs').verifyReadyPackage,
    grouping: require('./experiments/prepare-local-ordinary-package-grouping.cjs'),
    calls: require('./experiments/run-package-bound-lawyer-reading-v7.cjs'),
    preview: require('./experiments/prepare-existing-deal-preview.cjs').prepare,
    compile: require('./experiments/compile-existing-deal-preview.cjs').compile,
    install: installCompletedReading };
}
async function advance(input, { execute = false, maxCalls = 1 } = {}, api = services()) {
  assert.equal(input.schema, 'post-ready-reading-controller/1');
  assert(/^[a-z0-9][a-z0-9-]{0,99}$/.test(input.key || ''), 'CONTROLLER_KEY_INVALID');
  assert(typeof input.label === 'string' && input.label.trim(), 'CONTROLLER_LABEL_REQUIRED');
  assert(Number.isSafeInteger(maxCalls) && maxCalls > 0, 'CONTROLLER_CALL_LIMIT_INVALID');
  const root = fs.realpathSync(api.root), directory = input.directory;
  assert(path.isAbsolute(directory) && path.resolve(directory) === directory
    && directory.startsWith(path.join(root, '.extract-runs') + path.sep), 'CONTROLLER_LOCAL_PATH_REQUIRED');
  assert.equal(path.dirname(directory), path.dirname(input.ready.runDirectory), 'CONTROLLER_SIBLING_REQUIRED');
  assert(!['', '-package', '-grouping', '-reading', '-preview', '-compiled']
    .some(suffix => directory + suffix === input.ready.runDirectory), 'CONTROLLER_RUN_PATH_COLLISION');
  assert.equal(fs.realpathSync(path.dirname(directory)), path.dirname(directory), 'CONTROLLER_SYMLINK_REFUSED');
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { mode: 0o700 });
  assert.equal(fs.realpathSync(directory), directory, 'CONTROLLER_SYMLINK_REFUSED');
  assert(fs.existsSync(path.join(directory, 'state.json'))
    || fs.readdirSync(directory).every(name => name === '.controller.kernel-lock'), 'CONTROLLER_EXISTING_DIRECTORY_REFUSED');
  const release = require('../lib/storylines/private-kernel-lock').acquirePrivateKernelLock({
    directory, name: '.controller.kernel-lock', legacy_name: '.controller-lock' });
  let callsMade = 0;
  try {
    const stateFile = path.join(directory, 'state.json'), configHash = sha(JSON.stringify(input));
    let state = fs.existsSync(stateFile) ? read(stateFile)
      : { schema: 'post-ready-reading-controller-state/1', configHash, stages: {} };
    assert.equal(state.schema, 'post-ready-reading-controller-state/1');
    assert.equal(state.configHash, configHash, 'CONTROLLER_CONFIG_CHANGED');
    const save = () => {
      const temporary = path.join(directory, `.state-${process.pid}-${Date.now()}.json`);
      fs.writeFileSync(temporary, JSON.stringify(state) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, stateFile);
    };
    save();
    async function step(name, files, work) {
      const prior = state.stages[name];
      if (prior) {
        assert.equal(prior.state, 'COMPLETE', `CONTROLLER_INTERRUPTED_STEP:${name}`);
        for (const [file, hash] of Object.entries(prior.files)) {
          assert.equal(fs.realpathSync(file), file, 'CONTROLLER_SYMLINK_REFUSED');
          assert.equal(hashFile(file), hash, `CONTROLLER_OUTPUT_CHANGED:${name}`);
        }
        return prior.result;
      }
      state.stages[name] = { state: 'STARTED' }; save();
      const result = await work();
      const pins = typeof files === 'function' ? files() : Object.fromEntries(files.map(file => [file, hashFile(file)]));
      state.stages[name] = { state: 'COMPLETE', result, files: pins }; save();
      return result;
    }
    const status = (stateName, extra = {}) => ({ state: stateName, directory, provider_calls: callsMade, ...extra });
    const packageDirectory = directory + '-package', groupingDirectory = directory + '-grouping';
    const verificationFile = packageDirectory + '.verification.json';
    await step('ready', () => ({ ...inventory(packageDirectory), [verificationFile]: hashFile(verificationFile) }),
      () => api.verifyReady({ ...input.ready, outputDirectory: packageDirectory }));
    const grouping = await step('grouping', () => Object.fromEntries(['receipt.json', 'basis.json', 'plan.json']
      .map(name => { const file = path.join(groupingDirectory, name); return [file, hashFile(file)]; })), async () => {
      await api.grouping.preparePackageGrouping({ verificationFile, verificationSha256: hashFile(verificationFile),
        frozenSha256: input.ready.frozenSha256, readyReceiptSha256: input.ready.readyReceiptSha256,
        outputDirectory: groupingDirectory, ...(input.observations ? { observations: input.observations } : {}),
        ...(input.downstreamRuntime ? { downstreamRuntime: input.downstreamRuntime } : {}) });
      return { directory: groupingDirectory, receiptSha256: hashFile(path.join(groupingDirectory, 'receipt.json')) };
    });
    const context = await api.grouping.reopenPackageGrouping(grouping);
    const reviewedPackets = [], readingCalls = [];
    const reviewsDirectory = path.join(directory, 'reviews');
    fs.mkdirSync(reviewsDirectory, { recursive: true });
    async function call(stage, index) {
      const callDirectory = path.join(groupingDirectory, `${stage}-${index}-v7`), name = `${stage}-${index}`;
      const frozen = await step(name + '-freeze', () => inventory(callDirectory), async () => {
        const result = await api.calls.freeze({ stage, index, grouping, reviewedPackets: [...reviewedPackets],
          directory: callDirectory, executable: input.executable });
        return { directory: result.directory, frozenSha256: result.frozenSha256 };
      });
      await api.calls.reopen(frozen);
      if (!state.stages[name + '-run'] && (!execute || callsMade >= maxCalls))
        return { hold: status('CALL_READY', { stage, index, call: frozen }) };
      await step(name + '-run', () => inventory(callDirectory), async () => {
        assert(!fs.existsSync(path.join(callDirectory, 'reservation.json')), 'CONTROLLER_CALL_ALREADY_RESERVED');
        await api.calls.run(frozen); callsMade++;
        return frozen;
      });
      return { frozen, name };
    }
    assert(context.plan.packets.every(packet => packet.state === 'PREPARED_NOT_AUTHORISED'), 'CONTROLLER_GROUPING_BLOCKED');
    for (const [index, packet] of context.plan.packets.entries()) {
      if (!packet.input.owned_record_ids.length) continue;
      const current = await call('grouping', index);
      if (current.hold) return current.hold;
      const reviewFile = path.join(reviewsDirectory, `grouping-${index}.json`);
      if (!fs.existsSync(reviewFile)) return status('GROUPING_SOURCE_REVIEW_REQUIRED', {
        stage: 'grouping', index, call: current.frozen, reviewFile });
      const descriptor = await step(current.name + '-review', [reviewFile,
        path.join(current.frozen.directory, 'source-review.json'), path.join(current.frozen.directory, 'reviewed-preparation.json')],
      () => api.calls.reviewGrouping({ ...current.frozen, reviewFile, reviewSha256: hashFile(reviewFile) }));
      reviewedPackets.push(descriptor);
    }
    assert(reviewedPackets.length, 'CONTROLLER_NO_GROUPING_PACKETS');
    let requestCount = 1;
    for (let index = 0; index < requestCount; index++) {
      const current = await call('reading', index);
      if (current.hold) return current.hold;
      requestCount = read(path.join(current.frozen.directory, 'prepared.json')).requests.length;
      assert(Number.isSafeInteger(requestCount) && requestCount > 0, 'CONTROLLER_READING_REQUESTS_INVALID');
      readingCalls.push(current.frozen);
    }
    const readingDirectory = directory + '-reading', previewDirectory = directory + '-preview';
    await step('assemble', () => inventory(readingDirectory), () => api.calls.assembleReading({
      calls: readingCalls, outputDirectory: readingDirectory }));
    const relative = file => path.relative(root, file);
    const pin = file => ({ path: relative(file), sha256: hashFile(file) });
    const snapshot = path.join(packageDirectory, 'analysis/registered-snapshot.json');
    await step('preview', () => inventory(previewDirectory), () => api.preview({
      input_directory: relative(readingDirectory), source_directory: relative(packageDirectory),
      output_directory: relative(previewDirectory), deal_name: input.label, registration_key: input.key,
      reported_occurrence_analysis: { snapshot: pin(snapshot),
        run: pin(path.join(packageDirectory, 'analysis/registered-full-run.json')),
        model_runs: pin(path.join(packageDirectory, 'analysis/phase1a-analysis.json')) } }));
    const reviewFile = path.join(reviewsDirectory, 'reading.json');
    if (!fs.existsSync(reviewFile)) return status('READING_SOURCE_REVIEW_REQUIRED', {
      reviewFile, readingDirectory: previewDirectory, required_schema: 'post-ready-reading-source-review/1' });
    const reviewReading = () => verifyReadingReview(read(reviewFile),
      fs.readFileSync(path.join(previewDirectory, 'reading.json')), fs.readFileSync(path.join(previewDirectory, 'basis.json')),
      fs.readFileSync(path.join(previewDirectory, 'source-units.json')));
    reviewReading();
    await step('reading-review', [reviewFile], async () => ({ reviewSha256: hashFile(reviewFile) }));
    const compiledDirectory = directory + '-compiled';
    await step('compile', () => inventory(compiledDirectory), () => api.compile(relative(previewDirectory), relative(compiledDirectory)));
    const descriptor = await api.install({ repositoryRoot: root, key: input.key, label: input.label,
      registration: pin(path.join(previewDirectory, 'registration.json')),
      compiled: pin(path.join(compiledDirectory, 'compiled.json')), review: pin(reviewFile),
      reading: pin(path.join(previewDirectory, 'reading.json')), basis: pin(path.join(previewDirectory, 'basis.json')),
      sourceUnits: pin(path.join(previewDirectory, 'source-units.json')), snapshot: pin(snapshot),
      groupingCoverage: pin(path.join(readingDirectory, 'coverage.json')),
      sourceDirectory: relative(packageDirectory) });
    state.installed = descriptor; save();
    return status('INSTALLED', { descriptor });
  } finally { release(); }
}
module.exports = { advance, inventory };
if (require.main === module) {
  const [file, ...flags] = process.argv.slice(2), execute = flags.includes('--execute');
  const value = flags.find(flag => flag.startsWith('--max-calls='));
  assert(flags.every(flag => flag === '--execute' || flag === value), 'CONTROLLER_FLAG_INVALID');
  advance(read(path.resolve(file)), { execute, maxCalls: value ? Number(value.slice(12)) : 1 })
    .then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
