'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const { convertCorpusPublishedRelease } = require('./corpus-published-release');
const HASH = /^[a-f0-9]{64}$/;
const cache = new Map();
function freeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value); Object.values(value).forEach(freeze); return value;
}

function hydrateStoredInput(input) {
  if (!Array.isArray(input.closure_membership)) throw Error('CORPUS_MEMBERSHIP_INVALID');
  const spans = new Map(input.spans.map(span => [span.span_id, span]));
  const byClosure = new Map();
  for (const row of input.closure_membership) {
    if (!spans.has(row.span_id)) throw Error('CORPUS_MEMBERSHIP_SOURCE_MISSING');
    if (!byClosure.has(row.source_closure_id)) byClosure.set(row.source_closure_id, []);
    byClosure.get(row.source_closure_id).push(spans.get(row.span_id));
  }
  return { ...input, source_closures: input.source_closures.map(closure => ({ ...closure,
    spans: byClosure.get(closure.source_closure_id) || [] })) };
}

function validateCorpusConfig(config) {
  if (config?.schema !== 'corpus-published-imports/1' || !Array.isArray(config.releases) || config.releases.length > 200) throw Error('CORPUS_CONFIG_INVALID');
  const sources = new Set(), transactions = new Set();
  for (const row of config.releases) {
    if (!['input_sha256', 'compressed_sha256', 'release_id', 'source_document_id', 'transaction_id'].every(key => HASH.test(row[key] || ''))
      || sources.has(row.source_document_id) || transactions.has(row.transaction_id)) throw Error('CORPUS_CONFIG_INVALID');
    sources.add(row.source_document_id); transactions.add(row.transaction_id);
  }
  return config;
}

async function loadPublishedCorpus({ config = require('../../server-data/corpus-published-imports.json'),
  storeRoot = path.join(require('../root').storylinesRoot(), 'server-data/corpus-published'), readFile = fs.readFile } = {}) {
  validateCorpusConfig(config);
  const deals = []; let unavailableCount = 0;
  for (const row of config.releases) {
    const key = JSON.stringify([storeRoot, row]);
    try {
      let deal = readFile === fs.readFile ? cache.get(key) : null;
      if (!deal) {
        const envelope = JSON.parse(await readFile(path.join(storeRoot, `${row.input_sha256}.json`), 'utf8'));
        if (envelope.schema !== 'corpus-published-object/1' || typeof envelope.gzip_base64 !== 'string'
          || envelope.gzip_base64.length > 32 * 1024 * 1024) throw Error('CORPUS_OBJECT_INVALID');
        const compressed = Buffer.from(envelope.gzip_base64, 'base64');
        if (sha256(compressed) !== row.compressed_sha256) throw Error('CORPUS_OBJECT_HASH_MISMATCH');
        const bytes = gunzipSync(compressed, { maxOutputLength: 64 * 1024 * 1024 });
        if (sha256(bytes) !== row.input_sha256) throw Error('CORPUS_INPUT_HASH_MISMATCH');
        const input = JSON.parse(bytes.toString('utf8'));
        if (input.release?.release_id !== row.release_id || input.source?.source_document_id !== row.source_document_id
          || input.mapping?.transaction_id !== row.transaction_id) throw Error('CORPUS_SELECTION_MISMATCH');
        deal = convertCorpusPublishedRelease(hydrateStoredInput(input));
        if (readFile === fs.readFile) cache.set(key, freeze(deal));
      }
      deals.push(deal);
    } catch { unavailableCount++; }
  }
  return { deals, unavailableCount };
}

module.exports = { validateCorpusConfig, loadPublishedCorpus, hydrateStoredInput };
