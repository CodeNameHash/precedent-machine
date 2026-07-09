const test = require('node:test');
const assert = require('node:assert');
const { markdownToDocx, crc32 } = require('../lib/draft/docx');

test('markdownToDocx produces a structurally valid zip with the docx parts', () => {
  const buf = markdownToDocx('> WATERMARK\n# Title\n## Zone 1\nSome sentence.[1]\n- a list item');
  // Local file header signature.
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50);
  // End-of-central-directory record exists and counts 3 entries.
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd > 0, 'EOCD missing');
  assert.strictEqual(buf.readUInt16LE(eocd + 10), 3, 'expected 3 zip entries');
  const s = buf.toString('latin1');
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']) {
    assert.ok(s.includes(name), `missing part ${name}`);
  }
  assert.ok(s.includes('wordprocessingml'), 'document content type missing');
  assert.ok(s.includes('WATERMARK'));
});

test('stored crc matches recomputation (readers verify this)', () => {
  const buf = markdownToDocx('hello');
  const nameLen = buf.readUInt16LE(26);
  const dataLen = buf.readUInt32LE(18);
  const data = buf.subarray(30 + nameLen, 30 + nameLen + dataLen);
  assert.strictEqual(buf.readUInt32LE(14), crc32(data));
});

test('xml special characters are escaped', () => {
  const s = markdownToDocx('a < b & c > d').toString('latin1');
  assert.ok(s.includes('a &lt; b &amp; c &gt; d'));
});
