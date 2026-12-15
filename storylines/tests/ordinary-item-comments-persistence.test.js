'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { createOrdinaryItemCommentsRuntime }
  = require('../lib/server/ordinary-item-comments-runtime');
const { createSupabaseOrdinaryItemCommentsStore }
  = require('../lib/server/ordinary-item-comments-store');

const TABLE = 'storyline_ordinary_item_comments';
const FIELDS = ['comment_id', 'comment_request_id', 'ordinary_analysis_job_id',
  'analysis_snapshot_id', 'ordinary_chronological_account_id', 'occurrence_id',
  'storyline_release_id', 'reviewer_id', 'comment_text', 'created_at',
  'comment_sequence'];
const INSERT_FIELDS = FIELDS.filter(field => !['created_at', 'comment_sequence'].includes(field));
const binding = { job_id: `ordinary-analysis-job:${'a'.repeat(64)}`,
  analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
  ordinary_chronological_account_id: `ordinary-chronological-account:${'c'.repeat(64)}`,
  occurrence_id: `occurrence:${'d'.repeat(64)}`, storyline_release_id: null };
const requestId = '11111111-1111-4111-8111-111111111111';

function wire(value) {
  return JSON.parse(JSON.stringify(value));
}

function pgliteClient(database, { loseFirstInsertReply = false } = {}) {
  let loseReply = loseFirstInsertReply;
  class Query {
    constructor(table) {
      assert.equal(table, TABLE);
      this.mode = 'select';
      this.filters = [];
      this.rows = null;
      this.rowLimit = null;
      this.ordering = null;
    }
    select(fields) {
      assert.deepEqual(fields.split(','), FIELDS);
      return this;
    }
    insert(rows) {
      this.mode = 'insert';
      this.rows = rows;
      return this;
    }
    eq(field, value) { this.filters.push({ field, operator: '=', value }); return this; }
    is(field, value) { this.filters.push({ field, operator: 'is', value }); return this; }
    gt(field, value) { this.filters.push({ field, operator: '>', value }); return this; }
    order(field, options) {
      this.ordering = { field, ascending: options?.ascending === true };
      return this;
    }
    limit(value) { this.rowLimit = value; return this; }
    async execute() {
      try {
        if (this.mode === 'insert') {
          assert.equal(this.rows.length, 1);
          const values = INSERT_FIELDS.map(field => this.rows[0][field]);
          const result = await database.query(
            `insert into public.${TABLE} (${INSERT_FIELDS.join(',')}) values (${values
              .map((_value, index) => `$${index + 1}`).join(',')}) returning ${FIELDS.join(',')}`,
            values);
          if (loseReply) {
            loseReply = false;
            throw new Error('offline after committed insert');
          }
          return { data: wire(result.rows), error: null };
        }
        const parameters = [];
        const clauses = this.filters.map(filter => {
          assert.ok(FIELDS.includes(filter.field));
          if (filter.operator === 'is') {
            assert.equal(filter.value, null);
            return `${filter.field} is null`;
          }
          parameters.push(filter.value);
          return `${filter.field} ${filter.operator} $${parameters.length}`;
        });
        let sql = `select ${FIELDS.join(',')} from public.${TABLE}`;
        if (clauses.length) sql += ` where ${clauses.join(' and ')}`;
        if (this.ordering) {
          assert.ok(FIELDS.includes(this.ordering.field));
          sql += ` order by ${this.ordering.field} ${this.ordering.ascending ? 'asc' : 'desc'}`;
        }
        if (this.rowLimit !== null) {
          parameters.push(this.rowLimit);
          sql += ` limit $${parameters.length}`;
        }
        return { data: wire((await database.query(sql, parameters)).rows), error: null };
      } catch (error) {
        if (error.message === 'offline after committed insert') throw error;
        return { data: null, error: { code: error.code, message: error.message } };
      }
    }
    async maybeSingle() {
      const result = await this.execute();
      if (result.error) return result;
      if (result.data.length > 1) return { data: null, error: { message: 'multiple rows' } };
      return { data: result.data[0] || null, error: null };
    }
    async single() {
      const result = await this.execute();
      if (result.error) return result;
      if (result.data.length !== 1) return { data: null, error: { message: 'not one row' } };
      return { data: result.data[0], error: null };
    }
    then(resolve, reject) { return this.execute().then(resolve, reject); }
  }
  return { from: table => new Query(table) };
}

function runtime(database, clientOptions) {
  return createOrdinaryItemCommentsRuntime({
    store: createSupabaseOrdinaryItemCommentsStore({
      client: pgliteClient(database, clientOptions)
    }),
    servingRuntime: { readChronologicalAccountPage: async () => ({
      state: 'READY', ordinary_analysis_job_id: binding.job_id,
      analysis_snapshot_id: binding.analysis_snapshot_id,
      analysis_run_id: `analysis-run:${'e'.repeat(64)}`,
      result: { analysis_snapshot_id: binding.analysis_snapshot_id,
        ordinary_chronological_account_id: binding.ordinary_chronological_account_id,
        occurrence_id: binding.occurrence_id,
        read_scope: { analysis_run_id: `analysis-run:${'e'.repeat(64)}` } }
    }) },
    resultRuntime: { read: async () => { throw new Error('draft must use serving reader'); } }
  });
}

test('a committed comment survives a lost reply and a cold database reopen', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-item-comments-'));
  let database = new PGlite(directory);
  t.after(async () => {
    try { await database.close(); } catch {}
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await database.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await database.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    '20260912172520_ordinary_item_comments.sql'), 'utf8'));
  await database.exec('set role service_role;');

  const firstRuntime = runtime(database, { loseFirstInsertReply: true });
  const input = { ...binding, comment_request_id: requestId,
    text: 'Durable item note.', reviewer_id: 'reviewer-ben' };
  const saved = await firstRuntime.append(input);
  assert.equal(saved.comment.text, 'Durable item note.');
  assert.equal(Object.hasOwn(saved.comment, 'reviewer_id'), false);

  await database.close();
  database = new PGlite(directory);
  await database.exec('set role service_role;');
  const reopenedRuntime = runtime(database);
  assert.deepEqual(await reopenedRuntime.append(input), saved);
  const reopened = await reopenedRuntime.list({ ...binding, after: null, limit: 20 });
  assert.deepEqual(reopened.comments, [saved.comment]);
  assert.equal(reopened.next_cursor, null);
});
