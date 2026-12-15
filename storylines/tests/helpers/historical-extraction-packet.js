'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const packets = {
  context: ['kcs-qts-context-support-development-20261018-v2',
    '8af3f85db91e96cfe6828a5f2d85ba4668bf866df81ab6fcea27c4539bd27ad2'],
  field: ['kcs-qts-field-support-development-20261018',
    'd9a163fdeb175c632cd8129b2f84d14029ae8d3f73cd57e9b46a287dcacc4f9a']
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Historical verification never grants execution authority to the current code.
function verifyHistoricalPacket(kind = 'context') {
  assert(Object.hasOwn(packets, kind));
  const [name, expected] = packets[kind], directory = path.join(root, '.extract-runs', name);
  const bytes = fs.readFileSync(path.join(directory, 'frozen.json'));
  assert.equal(hash(bytes), expected);
  const frozen = JSON.parse(bytes);
  for (const [file, sha] of Object.entries(frozen.files)) {
    assert.equal(hash(fs.readFileSync(path.join(directory, file))), sha);
  }
  for (const [file, sha] of Object.entries(frozen.dependency_hashes)) {
    assert.equal(hash(fs.readFileSync(path.join(root,
      '.extract-runs/extraction-code-evidence-20261018', file))), sha);
  }
  for (const [file, sha] of Object.entries(frozen.previous_results || {})) {
    assert.equal(hash(fs.readFileSync(path.join(root, file))), sha);
  }
  for (const item of frozen.cases) {
    for (const kind of ['request', 'response']) {
      assert.equal(hash(fs.readFileSync(path.join(root, item.original[kind + '_path']))),
        item.original[kind + '_sha256']);
    }
  }
  return frozen;
}
module.exports = { verifyHistoricalPacket };
