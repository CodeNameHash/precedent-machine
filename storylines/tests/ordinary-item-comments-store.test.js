'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSupabaseOrdinaryItemCommentsStore }
  = require('../lib/server/ordinary-item-comments-store');

const binding = { job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
  analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
  ordinary_chronological_account_id: `ordinary-chronological-account:${'c'.repeat(64)}`,
  occurrence_id: `occurrence:${'d'.repeat(64)}`, storyline_release_id: null };

test('append is UUID-idempotent and rejects a rebound request', async () => {
  const rows = [];
  const store = createSupabaseOrdinaryItemCommentsStore({ client: {
    from() { return {
      select() { return this; }, eq(field, value) { this.filters ||= []; this.filters.push([field, value]); return this; },
      async maybeSingle() { const request = this.filters.find(([field]) => field === 'comment_request_id')?.[1];
        return { data: rows.find(row => row.comment_request_id === request) || null, error: null }; },
      insert(values) { rows.push({ ...values[0], comment_sequence: 1,
        created_at: '2026-09-12T17:30:00.000Z' }); return { select() { return this; },
          single: async () => ({ data: rows.at(-1), error: null }) }; }
    }; }
  } });
  const input = { ...binding, comment_request_id: '11111111-1111-4111-8111-111111111111',
    reviewer_id: 'reviewer-ben', text: 'Note.' };
  const first = await store.append(input);
  const second = await store.append(input);
  assert.deepEqual(second, first);
  assert.equal(rows.length, 1);
  await assert.rejects(store.append({ ...input, text: 'Changed.' }), /REQUEST_CONFLICT/);
});

test('list resolves an exact cursor and reads at most one bounded page ahead', async () => {
  const rows = [1, 2, 3].map(sequence => ({
    comment_id: `ordinary-item-comment:${String(sequence).repeat(64)}`,
    comment_request_id: `11111111-1111-4111-8111-11111111111${sequence}`,
    ordinary_analysis_job_id: binding.job_id,
    analysis_snapshot_id: binding.analysis_snapshot_id,
    ordinary_chronological_account_id: binding.ordinary_chronological_account_id,
    occurrence_id: binding.occurrence_id, storyline_release_id: null,
    reviewer_id: 'reviewer-ben', comment_text: `Note ${sequence}.`,
    created_at: `2026-09-12T17:3${sequence}:00.000Z`, comment_sequence: sequence
  }));
  const limits = [];
  const client = { from() {
    const filters = [];
    const query = { select() { return query; },
      eq(field, value) { filters.push([field, value]); return query; },
      is(field, value) { filters.push([field, value]); return query; },
      gt(field, value) { filters.push([`${field}>`, value]); return query; },
      order() { return query; },
      maybeSingle: async () => ({ data: rows.find(row => filters.every(([field, value]) =>
        field.endsWith('>') ? row[field.slice(0, -1)] > value : row[field] === value)) || null,
      error: null }),
      async limit(value) { limits.push(value); return { data: rows.filter(row => filters.every(
        ([field, selected]) => field.endsWith('>') ? row[field.slice(0, -1)] > selected
          : row[field] === selected)).slice(0, value), error: null }; }
    }; return query;
  } };
  const store = createSupabaseOrdinaryItemCommentsStore({ client });
  const page = await store.list({ ...binding, after: rows[0].comment_id, limit: 1 });
  assert.deepEqual(page, { comments: [{ comment_id: rows[1].comment_id,
    comment_request_id: rows[1].comment_request_id, text: 'Note 2.',
    created_at: rows[1].created_at }], next_cursor: rows[1].comment_id });
  assert.deepEqual(limits, [2]);
});

test('a lost insert reply re-reads the UUID and confirms the committed comment', async () => {
  const saved = { comment_id: `ordinary-item-comment:${'e'.repeat(64)}`,
    comment_request_id: '11111111-1111-4111-8111-111111111111',
    ordinary_analysis_job_id: binding.job_id,
    analysis_snapshot_id: binding.analysis_snapshot_id,
    ordinary_chronological_account_id: binding.ordinary_chronological_account_id,
    occurrence_id: binding.occurrence_id, storyline_release_id: null,
    reviewer_id: 'reviewer-ben', comment_text: 'Note.',
    created_at: '2026-09-12T17:30:00.000Z', comment_sequence: 1 };
  let reads = 0;
  const store = createSupabaseOrdinaryItemCommentsStore({ client: { from() {
    const query = { select() { return query; }, eq() { return query; },
      async maybeSingle() { reads += 1; return { data: reads === 1 ? null : saved,
        error: null }; }, insert() { return query; }, async single() {
        throw new Error('reply lost'); } };
    return query;
  } } });
  assert.deepEqual(await store.append({ ...binding,
    comment_request_id: saved.comment_request_id, reviewer_id: saved.reviewer_id,
    text: saved.comment_text }), { comment_id: saved.comment_id,
    comment_request_id: saved.comment_request_id, text: saved.comment_text,
    created_at: saved.created_at });
  assert.equal(reads, 2);
});
