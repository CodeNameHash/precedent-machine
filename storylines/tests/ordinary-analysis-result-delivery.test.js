const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { SOURCES, oneDocumentBundle } = require('./helpers/combined-local-source-fixture');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage } = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisResultDelivery } = require('../lib/server/ordinary-analysis-result-delivery');

async function setup(t, fixtureOptions) {
  const saved = await createOrdinaryAnalysisResultFixture(t, fixtureOptions);
  const directory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const profiles = {
    extractionProfile: fixtureOptions?.extractionProfile || DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: fixtureOptions?.sourceAuditProfile
      || PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE
  };
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: directory, ...profiles });
  const files = new Map();
  const writes = [];
  const reads = [];
  const storage = {
    async read({ key }) { reads.push(key); return files.has(key) ? Buffer.from(files.get(key)) : null; },
    async put({ key, bytes }) {
      writes.push(key);
      if (files.has(key)) assert.deepEqual(files.get(key), bytes);
      else files.set(key, Buffer.from(bytes));
    }
  };
  const delivery = createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory });
  const input = { job: saved.job, receipt, directory, ...profiles };
  return { saved, cacheDirectory, files, writes, reads, storage, delivery, input };
}

test('downloaded combined delivery exposes the exact nested prior-source package', async t => {
  const primary = await oneDocumentBundle(SOURCES[1],
    'On 3 September, Party B made an unsolicited approach to Alpha.');
  const prior = await oneDocumentBundle(SOURCES[0],
    'On 1 September, Alpha and Buyer executed and delivered the Merger Agreement.');
  for (const priorRelativePath of ['prior-source/local-source-bundle.json',
    'archive/prior-source/local-source-bundle.json']) {
    const f = await setup(t, { assessmentPartition: 'DEVELOPMENT',
      extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
      combinedFixture: { primary, prior, priorRelativePath } });
    assert.equal(f.input.receipt.schema, 'storylines-ordinary-analysis-result-package/1.1.0');
    assert.ok(f.input.receipt.files.some(row => row.relative_path === priorRelativePath));
    await f.delivery.publish(f.input);
    const opened = await f.delivery.open(f.input);
    assert.equal(opened.combined_source_bundle_id,
      f.saved.combined.combined_source_bundle_id);
    assert.deepEqual(fs.readFileSync(path.join(opened.directory, priorRelativePath)),
      fs.readFileSync(path.join(f.input.directory, priorRelativePath)));
    let parent = path.dirname(path.join(opened.directory, priorRelativePath));
    while (parent !== opened.directory) {
      assert.equal(fs.statSync(parent).mode & 0o777, 0o700);
      parent = path.dirname(parent);
    }
    opened.release();
    assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
  }
});

test('private delivery publishes three verified objects before availability and reopens exact saved data', async t => {
  const f = await setup(t);
  const calls = f.saved.provider.callCount;
  assert.equal(await f.delivery.open(f.input), null);
  await f.delivery.publish(f.input);
  assert.equal(f.writes.length, 4);
  assert.ok(f.writes.slice(0, 3).every(key => key.startsWith('objects/')));
  assert.match(f.writes[3], /^jobs\/[a-f0-9]{64}\/3.json$/);
  const opened = await f.delivery.open(f.input);
  assert.deepEqual(opened.receipt, f.input.receipt);
  assert.equal(opened.analysis_snapshot_id, f.saved.job.outcome.analysis_snapshot_id);
  assert.equal(opened.verified_artifact.snapshot.analysis_snapshot_id,
    f.saved.job.outcome.analysis_snapshot_id);
  assert.equal(opened.verified_artifact.audit.candidate_source_audit_id,
    f.saved.job.outcome.candidate_source_audit_id);
  assert.equal(opened.verified_artifact.projection.analysis_snapshot_id,
    f.saved.job.outcome.analysis_snapshot_id);
  assert.notEqual(opened.directory, f.input.directory);
  for (const row of f.input.receipt.files) {
    assert.deepEqual(fs.readFileSync(path.join(opened.directory, row.relative_path)),
      fs.readFileSync(path.join(f.input.directory, row.relative_path)));
  }
  opened.release();
  opened.release();
  assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
  assert.equal(fs.existsSync(f.input.directory), true);
  assert.equal(f.saved.provider.callCount, calls);
});

test('failed intermediate upload cannot publish an availability receipt', async t => {
  const f = await setup(t);
  const original = f.storage.put;
  let attempts = 0;
  f.storage.put = async input => {
    if (++attempts === 2) throw new Error('offline failure');
    return original(input);
  };
  await assert.rejects(f.delivery.publish(f.input), /offline failure/);
  assert.equal(f.writes.length, 1);
  assert.equal(await f.delivery.open(f.input), null);
  assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
});

test('partial receipt/object delivery and corrupt bytes do not expose a package and clean only temporary output', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const objectKey = f.writes[0];
  const original = f.files.get(objectKey);
  f.files.delete(objectKey);
  await assert.rejects(f.delivery.open(f.input), /BYTES_MISMATCH/);
  assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
  f.files.set(objectKey, Buffer.from('tampered'));
  await assert.rejects(f.delivery.open(f.input), /BYTES_MISMATCH/);
  assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
  f.files.set(objectKey, original);
  const opened = await f.delivery.open(f.input);
  opened.release();
});

test('bad receipt, other job and wrong profile are rejected before object downloads or local creation', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const receiptKey = f.writes[3];
  const saved = f.files.get(receiptKey);
  for (const changed of [Buffer.from('{'), Buffer.from('null'),
    Buffer.from(JSON.stringify({ ...f.input.receipt, job_version: 100 }))]) {
    f.files.set(receiptKey, changed);
    f.reads.length = 0;
    await assert.rejects(f.delivery.open(f.input));
    assert.deepEqual(f.reads, [receiptKey]);
    assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
  }
  f.files.set(receiptKey, saved);
  f.reads.length = 0;
  await assert.rejects(f.delivery.open({ ...f.input,
    extractionProfile: { ...DISCLOSURE_PROCESS_PROFILE, version: 'wrong' } }), /PROFILE_MISMATCH/);
  assert.deepEqual(f.reads, [receiptKey]);
  const changedJob = { ...f.saved.job, version: f.saved.job.version + 1 };
  const nextKey = receiptKey.replace('/3.json', '/4.json');
  f.files.set(nextKey, saved);
  await assert.rejects(f.delivery.open({ ...f.input, job: changedJob }), /JOB_MISMATCH/);
});

test('changed local package is refused before upload and repeated publish preserves exact bytes', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const before = new Map([...f.files].map(([key, value]) => [key, Buffer.from(value)]));
  await f.delivery.publish({ ...f.input,
    receipt: Object.fromEntries(Object.entries(f.input.receipt).reverse()) });
  assert.deepEqual(f.files, before);
  const file = path.join(f.input.directory, f.input.receipt.files[0].relative_path);
  fs.appendFileSync(file, '\n');
  const count = f.writes.length;
  await assert.rejects(f.delivery.publish(f.input), /FILE_MISMATCH/);
  assert.equal(f.writes.length, count);
});

test('concurrent opens have separate private directories and independent cleanup', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const [first, second] = await Promise.all([f.delivery.open(f.input), f.delivery.open(f.input)]);
  assert.notEqual(first.directory, second.directory);
  first.release();
  assert.equal(fs.existsSync(second.directory), true);
  second.release();
  assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
});

test('reused verified artifact cannot be poisoned by a prior caller', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const delivery = createOrdinaryAnalysisResultDelivery({ storage: f.storage,
    cacheDirectory: f.cacheDirectory, reuseVerifiedPackages: true });
  const first = await delivery.open(f.input);
  const target = first.verified_artifact.snapshot.candidates[0];
  const expected = structuredClone(target.value);
  const auditTarget = first.verified_artifact.audit.field_support_assessments[0];
  const expectedAudit = structuredClone(auditTarget);
  const projectionTarget = first.verified_artifact.projection.proposals[0];
  const expectedProjection = structuredClone(projectionTarget);
  assert.equal(Object.isFrozen(target), true);
  assert.equal(Object.isFrozen(target.value), true);
  assert.equal(Reflect.set(target, 'value', 'POISONED-WARM-ALIAS'), false);
  assert.equal(Reflect.set(auditTarget, 'evidence_state', 'POISONED-WARM-ALIAS'), false);
  assert.equal(Reflect.set(projectionTarget, 'candidate_id', 'POISONED-WARM-ALIAS'), false);
  first.release();
  const second = await delivery.open(f.input);
  assert.notEqual(second.verified_artifact.snapshot.candidates[0].value,
    'POISONED-WARM-ALIAS');
  assert.deepEqual(second.verified_artifact.snapshot.candidates[0].value, expected);
  assert.deepEqual(second.verified_artifact.audit.field_support_assessments[0], expectedAudit);
  assert.deepEqual(second.verified_artifact.projection.proposals[0], expectedProjection);
  second.release();
});

test('cache symlinks and permissive directories are refused without changing them', async t => {
  const f = await setup(t);
  const link = path.join(f.saved.root, 'cache-link');
  fs.symlinkSync(f.cacheDirectory, link);
  assert.throws(() => createOrdinaryAnalysisResultDelivery({ storage: f.storage,
    cacheDirectory: link }), /DIRECTORY_UNSAFE/);
  fs.chmodSync(f.cacheDirectory, 0o755);
  assert.throws(() => createOrdinaryAnalysisResultDelivery({ storage: f.storage,
    cacheDirectory: f.cacheDirectory }), /DIRECTORY_UNSAFE/);
  assert.equal(fs.statSync(f.cacheDirectory).mode & 0o777, 0o755);
});

test('cleanup refuses a replacement directory and preserves its unrelated files', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const opened = await f.delivery.open(f.input);
  const moved = path.join(f.cacheDirectory, 'moved-owned-result');
  fs.renameSync(opened.directory, moved);
  fs.mkdirSync(opened.directory, { mode: 0o700 });
  const sentinel = path.join(opened.directory, 'unrelated-user-file');
  fs.writeFileSync(sentinel, 'keep', { mode: 0o600 });
  assert.throws(() => opened.release(), /DIRECTORY_REPLACED/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep');
  assert.equal(fs.existsSync(path.join(moved, 'local-source-bundle.json')), true);
});
