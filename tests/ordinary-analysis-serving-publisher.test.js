'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createOrdinaryAnalysisResultDelivery }
  = require('../lib/server/ordinary-analysis-result-delivery');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisServingPublisher }
  = require('../lib/server/ordinary-analysis-serving-publisher');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');

async function setup(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const packageDirectory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const objects = new Map();
  const events = [];
  let failPut = 0;
  let corruptServingRead = false;
  const storage = {
    async put({ key, bytes }) {
      events.push({ type: 'put', key });
      if (failPut > 0 && events.filter(row => row.type === 'put').length === failPut) {
        throw new Error('fixture write failure');
      }
      const copy = Buffer.from(bytes);
      const prior = objects.get(key);
      if (prior) assert.deepEqual(copy, prior);
      else objects.set(key, copy);
      return { key };
    },
    async read({ key }) {
      events.push({ type: 'read', key });
      const value = objects.has(key) ? Buffer.from(objects.get(key)) : null;
      if (value && corruptServingRead && events.some(row => row.type === 'put')
        && key.startsWith('objects/')) {
        corruptServingRead = false;
        value[0] ^= 1;
      }
      return value;
    }
  };
  const delivery = createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory });
  await delivery.publish({ job: saved.job, directory: packageDirectory, receipt,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  events.length = 0;
  let installed = null;
  const attachmentStore = { async install(input) {
    events.push({ type: 'install', attachment_id: input.attachment.attachment_id });
    if (installed) assert.deepEqual(input.attachment, installed);
    else installed = structuredClone(input.attachment);
    return structuredClone(installed);
  } };
  const publisher = createOrdinaryAnalysisServingPublisher({ delivery, storage, attachmentStore });
  const input = { job: saved.job, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
  return { saved, input, publisher, objects, events, delivery, storage, attachmentStore,
    setFailPut(value) { failPut = value; },
    setCorruptServingRead(value) { corruptServingRead = value; },
    get installed() { return installed; } };
}

function publisherWithObservedReader(observer) {
  const filename = require.resolve('../lib/server/ordinary-analysis-serving-publisher');
  const readScope = require('../lib/server/storyline-read-scope');
  const originalLoad = Module._load;
  delete require.cache[filename];
  try {
    Module._load = function load(request, parent, isMain) {
      if (parent?.filename === filename && request === './storyline-read-scope') {
        return { createSavedStorylineReadScopeReader(options) {
          const reader = readScope.createSavedStorylineReadScopeReader(options);
          return { ...reader,
            async readAllEvidence(scope, context) {
              observer.bulk_calls++;
              const values = await reader.readAllEvidence(scope, context);
              return observer.reverse ? [...values].reverse() : values;
            },
            async readEvidence() {
              observer.single_calls++;
              assert.fail('single evidence read is forbidden');
            } };
        } };
      }
      return originalLoad(request, parent, isMain);
    };
    return require(filename).createOrdinaryAnalysisServingPublisher;
  } finally {
    Module._load = originalLoad;
    delete require.cache[filename];
  }
}

test('publisher verifies every 1.1 object before installing the sole attachment', async t => {
  const f = await setup(t);
  const modelCalls = f.saved.provider.callCount;
  const attachment = await f.publisher.publish(f.input);
  assert.deepEqual(attachment, f.installed);
  assert.equal(attachment.authority.derivation_version,
    'storylines-ordinary-analysis-serving-derivation/1.1.0');
  assert.equal(f.events.at(-1).type, 'install');
  const puts = f.events.filter(row => row.type === 'put');
  const firstPut = f.events.findIndex(row => row.type === 'put');
  const reads = f.events.slice(firstPut + puts.length).filter(row => row.type === 'read');
  assert.ok(puts.length > 3);
  assert.equal(reads.length, puts.length);
  assert.equal(new Set(puts.map(row => row.key)).size, puts.length);
  assert.ok(puts.every(row => /^objects\/[a-f0-9]{64}\.json$/.test(row.key)));
  assert.deepEqual(f.events.slice(firstPut, firstPut + puts.length), puts);
  const manifest = JSON.parse(f.objects.get(`objects/${attachment.manifest_descriptor.sha256}.json`));
  assert.deepEqual(reads.map(row => row.key), [
    `objects/${attachment.manifest_descriptor.sha256}.json`,
    ...manifest.draft_page_set.pages.map(row => `objects/${row.sha256}.json`),
    `objects/${manifest.trust.sha256}.json`,
    ...manifest.evidence.objects.map(row => `objects/${row.sha256}.json`)
  ]);
  assert.equal(f.saved.provider.callCount, modelCalls);
});

test('partial object failure cannot install an attachment and releases the opened package', async t => {
  const f = await setup(t);
  f.setFailPut(2);
  await assert.rejects(f.publisher.publish(f.input), /fixture write failure/);
  assert.equal(f.installed, null);
  assert.equal(f.events.some(row => row.type === 'install'), false);
  assert.deepEqual(fs.readdirSync(path.join(f.saved.root, 'cache')), []);
});

test('failed serving-object readback cannot install an attachment', async t => {
  const f = await setup(t);
  f.setCorruptServingRead?.(true);
  await assert.rejects(f.publisher.publish(f.input), /SERVING_ARTIFACT_MANIFEST_INVALID/);
  assert.equal(f.installed, null);
  assert.deepEqual(fs.readdirSync(path.join(f.saved.root, 'cache')), []);
});

test('exact repeated publication is idempotent and rebuilds the same immutable attachment', async t => {
  const f = await setup(t);
  const first = await f.publisher.publish(f.input);
  const keys = [...f.objects.keys()].sort();
  f.events.length = 0;
  const reordered = structuredClone(f.input);
  reordered.receipt.files = reordered.receipt.files.map(row => ({
    byte_length: row.byte_length, relative_path: row.relative_path, sha256: row.sha256
  }));
  assert.notDeepEqual(Object.keys(reordered.receipt.files[0]),
    Object.keys(f.input.receipt.files[0]));
  const second = await f.publisher.publish(reordered);
  assert.deepEqual(second, first);
  assert.deepEqual([...f.objects.keys()].sort(), keys);
  assert.equal(f.events.filter(row => row.type === 'install').length, 1);
});

test('publisher refuses caller-supplied artefacts and malformed dependencies', async t => {
  const f = await setup(t);
  await assert.rejects(f.publisher.publish({ ...f.input, verified_artifact: {} }),
    /SERVING_PUBLISHER_INPUT_INVALID/);
  assert.throws(() => createOrdinaryAnalysisServingPublisher({ delivery: {}, storage: {},
    attachmentStore: {} }), /SERVING_PUBLISHER_DEPENDENCY_INVALID/);
});

test('publication uses one bulk evidence read and reordered bulk output cannot attach', async t => {
  const f = await setup(t);
  const observed = { bulk_calls: 0, single_calls: 0, reverse: false };
  const createPublisher = publisherWithObservedReader(observed);
  await createPublisher({ delivery: f.delivery, storage: f.storage,
    attachmentStore: f.attachmentStore }).publish(f.input);
  assert.deepEqual(observed, { bulk_calls: 1, single_calls: 0, reverse: false });

  const changed = await setup(t);
  const reversed = { bulk_calls: 0, single_calls: 0, reverse: true };
  const createRefusingPublisher = publisherWithObservedReader(reversed);
  await assert.rejects(createRefusingPublisher({ delivery: changed.delivery,
    storage: changed.storage, attachmentStore: changed.attachmentStore }).publish(changed.input),
  /SERVING_PUBLISHER_EVIDENCE_INVALID/);
  assert.deepEqual(reversed, { bulk_calls: 1, single_calls: 0, reverse: true });
  assert.equal(changed.installed, null);
});

test('publisher input boundary does not invoke getters or toJSON hooks', async () => {
  let invoked = 0;
  const hostile = {};
  Object.defineProperty(hostile, 'job', { enumerable: true, get() { invoked++; } });
  const publisher = createOrdinaryAnalysisServingPublisher({
    delivery: { async open() {} }, storage: { async put() {}, async read() {} },
    attachmentStore: { async install() {} } });
  await assert.rejects(publisher.publish(hostile), /SERVING_PUBLISHER_INPUT_INVALID/);
  const value = { job: {}, receipt: {}, extractionProfile: {}, sourceAuditProfile: {} };
  Object.defineProperty(value.receipt, 'toJSON', { enumerable: true, value() { invoked++; } });
  await assert.rejects(publisher.publish(value), /SERVING_PUBLISHER_INPUT_INVALID/);
  assert.equal(invoked, 0);
});
