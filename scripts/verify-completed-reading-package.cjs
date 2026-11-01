'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { loadCompletedPackageDescriptors, createCompletedReadingRuntimes, verifyCompletedReadingPackage }
  = require('../lib/server/completed-reading-packages');

async function verifyPackage({ key, repositoryRoot = process.cwd(), cleanCopy = false, query = '' }) {
  const descriptor = loadCompletedPackageDescriptors({ repositoryRoot }).find(row => row.key === key);
  assert(descriptor, 'COMPLETED_PACKAGE_NOT_FOUND');
  await verifyCompletedReadingPackage({ repositoryRoot, descriptor });
  let temporary = null;
  try {
    if (cleanCopy) {
      temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'completed-reading-clean-')));
      const destination = path.join(temporary, descriptor.directory);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.cpSync(path.join(repositoryRoot, descriptor.directory), destination, { recursive: true, errorOnExist: true });
      repositoryRoot = temporary;
    }
    const { reading, search } = await createCompletedReadingRuntimes({ repositoryRoot, descriptor });
    const selection = descriptor.selection, page = await reading.readPage(selection), views = {};
    for (const view of ['process', 'documents', 'advisers']) {
      const value = await reading.demand(selection, { mode: 'view', view,
        revision: selection.reading_revision, preview_id: page.binding.preview_id });
      assert(value && typeof value === 'object');
      views[view] = { state: 'VERIFIED', bytes: Buffer.byteLength(JSON.stringify(value)) };
    }
    const metadata = await search.metadata(selection), question = await search.questionInput(selection);
    assert.equal(question.index.index_id, metadata.indexId);
    const matches = await search.search(selection, { index: metadata.indexId, q: query });
    assert.equal(matches.index_id, metadata.indexId);
    return { key, state: 'VERIFIED', clean_copy: cleanCopy, reading_revision: selection.reading_revision,
      events: page.preview.draft.events.length, sources: metadata.passageCount, records: metadata.recordCount,
      views, search: { query, matches: matches.results.length, index_id: metadata.indexId }, provider_calls: 0 };
  } finally { if (temporary) fs.rmSync(temporary, { recursive: true, force: true }); }
}
module.exports = { verifyPackage };
if (require.main === module) {
  const [key, ...flags] = process.argv.slice(2), queryFlag = flags.find(flag => flag.startsWith('--query='));
  assert(flags.every(flag => flag === '--clean-copy' || flag === queryFlag), 'VERIFY_FLAG_INVALID');
  verifyPackage({ key, cleanCopy: flags.includes('--clean-copy'), query: queryFlag ? queryFlag.slice(8) : '' })
    .then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
