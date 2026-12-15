// WP-V5-010 (step 5) — no-DB portion of the packet proof suite.
// Validates that the signed seed files in db/seeds/vocab/ satisfy the v5 DDL
// shapes in migrations/202607241*_v5_*.sql WITHOUT a database: keys unique,
// enum-like values within the DDL check-constraint sets (parsed from the
// migration SQL, so DDL and test cannot drift apart), every action_types
// family in F1–F16, link seed target_kinds within the constraint list, and
// the §H value_schema stamping targets real term keys.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SEED_DIR = path.join(ROOT, 'db', 'seeds', 'vocab');
const MIG_DIR = path.join(ROOT, 'migrations');

const readSeed = (f) => JSON.parse(fs.readFileSync(path.join(SEED_DIR, f), 'utf8'));
const readMigration = (f) => fs.readFileSync(path.join(MIG_DIR, f), 'utf8');

const MIGRATIONS = {
  registries: '202607241001_v5_registries.sql',
  lineage: '202607241002_v5_lineage.sql',
  actions: '202607241003_v5_actions.sql',
  tracks: '202607241004_v5_tracks_phases.sql',
  parties: '202607241005_v5_parties_econ_facts.sql',
  serving: '202607241006_v5_serving.sql',
};

// Extract the quoted-literal set of the first `in (...)` list that follows a
// named constraint in the migration SQL.
function checkSet(sql, constraintName) {
  const at = sql.indexOf(constraintName);
  assert.notStrictEqual(at, -1, `constraint ${constraintName} not found in DDL`);
  const rest = sql.slice(at);
  const inAt = rest.search(/\bin\s*\(/);
  assert.notStrictEqual(inAt, -1, `no in-list after constraint ${constraintName}`);
  const open = rest.indexOf('(', inAt);
  let depth = 0;
  let end = -1;
  for (let i = open; i < rest.length; i += 1) {
    if (rest[i] === '(') depth += 1;
    else if (rest[i] === ')') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  assert.notStrictEqual(end, -1, `unbalanced in-list for ${constraintName}`);
  const values = [...rest.slice(open, end + 1).matchAll(/'([^']*)'/g)].map((m) => m[1]);
  assert.ok(values.length > 0, `empty in-list for ${constraintName}`);
  return new Set(values);
}

function assertUnique(items, label) {
  const seen = new Set();
  for (const k of items) {
    assert.ok(!seen.has(k), `duplicate ${label}: ${k}`);
    seen.add(k);
  }
}

function assertWithin(values, allowed, label) {
  for (const v of values) {
    assert.ok(allowed.has(v), `${label} '${v}' not in check-constraint set {${[...allowed].join(', ')}}`);
  }
}

const F_SET = new Set(Array.from({ length: 16 }, (_, i) => `F${i + 1}`));

// ---------------------------------------------------------------- registries DDL

test('registries DDL: family check set is exactly F1–F16 (nullable only for the sentinel)', () => {
  const sql = readMigration(MIGRATIONS.registries);
  const families = checkSet(sql, 'v5_action_types_family_chk');
  assert.deepStrictEqual([...families].sort(), [...F_SET].sort());
  assert.match(sql, /family is null or family in/, 'family must stay nullable for the open_world sentinel');
});

test('registries DDL: status sets are {active, proposed, retired} everywhere', () => {
  const sql = readMigration(MIGRATIONS.registries);
  for (const name of [
    'v5_action_types_status_chk',
    'v5_link_types_status_chk',
    'v5_attribute_dimensions_status_chk',
    'v5_attribute_registry_status_chk',
    'v5_boundary_rules_status_chk',
    'v5_concepts_status_chk',
    'v5_stat_registry_status_chk',
  ]) {
    assert.deepStrictEqual([...checkSet(sql, name)].sort(), ['active', 'proposed', 'retired']);
  }
});

// -------------------------------------------------------------- action_types seed

test('action_types seed: 84 unique keys, every family in F1–F16, values within DDL sets', () => {
  const sql = readMigration(MIGRATIONS.registries);
  const seed = readSeed('action_types.json');
  const keys = seed.action_types.map((t) => t.key);
  assertUnique(keys, 'action_types key');
  assert.strictEqual(keys.length, 84,
    'seed README/amendments §H fix: 76 − 7 + 9 = 78 keys, + 6 added by taxonomy v1.4 = 84');

  // v1.4 (APPROVED verbatim by Ben 2026-07-24): the six new types, in their
  // approved families, all active and stamped added_in_version=v1.4.
  const V14_TYPES = {
    diligence_information_provided: 'F6',
    process_update_given: 'F3',
    consortium_permission_conveyed: 'F9',
    financing_support_provided: 'F14',
    bid_solicited: 'F3',
    shareholder_engagement_conducted: 'F16',
  };
  for (const [key, family] of Object.entries(V14_TYPES)) {
    const t = seed.action_types.find((x) => x.key === key);
    assert.ok(t, `v1.4 type '${key}' missing from the seed`);
    assert.strictEqual(t.family.id, family, `v1.4 type '${key}' is in the wrong family`);
    assert.strictEqual(t.status, 'active', `v1.4 type '${key}' must be active`);
    assert.strictEqual(t.added_in_version, 'v1.4', `v1.4 type '${key}' must stamp added_in_version`);
  }

  const familySet = checkSet(sql, 'v5_action_types_family_chk');
  const statusSet = checkSet(sql, 'v5_action_types_status_chk');
  const dirSet = checkSet(sql, 'v5_action_types_directionality_chk');
  for (const t of seed.action_types) {
    assert.ok(F_SET.has(t.family.id), `family ${t.family.id} (key ${t.key}) outside F1–F16`);
    assert.ok(familySet.has(t.family.id), `family ${t.family.id} outside DDL check set`);
    assert.ok(statusSet.has(t.status), `status ${t.status} (key ${t.key}) outside DDL check set`);
    assert.ok(dirSet.has(t.directionality), `directionality ${t.directionality} (key ${t.key}) outside DDL check set`);
    assert.ok(t.definition && t.definition.length > 0, `key ${t.key} missing definition (column is NOT NULL)`);
    assert.ok(t.display_label && t.display_label.length > 0, `key ${t.key} missing display_label (amendments §C item 21)`);
    // pending_owner may be absent (loader coerces via Boolean(); DDL default false)
    assert.ok(t.pending_owner === undefined || typeof t.pending_owner === 'boolean',
      `key ${t.key} pending_owner must be boolean when present`);
  }
});

test('action_types seed: does not collide with the open_world structural sentinel', () => {
  const seed = readSeed('action_types.json');
  assert.ok(!seed.action_types.some((t) => t.key === 'open_world'),
    "'open_world' is minted by migration 202607241003, not the seeds");
  assert.match(readMigration(MIGRATIONS.actions), /'open_world'/, 'sentinel insert missing from actions migration');
});

// ---------------------------------------------------------------- link_types seed

test('link_types seed: 13 unique keys incl. the II.1 list; target_kind/recall within DDL sets', () => {
  const sql = readMigration(MIGRATIONS.registries);
  const seed = readSeed('link_types.json');
  const keys = seed.link_types.map((l) => l.key);
  assertUnique(keys, 'link_types key');
  const II1_KEYS = [
    'responds_to', 'supersedes', 'triggered_by', 'implements', 'concurrent_with',
    'part_of', 'matches', 'conditioned_on', 'withdraws_from', 'terminates',
    'expires', 'retells', 'cites_agreement',
  ];
  assert.deepStrictEqual(keys.slice().sort(), II1_KEYS.slice().sort());

  const kindSet = checkSet(sql, 'v5_link_types_target_kind_chk');
  assert.deepStrictEqual([...kindSet].sort(), ['action', 'agreement', 'process', 'track']);
  const recallSet = checkSet(sql, 'v5_link_types_recall_class_chk');
  const statusSet = checkSet(sql, 'v5_link_types_status_chk');
  for (const l of seed.link_types) {
    assert.ok(kindSet.has(l.target_kind), `link ${l.key} target_kind '${l.target_kind}' outside DDL set`);
    assert.ok(recallSet.has(l.recall_class), `link ${l.key} recall_class outside DDL set`);
    assert.ok(statusSet.has(l.status), `link ${l.key} status outside DDL set`);
    assert.ok(l.definition && l.display_label, `link ${l.key} missing definition/display_label`);
  }
});

test('action_links DDL: one-non-null-target check covers every link_types target_kind', () => {
  const sql = readMigration(MIGRATIONS.actions);
  const targetChk = sql.slice(sql.indexOf('v5_action_links_one_target_chk'));
  for (const kind of ['action', 'track', 'agreement', 'process']) {
    assert.match(targetChk, new RegExp(`target_kind = '${kind}'`), `target check missing arm for '${kind}'`);
  }
  assert.match(sql, /foreign key \(link_type, target_kind\) references link_types\(key, target_kind\)/,
    'composite FK binding target_kind to link_types is required');
});

// ---------------------------------------------------------------- attributes seed

test('attributes seed: unique dimensions and per-dimension keys; statuses within DDL set', () => {
  const sql = readMigration(MIGRATIONS.registries);
  const seed = readSeed('attributes.json');
  const statusSet = checkSet(sql, 'v5_attribute_dimensions_status_chk');
  assertUnique(seed.dimensions.map((d) => d.dimension), 'attribute dimension');
  for (const d of seed.dimensions) {
    assert.ok(statusSet.has(d.status), `dimension ${d.dimension} status outside DDL set`);
    assertUnique(d.values.map((v) => v.key), `attribute key in ${d.dimension}`);
    for (const v of d.values) {
      assert.ok(v.display_label && v.display_label.length > 0,
        `${d.dimension}.${v.key} missing display_label (amendments §C item 21)`);
    }
  }
});

test('attributes seed: v1.1 amendment content is present (§C items 15–16, item 35)', () => {
  const seed = readSeed('attributes.json');
  const dim = (name) => seed.dimensions.find((d) => d.dimension === name);
  const channel = dim('channel').values.map((v) => v.key);
  assert.ok(channel.includes('sec_filing') && channel.includes('regulatory_submission'),
    'channel must split filing into sec_filing + regulatory_submission (item 15)');
  assert.ok(!channel.includes('filing'), "legacy 'filing' channel value must not be seeded");
  assert.ok(dim('response_valence').values.some((v) => v.key === 'ignored'),
    "response_valence must include 'ignored' (item 16)");
  assert.ok(dim('term_payload').values.some((v) => v.key === 'dadw_waiver'),
    'term registry must include dadw_waiver (item 35)');
  assert.strictEqual(dim('posture').values.length, 17, '17-key posture registry incl. exclusivity_demand');
});

test('attributes seed: v1.4 additions are present, scoped, and value-complete', () => {
  const seed = readSeed('attributes.json');
  const actionKeys = new Set(readSeed('action_types.json').action_types.map((t) => t.key));
  const dim = (name) => seed.dimensions.find((d) => d.dimension === name);

  // New dimensions: expected value sets and the types they are scoped to.
  const V14_DIMENSIONS = {
    session_kind: {
      values: ['management_presentation', 'site_visit', 'expert_session', 'negotiation_adjacent', 'other'],
      applies_to: ['diligence_session_held'],
    },
    deadline_subject: {
      values: ['revised_proposal', 'final_bids', 'ioi', 'signing', 'response', 'exclusivity_expiry', 'other'],
      applies_to: ['deadline_imposed', 'deadline_lapsed'],
    },
    deadline_bindingness: { values: ['firm', 'soft'], applies_to: ['deadline_imposed', 'deadline_lapsed'] },
    withdrawal_mode: { values: ['stated', 'lapsed'], applies_to: ['party_withdrew_from_process', 'bid_withdrawn'] },
    decline_mode: { values: ['stated', 'silent'], applies_to: ['interest_declined_at_outreach'] },
    permission_outcome: { values: ['granted', 'denied', 'proposed'], applies_to: ['consortium_permission_conveyed'] },
    substance: { values: ['generic', 'specific'], applies_to: ['approach_made'] },
    reverse: { values: ['true', 'false'], applies_to: ['diligence_request_issued'] },
    on_behalf_of: { values: ['board', 'committee', 'management'], applies_to: null },
    // free-text dimensions carry no registry keys (reengagement_timeline precedent)
    board_impression: { values: [], applies_to: ['board_met', 'special_committee_met'] },
    deadline_date: { values: [], applies_to: ['deadline_imposed', 'deadline_lapsed'] },
  };
  for (const [name, spec] of Object.entries(V14_DIMENSIONS)) {
    const d = dim(name);
    assert.ok(d, `v1.4 dimension '${name}' missing from the seed`);
    assert.strictEqual(d.added_in_version, 'v1.4', `dimension '${name}' must stamp added_in_version`);
    assert.deepStrictEqual(d.values.map((v) => v.key).sort(), spec.values.slice().sort(),
      `dimension '${name}' value set does not match the approved v1.4 list`);
    if (spec.values.length === 0) {
      assert.strictEqual(d.value_type, 'text', `free-text dimension '${name}' must declare value_type=text`);
    }
    if (spec.applies_to) {
      assert.deepStrictEqual(d.applies_to, spec.applies_to, `dimension '${name}' scope mismatch`);
      for (const k of d.applies_to) {
        assert.ok(actionKeys.has(k), `dimension '${name}' scoped to unseeded action type '${k}'`);
      }
    }
  }

  // Value additions to existing dimensions.
  const has = (d, k) => dim(d).values.some((v) => v.key === k);
  for (const k of ['commercial_partnership', 'management_change']) {
    assert.ok(has('statement_subject', k), `statement_subject must include v1.4 value '${k}'`);
  }
  for (const k of ['capability', 'partner_unavailable']) {
    assert.ok(has('cause', k), `cause must include v1.4 value '${k}'`);
  }
  assert.ok(has('term_payload', 'failed_deal_economic_interest'),
    'term registry must include failed_deal_economic_interest (v1.4 addendum item 12)');

  // FTC-clearance routing needed no new vocab: the existing type must still be there.
  assert.ok(actionKeys.has('regulatory_clearance_received'),
    'FTC clearance routes to the existing regulatory_clearance_received type — it must stay seeded');
});

test('concepts seed: reject_but_engage is the co-emitted pair, both branches gated', () => {
  const { validate } = require('../../lib/query-ir/validate.js');
  const concepts = readSeed('concepts.json').concepts;
  const c = concepts.find((x) => x.key === 'reject_but_engage');
  assert.ok(c, 'v1.4 concept reject_but_engage missing from the seed');
  assert.strictEqual(c.status, 'proposed', 'reject_but_engage ships proposed; activation is an owner step');
  assert.strictEqual(c.version, 'v1.4');
  const result = validate(c.compiled_predicate);
  assert.deepStrictEqual(result.errors, [], 'reject_but_engage predicate must validate clean');
  assert.strictEqual(result.ok, true);
  const branches = c.compiled_predicate.select.union;
  assert.strictEqual(branches.length, 2, 'both sides of the pair are returned');
  for (const b of branches) {
    assert.ok(b.requires_prior, 'neither branch may match on its own');
    assert.strictEqual(b.requires_prior.link_type, 'concurrent_with',
      'the pair is joined by concurrent_with (co-emission), not responds_to');
  }
});

test('§H value_schemas: single dialect from term-value-schemas.json (F14), targeting real term keys', () => {
  const loader = require('../../scripts/load-vocab-seeds.js');
  assert.strictEqual(loader.BEN_VALUE_SCHEMAS, undefined,
    'F14: the hardcoded BEN_VALUE_SCHEMAS dialect must stay deleted — term-value-schemas.json is THE source');
  const { schemas } = loader.loadTermValueSchemas();
  const seed = readSeed('attributes.json');
  const termKeys = new Set(
    seed.dimensions.find((d) => d.dimension === 'term_payload').values.map((v) => v.key)
  );
  // every schematized key is a real seeded term key, with a typed closed field set
  for (const [key, schema] of Object.entries(schemas)) {
    assert.ok(termKeys.has(key), `value_schema key '${key}' is not a seeded term key`);
    assert.ok(Array.isArray(schema.fields) && schema.fields.length > 0,
      `schema for ${key} must carry a closed, non-empty field set`);
    for (const f of schema.fields) {
      assert.ok(f.name && f.type, `schema for ${key}: field '${f.name || '?'}' untyped`);
      assert.ok(['numeric', 'text', 'date', 'enum', 'bool', 'array'].includes(f.type),
        `schema for ${key}.${f.name}: unknown type '${f.type}'`);
    }
  }
  // Ben's four §H worked examples transcribed (loadTermValueSchemas asserts
  // this at load; re-checked here against the exported field map)
  for (const [key, fields] of Object.entries(loader.BEN_H_EXAMPLE_FIELDS)) {
    const names = new Set(schemas[key].fields.map((f) => f.name));
    for (const f of fields) assert.ok(names.has(f), `§H example ${key} missing field '${f}'`);
  }
  // F14: unified percent-of-equity unit token; the retired spelling is banned
  const rawTvs = fs.readFileSync(path.join(SEED_DIR, 'term-value-schemas.json'), 'utf8');
  assert.ok(!rawTvs.includes('"pct_equity"'), "retired unit token 'pct_equity' must not reappear");
  assert.ok(rawTvs.includes('"pct_of_equity"'), "unified unit token 'pct_of_equity' must be present");
  // F12: aggregate_value schema {amount, amount_high nullable, unit usd, components_note}
  const agg = schemas.aggregate_value;
  assert.ok(agg, 'F12: aggregate_value schema must exist');
  const aggByName = Object.fromEntries(agg.fields.map((f) => [f.name, f]));
  assert.deepStrictEqual(aggByName.amount.unit_options, ['usd']);
  assert.strictEqual(aggByName.amount.required, true);
  assert.strictEqual(aggByName.amount_high.required, false, 'amount_high is nullable');
  assert.strictEqual(aggByName.components_note.type, 'text');
  // F13: special dividend payer on consideration_mix
  const mixPayer = schemas.consideration_mix.fields.find((f) => f.name === 'special_dividend_payer');
  assert.ok(mixPayer, 'F13: consideration_mix must carry special_dividend_payer');
  assert.deepStrictEqual(mixPayer.enum_values.slice().sort(), ['acquirer', 'sponsor', 'target']);
  // F14 normalizations: exclusivity.duration numeric days; dadw_waiver bool documented
  const exDuration = schemas.exclusivity.fields.find((f) => f.name === 'duration');
  assert.strictEqual(exDuration.type, 'numeric');
  assert.deepStrictEqual(exDuration.unit_options, ['days'], 'exclusivity.duration is days-only');
  const dadw = schemas.nda_standstill.fields.find((f) => f.name === 'dadw_waiver');
  assert.strictEqual(dadw.type, 'bool');
  assert.ok(dadw.description && dadw.description.length > 0, 'dadw_waiver bool semantics must be documented');
  assert.match(readMigration(MIGRATIONS.registries), /value_schema jsonb/,
    'attribute_registry must carry value_schema jsonb (amendments §H)');
});

// ------------------------------------------------------------- boundary_rules seed

test('boundary_rules seed: unique rule ids; adjacent_keys all resolve to seeded action types', () => {
  const rules = readSeed('boundary_rules.json').boundary_rules;
  const actionKeys = new Set(readSeed('action_types.json').action_types.map((t) => t.key));
  assertUnique(rules.map((r) => r.rule_id), 'boundary rule_id');
  for (const r of rules) {
    assert.ok(r.rule_text && r.rule_text.length > 0, `${r.rule_id} missing rule_text`);
    assert.ok(Array.isArray(r.adjacent_keys) && r.adjacent_keys.length > 0, `${r.rule_id} has no adjacent_keys`);
    for (const k of r.adjacent_keys) {
      assert.ok(actionKeys.has(k), `${r.rule_id} adjacent key '${k}' is not a seeded action type`);
    }
  }
});

// --------------------------------------------------- structural sets in later DDL

test('lineage DDL: pipeline stage / receipt status / l2 cause sets match II.8 + II.2', () => {
  const sql = readMigration(MIGRATIONS.lineage);
  assert.deepStrictEqual([...checkSet(sql, 'v5_pipeline_runs_stage_chk')].sort(), [
    'classify', 'extract', 'fetch', 'locate', 'normalize', 'overlay_apply', 'publish', 'resolve',
  ]);
  assert.deepStrictEqual([...checkSet(sql, 'v5_pipeline_runs_status_chk')].sort(),
    ['begun', 'failed', 'ok', 'partial']);
  assert.deepStrictEqual([...checkSet(sql, 'v5_l2_revisions_cause_chk')].sort(),
    ['overlay', 'promotion', 'resolver']);
  for (const col of ['git_ref', 'consumed_paragraph_ids', 'normalized_text_hash', 'normalizer_version', 'chain_exception']) {
    assert.match(sql, new RegExp(col), `lineage migration missing ${col}`);
  }
});

test('tracks DDL: track_phases phase set is exactly the II.4 list; certainty is firm|fuzzy|open', () => {
  const sql = readMigration(MIGRATIONS.tracks);
  assert.deepStrictEqual([...checkSet(sql, 'v5_track_phases_phase_chk')].sort(), [
    'amended', 'bidding', 'contacted', 'declined', 'dormant', 'exclusive',
    'nda_diligence', 'negotiating_documents', 'pre_contact', 'signed',
    'terminated', 'topping_period', 'withdrawn',
  ]);
  assert.deepStrictEqual([...checkSet(sql, 'v5_track_phases_certainty_chk')].sort(),
    ['firm', 'fuzzy', 'open']);
  assert.deepStrictEqual([...checkSet(sql, 'v5_deal_phases_phase_chk')].sort(), [
    'announced_process', 'concluded_standalone', 'contested_post_signing',
    'paused', 'quiet_exploration', 'signed',
  ]);
});

test('parties DDL: comparability typed reasons, kinds, and overlay closed list match II.5/II.6/II.9', () => {
  const sql = readMigration(MIGRATIONS.parties);
  assert.deepStrictEqual([...checkSet(sql, 'v5_comparability_reason_chk')].sort(), [
    'ambiguous_denominator', 'ambiguous_time_basis', 'deal_specific',
    'missing_canonical_identity', 'mixed_value_basis', 'not_legally_comparable',
    'thin_extraction', 'unstructured_source', 'unvalidated_filing_path',
  ]);
  assert.deepStrictEqual([...checkSet(sql, 'v5_comparability_status_chk')].sort(),
    ['comparable', 'excluded', 'missing_basis', 'source_specific']);
  assert.deepStrictEqual([...checkSet(sql, 'v5_party_relationships_kind_chk')].sort(), [
    'activist', 'board_member', 'family', 'financial_advisor', 'holder',
    'ma_counsel', 'management', 'prior_engagement', 'regular_counsel', 'specialty_counsel',
  ]);
  assert.deepStrictEqual([...checkSet(sql, 'v5_edit_overlays_target_table_chk')].sort(), [
    'action_participants', 'actions', 'deals_local', 'party_relationships',
    'positions', 'postures', 'tracks',
  ]);
  assert.deepStrictEqual([...checkSet(sql, 'v5_consideration_packages_value_basis_chk')].sort(),
    ['implied_at_reference', 'nominal', 'npv']);
});

test('actions/serving DDL: triage, date_kind, and coverage reason sets are the specified closed lists', () => {
  const actionsSql = readMigration(MIGRATIONS.actions);
  assert.deepStrictEqual([...checkSet(actionsSql, 'v5_actions_date_kind_chk')].sort(),
    ['contained', 'interval', 'stated', 'unresolved']);
  assert.deepStrictEqual([...checkSet(actionsSql, 'v5_open_world_candidates_triage_chk')].sort(),
    ['parked', 'promoted', 'queued', 'rejected']);
  assert.deepStrictEqual([...checkSet(actionsSql, 'v5_action_participants_role_chk')].sort(),
    ['actor', 'counterparty', 'on_behalf_of', 'present', 'subject']);
  const servingSql = readMigration(MIGRATIONS.serving);
  assert.deepStrictEqual([...checkSet(servingSql, 'v5_coverage_index_reason_chk')].sort(),
    ['guard_failed', 'open_world']);
});

// --------------------------------------------------------------- house-rule sweeps

test('v5 migrations are additive: no DROP TABLE / DROP COLUMN / ALTER TYPE narrowing in the up series', () => {
  for (const file of Object.values(MIGRATIONS)) {
    const sql = readMigration(file).toLowerCase();
    assert.ok(!/drop\s+table/.test(sql), `${file} drops a table`);
    assert.ok(!/drop\s+column/.test(sql), `${file} drops a column`);
    assert.ok(!/alter\s+type/.test(sql), `${file} touches an enum type (Principle 7: registries, not enums)`);
    assert.ok(!/create\s+type/.test(sql), `${file} creates an enum type (Principle 7)`);
  }
});

test('every v5 table enables RLS (house service-role posture)', () => {
  for (const file of Object.values(MIGRATIONS)) {
    const sql = readMigration(file);
    const created = [...sql.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]);
    for (const table of created) {
      assert.match(sql, new RegExp(`alter table ${table} enable row level security`),
        `${file}: table ${table} missing RLS enable`);
    }
  }
});

test('rollback series exists: one down file per up migration, outside the runner glob', () => {
  const downDir = path.join(MIG_DIR, '202607241900_v5_down');
  for (const file of Object.values(MIGRATIONS)) {
    const down = file.replace(/\.sql$/, '.down.sql');
    assert.ok(fs.existsSync(path.join(downDir, down)), `missing down migration ${down}`);
  }
  // the runner applies migrations/*.sql only (no recursion) — the down dir
  // must not itself be a .sql file the runner would pick up
  assert.ok(fs.statSync(downDir).isDirectory());
});
