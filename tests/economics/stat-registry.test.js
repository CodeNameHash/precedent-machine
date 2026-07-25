// WP-V5-013c — stat_registry seed validation (no DB): rules parse in the
// exact II.9 vocabulary, implied FKs hold (stat_family → stat_families;
// denominator_semantics/status against the DDL check constraints), and every
// stat is Background-derivable (no PM-domain metrics).
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { loadStatRegistry, parseRule } = require('../../lib/resolve/comparability');

const SEED_PATH = path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'stat-registry.json');
const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));

test('seed loads and validates through the builder loader (rules parse, families resolve)', () => {
  const loaded = loadStatRegistry(SEED_PATH);
  assert.ok(loaded.stats.length >= 12 && loaded.stats.length <= 15, `v1 stat set is ~12-15, got ${loaded.stats.length}`);
});

test('every stat matches the DDL column contract (202607241001 stat_registry)', () => {
  const familyKeys = new Set(seed.stat_families.map((f) => f.key));
  const statKeys = new Set();
  for (const s of seed.stats) {
    assert.ok(s.stat_key && !statKeys.has(s.stat_key), `duplicate/missing stat_key ${s.stat_key}`);
    statKeys.add(s.stat_key);
    assert.ok(familyKeys.has(s.stat_family), `${s.stat_key}: family ${s.stat_family} not in stat_families (FK)`);
    assert.ok(['prevalence', 'distribution', 'median'].includes(s.denominator_semantics), `${s.stat_key}: denominator_semantics`);
    assert.ok(typeof s.eligibility_rule === 'string' && s.eligibility_rule.length, `${s.stat_key}: eligibility_rule not null`);
    assert.ok(s.normalization, `${s.stat_key}: normalization stated`);
    assert.ok(s.value_basis_policy, `${s.stat_key}: value_basis_policy stated`);
    assert.ok(s.rationale, `${s.stat_key}: one-line rationale for sign-off`);
    assert.ok(s.measure, `${s.stat_key}: numerator/measure documented`);
  }
  // Signed posture: every stat carries a REAL Ben sign-off, nothing approved on
  // his behalf. The set is dated because a signed measure can be revised by a
  // later ruling — exclusivity_declined_rate was re-signed on 2026-07-25 under
  // ruling A (M1 blocker B1), and pinning a single date would have forced the
  // publisher to either ship an unsigned change or leave the suite red. A stamp
  // outside this set still fails: the point is that Ben signed it, not that he
  // signed it on one particular day.
  const BEN_SIGN_OFFS = new Set(['ben/2026-07-24', 'ben/2026-07-25']);
  for (const s of seed.stats) {
    assert.ok(BEN_SIGN_OFFS.has(s.approved_by), `${s.stat_key}: approved_by must be a Ben sign-off, got ${s.approved_by}`);
    assert.equal(s.status, 'active', `${s.stat_key}: signed stats are active`);
    assert.ok(['active','proposed','retired'].includes(s.status), `${s.stat_key}: status must be a valid registry status`);
  }
});

test('every rule slot parses in the II.9 vocabulary — no improvised tokens', () => {
  for (const s of seed.stats) {
    for (const slot of ['eligibility_rule', 'applicability_rule', 'examined_rule']) {
      if (!s[slot]) continue;
      const terms = parseRule(s[slot]);
      assert.ok(terms.length >= 1, `${s.stat_key}.${slot}`);
      for (const t of terms) {
        assert.ok(
          ['all_deals', 'outcome_present', 'action_family_present', 'dates_resolved', 'track_count_known'].includes(t.kind),
          `${s.stat_key}.${slot}: unknown term kind ${t.kind}`
        );
      }
    }
  }
  // and the parser really rejects improvisation
  assert.throws(() => parseRule('deal_is_nice'), /unknown rule term/);
  assert.throws(() => parseRule('action_family_present(F99)'), /unknown/);
  assert.throws(() => parseRule(''), /empty rule/);
});

test('family tokens reference real F1-F16 families from the signed action-types seed', () => {
  const actionTypes = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'action_types.json'), 'utf8')
  );
  const seededFamilies = new Set(actionTypes.action_types.map((a) => (a.family || {}).id).filter(Boolean));
  seededFamilies.add('F5'); // reserved-empty after v1.1 merges (seed notes family_f5)
  for (const s of seed.stats) {
    for (const slot of ['eligibility_rule', 'applicability_rule', 'examined_rule']) {
      if (!s[slot]) continue;
      for (const t of parseRule(s[slot])) {
        if (t.kind === 'action_family_present') {
          assert.ok(seededFamilies.has(t.args[0]), `${s.stat_key}: family ${t.args[0]} not seeded`);
        }
      }
    }
  }
});

test('Background-derivable only: no stat encroaches on PM-domain merger-agreement metrics', () => {
  // PM owns go-shop percentages, fee sizes/tiers, specific performance,
  // fee-as-%-of-equity benchmarks (packet: 'no go-shop %, no fee tiers').
  const banned = /go[_-]?shop|termination[_-]?fee|reverse[_-]?fee|fee[_-]?(tier|size|pct|as[_-]?pct)|specific[_-]?performance|expense[_-]?reimbursement/i;
  for (const s of seed.stats) {
    const surface = [s.stat_key, s.eligibility_rule, s.applicability_rule, s.examined_rule, s.measure, s.normalization]
      .filter(Boolean)
      .join(' ');
    assert.ok(!banned.test(surface), `${s.stat_key}: references a PM-domain metric (${surface.match(banned)})`);
  }
});

test('the two worked-proof stats from the step-10 gate are present with the packet-specified rules', () => {
  const byKey = Object.fromEntries(seed.stats.map((s) => [s.stat_key, s]));
  const fcs = byKey.first_contact_to_signing_days;
  assert.ok(fcs);
  assert.equal(fcs.denominator_semantics, 'median');
  assert.equal(fcs.eligibility_rule, 'outcome_present(signed)');
  assert.equal(fcs.examined_rule, 'dates_resolved(first_contact, signing)');
  const egr = byKey.exclusivity_grant_rate;
  assert.ok(egr);
  assert.equal(egr.denominator_semantics, 'prevalence');
  assert.equal(egr.eligibility_rule, 'action_family_present(F4)');
});

test('per_share_economics family exists so the Kraft-style exclusion has a gate to act on', () => {
  assert.ok(seed.stat_families.some((f) => f.key === 'per_share_economics'));
  assert.ok(seed.stats.some((s) => s.stat_family === 'per_share_economics'));
});
