'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
for (const version of ['1.2.0', '1.3.0']) test(`irreducible ${version} request is refused by full planner with zero provider calls`, async () => {
  const { createOrderedSectionFixture, createOrderedSectionSourceCore } = require('./helpers/phase1c-ordered-section-fixture');
  const { createPhase1AAnalysis } = require('../lib/storylines/phase1a-analysis');
  const fixture = createOrderedSectionFixture();
  const profile = { ...fixture.profile, limits: { ...fixture.profile.limits, max_extraction_request_bytes: 1024 } };
  const sourceBefore = JSON.stringify(fixture.source_units), profileBefore = JSON.stringify(profile);
  const provider = createModelProvider({ provider: 'offline-refusal', model: 'never-called',
    complete: async () => { throw Error('PROVIDER_MUST_NOT_RUN'); } });
  const analysis = createPhase1AAnalysis({ sourceCore: createOrderedSectionSourceCore(fixture), provider, extractionProfile: profile });
  const start = await analysis.startStorylineAnalysis({ transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId, extraction_profile_id: profile.profile_id,
    idempotency_key: `irreducible-${version}`, ordered_section: fixture.orderedSection,
    extraction_prompt_version: version });
  const result = await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  assert.equal(result.status, 'partial');
  const run = analysis.store.getRun(start.analysis_run_id);
  assert.match(run.failure.message, /REQUEST_(?:LIMIT|BOUND)_EXCEEDED/);
  assert.equal(run.completed_source_unit_ids.length, 0);
  assert.equal(provider.callCount, 0);
  assert.equal(JSON.stringify(fixture.source_units), sourceBefore);
  assert.equal(JSON.stringify(profile), profileBefore);
});
for (const [deal, name, batches] of [
  ['QTS', 'qts-aggregate-instruction13-restart-20261019', [['batch-1RxsuY', 4], ['batch-gEGFfe', 3]]],
  ['Taleo', 'taleo-first-pass-instruction13-20261019-v2', [['batch-rv9Y8o', 4], ['batch-hU5XiQ', 2]]]
]) test(`saved ${deal} responses remain replayable when selected prompt needs bounded next-unit context`, async t => {
  const source = path.resolve(__dirname, '../.extract-runs', name);
  if (!fs.existsSync(source)) return t.skip('Private input unavailable');
  const profile = JSON.parse(fs.readFileSync(path.join(source, 'profile.json')));
  const outputs = batches.flatMap(([batch, count]) =>
    Array.from({ length: count }, (_, i) => JSON.parse(fs.readFileSync(path.join(source, batch, `${i + 1}-native-final.txt`)))));
  const before = JSON.stringify(outputs), requests = [];
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qts-request-bound-replay-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle: JSON.parse(fs.readFileSync(path.join(source, 'local-source-bundle.json'))) });
  const provider = createModelProvider({ provider: 'offline-replay', model: 'no-live-calls', complete: async request => {
    assert.equal(request.sequence_index, requests.length);
    assert(Buffer.byteLength(JSON.stringify(request)) <= profile.limits.max_extraction_request_bytes);
    requests.push(request); return outputs[requests.length - 1];
  } });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: profile,
    extractionPromptVersion: '1.3.0', provider, maxModelCalls: outputs.length });
  assert.equal(requests.length, outputs.length);
  assert.equal(result.completed_source_units, outputs.length);
  assert.equal(result.paused, true);
  assert.equal(result.failure.message, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
  assert.equal(JSON.stringify(outputs), before);
  const resumedDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-bound-continuation-'));
  t.after(() => fs.rmSync(resumedDirectory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory: resumedDirectory,
    bundle: JSON.parse(fs.readFileSync(path.join(source, 'local-source-bundle.json'))) });
  fs.cpSync(path.join(source, 'analysis'), path.join(resumedDirectory, 'analysis'), { recursive: true });
  function privateModes(target) {
    const directory = fs.statSync(target).isDirectory();
    fs.chmodSync(target, directory ? 0o700 : 0o600);
    if (directory) for (const name of fs.readdirSync(target)) privateModes(path.join(target, name));
  }
  privateModes(path.join(resumedDirectory, 'analysis'));
  const nextRequests = [];
  const stopped = await runLocalStorylineAnalysis({ directory: resumedDirectory, extractionProfile: profile,
    extractionPromptVersion: '1.3.0', maxModelCalls: 1,
    provider: createModelProvider({ provider: 'offline-boundary-check', model: 'no-live-calls', complete: async request => {
      nextRequests.push(request);
      assert.equal(request.sequence_index, outputs.length, 'saved received response must not be requested again');
      assert(Buffer.byteLength(JSON.stringify(request)) <= profile.limits.max_extraction_request_bytes);
      throw Error('OFFLINE_STOP_AT_FIRST_NEW_REQUEST');
    } }) });
  assert.equal(nextRequests.length, 1);
  assert.equal(stopped.completed_source_units, outputs.length);
  assert.equal(stopped.failure.message, 'OFFLINE_STOP_AT_FIRST_NEW_REQUEST');
});
