'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { gunzipSync } = require('node:zlib');
const ROOT = path.resolve(__dirname, '..');
const { sha } = require('../scripts/install-completed-reading.cjs');
const runtime = require('../lib/server/completed-reading-packages');
test('three installed search successors retain exact readings, recover archived receipts and invalidate cached search', async t => {
  const current = JSON.parse(fs.readFileSync(path.join(ROOT, 'server-data/completed-reading-packages.json'))).packages;
  for (const key of ['intra-cellular', 'omrix', 'momenta']) {
    const parent = path.join(ROOT, '.extract-runs/search-eligibility-successors', key);
    if (!fs.existsSync(parent)) return t.skip('Private successor audit unavailable');
    const resultFile = fs.readdirSync(parent).map(name => path.join(parent, name, 'result.json')).find(file => fs.existsSync(file));
    assert(resultFile);
    const result = JSON.parse(fs.readFileSync(resultFile)), after = current.find(row => row.key === key), before = result.prior;
    assert.deepEqual(after, result.descriptor);
    assert.deepEqual(after.selection, before.selection);
    assert.notEqual(after.receiptSha256, before.receiptSha256);
    const archive = path.join(ROOT, '.extract-runs/completed-reading-package-archives', before.receiptSha256);
    const oldReceiptBytes = fs.readFileSync(path.join(archive, 'receipt.json'));
    assert.equal(sha(oldReceiptBytes), before.receiptSha256);
    const oldReceipt = JSON.parse(oldReceiptBytes), newReceipt = JSON.parse(fs.readFileSync(path.join(ROOT, after.directory, 'receipt.json')));
    const fixed = files => Object.fromEntries(Object.entries(files).filter(([name]) => !name.startsWith('search/') && name !== 'metadata.json'));
    assert.deepEqual(fixed(newReceipt.files), fixed(oldReceipt.files));
    const unpack = (directory, receipt, name) => JSON.parse(gunzipSync(fs.readFileSync(path.join(directory, receipt.objects[receipt.files[name]].path))));
    const oldIndex = unpack(archive, oldReceipt, 'search/search-index.json');
    const newIndex = unpack(path.join(ROOT, after.directory), newReceipt, 'search/search-index.json');
    require('../lib/server/grouping-search-eligibility').verifySearchEligibilitySuccessor(oldIndex, newIndex);
    assert.equal(newIndex.records.filter(row => !row.coded_search_eligible).length, result.excluded_held_record_ids.length);
    const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'search-successor-audit-'))), cwd = process.cwd();
    try {
      for (const [descriptor, source] of [[before, archive], [after, path.join(ROOT, after.directory)]]) {
        const destination = path.join(temporary, descriptor.directory); fs.mkdirSync(path.dirname(destination), {recursive:true});
        fs.cpSync(source, destination, {recursive:true});
      }
      const indexFile = path.join(temporary, 'server-data/completed-reading-packages.json');
      const select = descriptor => fs.writeFileSync(indexFile, JSON.stringify({schema:'completed-reading-packages/1',packages:[descriptor]}));
      process.chdir(temporary);
      select(before); const oldRuntime = runtime.completedReadingRuntimesForSelection(before.selection);
      const oldPage = await oldRuntime.reading.readPage(before.selection);
      const oldSearch = await oldRuntime.search.questionInput(before.selection);
      select(after); const newRuntime = runtime.completedReadingRuntimesForSelection(after.selection);
      assert.notEqual(newRuntime, oldRuntime);
      assert.deepEqual(await newRuntime.reading.readPage(after.selection), oldPage);
      const newSearch = await newRuntime.search.questionInput(after.selection);
      assert.notEqual(newSearch.index.index_id, oldSearch.index.index_id);
      assert.equal(newSearch.index.index_id, newIndex.index_id);
      await assert.rejects(newRuntime.search.search(after.selection, {index:oldSearch.index.index_id,q:'Parent'}), /INDEX|VERSION|SELECTION|CHANGED/);
      const object = newReceipt.objects[newReceipt.files['search/grouping-coverage.json']];
      const target = path.join(temporary, after.directory, object.path);
      fs.appendFileSync(target, 'tampered');
      await assert.rejects(runtime.verifyCompletedReadingPackage({repositoryRoot:temporary,descriptor:after}), /HASH_CHANGED/);
    } finally { process.chdir(cwd); fs.rmSync(temporary, {recursive:true,force:true}); }
  }
});
