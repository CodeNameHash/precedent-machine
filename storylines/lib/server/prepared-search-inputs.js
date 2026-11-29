'use strict';

const fs = require('node:fs'), path = require('node:path');
const { isDeepStrictEqual: equal } = require('node:util');
const { gunzipSync } = require('node:zlib');
const { readChecked, sha, filePins, sourceFiles } = require('./prepared-process-summary');
const SCHEMA = 'prepared-search-input/1', INDEX_SCHEMA = 'prepared-search-inputs/1';
const DIRECTORY = 'server-data/prepared-search-inputs';
const SELECTION_KEYS = ['selection_kind', 'registration_key', 'transaction_id', 'reading_revision'];
const HASH = /^[a-f0-9]{64}$/, MAX_BYTES = 16 * 1024 * 1024, MAX_STORED_BYTES = 8 * 1024 * 1024;
const fail = code => { throw Error('PREPARED_SEARCH_' + code); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && equal(Object.keys(value).sort(), [...keys].sort());
const freeze = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) {
  Object.values(value).forEach(freeze); Object.freeze(value);
} return value; };

function validSelection(selection) {
  return exact(selection, SELECTION_KEYS) && selection.selection_kind === 'COMBINED_READING'
    && HASH.test(selection.transaction_id) && HASH.test(selection.reading_revision)
    && typeof selection.registration_key === 'string' && selection.registration_key.length > 0 && selection.registration_key.length <= 200;
}

function fileState(root, files) {
  const checked = new Map(), base = fs.realpathSync(root);
  return files.map(relative => {
    if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\\')
      || relative.split('/').some(part => !part || part === '.' || part === '..')) fail('PATH_INVALID');
    let filename = base, stat;
    for (const part of relative.split('/')) {
      filename = path.join(filename, part);
      if (!checked.has(filename)) checked.set(filename, fs.lstatSync(filename, { bigint: true }));
      stat = checked.get(filename); if (stat.isSymbolicLink()) fail('SYMLINK_REFUSED');
    }
    if (!stat.isFile()) fail('FILE_INVALID');
    return [relative, ...['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'mode'].map(key => String(stat[key]))];
  });
}

function validateInput(value, selection) {
  if (!exact(value, ['schema', 'key', 'selection', 'source_hashes', 'metadata', 'question']) || value.schema !== SCHEMA
    || !validSelection(selection) || !equal(value.selection, selection) || !/^[a-z0-9][a-z0-9-]*$/.test(value.key || '')) fail('SELECTION_MISMATCH');
  const { metadata, question } = value, index = question?.index;
  if (!metadata || !exact(question, ['index', 'registration_id', 'binding_id', 'reading_revision'])
    || !equal(metadata.requestContext, selection) || metadata.readingRevision !== selection.reading_revision
    || question.reading_revision !== selection.reading_revision || question.registration_id !== metadata.registrationId
    || question.binding_id !== metadata.bindingId || !/^registered-combined-reading:[a-f0-9]{64}$/.test(question.registration_id)
    || !/^registered-combined-reading-binding:[a-f0-9]{64}$/.test(question.binding_id)
    || index?.index_id !== metadata.indexId || !Array.isArray(index?.events) || !Array.isArray(index?.records)
    || !Array.isArray(index?.background_passages) || metadata.recordCount !== index.records.length
    || metadata.passageCount !== index.background_passages.length
    || new Set(index.events.map(event => event.event_id)).size !== index.events.length) fail('BINDING_MISMATCH');
  require('./combined-search').verifyAndFreezeSearchIndex(index);
  if (!value.source_hashes || !Object.keys(value.source_hashes).length || Object.keys(value.source_hashes).length > 4096
    || Object.entries(value.source_hashes).some(([file, hash]) => !file.startsWith('server-data/') || !HASH.test(hash))) fail('SOURCE_PINS_INVALID');
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) fail('INPUT_LIMIT');
  return value;
}

function compileInput({ entry, metadata, question, sourceHashes }) {
  return validateInput({ schema: SCHEMA, key: entry.key, selection: entry.selection,
    source_hashes: sourceHashes, metadata, question }, entry.selection);
}

function readPackageObject(root, directory, receipt, relative, read) {
  const hash = receipt.files?.[relative];
  if (!HASH.test(hash)) fail('SOURCE_IDENTITY_MISSING');
  if (receipt.schema === 'completed-reading-package/1') return read(root, directory + '/' + relative, hash, MAX_BYTES);
  if (receipt.schema !== 'completed-reading-package/2') fail('SOURCE_IDENTITY_INVALID');
  const object = receipt.objects?.[hash];
  if (!object || object.path !== `objects/${hash}.json.gz` || object.encoding !== 'gzip'
    || !HASH.test(object.sha256) || !Number.isSafeInteger(object.bytes) || object.bytes < 1 || object.bytes > MAX_BYTES
    || !Number.isSafeInteger(object.stored_bytes) || object.stored_bytes < 1 || object.stored_bytes > MAX_STORED_BYTES) fail('SOURCE_IDENTITY_INVALID');
  const compressed = read(root, directory + '/' + object.path, object.sha256, MAX_STORED_BYTES);
  if (compressed.length !== object.stored_bytes) fail('SOURCE_IDENTITY_CHANGED');
  const bytes = gunzipSync(compressed, { maxOutputLength: object.bytes });
  if (bytes.length !== object.bytes || sha(bytes) !== hash) fail('SOURCE_IDENTITY_CHANGED');
  return bytes;
}

function checkedBinding(binding, selection, registrationId) {
  if (!binding || !equal(Object.fromEntries(SELECTION_KEYS.map(key => [key, binding[key]])), selection)
    || binding.registration_id !== registrationId || !/^registered-combined-reading-binding:[a-f0-9]{64}$/.test(binding.binding_id)) fail('SOURCE_BINDING_CHANGED');
  return binding.binding_id;
}

function expectedSourceIdentity({ root = require('../root').storylinesRoot(), selection, read = readChecked }) {
  const descriptors = require('./completed-reading-packages').loadCompletedPackageDescriptors({ repositoryRoot: root });
  const descriptor = descriptors.find(row => equal(row.selection, selection));
  if (descriptor) {
    const receipt = JSON.parse(read(root, descriptor.directory + '/receipt.json', descriptor.receiptSha256));
    if (!equal(Object.fromEntries(SELECTION_KEYS.map(key => [key, receipt.registration[key]])), selection)) fail('SOURCE_SELECTION_CHANGED');
    const metadataHash = receipt.files?.['metadata.json'], indexHash = receipt.files?.['search/search-index.json'];
    if (!HASH.test(metadataHash) || !HASH.test(indexHash)) fail('SOURCE_IDENTITY_MISSING');
    const metadata = JSON.parse(readPackageObject(root, descriptor.directory, receipt, 'metadata.json', read));
    const compiled = JSON.parse(readPackageObject(root, descriptor.directory, receipt, receipt.compiled?.path, read));
    if (!equal(metadata.registration, receipt.registration) || metadata.dealName !== descriptor.label
      || !equal(compiled.registration, receipt.registration)
      || metadata.search?.registration_id !== receipt.registration.registration_id
      || metadata.search?.reading_revision !== selection.reading_revision) fail('SOURCE_IDENTITY_CHANGED');
    return { indexId: metadata.search.index_id, indexBytesSha256: indexHash,
      bindingId: checkedBinding(compiled.binding, selection, metadata.search.registration_id),
      preparationId: metadata.search.preparation_id, dealName: metadata.dealName,
      registrationId: metadata.search.registration_id, readingRevision: selection.reading_revision };
  }
  let binding, page, dealName;
  if (selection.registration_key === 'inphi-reviewed-connected-20261027') {
    const registration = require('./registered-inphi-reviewed-connected-reading').registration;
    if (!equal(Object.fromEntries(SELECTION_KEYS.map(key => [key, registration[key]])), selection)) fail('SOURCE_SELECTION_CHANGED');
    binding = JSON.parse(read(root, 'server-data/inphi-reviewed-connected-search-binding.json'));
    const directory = 'server-data/inphi-compiled-reader-20261031';
    const pin = JSON.parse(read(root, 'server-data/inphi-compiled-reader-pin.json'));
    const receipt = JSON.parse(read(root, directory + '/receipt.json', pin.receipt_sha256));
    const pageBytes = read(root, directory + '/page.json', receipt.files['page.json']?.sha256, MAX_BYTES);
    if (pageBytes.length !== receipt.files['page.json']?.bytes) fail('SOURCE_IDENTITY_CHANGED');
    page = JSON.parse(pageBytes);
    dealName = page.dealName;
  } else if (selection.registration_key === 'secureworks-prior-bid-reading-20261018') {
    const entry = require('./current-private-readings').CURRENT_PRIVATE_READINGS.find(row => row.registration.registration_key === selection.registration_key);
    if (!entry || !equal(Object.fromEntries(SELECTION_KEYS.map(key => [key, entry.registration[key]])), selection)) fail('SOURCE_SELECTION_CHANGED');
    binding = JSON.parse(read(root, 'server-data/secureworks-prior-bid-search-binding.json'));
    page = JSON.parse(read(root, 'server-data/secureworks-hosted/.extract-runs/compiled-private-readers-20261018/secureworks.json', null, MAX_BYTES));
    dealName = entry.label;
  } else fail('SOURCE_IDENTITY_UNKNOWN');
  if (binding.reading_revision !== selection.reading_revision) fail('SOURCE_SELECTION_CHANGED');
  return { indexId: binding.index_id, registrationId: binding.registration_id, readingRevision: binding.reading_revision,
    preparationId: binding.preparation_id, dealName,
    bindingId: checkedBinding(page.binding, selection, binding.registration_id) };
}

function verifySourceIdentity(value, expected) {
  if (!expected || value.metadata.indexId !== expected.indexId || value.metadata.registrationId !== expected.registrationId
    || value.metadata.bindingId !== expected.bindingId || value.question.binding_id !== expected.bindingId
    || value.metadata.preparationId !== expected.preparationId || value.metadata.dealName !== expected.dealName
    || value.metadata.readingRevision !== expected.readingRevision || expected.indexBytesSha256
      && sha(Buffer.from(JSON.stringify(value.question.index) + '\n')) !== expected.indexBytesSha256) fail('SOURCE_INDEX_CHANGED');
}

function validateIndex(index) {
  if (!exact(index, ['schema', 'code_hashes', 'entries']) || index.schema !== INDEX_SCHEMA
    || !index.code_hashes || !Object.keys(index.code_hashes).length || Object.keys(index.code_hashes).length > 2000
    || Object.entries(index.code_hashes).some(([file, hash]) => !HASH.test(hash) || !file.startsWith('lib/') && !file.startsWith('server-data/'))
    || !Array.isArray(index.entries) || index.entries.length > 100
    || new Set(index.entries.map(entry => entry.key)).size !== index.entries.length
    || new Set(index.entries.map(entry => JSON.stringify(entry.selection))).size !== index.entries.length) fail('INDEX_INVALID');
  for (const entry of index.entries) if (!exact(entry, ['key', 'selection', 'path', 'sha256', 'content_sha256', 'bytes', 'stored_bytes'])
    || !/^[a-z0-9][a-z0-9-]*$/.test(entry.key || '') || !validSelection(entry.selection)
    || entry.path !== `${DIRECTORY}/${entry.key}.json.gz` || !HASH.test(entry.sha256) || !HASH.test(entry.content_sha256)
    || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > MAX_BYTES
    || !Number.isSafeInteger(entry.stored_bytes) || entry.stored_bytes < 1 || entry.stored_bytes > MAX_STORED_BYTES) fail('INDEX_INVALID');
  return index;
}

function runtimeFromInput(value) {
  const { metadata, question, selection } = value;
  const { MAX_BYTES: responseLimit, bindLinks } = require('./registered-combined-reading-search');
  const { runLocalSearch } = require('./combined-reading-search');
  const eventIds = new Set(question.index.events.map(event => event.event_id));
  const check = input => { if (!equal(input, selection)) fail('SELECTION_MISMATCH'); };
  return Object.freeze({
    async metadata(input) { check(input); return structuredClone(metadata); },
    async questionInput(input) { check(input); return structuredClone(question); },
    async search(selected, input) {
      check(selected);
      if (input?.mode === 'similar') {
        return require('./registered-combined-reading-page').searchRuntimeForSelection(selected).search(selected, input);
      }
      const result = await runLocalSearch(input, { prepared: { index: question.index }, preview: null });
      const bound = { ...bindLinks(result, selected, eventIds), registration_id: question.registration_id, binding_id: question.binding_id };
      if (Buffer.byteLength(JSON.stringify(bound)) > responseLimit) throw Error('REGISTERED_COMBINED_READING_SEARCH_RESPONSE_TOO_LARGE');
      return bound;
    }
  });
}

function createPreparedSearchLoader({ root = require('../root').storylinesRoot(), read = readChecked, sourceIdentity = expectedSourceIdentity,
  requiredSources = sourceFiles } = {}) {
  let checkedIndex = null, cacheBytes = 0;
  const cache = new Map();
  return function load(selection) {
    try {
      if (!validSelection(selection)) return null;
      const codeFiles = requiredCodeFiles(root);
      const bytes = read(root, DIRECTORY + '/index.json', null, 1024 * 1024), identity = sha(bytes);
      if (checkedIndex?.identity !== identity || !equal(checkedIndex.files, codeFiles)
        || !equal(checkedIndex.state, fileState(root, codeFiles))) {
        const value = validateIndex(JSON.parse(bytes));
        if (!equal(Object.keys(value.code_hashes).sort(), codeFiles)) fail('CODE_INVENTORY_CHANGED');
        const state = fileState(root, codeFiles);
        for (const [file, hash] of Object.entries(value.code_hashes)) read(root, file, hash);
        if (!equal(state, fileState(root, Object.keys(value.code_hashes)))) fail('CODE_CHANGED');
        checkedIndex = { identity, value, state, files: codeFiles }; cache.clear(); cacheBytes = 0;
      }
      const entry = checkedIndex.value.entries.find(row => equal(row.selection, selection));
      if (!entry) return null;
      const cached = cache.get(entry.sha256);
      if (cached && equal(cached.state, fileState(root, cached.files))) return cached.runtime;
      const stored = read(root, entry.path, entry.sha256, MAX_STORED_BYTES);
      if (stored.length !== entry.stored_bytes) fail('STORED_SIZE_CHANGED');
      const inputBytes = gunzipSync(stored, { maxOutputLength: entry.bytes });
      if (inputBytes.length !== entry.bytes || sha(inputBytes) !== entry.content_sha256) fail('CONTENT_CHANGED');
      const value = validateInput(JSON.parse(inputBytes), selection);
      if (value.key !== entry.key) fail('KEY_CHANGED');
      if (!equal(Object.keys(value.source_hashes).sort(), [...requiredSources(entry, root)].sort())) fail('SOURCE_INVENTORY_CHANGED');
      const files = [entry.path, ...Object.keys(value.source_hashes)], state = fileState(root, files);
      read(root, entry.path, entry.sha256, MAX_STORED_BYTES);
      for (const [file, hash] of Object.entries(value.source_hashes)) read(root, file, hash);
      verifySourceIdentity(value, sourceIdentity({ root, selection, read }));
      if (!equal(state, fileState(root, files))) fail('SOURCE_CHANGED');
      const runtime = runtimeFromInput(freeze(value));
      if (cached) cacheBytes -= cached.bytes;
      cache.set(entry.sha256, { runtime, files, state, bytes: inputBytes.length }); cacheBytes += inputBytes.length;
      while (cacheBytes > 64 * 1024 * 1024 || cache.size > 100) {
        const key = cache.keys().next().value; cacheBytes -= cache.get(key).bytes; cache.delete(key);
      }
      return runtime;
    } catch { return null; }
  };
}

function createPreparedSearchProvider({ load = createPreparedSearchLoader(), fallback } = {}) {
  const original = fallback || (selection => require('./registered-combined-reading-page').searchRuntimeForSelection(selection));
  return selection => load(selection) || original(selection);
}
let defaultProvider;
function preparedSearchRuntimeForSelection(selection) {
  return (defaultProvider || (defaultProvider = createPreparedSearchProvider()))(selection);
}

function requiredCodeFiles(root = require('../root').storylinesRoot()) {
  const files = [];
  function walk(relative) {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const file = relative + '/' + entry.name;
      if (entry.isSymbolicLink()) fail('CODE_SYMLINK_REFUSED');
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) files.push(file);
      else fail('CODE_FILE_INVALID');
      if (files.length > 2000) fail('CODE_INVENTORY_LIMIT');
    }
  }
  for (const relative of ['lib', 'server-data']) if (fs.lstatSync(path.join(root, relative)).isSymbolicLink()) fail('CODE_SYMLINK_REFUSED');
  walk('lib');
  for (const file of fs.readdirSync(path.join(root, 'server-data'))) if (file.endsWith('.json')) files.push('server-data/' + file);
  return files.sort();
}

module.exports = { SCHEMA, INDEX_SCHEMA, DIRECTORY, MAX_BYTES, MAX_STORED_BYTES, sha, readChecked, sourceFiles, filePins,
  fileState, requiredCodeFiles, validateInput, compileInput, validateIndex, runtimeFromInput, expectedSourceIdentity, verifySourceIdentity,
  createPreparedSearchLoader, createPreparedSearchProvider, preparedSearchRuntimeForSelection };
