#!/usr/bin/env node
// WP-V5-010 (step 5): load db/seeds/vocab/*.json into the II.1 registry
// tables, idempotently (upsert on key; re-running with unchanged seeds is a
// no-op, including vocab_versions stamping — one stamp per (kind, content
// hash)). Zero new dependencies: node stdlib + the existing lib/pg client.
//
// Registries loaded:
//   action_types.json   -> action_types
//   attributes.json     -> attribute_dimensions + attribute_registry
//   link_types.json     -> link_types
//   boundary_rules.json -> boundary_rules
//
// concepts.json is deliberately absent (deferred until concepts are signed
// against the Query IR); stat_registry has no seed yet (drafted in step 10).
//
// Never deletes: rows absent from the seeds (e.g. the 'open_world' sentinel
// minted by migration 202607241003) are left untouched — retirements are
// status flips in the seed files, not deletions (Principle 7).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SEED_DIR = path.join(__dirname, '..', 'db', 'seeds', 'vocab');

// Amendments §H (binding, decided by Ben): per-term-key typed value_schema.
// These four are Ben's own worked examples, transcribed; drafts for the
// remaining top ~15 term keys go to Ben for review alongside the concepts
// seed and are added to the seed files then — not invented here.
// Note: Ben's "standstill" example maps to the seeded term key
// 'nda_standstill' (the resolver registry's name for the standstill term).
const BEN_VALUE_SCHEMAS = {
  termination_fee: {
    includes: ['amount', 'unit', 'trigger', 'tail', 'payer'],
    fields: {
      amount: { type: 'number' },
      unit: { type: 'string', enum: ['usd', 'pct_of_equity'] },
      trigger: { type: 'string' },
      tail: { type: 'string' },
      payer: { type: 'string' },
    },
  },
  cvr: {
    includes: ['milestones', 'cap', 'transferability'],
    fields: {
      milestones: {
        type: 'array',
        items: {
          fields: {
            trigger: { type: 'string' },
            amount: { type: 'number' },
            deadline: { type: 'string' },
          },
        },
      },
      cap: { type: 'number' },
      transferability: { type: 'string' },
    },
  },
  exclusivity: {
    includes: ['duration', 'extension_terms', 'auto_termination_triggers'],
    fields: {
      duration: { type: 'string' },
      extension_terms: { type: 'string' },
      auto_termination_triggers: { type: 'array', items: { type: 'string' } },
    },
  },
  nda_standstill: {
    includes: ['duration', 'dadw_waiver', 'fall_away'],
    fields: {
      duration: { type: 'string' },
      dadw_waiver: { type: 'string' },
      fall_away: { type: 'string' },
    },
  },
};

function readSeed(file) {
  const raw = fs.readFileSync(path.join(SEED_DIR, file), 'utf8');
  return { json: JSON.parse(raw), hash: crypto.createHash('sha256').update(raw).digest('hex') };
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
  let rowCount = 0;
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
      const valueSchema =
        d.dimension === 'term_payload' && BEN_VALUE_SCHEMAS[v.key]
          ? JSON.stringify(BEN_VALUE_SCHEMAS[v.key])
          : null;
      // value_schema: stamp Ben's §H schemas where decided; never null out a
      // schema present in the DB that this seed doesn't carry.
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
    `seed load: ${json.dimensions.length} dimensions / ${rowCount} keys from db/seeds/vocab/attributes.json (incl. §H value_schemas for ${Object.keys(BEN_VALUE_SCHEMAS).length} term keys)`
  );
  return { count: rowCount, stamp };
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

module.exports = { BEN_VALUE_SCHEMAS, main };
