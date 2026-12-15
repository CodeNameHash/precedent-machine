'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { repairMissingParagraphs } = require('../lib/ingest');

// Minimal stand-in for the Supabase query builder: records inserts and
// answers the head-count query with a fixed count.
function fakeClient({ existingCount = 0, countError = null } = {}) {
  const inserted = [];
  const counted = [];
  return {
    inserted,
    counted,
    from(table) {
      assert.equal(table, 'section_paragraphs');
      const filters = {};
      const query = {
        select(_cols, opts) {
          assert.deepEqual(opts, { count: 'exact', head: true });
          return query;
        },
        eq(column, value) {
          filters[column] = value;
          if (Object.keys(filters).length === 2) {
            counted.push({ ...filters });
            return Promise.resolve({ count: existingCount, error: countError });
          }
          return query;
        },
        insert(rows) {
          inserted.push(...rows);
          return Promise.resolve({ error: null });
        },
      };
      return query;
    },
  };
}

const TEXT = [
  'Background of the Merger',
  'On January 14, 2025, representatives of Parent contacted the chief executive officer of the Company to express interest in a potential acquisition.',
  'On February 3, 2025, the Company board met with representatives of Goldman Sachs to discuss the proposal.',
].join('\n\n');
const SECTION_MAP = { background: [0, TEXT.length] };

test('writes Background paragraphs for a version that has none', async () => {
  const client = fakeClient({ existingCount: 0 });
  let textReads = 0;
  const counts = await repairMissingParagraphs(
    client,
    { id: 'fv-1', section_map: SECTION_MAP },
    () => { textReads += 1; return TEXT; },
  );
  assert.equal(textReads, 1);
  assert.deepEqual(client.counted, [{ filing_version_id: 'fv-1', section_name: 'background' }]);
  assert.ok(client.inserted.length >= 2, 'paragraphs were written');
  for (const [i, row] of client.inserted.entries()) {
    assert.equal(row.filing_version_id, 'fv-1');
    assert.equal(row.section_name, 'background');
    assert.equal(row.para_index, i);
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(total, client.inserted.length);
});

test('leaves a version that already has paragraphs alone', async () => {
  const client = fakeClient({ existingCount: 12 });
  const counts = await repairMissingParagraphs(
    client,
    { id: 'fv-2', section_map: SECTION_MAP },
    () => { throw new Error('text must not be read'); },
  );
  assert.equal(counts, null);
  assert.equal(client.inserted.length, 0);
});

test('does nothing when the Background section was never located', async () => {
  const client = fakeClient();
  for (const sectionMap of [{}, null, { background: null }]) {
    const counts = await repairMissingParagraphs(
      client,
      { id: 'fv-3', section_map: sectionMap },
      () => { throw new Error('text must not be read'); },
    );
    assert.equal(counts, null);
  }
  assert.equal(client.counted.length, 0);
  assert.equal(client.inserted.length, 0);
});

test('surfaces a failed count instead of reporting unchanged', async () => {
  const client = fakeClient({ countError: { message: 'boom' } });
  await assert.rejects(
    repairMissingParagraphs(client, { id: 'fv-4', section_map: SECTION_MAP }, () => TEXT),
    /section_paragraphs count failed: boom/,
  );
});
