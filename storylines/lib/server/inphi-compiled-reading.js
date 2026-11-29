'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { registration } = require('./registered-inphi-reviewed-connected-reading');
const searchBinding = require('../../server-data/inphi-reviewed-connected-search-binding.json');
const DIRECTORY = 'server-data/inphi-compiled-reader-20261031';
const ORIGINAL = 'server-data/inphi-reviewed-connected-private-20261028-v1';
const KEYS = ['selection_kind', 'registration_key', 'transaction_id', 'reading_revision'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error('INPHI_COMPILED_READING_' + code); };
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

function checkedBytes(directory, relative, expected) {
  if (typeof relative !== 'string' || relative.includes('\\')
    || relative.split('/').some(part => !part || part === '.' || part === '..')) fail('PATH_INVALID');
  let filename = directory;
  for (const part of relative.split('/')) {
    filename = path.join(filename, part);
    if (fs.lstatSync(filename).isSymbolicLink()) fail('SYMLINK_REFUSED');
  }
  const descriptor = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(descriptor);
    if (!before.isFile() || before.size <= 0 || before.size > 64 * 1024 * 1024) fail('FILE_INVALID');
    const bytes = fs.readFileSync(descriptor), after = fs.fstatSync(descriptor);
    if (before.size !== bytes.length || before.size !== after.size || before.mtimeMs !== after.mtimeMs
      || before.ctimeMs !== after.ctimeMs || before.ino !== after.ino) fail('FILE_CHANGED');
    if (sha(bytes) !== expected) fail('HASH_CHANGED');
    return bytes;
  } finally { fs.closeSync(descriptor); }
}

function loadInphiCompiledReading({ directory = require('../root').storylinesRoot(),
  receiptSha256 = require('../../server-data/inphi-compiled-reader-pin.json').receipt_sha256 } = {}) {
  if (!/^[a-f0-9]{64}$/.test(receiptSha256)) fail('TRUST_REQUIRED');
  const root = fs.realpathSync(directory);
  const receipt = JSON.parse(checkedBytes(root, DIRECTORY + '/receipt.json', receiptSha256));
  const { receipt_id, ...receiptBody } = receipt;
  if (receipt.schema !== 'inphi-compiled-reader/1'
    || receipt_id !== contentId('inphi-compiled-reader', receiptBody)
    || receipt.registration_id !== registration.registration_id
    || receipt.reading_revision !== registration.reading_revision
    || !equal(Object.keys(receipt.files).sort(), ['page.json', 'reading.json'])
    || !receipt.inputs['install-receipt.json'] || !receipt.inputs['source/local-source-bundle.json']) fail('RECEIPT_INVALID');
  for (const [name, hash] of Object.entries(receipt.inputs)) checkedBytes(root, ORIGINAL + '/' + name, hash);
  function load(name) {
    const entry = receipt.files[name];
    const bytes = checkedBytes(root, DIRECTORY + '/' + name, entry.sha256);
    if (entry.bytes !== bytes.length) fail('FILE_CHANGED');
    return JSON.parse(bytes);
  }
  const value = load('reading.json');
  const { binding_id, ...bindingBody } = value.binding;
  if (!equal(value.registration, registration)
    || binding_id !== contentId('registered-combined-reading-binding', bindingBody)
    || value.binding.registration_id !== registration.registration_id
    || value.preview.revision !== registration.reading_revision
    || value.preview.previewId !== registration.preview_id
    || !equal(value.binding.event_ids, value.preview.draft.events.map(event => event.id))
    || !equal(value.binding.event_ids, value.event_details.map(detail => detail.event.event_id))
    || value.sources.length !== value.source_paragraphs.length
    || value.sources.length !== value.preview.sourceUnits.length) fail('BINDING_INVALID');
  for (const detail of value.event_details) {
    if (detail.binding.reading_revision !== registration.reading_revision
      || detail.binding.fact_account_id !== registration.fact_account_id) fail('DETAIL_BINDING_INVALID');
  }
  value.sources.forEach((source, index) => {
    const paragraph = value.source_paragraphs[index];
    if (source.index !== index || source.text !== value.preview.sourceUnits[index].text
      || paragraph.index !== index || paragraph.source_unit_id !== source.source_unit_id
      || paragraph.reading_revision !== registration.reading_revision) fail('SOURCE_BINDING_INVALID');
  });
  freeze(value);
  const byEvent = new Map(value.event_details.map(detail => [detail.event.event_id, detail]));
  const groupIds = new Set((value.preview.viewSelections?.timeline_groups || []).map(group => group.group_id));
  function check(input, extra = []) {
    if (!input || !equal(Object.keys(input).sort(), [...KEYS, ...extra].sort())
      || KEYS.some(key => input[key] !== registration[key])) fail('SELECTION_MISMATCH');
  }
  function event(input, groups = false) {
    check(input, ['event_id']);
    if (!byEvent.has(input.event_id) && !(groups && groupIds.has(input.event_id))) fail('EVENT_NOT_BOUND');
    return { binding: value.binding,
      event_binding: { reading_revision: registration.reading_revision, event_id: input.event_id } };
  }
  function source(input) {
    check(input, ['source_index']);
    if (!Number.isSafeInteger(input.source_index) || input.source_index < 0
      || !value.sources[input.source_index]) fail('SOURCE_NOT_BOUND');
    return { binding: value.binding, source: value.sources[input.source_index] };
  }
  const resolver = Object.freeze({
    async resolve(input) { check(input); return value.binding; },
    async resolvePreview(input) { check(input); return { binding: value.binding, preview: value.preview }; },
    async resolveEvent(input) { return event(input); },
    async resolveCommentTarget(input) { return event(input, true); },
    async resolveEventDetail(input) {
      event(input); return { binding: value.binding, event_detail: byEvent.get(input.event_id) };
    },
    async resolveSource(input) { return source(input); },
    async resolveSourceParagraph(input) {
      source(input); return { binding: value.binding, paragraph: value.source_paragraphs[input.source_index] };
    },
  });
  let page;
  async function readPage(selection) {
    check(selection);
    if (!page) {
      const prepared = load('page.json');
      const presentedIds = require('./inphi-reader-presentation').chronologicalInphiDraft(value.preview.draft)
        .events.map(event => event.id);
      if (!equal(prepared.binding, value.binding)
        || prepared.preview.revision !== registration.reading_revision
        || !equal(prepared.preview.draft.events.map(event => event.id), presentedIds)) fail('PAGE_BINDING_INVALID');
      page = freeze(prepared);
    }
    return page;
  }
  let search;
  function loadSearch(preparationId) {
    if (preparationId !== searchBinding.preparation_id) fail('SEARCH_BINDING_INVALID');
    if (!search) {
      const version = preparationId.split(':')[1];
      search = freeze(Object.fromEntries([['preparation', 'preparation.json'],
        ['semantic_review', 'semantic-review.json'], ['index', 'search-index.json']].map(([key, name]) => {
        const relative = version + '/' + name;
        return [key, JSON.parse(checkedBytes(root, ORIGINAL + '/' + relative, receipt.inputs[relative]))];
      })));
    }
    return search;
  }
  return Object.freeze({ resolver, readPage, loadSearch });
}

module.exports = { loadInphiCompiledReading };
