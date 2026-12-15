const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { loadEnvLocal } = require('../lib/env');
const { connectPg, hasDbCredentials } = require('../lib/pg');
const { skipIfCi } = require('./helpers/ci-network-capable');

loadEnvLocal();

const WP1_TABLES = [
  'filings',
  'filing_versions',
  'actors',
  'actor_aliases',
  'events',
  'event_actors',
  'actor_relationships',
  'contingent_arrangements',
  'termination_fees',
  'price_terms',
  'storylines',
  'storyline_events',
  'event_corrections',
  'storyline_feedback',
  'storyline_embeddings',
];

const EVENT_PROVENANCE_COLUMNS = {
  filing_version_id: { data_type: 'uuid', is_nullable: 'NO' },
  char_start: { data_type: 'integer', is_nullable: 'NO' },
  char_end: { data_type: 'integer', is_nullable: 'NO' },
  _extractor_version: { data_type: 'text', is_nullable: 'NO' },
  _confidence: { data_type: 'numeric', is_nullable: 'YES' },
};

async function expectSqlState(client, expectedCode, sql, params) {
  await client.query('savepoint sp');
  let err = null;
  try {
    await client.query(sql, params);
  } catch (e) {
    err = e;
  }
  await client.query('rollback to savepoint sp');
  assert.ok(err, `expected statement to fail with ${expectedCode}: ${sql}`);
  assert.equal(err.code, expectedCode, `expected ${expectedCode}, got ${err.code}: ${err.message}`);
  return err;
}

test('WP1 schema (live DB)', async (t) => {
  if (skipIfCi(t, 'WP1 schema live DB test')) return;
  if (!hasDbCredentials()) {
    t.skip('no Supabase DB credentials in env');
    return;
  }
  let client;
  try {
    client = await connectPg();
  } catch (err) {
    t.skip(`DB unreachable: ${err.message}`);
    return;
  }

  try {
    await t.test('all WP1 tables exist', async () => {
      const { rows } = await client.query(
        `select table_name from information_schema.tables
         where table_schema = 'public' and table_name = any($1)`,
        [WP1_TABLES]
      );
      const found = new Set(rows.map((r) => r.table_name));
      const missing = WP1_TABLES.filter((tbl) => !found.has(tbl));
      assert.deepEqual(missing, []);
    });

    await t.test('events carries the provenance columns with correct types/nullability', async () => {
      const { rows } = await client.query(
        `select column_name, data_type, is_nullable from information_schema.columns
         where table_schema = 'public' and table_name = 'events'`
      );
      const byName = Object.fromEntries(rows.map((r) => [r.column_name, r]));
      for (const [col, expected] of Object.entries(EVENT_PROVENANCE_COLUMNS)) {
        assert.ok(byName[col], `events.${col} missing`);
        assert.equal(byName[col].data_type, expected.data_type, `events.${col} type`);
        assert.equal(byName[col].is_nullable, expected.is_nullable, `events.${col} nullability`);
      }
    });

    await t.test('events.filing_version_id references filing_versions, never filings', async () => {
      const { rows } = await client.query(
        `select ccu.table_name as referenced_table
         from information_schema.table_constraints tc
         join information_schema.key_column_usage kcu
           on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
         join information_schema.constraint_column_usage ccu
           on tc.constraint_name = ccu.constraint_name and tc.table_schema = ccu.table_schema
         where tc.table_schema = 'public' and tc.table_name = 'events'
           and tc.constraint_type = 'FOREIGN KEY' and kcu.column_name = 'filing_version_id'`
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].referenced_table, 'filing_versions');
    });

    await t.test('event_type enum has all 43 values (WP1 + v0.3.0 exclusivity_requested + v2 exclusivity_extended + v0.4.0 documentation verbs)', async () => {
      const { rows } = await client.query(
        `select unnest(enum_range(null::event_type))::text as v`
      );
      const values = rows.map((r) => r.v);
      assert.equal(values.length, 43);
      for (const required of [
        'nda_signed',
        'financial_advisor_conflict_cleared',
        'financial_advisor_disclosure_letter_delivered',
        'legal_counsel_role_change',
        '280g_analysis_delivered',
        'counter_proxy_filed',
        'contingent_financing_signed',
        'exclusivity_requested',
        'exclusivity_extended',
        'draft_shared',
        'comments_shared',
        'document_agreed',
      ]) {
        assert.ok(values.includes(required), `event_type missing ${required}`);
      }
    });

    await t.test('actor_role enum has all 23 values incl. counsel typology', async () => {
      const { rows } = await client.query(
        `select unnest(enum_range(null::actor_role))::text as v`
      );
      const values = rows.map((r) => r.v);
      assert.equal(values.length, 23);
      for (const required of [
        'target_regular_counsel',
        'bidder_regular_counsel',
        'target_specialty_counsel',
        'bidder_specialty_counsel',
        'conflicts_counsel',
      ]) {
        assert.ok(values.includes(required), `actor_role missing ${required}`);
      }
    });

    await t.test('RLS enabled on every WP1 table', async () => {
      const { rows } = await client.query(
        `select c.relname, c.relrowsecurity
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = any($1)`,
        [WP1_TABLES]
      );
      const off = rows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
      assert.deepEqual(off, []);
    });

    await t.test('constraint behavior (transactional, rolled back)', async (t2) => {
      await client.query('begin');
      try {
        const accession = `test-${crypto.randomUUID()}`;
        const {
          rows: [filing],
        } = await client.query(
          `insert into filings (cik, form_type, accession_number, filing_date, primary_document, primary_document_url)
           values ('0000000000', 'DEFM14A', $1, '2026-01-01', 'test.htm', 'https://example.invalid/test.htm')
           returning id`,
          [accession]
        );
        const {
          rows: [version],
        } = await client.query(
          `insert into filing_versions (filing_id, content_hash)
           values ($1, $2) returning id`,
          [filing.id, crypto.randomUUID()]
        );

        const goodEvent = `insert into events
          (deal_id, filing_version_id, char_start, char_end, event_type, verbatim_span,
           hallucination_check_passed, unverified_reason, _extractor_version)
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`;

        await t2.test('valid event row inserts', async () => {
          const { rows } = await client.query(goodEvent, [
            'test-deal', version.id, 0, 100, 'nda_signed', 'span', true, null, '0.0.0-test',
          ]);
          assert.ok(rows[0].id);
        });

        await t2.test('event without filing_version_id rejected (not-null)', async () => {
          await expectSqlState(
            client,
            '23502',
            `insert into events (deal_id, filing_version_id, char_start, char_end, event_type,
               verbatim_span, hallucination_check_passed, _extractor_version)
             values ('test-deal', null, 0, 10, 'nda_signed', 'span', true, '0.0.0-test')`
          );
        });

        await t2.test('event with dangling filing_version_id rejected (FK)', async () => {
          await expectSqlState(client, '23503', goodEvent, [
            'test-deal', crypto.randomUUID(), 0, 10, 'nda_signed', 'span', true, null, '0.0.0-test',
          ]);
        });

        await t2.test('event without _extractor_version rejected (not-null)', async () => {
          await expectSqlState(
            client,
            '23502',
            `insert into events (deal_id, filing_version_id, char_start, char_end, event_type,
               verbatim_span, hallucination_check_passed)
             values ('test-deal', $1, 0, 10, 'nda_signed', 'span', true)`,
            [version.id]
          );
        });

        await t2.test('inverted char span rejected (check)', async () => {
          await expectSqlState(client, '23514', goodEvent, [
            'test-deal', version.id, 100, 100, 'nda_signed', 'span', true, null, '0.0.0-test',
          ]);
        });

        await t2.test('negative char_start rejected (check)', async () => {
          await expectSqlState(client, '23514', goodEvent, [
            'test-deal', version.id, -1, 10, 'nda_signed', 'span', true, null, '0.0.0-test',
          ]);
        });

        await t2.test('guard failure without unverified_reason rejected (check)', async () => {
          await expectSqlState(client, '23514', goodEvent, [
            'test-deal', version.id, 200, 300, 'nda_signed', 'span', false, null, '0.0.0-test',
          ]);
        });

        await t2.test('guard failure with unverified_reason stored, not dropped', async () => {
          const { rows } = await client.query(goodEvent, [
            'test-deal', version.id, 200, 300, 'nda_signed', 'span',
            false, 'span_exceeds_800_chars', '0.0.0-test',
          ]);
          assert.ok(rows[0].id);
        });

        await t2.test('duplicate (filing_version_id, span, type) rejected (unique)', async () => {
          await expectSqlState(client, '23505', goodEvent, [
            'test-deal', version.id, 0, 100, 'nda_signed', 'span', true, null, '0.0.0-test',
          ]);
        });

        await t2.test('event_actors without valid event_id rejected (FK)', async () => {
          const {
            rows: [actor],
          } = await client.query(
            `insert into actors (canonical_name, actor_type) values ('Test Actor', 'law_firm') returning id`
          );
          await expectSqlState(
            client,
            '23503',
            `insert into event_actors (event_id, actor_id, role) values ($1, $2, 'target_legal_counsel')`,
            [crypto.randomUUID(), actor.id]
          );
        });

        await t2.test('storyline_embeddings enforces dim = vector length', async () => {
          const {
            rows: [storyline],
          } = await client.query(
            `insert into storylines (deal_id, rule_name, rule_version)
             values ('test-deal', 'test_rule', '0.0.0') returning id`
          );
          await client.query(
            `insert into storyline_embeddings (storyline_id, embedding_model, dim, embedding)
             values ($1, 'test-model', 3, '[1,2,3]'::vector)`,
            [storyline.id]
          );
          await client.query(`delete from storyline_embeddings where storyline_id = $1`, [storyline.id]);
          await expectSqlState(
            client,
            '23514',
            `insert into storyline_embeddings (storyline_id, embedding_model, dim, embedding)
             values ($1, 'test-model', 4, '[1,2,3]'::vector)`,
            [storyline.id]
          );
        });
      } finally {
        await client.query('rollback');
      }
    });
  } finally {
    await client.end();
  }
});
