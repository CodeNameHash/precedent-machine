const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/metsera-phase1c-process-excerpts.json');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

test('Metsera Phase 1C development excerpts have unique source identities and exact UTF-8 bounds', () => {
  assert.equal(fixture.usage, 'PUBLIC_SEC_DEVELOPMENT_EXAMPLES');
  assert.equal(fixture.assessment_partition, 'DEVELOPMENT');
  assert.equal(fixture.qualification_eligible, false);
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

  const willingness = fixture.excerpts.find(excerpt => excerpt.source_unit_id
    === 'source-unit:8159556a3d60cfa03e0ce36c467a73dadf8f14c3d0ef0ecc3f73fa87d68a35cd');
  assert.equal(willingness.start_byte, 191234);
  assert.equal(willingness.end_byte, 192398);
  assert.equal(willingness.utf8_byte_length, 1164);
  assert.equal(willingness.text_sha256,
    '65dc0973b5ca3a76274c180375308a5720a7eadbfd4f02204c1d6afa49920eaf');
  assert.equal(willingness.guidance_origin, 'USER_CLARIFICATION_IN_PROJECT_CONVERSATION');
  assert.equal(willingness.is_saved_review_overlay, false);
  assert.match(willingness.guidance, /qualified willingness, not a hard expiry/);
  const boardFragment = fixture.excerpts.find(excerpt => excerpt.source_unit_id
    === 'source-unit:f8345b282294fcca872ee2da20fb0f34d04616c206ba27166c4af8931bc7757b');
  assert.equal(boardFragment.guidance_origin, 'USER_CLARIFICATION_IN_PROJECT_CONVERSATION');
  assert.equal(boardFragment.is_saved_review_overlay, false);
  assert.match(boardFragment.guidance, /does not accept a Board event or attendance fact/);
});
