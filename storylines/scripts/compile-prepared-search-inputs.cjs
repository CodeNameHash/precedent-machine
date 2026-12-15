'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');

async function compileAll() {
  const prepared = require('../lib/server/prepared-search-inputs');
  const initialHashes = prepared.filePins(prepared.requiredCodeFiles());
  const { catalogueCandidates } = require('../lib/server/completed-deal-catalogue');
  const { searchRuntimeForSelection } = require('../lib/server/registered-combined-reading-page');
  const entries = catalogueCandidates(), results = [];
  for (const entry of entries) {
    const files = prepared.sourceFiles(entry), pins = prepared.filePins(files);
    const runtime = await searchRuntimeForSelection(entry.selection);
    const metadata = await runtime.metadata(entry.selection), question = await runtime.questionInput(entry.selection);
    const value = prepared.compileInput({ entry, metadata, question, sourceHashes: pins });
    prepared.verifySourceIdentity(value, prepared.expectedSourceIdentity({ selection: entry.selection }));
    assert.deepEqual(prepared.filePins(files), pins, 'Saved reading files changed during search preparation');
    results.push({ entry, value });
  }
  const codeFiles = prepared.requiredCodeFiles(), codeHashes = prepared.filePins(codeFiles);
  assert.deepEqual(codeHashes, initialHashes, 'Search code changed during preparation');
  const files = new Map();
  const index = prepared.validateIndex({ schema: prepared.INDEX_SCHEMA, code_hashes: codeHashes,
    entries: results.map(({ entry, value }) => {
      const bytes = Buffer.from(JSON.stringify(value) + '\n'), compressed = gzipSync(bytes, { level: 9, mtime: 0 });
      const file = `${prepared.DIRECTORY}/${entry.key}.json.gz`; files.set(file, compressed);
      return { key: entry.key, selection: entry.selection, path: file, sha256: prepared.sha(compressed),
        content_sha256: prepared.sha(bytes), bytes: bytes.length, stored_bytes: compressed.length };
    }) });
  assert.deepEqual(prepared.filePins(codeFiles), codeHashes, 'Search code changed after preparation');
  assert.deepEqual(catalogueCandidates(), entries, 'Reading catalogue changed');
  files.set(`${prepared.DIRECTORY}/index.json`, Buffer.from(JSON.stringify(index) + '\n'));
  return { index, files };
}

async function main() {
  const [action, ...extra] = process.argv.slice(2); assert(['write', 'check'].includes(action) && !extra.length);
  const prepared = require('../lib/server/prepared-search-inputs'), legacy = [];
  if (action === 'write') {
    const indexFile = path.join(process.cwd(), prepared.DIRECTORY, 'index.json');
    if (fs.existsSync(indexFile)) {
      const old = JSON.parse(prepared.readChecked(process.cwd(), prepared.DIRECTORY + '/index.json', null, 1024 * 1024));
      if (old.schema === prepared.INDEX_SCHEMA && Array.isArray(old.entries)) for (const row of old.entries) {
        if (/^[a-z0-9][a-z0-9-]*$/.test(row.key) && row.path === `${prepared.DIRECTORY}/${row.key}.json`
          && /^[a-f0-9]{64}$/.test(row.sha256)) {
          prepared.readChecked(process.cwd(), row.path, row.sha256, prepared.MAX_BYTES); legacy.push(row);
        }
      }
    }
  }
  const { index, files } = await compileAll();
  for (const [relative, bytes] of files) {
    const file = path.join(process.cwd(), relative);
    if (action === 'check') assert.deepEqual(fs.readFileSync(file), bytes, relative);
    else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes, { mode: 0o644 }); }
  }
  const load = prepared.createPreparedSearchLoader();
  for (const entry of index.entries) assert(load(entry.selection), entry.key + ' prepared search cannot load');
  for (const row of legacy) {
    const entry = index.entries.find(entry => entry.key === row.key); if (!entry) continue;
    assert.deepEqual(entry.selection, row.selection, 'Legacy search selection changed');
    prepared.readChecked(process.cwd(), row.path, row.sha256, prepared.MAX_BYTES);
    fs.unlinkSync(path.join(process.cwd(), row.path));
  }
  console.log(JSON.stringify({ action, deals: index.entries.length,
    bytes: [...files.values()].reduce((total, bytes) => total + bytes.length, 0),
    inflated_bytes: index.entries.reduce((total, entry) => total + entry.bytes, 0),
    removed_legacy_files: legacy.length, code_files: Object.keys(index.code_hashes).length }));
}
if (require.main === module) main().catch(error => { console.error(error.stack); process.exitCode = 1; });
module.exports = { compileAll };
