'use strict';
const assert = require('node:assert/strict');
const table = 'storyline_registered_reading_note_versions';

function client(db) {
  return { from(name) {
    assert.equal(name, table);
    const filters = []; let row;
    const query = {
      select(fields) { assert.equal(fields, 'reading_revision,event_id,version,note_text,reviewer_id'); return query; },
      eq(key, value) { assert.ok(['reading_revision', 'event_id'].includes(key)); filters.push([key, value]); return query; },
      order(key, options) { assert.equal(key, 'version'); assert.deepEqual(options, { ascending: false }); return query; },
      limit(value) { assert.equal(value, 1); return query; },
      insert(value) { row = value; return query; },
      async maybeSingle() {
        assert.deepEqual(filters.map(([key]) => key), ['reading_revision', 'event_id']);
        const result = await db.query(`select * from public.${table}
          where reading_revision=$1 and event_id=$2 order by version desc limit 1`, filters.map(([, value]) => value));
        return { data: result.rows[0] || null, error: null };
      },
      async single() {
        try {
          const result = await db.query(`insert into public.${table}
            (reading_revision,event_id,version,note_text,reviewer_id) values ($1,$2,$3,$4,$5) returning *`,
          [row.reading_revision, row.event_id, row.version, row.note_text, row.reviewer_id]);
          return { data: result.rows[0], error: null };
        } catch (error) { return { data: null, error }; }
      }
    };
    return query;
  } };
}

module.exports = { client };
