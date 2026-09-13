'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../lib/storylines/phase2-deal-jump-profile');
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

async function setup(t, extractionProfile = DISCLOSURE_PROCESS_PROFILE) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { extractionProfile });
  const packageDirectory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile,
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
    extractionProfile,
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
  const input = { job: saved.job, receipt, extractionProfile,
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

test('publisher verifies every 1.2 object before installing the sole attachment', async t => {
  const f = await setup(t);
  const modelCalls = f.saved.provider.callCount;
  const attachment = await f.publisher.publish(f.input);
  assert.deepEqual(attachment, f.installed);
  assert.equal(attachment.authority.derivation_version,
    'storylines-ordinary-analysis-serving-derivation/1.2.0');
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
    ...manifest.evidence.objects.map(row => `objects/${row.sha256}.json`),
    `objects/${manifest.meeting_anchors.sha256}.json`
  ]);
  assert.equal(f.saved.provider.callCount, modelCalls);
});

test('publisher serves a non-empty exact Deal jump profile with original draft exclusions', async t => {
  const f = await setup(t, DEAL_JUMP_PROCESS_PROFILE);
  const snapshot = createFilePhase1AStore({ directory: path.join(f.saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(f.saved.job.outcome.analysis_snapshot_id);
  assert.ok(snapshot.candidates.length > 0);
  const attachment = await f.publisher.publish(f.input);
  assert.deepEqual(attachment, f.installed);
  assert.equal(f.events.at(-1).type, 'install');
  const puts = f.events.filter(row => row.type === 'put');
  const firstPut = f.events.findIndex(row => row.type === 'put');
  const reads = f.events.slice(firstPut + puts.length).filter(row => row.type === 'read');
  assert.ok(puts.length > 3);
  assert.equal(reads.length, puts.length);
  assert.deepEqual(new Set(reads.map(row => row.key)), new Set(puts.map(row => row.key)));
  const manifest = JSON.parse(f.objects.get(`objects/${attachment.manifest_descriptor.sha256}.json`));
  const pages = manifest.draft_page_set.pages.map(row =>
    JSON.parse(f.objects.get(`objects/${row.sha256}.json`)).result);
  const proposals = pages.flatMap(page => page.proposals);
  const diagnostics = pages.flatMap(page => page.diagnostics.items);
  const automation = pages.flatMap(page => page.diagnostics.automation.assessments);
  assert.deepEqual(proposals.map(row => row.value), snapshot.candidates.map(row => row.value));
  assert.deepEqual(diagnostics.map(row => row.selected_revision_id),
    snapshot.revisions.filter(row => row.prior_revision_id == null).map(row => row.revision_id));
  assert.deepEqual(diagnostics.map(row => row.selected_value_id),
    snapshot.candidates.map(row => contentId('ordinary-draft-value', row.value)));
  assert.ok(diagnostics.every(row => row.qualification === 'UNQUALIFIED'));
  assert.ok(automation.every(row => row.outcome === 'EXCLUDED'));
  assert.deepEqual(pages[0].diagnostics.automation.eligible_revision_ids, []);
  assert.deepEqual(fs.readdirSync(path.join(f.saved.root, 'cache')), []);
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

const PARALLEL_LIMIT = 3;

function deferredOperations(delegate) {
  let started = 0;
  let active = 0;
  let maximum = 0;
  const pending = [];
  const waiters = [];
  function wake() {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      if (started >= waiters[index].count) waiters.splice(index, 1)[0].resolve();
    }
  }
  return {
    async invoke(input) {
      started += 1;
      active += 1;
      maximum = Math.max(maximum, active);
      try {
        await new Promise((resolve, reject) => { pending.push({ resolve, reject }); wake(); });
        return await delegate(input);
      } finally { active -= 1; }
    },
    waitFor(count) {
      if (started >= count) return Promise.resolve();
      return new Promise(resolve => waiters.push({ count, resolve }));
    },
    resolveAll() { pending.splice(0).forEach(row => row.resolve()); },
    rejectOne(error) { const row = pending.shift(); assert.ok(row); row.reject(error); },
    get started() { return started; },
    get active() { return active; },
    get maximum() { return maximum; }
  };
}

async function releaseWaves(gate, total) {
  while (gate.started < total) {
    const next = gate.started + 1;
    gate.resolveAll();
    await gate.waitFor(next);
  }
}

function observed(promise) {
  let settled = false;
  return { outcome: promise.then(value => { settled = true; return { value }; },
    error => { settled = true; return { error }; }), get settled() { return settled; } };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

function controlledPublisher(f) {
  const puts = deferredOperations(input => f.storage.put(input));
  const reads = deferredOperations(input => f.storage.read(input));
  let releases = 0;
  let servingWritesStarted = false;
  const delivery = { async open(input) {
    const opened = await f.delivery.open(input);
    return { ...opened, release() {
      assert.equal(puts.active + reads.active, 0);
      releases += 1;
      return opened.release();
    } };
  } };
  const publisher = createOrdinaryAnalysisServingPublisher({ delivery,
    storage: { put(input) { servingWritesStarted = true; return puts.invoke(input); },
      read: input => servingWritesStarted ? reads.invoke(input) : f.storage.read(input) },
    attachmentStore: f.attachmentStore });
  return { publisher, puts, reads, get releases() { return releases; } };
}

test('publisher refuses a delivered combined bundle that is absent from the job binding', async t => {
  const f = await setup(t);
  let releases = 0;
  const delivery = { async open(input) {
    const opened = await f.delivery.open(input);
    return { ...opened, combined_source_bundle_id:
      `combined-local-source-bundle:${'f'.repeat(64)}`, release() {
      releases += 1; return opened.release();
    } };
  } };
  const publisher = createOrdinaryAnalysisServingPublisher({ delivery, storage: f.storage,
    attachmentStore: f.attachmentStore });
  await assert.rejects(publisher.publish(f.input), /SERVING_PUBLISHER_DELIVERY_INVALID/);
  assert.equal(releases, 1);
  assert.equal(f.events.some(row => row.type === 'install'), false);
});

test('bounded parallel serving preserves phase barriers and output identity', async t => {
  const f = await setup(t);
  const baseline = await f.publisher.publish(f.input);
  const objectCount = f.events.filter(row => row.type === 'put').length;
  assert.ok(objectCount > PARALLEL_LIMIT);
  f.events.length = 0;
  const controlled = controlledPublisher(f);
  const publication = controlled.publisher.publish(f.input);

  await controlled.puts.waitFor(1);
  assert.equal(controlled.reads.started, 0);
  await releaseWaves(controlled.puts, objectCount);
  assert.equal(controlled.reads.started, 0);
  controlled.puts.resolveAll();

  await controlled.reads.waitFor(1);
  assert.equal(controlled.reads.started, 1);
  assert.equal(f.events.some(row => row.type === 'install'), false);
  controlled.reads.resolveAll();
  await controlled.reads.waitFor(1 + PARALLEL_LIMIT);
  await releaseWaves(controlled.reads, objectCount);
  assert.equal(f.events.some(row => row.type === 'install'), false);
  controlled.reads.resolveAll();

  const result = await publication;
  assert.deepEqual(result, baseline);
  assert.equal(controlled.puts.started, objectCount);
  assert.equal(controlled.reads.started, objectCount);
  assert.equal(controlled.puts.maximum, PARALLEL_LIMIT);
  assert.equal(controlled.reads.maximum, PARALLEL_LIMIT);
  assert.equal(controlled.releases, 1);
  assert.equal(f.events.at(-1).type, 'install');
});

test('a failed parallel put drains started peers before release and prevents reads', async t => {
  const f = await setup(t);
  await f.publisher.publish(f.input);
  f.events.length = 0;
  const controlled = controlledPublisher(f);
  const publication = observed(controlled.publisher.publish(f.input));
  await controlled.puts.waitFor(PARALLEL_LIMIT);
  controlled.puts.rejectOne(new Error('denied put'));
  await flushPromises();
  assert.equal(publication.settled, false);
  assert.equal(controlled.releases, 0);
  assert.equal(controlled.puts.started, PARALLEL_LIMIT);
  assert.equal(controlled.puts.active, PARALLEL_LIMIT - 1);
  controlled.puts.resolveAll();
  const { error } = await publication.outcome;
  assert.match(error.message, /denied put/);
  assert.equal(controlled.puts.started, PARALLEL_LIMIT);
  assert.equal(controlled.puts.active, 0);
  assert.equal(controlled.reads.started, 0);
  assert.equal(f.events.some(row => row.type === 'install'), false);
  assert.equal(controlled.releases, 1);
});

test('a failed parallel child read drains started peers before release and attachment', async t => {
  const f = await setup(t);
  await f.publisher.publish(f.input);
  const objectCount = f.events.filter(row => row.type === 'put').length;
  f.events.length = 0;
  const controlled = controlledPublisher(f);
  const publication = observed(controlled.publisher.publish(f.input));
  await controlled.puts.waitFor(1);
  await releaseWaves(controlled.puts, objectCount);
  controlled.puts.resolveAll();

  await controlled.reads.waitFor(1);
  assert.equal(controlled.reads.started, 1);
  controlled.reads.resolveAll();
  await controlled.reads.waitFor(1 + PARALLEL_LIMIT);
  controlled.reads.rejectOne(new Error('denied child read'));
  await flushPromises();
  assert.equal(publication.settled, false);
  assert.equal(controlled.releases, 0);
  assert.equal(controlled.reads.started, 1 + PARALLEL_LIMIT);
  assert.equal(controlled.reads.active, PARALLEL_LIMIT - 1);
  controlled.reads.resolveAll();
  const { error } = await publication.outcome;
  assert.match(error.message, /denied child read/);
  assert.equal(controlled.reads.started, 1 + PARALLEL_LIMIT);
  assert.equal(controlled.reads.active, 0);
  assert.equal(f.events.some(row => row.type === 'install'), false);
  assert.equal(controlled.releases, 1);
});

test('bounded put failures preserve synchronous and non-Error rejection values after drain', async t => {
  for (const failure of [new Error('synchronous put failure'), null]) {
    await t.test(failure === null ? 'null rejection' : 'synchronous throw', async t => {
      const f = await setup(t);
      await f.publisher.publish(f.input);
      f.events.length = 0;
      let releases = 0;
      let calls = 0;
      const delivery = { async open(input) {
        const opened = await f.delivery.open(input);
        return { ...opened, release() { releases += 1; return opened.release(); } };
      } };
      const storage = { read: input => f.storage.read(input), put() {
        calls += 1;
        if (failure === null) return Promise.reject(null);
        throw failure;
      } };
      const publisher = createOrdinaryAnalysisServingPublisher({ delivery, storage,
        attachmentStore: f.attachmentStore });
      const publication = observed(publisher.publish(f.input));
      const outcome = await publication.outcome;
      assert.equal(Object.hasOwn(outcome, 'error'), true);
      assert.equal(outcome.error, failure);
      assert.equal(calls, failure === null ? PARALLEL_LIMIT : 1);
      assert.equal(f.events.some(row => row.type === 'install'), false);
      assert.equal(releases, 1);
    });
  }
});
