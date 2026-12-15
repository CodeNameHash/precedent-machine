#!/usr/bin/env node
// WP-V5-010 (step 5): load db/seeds/vocab/*.json into the II.1 registry
// tables, idempotently (upsert on key; re-running with unchanged seeds is a
// no-op, including vocab_versions stamping — one stamp per (kind, content
// hash)). Zero new dependencies: node stdlib + the existing lib/pg client.
//
// Registries loaded:
//   action_types.json           -> action_types
//   attributes.json             -> attribute_dimensions + attribute_registry
//   term-value-schemas.json     -> attribute_registry.value_schema (term_payload keys; F14 single dialect)
//   link_types.json             -> link_types
//   boundary_rules.json         -> boundary_rules
//
// concepts.json loads via scripts/gen-vocab-seed-sql.js (as status='proposed';
// activation is a later owner step); stat_registry has no seed yet (step 10).
//
// Never deletes: rows absent from the seeds (e.g. the 'open_world' sentinel
// minted by migration 202607241003) are left untouched — retirements are
// status flips in the seed files, not deletions (Principle 7).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SEED_DIR = path.join(__dirname, '..', 'db', 'seeds', 'vocab');

// F14 (Fable review fix pass) — SINGLE DIALECT: db/seeds/vocab/
// term-value-schemas.json is THE source of per-term-key value_schemas.
// The previously hardcoded BEN_VALUE_SCHEMAS object (a second, drifting
// dialect: string durations, a phantom 'tail'/'unit' spelling) is DELETED;
// in its place, a transcription assertion checks at load time that Ben's
// four §H worked examples are present in the file with their required
// sub-values under the file's field spellings (tail → tail_period; the
// unit axis rides amount.unit_options = usd | pct_of_equity; Ben's
// "standstill" example maps to the seeded key 'nda_standstill').
const BEN_H_EXAMPLE_FIELDS = {
  termination_fee: ['amount', 'trigger', 'tail_period', 'payer'],
  cvr: ['milestones', 'cap', 'transferability'],
  exclusivity: ['duration', 'extension_terms', 'auto_termination_triggers'],
  nda_standstill: ['duration', 'dadw_waiver', 'fall_away'],
};

function readSeed(file) {
  const raw = fs.readFileSync(path.join(SEED_DIR, file), 'utf8');
  return { json: JSON.parse(raw), hash: crypto.createHash('sha256').update(raw).digest('hex') };
}

// Load + verify the one value_schema source. Returns { schemas, json, hash }:
// schemas maps term_key -> the jsonb payload stored on attribute_registry
// ({display_label, fields}) — extraction prompts and IR dotted paths consume
// exactly these field names.
function loadTermValueSchemas() {
  const { json, hash } = readSeed('term-value-schemas.json');
  const schemas = {};
  for (const entry of json.term_value_schemas) {
    schemas[entry.term_key] = { display_label: entry.display_label, fields: entry.fields };
  }
  // Transcription assertion (replaces the deleted BEN_VALUE_SCHEMAS dialect):
  // Ben's §H worked examples must survive in the file, typed.
  for (const [key, requiredFields] of Object.entries(BEN_H_EXAMPLE_FIELDS)) {
    const schema = schemas[key];
    if (!schema) throw new Error(`term-value-schemas.json: §H example term key '${key}' missing`);
    const names = new Set(schema.fields.map((f) => f.name));
    for (const f of requiredFields) {
      if (!names.has(f)) throw new Error(`term-value-schemas.json: §H example '${key}' missing field '${f}'`);
    }
  }
  // F14 unit-token unification: the percent-of-equity token is 'pct_of_equity'
  // everywhere — the old 'pct_equity' spelling must not reappear.
  for (const [key, schema] of Object.entries(schemas)) {
    for (const f of schema.fields) {
      for (const u of f.unit_options || []) {
        if (u === 'pct_equity') throw new Error(`term-value-schemas.json: '${key}.${f.name}' uses retired unit token 'pct_equity' (use 'pct_of_equity')`);
      }
    }
  }
  return { schemas, json, hash };
}

// Stamp vocab_versions once per (kind, content hash); returns the version row
// id (existing or new). Idempotent by the v5_vocab_versions_kind_hash_uq index.
async function stampVocabVersion(client, kind, label, hash, notes) {
  const existing = await client.query(
    'select id from vocab_versions where kind = $1 and content_hash = $2',
    [kind, hash]
  );
  if (existing.rows.length) return { id: existing.rows[0].id, inserted: false };
  const { rows } = await client.query(
    `insert into vocab_versions (kind, label, content_hash, notes)
     values ($1, $2, $3, $4) returning id`,
    [kind, label, hash, notes]
  );
  return { id: rows[0].id, inserted: true };
}

async function loadActionTypes(client) {
  const { json, hash } = readSeed('action_types.json');
  for (const t of json.action_types) {
    await client.query(
      `insert into action_types
         (key, family, family_name, definition, directionality, display_label,
          status, pending_owner, added_in_version, evidence_note)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       on conflict (key) do update set
         family = excluded.family,
         family_name = excluded.family_name,
         definition = excluded.definition,
         directionality = excluded.directionality,
         display_label = excluded.display_label,
         status = excluded.status,
         pending_owner = excluded.pending_owner,
         added_in_version = excluded.added_in_version,
         evidence_note = excluded.evidence_note`,
      [
        t.key,
        t.family.id,
        t.family.name,
        t.definition,
        t.directionality,
        t.display_label,
        t.status,
        Boolean(t.pending_owner),
        t.added_in_version,
        t.evidence_note,
      ]
    );
  }
  const stamp = await stampVocabVersion(
    client, 'action_types', json.vocab_version, hash,
    `seed load: ${json.action_types.length} keys from db/seeds/vocab/action_types.json`
  );
  return { count: json.action_types.length, stamp };
}

async function loadAttributes(client) {
  const { json, hash } = readSeed('attributes.json');
  const tvs = loadTermValueSchemas();
  let rowCount = 0;
  let schemaCount = 0;
  for (const d of json.dimensions) {
    await client.query(
      `insert into attribute_dimensions (dimension, definition, status, pending_owner, applies_to)
       values ($1,$2,$3,$4,$5)
       on conflict (dimension) do update set
         definition = excluded.definition,
         status = excluded.status,
         pending_owner = excluded.pending_owner,
         applies_to = excluded.applies_to`,
      [d.dimension, d.definition, d.status, Boolean(d.pending_owner), d.applies_to || null]
    );
    for (const v of d.values) {
      const schema = d.dimension === 'term_payload' ? tvs.schemas[v.key] : undefined;
      const valueSchema = schema ? JSON.stringify(schema) : null;
      if (schema) schemaCount += 1;
      // value_schema: stamped from term-value-schemas.json (F14 single
      // dialect); never null out a schema present in the DB that the term
      // seed doesn't carry.
      await client.query(
        `insert into attribute_registry (dimension, key, display_label, definition, status, value_schema)
         values ($1,$2,$3,$4,$5,$6)
         on conflict (dimension, key) do update set
           display_label = excluded.display_label,
           definition = excluded.definition,
           status = excluded.status,
           value_schema = coalesce(excluded.value_schema, attribute_registry.value_schema)`,
        [d.dimension, v.key, v.display_label, v.definition || null, d.status, valueSchema]
      );
      rowCount += 1;
    }
  }
  const stamp = await stampVocabVersion(
    client, 'attributes', json.vocab_version, hash,
    `seed load: ${json.dimensions.length} dimensions / ${rowCount} keys from db/seeds/vocab/attributes.json (incl. §H value_schemas for ${schemaCount} term keys)`
  );
  // The value_schema source gets its own version stamp (F14: one dialect,
  // independently versioned).
  const tvsStamp = await stampVocabVersion(
    client, 'term_value_schemas', tvs.json.vocab_version, tvs.hash,
    `seed load: ${tvs.json.term_value_schemas.length} term schemas from db/seeds/vocab/term-value-schemas.json`
  );
  return { count: rowCount, stamp, tvsStamp };
}

async function loadLinkTypes(client) {
  const { json, hash } = readSeed('link_types.json');
  for (const l of json.link_types) {
    await client.query(
      `insert into link_types (key, definition, target_kind, display_label, status, recall_class)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (key) do update set
         definition = excluded.definition,
         target_kind = excluded.target_kind,
         display_label = excluded.display_label,
         status = excluded.status,
         recall_class = excluded.recall_class`,
      [l.key, l.definition, l.target_kind, l.display_label, l.status, l.recall_class]
    );
  }
  const stamp = await stampVocabVersion(
    client, 'link_types', json.vocab_version, hash,
    `seed load: ${json.link_types.length} keys from db/seeds/vocab/link_types.json`
  );
  return { count: json.link_types.length, stamp };
}

async function loadBoundaryRules(client) {
  const { json, hash } = readSeed('boundary_rules.json');
  for (const r of json.boundary_rules) {
    await client.query(
      `insert into boundary_rules (rule_id, adjacent_keys, rule_text, corpus_quote)
       values ($1,$2,$3,$4)
       on conflict (rule_id) do update set
         adjacent_keys = excluded.adjacent_keys,
         rule_text = excluded.rule_text,
         corpus_quote = excluded.corpus_quote`,
      [r.rule_id, r.adjacent_keys, r.rule_text, r.corpus_quote]
    );
  }
  const stamp = await stampVocabVersion(
    client, 'boundary_rules', json.vocab_version, hash,
    `seed load: ${json.boundary_rules.length} rules from db/seeds/vocab/boundary_rules.json`
  );
  return { count: json.boundary_rules.length, stamp };
}

async function main() {
  const { loadEnvLocal } = require('../lib/env');
  const { connectPg, hasDbCredentials } = require('../lib/pg');
  loadEnvLocal();
  if (!hasDbCredentials()) {
    console.error('No DB credentials (SUPABASE_DB_URL or SUPABASE_URL + SUPABASE_DB_PASSWORD).');
    process.exit(1);
  }
  const client = await connectPg();
  try {
    await client.query('begin');
    const results = {
      action_types: await loadActionTypes(client),
      attributes: await loadAttributes(client),
      link_types: await loadLinkTypes(client),
      boundary_rules: await loadBoundaryRules(client),
    };
    await client.query('commit');
    for (const [kind, r] of Object.entries(results)) {
      console.log(
        `${kind}: ${r.count} rows upserted; vocab_version ${r.stamp.inserted ? 'stamped ' + r.stamp.id : 'unchanged (' + r.stamp.id + ')'}`
      );
    }
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = { loadTermValueSchemas, BEN_H_EXAMPLE_FIELDS, main };
