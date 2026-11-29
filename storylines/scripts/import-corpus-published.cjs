#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { canonicalJson } = require('../lib/publish/hash');
const { createHash } = require('node:crypto');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const { convertCorpusPublishedRelease } = require('../lib/server/corpus-published-release');
const { validateCorpusConfig, hydrateStoredInput } = require('../lib/server/corpus-published-store');

async function main() {
  const [inputPath, membershipPath, mappingPath] = process.argv.slice(2);
  if (!inputPath || !membershipPath || !mappingPath || process.argv.length !== 5) throw Error('Usage: node scripts/import-corpus-published.cjs EXPORT.json MEMBERSHIP.json MAPPING.json');
  const input = JSON.parse(await fs.readFile(inputPath, 'utf8'));
  const membership = JSON.parse(await fs.readFile(membershipPath, 'utf8'));
  input.mapping = JSON.parse(await fs.readFile(mappingPath, 'utf8'));
  input.closure_membership = membership;
  const deal = convertCorpusPublishedRelease(hydrateStoredInput(input));
  const bytes = Buffer.from(canonicalJson(input)), compressed = gzipSync(bytes, { level: 9 });
  const row = { input_sha256: sha256(bytes), compressed_sha256: sha256(compressed),
    release_id: input.release.release_id, source_document_id: input.source.source_document_id, transaction_id: deal.transactionId };
  const root = path.join(process.cwd(), 'server-data'), configPath = path.join(root, 'corpus-published-imports.json');
  const current = validateCorpusConfig(JSON.parse(await fs.readFile(configPath, 'utf8')));
  const next = validateCorpusConfig({ ...current, releases: [...current.releases.filter(item => item.source_document_id !== row.source_document_id), row] });
  const store = path.join(root, 'corpus-published'); await fs.mkdir(store, { recursive: true });
  const objectPath = path.join(store, `${row.input_sha256}.json`);
  const object = JSON.stringify({ schema: 'corpus-published-object/1', gzip_base64: compressed.toString('base64') }) + '\n';
  try { await fs.writeFile(objectPath, object, { flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST' || await fs.readFile(objectPath, 'utf8') !== object) throw error; }
  const temporary = `${configPath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
  await fs.rename(temporary, configPath);
  console.log(JSON.stringify({ label: deal.label, transactionId: deal.transactionId, releaseId: deal.releaseId,
    facts: deal.documents.reduce((sum, document) => sum + document.claims.length, 0), compressedBytes: compressed.length }, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
