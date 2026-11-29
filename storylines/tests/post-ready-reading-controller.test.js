'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { advance } = require('../scripts/advance-post-ready-reading.cjs');
const { sha, verifyReadingReview } = require('../scripts/install-completed-reading.cjs');
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value) + '\n'); };
function fixture(t, { packets = 2, requests = 3 } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'post-ready-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.extract-runs'));
  const directory = path.join(root, '.extract-runs', 'test'), history = [];
  const input = { schema: 'post-ready-reading-controller/1', key: 'test', label: 'Test', directory,
    ready: { runDirectory: directory + '-ordinary', frozenSha256: 'a'.repeat(64), readyBatch: 5,
      readyReceiptSha256: 'b'.repeat(64) }, executable: { path: '/test/model', sha256: 'c'.repeat(64) } };
  const plan = { packets: [{ state: 'PREPARED_NOT_AUTHORISED', input: { owned_record_ids: [] } },
    ...Array.from({ length: packets }, (_, i) => ({ state: 'PREPARED_NOT_AUTHORISED', input: { owned_record_ids: [String(i)] } }))] };
  const api = { root,
    verifyReady: async ({ outputDirectory }) => {
      history.push('ready'); write(outputDirectory + '.verification.json', {});
      for (const name of ['registered-snapshot', 'registered-full-run', 'phase1a-analysis'])
        write(path.join(outputDirectory, 'analysis', name + '.json'), {});
      return { outputDirectory };
    }, grouping: {
      preparePackageGrouping: async ({ outputDirectory }) => {
        history.push('grouping'); for (const [name, value] of Object.entries({ receipt: {}, basis: {}, plan }))
          write(path.join(outputDirectory, name + '.json'), value);
      }, reopenPackageGrouping: async () => ({ plan })
    }, calls: {
      freeze: async value => {
        history.push(`freeze-${value.stage}-${value.index}`);
        write(path.join(value.directory, 'frozen.json'), value);
        write(path.join(value.directory, 'prepared.json'), { requests: Array.from({ length: requests }, () => ({})) });
        return { directory: value.directory, frozenSha256: sha(fs.readFileSync(path.join(value.directory, 'frozen.json'))) };
      }, reopen: async () => {},
      run: async value => { history.push('run'); write(path.join(value.directory, 'reservation.json'), {});
        write(path.join(value.directory, 'result.json'), {}); },
      reviewGrouping: async value => {
        history.push('review'); assert.deepEqual(JSON.parse(fs.readFileSync(value.reviewFile)), { supported: true });
        write(path.join(value.directory, 'source-review.json'), { supported: true });
        write(path.join(value.directory, 'reviewed-preparation.json'), {});
        return { directory: value.directory, frozenSha256: value.frozenSha256, reviewSha256: value.reviewSha256 };
      }, assembleReading: async ({ calls, outputDirectory }) => {
        assert.equal(calls.length, requests); history.push('assemble'); write(path.join(outputDirectory, 'assembled.json'), {});
        write(path.join(outputDirectory, 'coverage.json'), { fixture: 'final-reviewed-coverage' });
        return { outputDirectory };
      }
    }, preview: async ({ output_directory }) => {
      history.push('preview'); const target = path.join(root, output_directory);
      for (const [name, value] of Object.entries({ reading: { draft: { events: [{ id: 'event' }] } }, basis: {}, 'source-units': [], registration: {} }))
        write(path.join(target, name + '.json'), value);
      return {};
    }, compile: async (_, destination) => { history.push('compile'); write(path.join(root, destination, 'compiled.json'), {}); return {}; },
    install: async value => { history.push('install');
      assert.equal(value.groupingCoverage.sha256, sha(fs.readFileSync(path.join(root, value.groupingCoverage.path))));
      return { key: 'test' }; }
  };
  return { root, directory, input, api, history, run: options => advance(input, options, api) };
}
function reviewFor(directory) {
  const bytes = name => fs.readFileSync(path.join(directory, name + '.json'));
  return { schema: 'post-ready-reading-source-review/1', reviewer_kind: 'AGENT_SOURCE_REVIEW',
    human_review: 'NOT_REVIEWED', fact_acceptance: false, reading_sha256: sha(bytes('reading')),
    basis_sha256: sha(bytes('basis')), source_units_sha256: sha(bytes('source-units')),
    event_ids: JSON.parse(bytes('reading')).draft.events.map(row => row.id), findings: [], rationale: 'Synthetic test review.' };
}
test('controller discovers packet and reading counts, stops for each source review, and resumes without repeat calls', async t => {
  const f = fixture(t);
  assert.equal((await f.run()).state, 'CALL_READY'); assert.equal(f.history.filter(x => x === 'run').length, 0);
  for (let index = 1; index <= 2; index++) {
    const result = await f.run({ execute: true, maxCalls: 10 });
    assert.equal(result.state, 'GROUPING_SOURCE_REVIEW_REQUIRED'); assert.equal(result.index, index);
    assert.equal((await f.run()).state, 'GROUPING_SOURCE_REVIEW_REQUIRED');
    write(result.reviewFile, { supported: true });
  }
  const result = await f.run({ execute: true, maxCalls: 10 });
  assert.equal(result.state, 'READING_SOURCE_REVIEW_REQUIRED');
  assert.equal(f.history.filter(x => x === 'run').length, 5);
  assert(!f.history.includes('compile')); assert(!f.history.includes('install'));
  write(result.reviewFile, reviewFor(result.readingDirectory));
  assert.equal((await f.run()).state, 'INSTALLED');
  assert.equal((await f.run()).state, 'INSTALLED');
  assert.equal(f.history.filter(x => x === 'run').length, 5);
  assert.equal(f.history.filter(x => x === 'compile').length, 1);
});
test('controller enforces call allowance and refuses changed config or output', async t => {
  const f = fixture(t, { packets: 1 }); const result = await f.run({ execute: true });
  write(result.reviewFile, { supported: true });
  const bounded = await f.run({ execute: true, maxCalls: 1 });
  assert.equal(bounded.state, 'CALL_READY'); assert.equal(bounded.index, 1); assert.equal(bounded.provider_calls, 1);
  await assert.rejects(advance({ ...f.input, label: 'Changed' }, {}, f.api), /CONTROLLER_CONFIG_CHANGED/);
  fs.appendFileSync(path.join(f.directory + '-package', 'analysis/registered-snapshot.json'), ' ');
  await assert.rejects(f.run(), /CONTROLLER_OUTPUT_CHANGED/);
});
test('failed reserved calls cannot execute again on restart', async t => {
  const f = fixture(t); let attempts = 0;
  f.api.calls.run = async value => { attempts++; write(path.join(value.directory, 'reservation.json'), {}); throw Error('transport failed'); };
  await assert.rejects(f.run({ execute: true }), /transport failed/);
  await assert.rejects(f.run({ execute: true }), /CONTROLLER_INTERRUPTED_STEP:grouping-1-run/);
  assert.equal(attempts, 1);
});
test('controller cannot place state in the extraction run or another existing folder', async t => {
  const f = fixture(t);
  await assert.rejects(advance({ ...f.input, directory: f.input.ready.runDirectory }, {}, f.api), /CONTROLLER_RUN_PATH_COLLISION/);
  write(path.join(f.directory, 'unrelated.json'), {});
  await assert.rejects(f.run(), /CONTROLLER_EXISTING_DIRECTORY_REFUSED/);
  assert(!fs.existsSync(path.join(f.directory, 'state.json')));
});
test('full reading review rejects missing events, changed source, findings, and false human acceptance', () => {
  const reading = Buffer.from(JSON.stringify({ draft: { events: [{ id: 'a' }, { id: 'b' }] } })), basis = Buffer.from('{}'), units = Buffer.from('[]');
  const review = { schema: 'post-ready-reading-source-review/1', reviewer_kind: 'AGENT_SOURCE_REVIEW',
    human_review: 'NOT_REVIEWED', fact_acceptance: false, reading_sha256: sha(reading), basis_sha256: sha(basis),
    source_units_sha256: sha(units), event_ids: ['b', 'a'], findings: [], rationale: 'Synthetic source check.' };
  verifyReadingReview(review, reading, basis, units);
  for (const changes of [{ event_ids: ['a'] }, { event_ids: ['a', 'a'] }, { findings: ['unresolved'] },
    { source_units_sha256: '0'.repeat(64) }, { fact_acceptance: true }, { human_review: 'REVIEWED' }])
    assert.throws(() => verifyReadingReview({ ...review, ...changes }, reading, basis, units));
});
module.exports = { reviewFor };
