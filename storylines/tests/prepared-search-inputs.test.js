'use strict';
const { skipWithoutPrivatePackage } = require('./helpers/local-artefacts');
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { gzipSync, gunzipSync } = require('node:zlib');
const prepared = require('../lib/server/prepared-search-inputs');
const { contentId } = require('../lib/storylines/phase0-analysis');
const selection = { selection_kind: 'COMBINED_READING', registration_key: 'test-search',
  transaction_id: '1'.repeat(64), reading_revision: '2'.repeat(64) };
const registration = 'registered-combined-reading:' + '3'.repeat(64);
const binding = 'registered-combined-reading-binding:' + '4'.repeat(64);
const inputPath = prepared.DIRECTORY + '/test.json.gz', indexPath = prepared.DIRECTORY + '/index.json';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prepared-search-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, value) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)); };
  write('lib/search.js', 'Exact search code'); write('server-data/package.gz', 'Exact saved package bytes');
  const body = { schema: 'storylines-combined-search-index/1.0.0', records: [], events: [], background_passages: [], excluded_record_refs: [] };
  const searchIndex = { ...body, index_id: contentId('combined-search-index', body) };
  const metadata = { requestContext: selection, readingRevision: selection.reading_revision,
    registrationId: registration, bindingId: binding, indexId: searchIndex.index_id, recordCount: 0, passageCount: 0 };
  const question = { index: searchIndex, registration_id: registration, binding_id: binding, reading_revision: selection.reading_revision };
  const value = prepared.compileInput({ entry: { key: 'test', selection }, metadata, question,
    sourceHashes: prepared.filePins(['server-data/package.gz'], root) });
  const index = { schema: prepared.INDEX_SCHEMA, code_hashes: prepared.filePins(['lib/search.js'], root), entries: [] };
  const identity = { indexId: metadata.indexId, bindingId: binding, registrationId: registration, readingRevision: selection.reading_revision };
  const seal = () => {
    const bytes = Buffer.from(JSON.stringify(value)), compressed = gzipSync(bytes, { level: 9, mtime: 0 });
    write(inputPath, compressed); index.entries = [{ key: 'test', selection, path: inputPath,
      sha256: prepared.sha(compressed), content_sha256: prepared.sha(bytes), bytes: bytes.length, stored_bytes: compressed.length }];
    write(indexPath, index);
  };
  seal(); return { root, write, value, index, seal, options: { root, sourceIdentity: () => identity,
    requiredSources: () => ['server-data/package.gz'] } };
}

test('prepared search keeps exact metadata and source index without opening full reading packages on warm access', async t => {
  const f = fixture(t), reads = [];
  const load = prepared.createPreparedSearchLoader({ ...f.options, read(...args) { reads.push(args[1]); return prepared.readChecked(...args); } });
  const runtime = load(selection); assert(runtime);
  assert.deepEqual(await runtime.metadata(selection), f.value.metadata);
  assert.deepEqual(await runtime.questionInput(selection), f.value.question);
  const before = reads.filter(file => file === 'server-data/package.gz').length;
  assert.strictEqual(load(selection), runtime);
  assert.equal(reads.filter(file => file === 'server-data/package.gz').length, before);
  const copy = await runtime.questionInput(selection); copy.index.records.push({ invalid: true });
  assert.deepEqual(await runtime.questionInput(selection), f.value.question);
  const result = await runtime.search(selection, { mode: 'search', index: f.value.metadata.indexId, q: 'closing certainty' });
  assert.deepEqual(result.results, []); assert.equal(result.registration_id, registration); assert.equal(result.binding_id, binding);
});

for (const file of ['lib/search.js', 'server-data/package.gz', inputPath])
test('prepared search refuses changed ' + file + ' before reuse and on a fresh load', t => {
  const f = fixture(t), load = prepared.createPreparedSearchLoader(f.options); assert(load(selection));
  f.write(file, Buffer.concat([fs.readFileSync(path.join(f.root, file)), Buffer.from(' ')]));
  assert.equal(load(selection), null); assert.equal(prepared.createPreparedSearchLoader(f.options)(selection), null);
});

test('unknown or changed selection cannot use another prepared search', async t => {
  const f = fixture(t), load = prepared.createPreparedSearchLoader(f.options), runtime = load(selection);
  for (const changed of [{ reading_revision: '9'.repeat(64) }, { transaction_id: '8'.repeat(64) }, { registration_key: 'other' }]) {
    assert.equal(load({ ...selection, ...changed }), null);
    await assert.rejects(runtime.metadata({ ...selection, ...changed }), /SELECTION_MISMATCH/);
    await assert.rejects(runtime.search({ ...selection, ...changed }, {}), /SELECTION_MISMATCH/);
  }
  await assert.rejects(runtime.search(selection, { mode: 'search', index: 'old', q: 'text' }), /INDEX_CHANGED/);
});

test('resealing cannot change search revision, content identity, record counts or source identity', t => {
  const f = fixture(t), original = structuredClone(f.value);
  for (const change of [value => value.question.reading_revision = 'f'.repeat(64),
    value => value.question.registration_id = 'registered-combined-reading:' + 'f'.repeat(64),
    value => value.question.index.background_passages.push({ text: 'Unsupported language' }),
    value => value.metadata.recordCount = 1, value => value.source_hashes['server-data/package.gz'] = '0'.repeat(64)]) {
    Object.assign(f.value, structuredClone(original)); change(f.value); f.seal();
    assert.equal(prepared.createPreparedSearchLoader(f.options)(selection), null);
  }
});

test('missing, unsafe or malformed prepared files use the original provider, not empty results', t => {
  const f = fixture(t), load = prepared.createPreparedSearchLoader(f.options); let fallbackCount = 0;
  const original = { original: true };
  const provider = prepared.createPreparedSearchProvider({ load, fallback(actual) { assert.deepEqual(actual, selection); fallbackCount++; return original; } });
  assert.notStrictEqual(provider(selection), original); assert.equal(fallbackCount, 0);
  fs.renameSync(path.join(f.root, 'server-data/package.gz'), path.join(f.root, 'server-data/original.gz'));
  fs.symlinkSync('original.gz', path.join(f.root, 'server-data/package.gz'));
  assert.strictEqual(provider(selection), original);
  fs.unlinkSync(path.join(f.root, indexPath)); assert.strictEqual(provider(selection), original);
  f.write(indexPath, '{'); assert.strictEqual(provider(selection), original);
  assert.equal(fallbackCount, 3);
});

test('a new self-consistent index cannot replace the independently pinned source index', t => {
  const f = fixture(t);
  const { index_id, ...body } = structuredClone(f.value.question.index);
  body.unsupported = 'Different saved facts';
  f.value.question.index = { ...body, index_id: contentId('combined-search-index', body) };
  f.value.metadata.indexId = f.value.question.index.index_id; f.seal();
  assert.equal(prepared.createPreparedSearchLoader(f.options)(selection), null);
});

test('a resealed cache cannot change both binding IDs, preparation identity or deal label', t => {
  const f = fixture(t), original = structuredClone(f.value);
  for (const change of [value => { value.metadata.bindingId = value.question.binding_id = 'registered-combined-reading-binding:' + 'f'.repeat(64); },
    value => value.metadata.preparationId = 'changed', value => value.metadata.dealName = 'Other deal']) {
    Object.assign(f.value, structuredClone(original)); change(f.value); f.seal();
    assert.equal(prepared.createPreparedSearchLoader(f.options)(selection), null);
  }
});

test('independent required inventories refuse omitted, substituted and added code or source files', t => {
  for (const kind of ['source', 'code']) {
    const f = fixture(t), load = prepared.createPreparedSearchLoader(f.options); assert(load(selection));
    const original = kind === 'source' ? 'server-data/package.gz' : 'lib/search.js';
    const unrelated = kind === 'source' ? 'server-data/unrelated.gz' : 'lib/unrelated.js';
    f.write(unrelated, 'Not the original dependency'); f.write(original, 'Changed original dependency');
    if (kind === 'source') f.value.source_hashes = prepared.filePins([unrelated], f.root);
    else f.index.code_hashes = prepared.filePins([unrelated], f.root);
    f.seal(); assert.equal(load(selection), null);
    assert.equal(prepared.createPreparedSearchLoader(f.options)(selection), null);
  }
  const f = fixture(t), load = prepared.createPreparedSearchLoader(f.options); assert(load(selection));
  f.write('lib/added.js', 'New unpinned code'); assert.equal(load(selection), null);
});

test('compressed and inflated byte limits and hashes are checked independently', t => {
  const f = fixture(t);
  for (const change of [row => row.content_sha256 = '0'.repeat(64), row => row.bytes--,
    row => row.bytes++, row => row.stored_bytes++, row => row.bytes = prepared.MAX_BYTES + 1,
    row => row.stored_bytes = prepared.MAX_STORED_BYTES + 1]) {
    f.seal(); change(f.index.entries[0]); f.write(indexPath, f.index);
    assert.equal(prepared.createPreparedSearchLoader(f.options)(selection), null);
  }
  f.seal(); const first = fs.readFileSync(path.join(f.root, inputPath)); f.seal();
  assert.deepEqual(fs.readFileSync(path.join(f.root, inputPath)), first);
});

test('all installed deals give identical literal, event, sequence and named-pattern results through prepared search', async (t) => {
  if (skipWithoutPrivatePackage(t)) return;
  const { compileAll } = require('../scripts/compile-prepared-search-inputs.cjs');
  const { index, files } = await compileAll();
  const { searchCompletedDeals, parseFilters } = require('../lib/server/completed-deal-search');
  const { loadCompletedDealCatalogue } = require('../lib/server/completed-deal-catalogue');
  const { searchRuntimeForSelection } = require('../lib/server/registered-combined-reading-page');
  const catalogue = await loadCompletedDealCatalogue();
  const bySelection = new Map(index.entries.map(entry => {
    const value = JSON.parse(gunzipSync(files.get(entry.path)));
    return [JSON.stringify(entry.selection), prepared.runtimeFromInput(prepared.validateInput(value, entry.selection))];
  }));
  const provider = selected => { const result = bySelection.get(JSON.stringify(selected)); assert(result); return result; };
  for (const query of [{ q: 'closing certainty' }, { concept: 'bid.proposal' },
    { event1: 'negotiation.event', event2: 'bid.proposal' }, { pattern: 'exclusivity-resisted-then-granted' }]) {
    const filters = parseFilters(query);
    const original = await searchCompletedDeals({ catalogue, filters, runtimeProvider: searchRuntimeForSelection });
    const cached = await searchCompletedDeals({ catalogue, filters, runtimeProvider: provider });
    assert.equal(original.unavailableCount, 0);
    assert.deepEqual(cached, original, JSON.stringify(query));
  }
  assert.equal(index.entries.length, catalogue.deals.length);
});
