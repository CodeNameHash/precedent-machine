const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage } = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisResultDelivery } = require('../lib/server/ordinary-analysis-result-delivery');

async function setup(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const directory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const profiles = { extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: directory, ...profiles });
  const files = new Map();
  const reads = [];
  const storage = {
    async read({ key }) { reads.push(key); return files.has(key) ? Buffer.from(files.get(key)) : null; },
    async put({ key, bytes }) { files.set(key, Buffer.from(bytes)); }
  };
  const delivery = createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory,
    reuseVerifiedPackages: true });
  return { saved, directory, cacheDirectory, files, reads, delivery,
    input: { job: saved.job, receipt, directory, ...profiles } };
}

test('concurrent reuse shares one verified directory and keeps the remaining lease readable', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const [first, second] = await Promise.all([f.delivery.open(f.input), f.delivery.open(f.input)]);
  assert.equal(first.directory, second.directory);
  assert.equal(f.reads.filter(key => key.startsWith('objects/')).length, 3);
  first.release();
  assert.equal(fs.existsSync(second.directory), true);
  assert.equal(fs.statSync(path.join(second.directory, 'local-source-bundle.json')).isFile(), true);
  first.release();
  second.release();
  second.release();
  assert.equal(fs.readdirSync(f.cacheDirectory).length, 1);
});

test('reuse verifies local bytes while a holder remains and refuses changed bytes', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const holder = await f.delivery.open(f.input);
  fs.appendFileSync(path.join(holder.directory, f.input.receipt.files[0].relative_path), '\n');
  await assert.rejects(f.delivery.open(f.input), /FILE_MISMATCH/);
  assert.equal(fs.existsSync(holder.directory), true);
  holder.release();
  holder.release();
  assert.deepEqual(fs.readdirSync(f.cacheDirectory), []);
});

test('reuse release preserves a replacement directory and unrelated files', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const holder = await f.delivery.open(f.input);
  const moved = path.join(f.cacheDirectory, 'moved-owned-result');
  fs.renameSync(holder.directory, moved);
  fs.mkdirSync(holder.directory, { mode: 0o700 });
  const sentinel = path.join(holder.directory, 'unrelated-user-file');
  fs.writeFileSync(sentinel, 'keep', { mode: 0o600 });
  holder.release();
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep');
  assert.equal(fs.existsSync(path.join(moved, 'local-source-bundle.json')), true);
});

test('reuse expiry reloads an immutable package without leaking the old directory', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    const first = await f.delivery.open(f.input);
    first.release();
    now += (5 * 60 * 1000) + 1;
    const second = await f.delivery.open(f.input);
    assert.notEqual(second.directory, first.directory);
    assert.equal(fs.existsSync(first.directory), false);
    assert.equal(f.reads.filter(key => key.startsWith('objects/')).length, 6);
    second.release();
  } finally {
    Date.now = realNow;
  }
});

test('reuse keeps at most two distinct verified package entries', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const secondJob = { ...f.saved.job, version: f.saved.job.version + 1 };
  const secondDirectory = path.join(f.saved.root, 'package-second');
  const secondReceipt = await prepareOrdinaryAnalysisResultPackage({ job: secondJob,
    sourceDirectory: f.saved.sourceDirectory, outputDirectory: secondDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const secondInput = { ...f.input, job: secondJob, receipt: secondReceipt,
    directory: secondDirectory };
  await f.delivery.publish(secondInput);
  const first = await f.delivery.open(f.input);
  const second = await f.delivery.open(secondInput);
  assert.notEqual(first.directory, second.directory);
  const thirdJob = { ...secondJob, version: secondJob.version + 1 };
  const thirdDirectory = path.join(f.saved.root, 'package-third');
  const thirdReceipt = await prepareOrdinaryAnalysisResultPackage({ job: thirdJob,
    sourceDirectory: f.saved.sourceDirectory, outputDirectory: thirdDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const thirdInput = { ...secondInput, job: thirdJob, receipt: thirdReceipt,
    directory: thirdDirectory };
  await f.delivery.publish(thirdInput);
  const third = await f.delivery.open(thirdInput);
  assert.notEqual(third.directory, first.directory);
  assert.notEqual(third.directory, second.directory);
  first.release();
  assert.equal(fs.existsSync(first.directory), false);
  second.release();
  third.release();
  assert.equal(fs.readdirSync(f.cacheDirectory).length, 2);
});

test('warmed reuse cache never bypasses receipt or profile validation', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const warmed = await f.delivery.open(f.input);
  warmed.release();
  const receiptKey = f.reads.find(key => key.startsWith('jobs/'));
  const validReceipt = Buffer.from(f.files.get(receiptKey));
  const objectReads = () => f.reads.filter(key => key.startsWith('objects/')).length;
  const before = objectReads();
  f.files.set(receiptKey, Buffer.from('{'));
  await assert.rejects(f.delivery.open(f.input), /RECEIPT_INVALID/);
  assert.equal(objectReads(), before);
  f.files.set(receiptKey, validReceipt);
  await assert.rejects(f.delivery.open({ ...f.input,
    extractionProfile: { ...DISCLOSURE_PROCESS_PROFILE, version: 'wrong' } }), /PROFILE_MISMATCH/);
  assert.equal(objectReads(), before);
});

test('changed local bytes cannot become a cached success on repeated opens', async t => {
  const f = await setup(t);
  await f.delivery.publish(f.input);
  const holder = await f.delivery.open(f.input);
  fs.appendFileSync(path.join(holder.directory, f.input.receipt.files[0].relative_path), '\n');
  await assert.rejects(f.delivery.open(f.input), /FILE_MISMATCH/);
  const reopened = await f.delivery.open(f.input);
  assert.notEqual(reopened.directory, holder.directory);
  assert.equal(fs.readFileSync(path.join(reopened.directory,
    f.input.receipt.files[0].relative_path)).toString(),
  fs.readFileSync(path.join(f.input.directory, f.input.receipt.files[0].relative_path)).toString());
  reopened.release();
  holder.release();
});
