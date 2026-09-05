const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/metsera-phase1c-process-excerpts.json');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

test('Metsera Phase 1C development excerpts have unique source identities and exact UTF-8 bounds', () => {
  assert.equal(fixture.usage, 'PUBLIC_SEC_DEVELOPMENT_EXAMPLES');
  assert.match(fixture.bundle_id, /^local-source-bundle:[a-f0-9]{64}$/);
  assert.match(fixture.document.document_id, /^[a-f0-9]{64}$/);
  assert.match(fixture.document.source_url, /^https:\/\/www\.sec\.gov\//);
  assert.ok(fixture.excerpts.length > 0);

  const sourceUnitIds = fixture.excerpts.map(excerpt => excerpt.source_unit_id);
  assert.equal(new Set(sourceUnitIds).size, sourceUnitIds.length);

  for (const excerpt of fixture.excerpts) {
    assert.equal(excerpt.document_id, fixture.document.document_id);
    assert.ok(Array.isArray(excerpt.example_labels) && excerpt.example_labels.length > 0);
    assert.equal(excerpt.source_unit_id,
      `source-unit:${sha256(`${excerpt.document_id}:${excerpt.start_byte}:${excerpt.end_byte}`)}`);
    assert.equal(excerpt.end_byte - excerpt.start_byte, excerpt.utf8_byte_length);
    assert.equal(Buffer.byteLength(excerpt.text, 'utf8'), excerpt.utf8_byte_length);
    assert.equal(sha256(excerpt.text), excerpt.text_sha256);
  }
});
