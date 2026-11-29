'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');
const { gunzipSync } = require('node:zlib');
const { contentId } = require('../storylines/phase0-analysis');
const KEYS = ['selection_kind', 'registration_key', 'transaction_id', 'reading_revision'];
const HASH = /^[a-f0-9]{64}$/;
const REVIEW_FIELDS = ['proposalHistoryReview', 'proposalRecipientReview', 'boardTopicReview', 'boardTimingReview',
  'supplementaryBoardTopicsReview', 'considerationBadgeReview', 'topicHistoryReview', 'contingentScheduleReview',
  'adviceListReview', 'proposalTermCollapseReview', 'meetingDisplayJoinReview'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error('COMPLETED_READING_' + code); };
const selectionOf = value => Object.fromEntries(KEYS.map(key => [key, value[key]]));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

function validatePackageDescriptors(entries) {
  if (!Array.isArray(entries) || entries.length > 100) fail('CATALOGUE_INVALID');
  const keys = new Set(), registrations = new Set();
  for (const row of entries) {
    if (!row || !equal(Object.keys(row).sort(), ['directory', 'key', 'label', 'receiptSha256', 'selection'])
      || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(row.key || '') || keys.has(row.key)
      || typeof row.label !== 'string' || !row.label.trim() || row.label.length > 200
      || !HASH.test(row.receiptSha256 || '') || !row.selection
      || !equal(Object.keys(row.selection).sort(), [...KEYS].sort())
      || row.selection.selection_kind !== 'COMBINED_READING'
      || typeof row.selection.registration_key !== 'string' || !row.selection.registration_key
      || row.selection.registration_key.length > 200 || registrations.has(row.selection.registration_key)
      || !HASH.test(row.selection.transaction_id || '') || !HASH.test(row.selection.reading_revision || '')
      || !['', '-p2', `-s${row.receiptSha256.slice(0, 16)}-p2`].some(suffix => row.directory === `server-data/completed-readings/${row.key}/${row.selection.reading_revision}${suffix}`)) fail('CATALOGUE_INVALID');
    keys.add(row.key); registrations.add(row.selection.registration_key);
  }
  return entries;
}

function readFile(root, relative, expected = null, maxBytes = 128 * 1024 * 1024) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\\')
    || relative.split('/').some(part => !part || part === '.' || part === '..')) fail('PATH_INVALID');
  let filename = fs.realpathSync(root);
  for (const part of relative.split('/')) {
    filename = path.join(filename, part);
    if (fs.lstatSync(filename).isSymbolicLink()) fail('SYMLINK_REFUSED');
  }
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size <= 0 || before.size > maxBytes) fail('FILE_INVALID');
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (bytes.length !== before.size || after.size !== before.size || after.ino !== before.ino
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) fail('FILE_CHANGED');
    if (expected !== null && (!HASH.test(expected) || sha(bytes) !== expected)) fail('HASH_CHANGED');
    return bytes;
  } finally { fs.closeSync(fd); }
}

function loadCompletedPackageDescriptors({ repositoryRoot = require('../root').storylinesRoot() } = {}) {
  let bytes;
  try { bytes = readFile(repositoryRoot, 'server-data/completed-reading-packages.json', null, 1024 * 1024); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const value = JSON.parse(bytes);
  if (value.schema !== 'completed-reading-packages/1') fail('CATALOGUE_INVALID');
  return validatePackageDescriptors(value.packages);
}

async function verifyCompletedReadingPackage({ descriptor, repositoryRoot = require('../root').storylinesRoot() }) {
  validatePackageDescriptors([descriptor]);
  const receipt = JSON.parse(readFile(repositoryRoot, descriptor.directory + '/receipt.json', descriptor.receiptSha256));
  const { receipt_id, ...body } = receipt;
  if (!['completed-reading-package/1', 'completed-reading-package/2'].includes(receipt.schema) || receipt_id !== contentId('completed-reading-package', body)
    || receipt.key !== descriptor.key || receipt.label !== descriptor.label
    || !equal(selectionOf(receipt.registration), descriptor.selection)
    || receipt.human_review !== 'NOT_REVIEWED' || receipt.fact_acceptance !== false
    || !receipt.files || Object.keys(receipt.files).length > 2000) fail('RECEIPT_INVALID');
  const root = path.join(fs.realpathSync(repositoryRoot), descriptor.directory);
  const files = new Map();
  if (receipt.schema === 'completed-reading-package/2') {
    if (!receipt.objects || !equal(Object.keys(receipt.objects).sort(), [...new Set(Object.values(receipt.files))].sort())) fail('OBJECT_SET_INVALID');
    const objects = new Map();
    for (const [hash, object] of Object.entries(receipt.objects)) {
      if (!HASH.test(hash) || !object || !equal(Object.keys(object).sort(), ['bytes', 'encoding', 'path', 'sha256', 'stored_bytes'])
        || object.path !== `objects/${hash}.json.gz` || object.encoding !== 'gzip'
        || !Number.isSafeInteger(object.bytes) || object.bytes <= 0 || object.bytes > 128 * 1024 * 1024
        || !Number.isSafeInteger(object.stored_bytes) || object.stored_bytes <= 0) fail('OBJECT_INVALID');
      const compressed = readFile(root, object.path, object.sha256);
      if (compressed.length !== object.stored_bytes) fail('OBJECT_CHANGED');
      const bytes = gunzipSync(compressed, { maxOutputLength: object.bytes });
      if (bytes.length !== object.bytes || sha(bytes) !== hash) fail('OBJECT_CHANGED');
      objects.set(hash, bytes);
    }
    for (const [relative, hash] of Object.entries(receipt.files)) {
      if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\\')
        || relative.split('/').some(part => !part || part === '.' || part === '..')) fail('PATH_INVALID');
      files.set(relative, objects.get(hash));
    }
  } else for (const [relative, hash] of Object.entries(receipt.files)) files.set(relative, readFile(root, relative, hash));
  const json = relative => { if (!files.has(relative)) fail('FILE_MISSING'); return JSON.parse(files.get(relative)); };
  const metadata = json('metadata.json');
  if (!equal(json('registration.json'), receipt.registration) || !equal(metadata.registration, receipt.registration)
    || metadata.dealName !== descriptor.label || metadata.searchAvailable !== true
    || !equal(metadata.compiled, receipt.compiled)
    || receipt.files[receipt.compiled.path] !== receipt.compiled.sha256) fail('METADATA_INVALID');
  if (metadata.artifact) {
    const original = json('reviewed/artifact-location.json');
    const reviews = Object.fromEntries(REVIEW_FIELDS.filter(key => Object.hasOwn(original, key)).map(key => [key, original[key]]));
    if (!equal(metadata.artifact, reviews) || original.compiled?.sha256 !== receipt.compiled.sha256) fail('ARTIFACT_INVALID');
  }
  const resolver = require('./compiled-registered-reading').loadCompiledRegisteredReadingResolverFromFiles({
    registration: receipt.registration, compiled: receipt.compiled, readFile: relative => files.get(relative) });
  const resolved = await resolver.resolvePreview(descriptor.selection);
  const review = json('source-review.json'), reading = json('reviewed/reading.json');
  const sourceUnits = json('reviewed/source-units.json'), basis = json('reviewed/basis.json');
  if(basis.undated_price_correction)require('./cougar-undated-price-correction').verifyAppliedCorrection(basis,json('search/grouping-coverage.json'));
  const eventIds = reading.draft?.events?.map(event => event.id);
  if (review.schema !== 'post-ready-reading-source-review/1' || review.reviewer_kind !== 'AGENT_SOURCE_REVIEW'
    || review.human_review !== 'NOT_REVIEWED' || review.fact_acceptance !== false
    || review.reading_sha256 !== sha(files.get('reviewed/reading.json'))
    || review.basis_sha256 !== sha(files.get('reviewed/basis.json'))
    || review.source_units_sha256 !== sha(files.get('reviewed/source-units.json'))
    || !Array.isArray(eventIds) || !Array.isArray(review.event_ids) || !equal([...review.event_ids].sort(), [...eventIds].sort())
    || new Set(review.event_ids).size !== eventIds.length || !equal(review.findings, [])
    || typeof review.rationale !== 'string' || !review.rationale.trim()
    || reading.revision !== descriptor.selection.reading_revision
    || !equal(reading.draft, resolved.preview.draft)
    || !equal(sourceUnits.map(({ index, text }) => ({ index, text })), resolved.preview.sourceUnits)
    || basis.fact_account?.account_id !== receipt.registration.fact_account_id) fail('REVIEW_INVALID');
  const prepared = { preparation: json('search/preparation.json'), index: json('search/search-index.json'),
    semantic_review: json('search/semantic-review.json') };
  require('./registered-combined-reading-search').validatePrepared(prepared, resolved.binding, metadata.search);
  if (files.has('search/grouping-coverage.json')) {
    require('./grouping-search-eligibility').verifyGroupingSearchIndex({ basis, index: prepared.index,
      grouping_coverage: json('search/grouping-coverage.json') });
  } else if (prepared.index.grouping_search_eligibility) fail('GROUPING_SEARCH_PROOF_MISSING');
  if (files.has('search/legacy-exclusions-review.json')) {
    if (files.has('search/grouping-coverage.json')) fail('LEGACY_SEARCH_SCOPE_INVALID');
    require('./legacy-search-exclusions').verifyLegacySearchExclusions({prepared,
      parent:json('search/legacy-parent-prepared.json'),basisBytes:files.get('reviewed/basis.json'),
      registration:receipt.registration,review:json('search/legacy-exclusions-review.json')});
  } else if (prepared.index.legacy_search_exclusions) fail('LEGACY_SEARCH_PROOF_MISSING');
  return { root, receipt: freeze(receipt), metadata: freeze(metadata), resolver, prepared: freeze(prepared) };
}

async function createCompletedReadingRuntimes(options) {
  const verified = await verifyCompletedReadingPackage(options);
  const registration = verified.receipt.registration;
  const reading = require('./registered-combined-reading-runtime').createRegisteredCombinedReadingRuntime({
    directory: verified.root, registrations: [registration], resolver: verified.resolver,
    artifacts: { [registration.registration_id]: { ...verified.metadata.artifact,
      dealName: verified.metadata.dealName, searchAvailable: true, compiled: verified.metadata.compiled } } });
  const search = require('./registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({
    readingRuntime: reading, searchBindings: [verified.metadata.search], loadSearch: preparationId => {
      if (preparationId !== verified.prepared.preparation.preparation_id) fail('SEARCH_CHANGED');
      return verified.prepared;
    } });
  return { reading, search };
}

const runtimes = new Map();
const catalogueMetadata = new Map();
const packageCacheKey = (repositoryRoot, descriptor) => JSON.stringify([repositoryRoot,
  descriptor.key, descriptor.label, descriptor.directory, descriptor.receiptSha256,
  KEYS.map(key => descriptor.selection[key])]);

function loadCompletedPackageCatalogueMetadata({ repositoryRoot = require('../root').storylinesRoot() } = {}) {
  repositoryRoot = fs.realpathSync(repositoryRoot);
  return loadCompletedPackageDescriptors({ repositoryRoot }).map(descriptor => {
    const key = packageCacheKey(repositoryRoot, descriptor);
    const cached = catalogueMetadata.get(key);
    if (cached) return cached;
    const root = path.join(fs.realpathSync(repositoryRoot), descriptor.directory);
    const receipt = JSON.parse(readFile(repositoryRoot,
      descriptor.directory + '/receipt.json', descriptor.receiptSha256));
    const { receipt_id, ...body } = receipt;
    if (!['completed-reading-package/1', 'completed-reading-package/2'].includes(receipt.schema)
      || receipt_id !== contentId('completed-reading-package', body)
      || receipt.key !== descriptor.key || receipt.label !== descriptor.label
      || !equal(selectionOf(receipt.registration), descriptor.selection)
      || receipt.human_review !== 'NOT_REVIEWED' || receipt.fact_acceptance !== false
      || !receipt.files || !HASH.test(receipt.files['metadata.json'] || '')) fail('RECEIPT_INVALID');
    const packagedBytes = relative => {
      const hash = receipt.files[relative];
      if (!HASH.test(hash || '')) fail('FILE_MISSING');
      if (receipt.schema !== 'completed-reading-package/2') return readFile(root, relative, hash);
      const object = receipt.objects?.[hash];
      if (!object || object.path !== `objects/${hash}.json.gz`
        || object.encoding !== 'gzip' || !HASH.test(object.sha256 || '')
        || !Number.isSafeInteger(object.bytes) || object.bytes <= 0
        || !Number.isSafeInteger(object.stored_bytes) || object.stored_bytes <= 0) fail('OBJECT_INVALID');
      const compressed = readFile(root, object.path, object.sha256);
      if (compressed.length !== object.stored_bytes) fail('OBJECT_CHANGED');
      const bytes = gunzipSync(compressed, { maxOutputLength: object.bytes });
      if (bytes.length !== object.bytes || sha(bytes) !== hash) fail('OBJECT_CHANGED');
      return bytes;
    };
    const metadata = JSON.parse(packagedBytes('metadata.json'));
    const index = JSON.parse(packagedBytes('search/search-index.json'));
    if (!equal(metadata.registration, receipt.registration) || metadata.dealName !== descriptor.label
      || metadata.searchAvailable !== true || !Array.isArray(index.records)
      || !Array.isArray(index.background_passages)) fail('METADATA_INVALID');
    const value = freeze({ descriptor, metadata: { dealName: metadata.dealName,
      readingRevision: descriptor.selection.reading_revision, requestContext: descriptor.selection,
      recordCount: index.records.length, passageCount: index.background_passages.length } });
    if (catalogueMetadata.size >= 100) catalogueMetadata.delete(catalogueMetadata.keys().next().value);
    catalogueMetadata.set(key, value);
    return value;
  });
}

function completedReadingRuntimesForSelection(selection) {
  const repositoryRoot = fs.realpathSync(require('../root').storylinesRoot());
  const descriptor = loadCompletedPackageDescriptors({ repositoryRoot }).find(row => row.selection.registration_key === selection?.registration_key);
  if (!descriptor) return null;
  if (!equal(descriptor.selection, selection)) fail('SELECTION_MISMATCH');
  const key = packageCacheKey(repositoryRoot, descriptor);
  if (!runtimes.has(key)) {
    if (runtimes.size >= 100) runtimes.delete(runtimes.keys().next().value);
    let pending;
    const load = () => pending || (pending = createCompletedReadingRuntimes({ descriptor, repositoryRoot })
      .catch(error => { pending = null; throw error; }));
    runtimes.set(key, {
      reading: Object.fromEntries(['readPage', 'demand', 'resolveCommentTarget'].map(method => [method,
        async (...args) => (await load()).reading[method](...args)])),
      search: Object.fromEntries(['metadata', 'search', 'questionInput'].map(method => [method,
        async (...args) => (await load()).search[method](...args)]))
    });
  }
  return runtimes.get(key);
}

module.exports = { validatePackageDescriptors, loadCompletedPackageDescriptors, verifyCompletedReadingPackage,
  loadCompletedPackageCatalogueMetadata, createCompletedReadingRuntimes, completedReadingRuntimesForSelection };
