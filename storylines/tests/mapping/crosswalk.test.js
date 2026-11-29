// WP-V5-011 — crosswalk completeness + seed validation. No DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  loadCrosswalk,
  loadSeeds,
  validateCrosswalk,
  WP1_ENUM_VALUES,
  V040_ADDITIONS,
  INTERMEDIATE_ADDITIONS,
  ALL_OLD_EVENT_TYPES,
  DISPOSITIONS,
} = require('../../lib/mapping/crosswalk');

const { crosswalk, seeds, validation } = loadCrosswalk({ lenient: true });

test('the 41-value scope is exactly wp1 schema + v0.4.0 additions', () => {
  assert.equal(WP1_ENUM_VALUES.length, 38);
  assert.equal(V040_ADDITIONS.length, 3);
  assert.equal(WP1_ENUM_VALUES.length + V040_ADDITIONS.length, 41);
  // two live values from intermediate migrations are additionally covered
  assert.deepEqual(INTERMEDIATE_ADDITIONS, ['exclusivity_requested', 'exclusivity_extended']);
  assert.equal(ALL_OLD_EVENT_TYPES.length, 43);
  assert.equal(new Set(ALL_OLD_EVENT_TYPES).size, 43);
});

test('crosswalk validates clean against the signed seeds', () => {
  assert.deepEqual(validation.errors, []);
  assert.ok(validation.ok);
});

test('every old enum value has exactly one disposition', () => {
  for (const oldType of ALL_OLD_EVENT_TYPES) {
    const entry = crosswalk.entries[oldType];
    assert.ok(entry, `missing entry for ${oldType}`);
    assert.ok(DISPOSITIONS.includes(entry.disposition), `${oldType}: bad disposition`);
    const flags = [entry.merge, entry.adjudication, entry.drop].filter(Boolean);
    assert.ok(flags.length <= 1, `${oldType}: multiple disposition flags`);
  }
  // no stray entries beyond the enum
  assert.deepEqual(
    Object.keys(crosswalk.entries).sort(),
    [...ALL_OLD_EVENT_TYPES].sort()
  );
});

test('disposition census matches the packet design', () => {
  const byDisposition = {};
  for (const [oldType, entry] of Object.entries(crosswalk.entries)) {
    (byDisposition[entry.disposition] ||= []).push(oldType);
  }
  assert.deepEqual(byDisposition.adjudication.sort(), ['announcement', 'outreach_by_target', 'process_paused']);
  assert.deepEqual(byDisposition.merge.sort(), ['draft_shared', 'indication_received']);
  assert.deepEqual(byDisposition.drop.sort(), ['activist_opposition_filed', 'counter_proxy_filed']);
  assert.equal(byDisposition.crosswalk.length, 36);
});

test('every crosswalk/merge target exists in action_types.json and every attr validates', () => {
  const keys = new Set(seeds.actionTypes.action_types.map((t) => t.key));
  for (const [oldType, entry] of Object.entries(crosswalk.entries)) {
    if (entry.disposition !== 'crosswalk' && entry.disposition !== 'merge') continue;
    assert.ok(keys.has(entry.action_type), `${oldType} -> ${entry.action_type} missing from seeds`);
    assert.notEqual(entry.action_type, 'open_world', `${oldType} may not target the sentinel`);
  }
  // attr validation is part of validateCrosswalk (already clean above); make
  // sure the validator actually rejects a bad value
  const broken = JSON.parse(JSON.stringify(crosswalk));
  broken.entries.comments_shared.attrs.document_stage = 'not_a_stage';
  const res = validateCrosswalk(broken, seeds);
  assert.ok(!res.ok);
  assert.ok(res.errors.some((e) => /document_stage='not_a_stage'/.test(e)));
});

test('validator rejects unknown targets, unknown attr keys and missing dispositions', () => {
  const seeds2 = loadSeeds();
  const broken = JSON.parse(JSON.stringify(crosswalk));
  broken.entries.board_meeting.action_type = 'no_such_type';
  broken.entries.litigation_filed.attrs = { made_up_attr: 'x' };
  delete broken.entries.negotiation_meeting;
  broken.entries.process_resumed.disposition = 'weird';
  const res = validateCrosswalk(broken, seeds2);
  assert.ok(!res.ok);
  assert.ok(res.errors.some((e) => /no_such_type/.test(e)));
  assert.ok(res.errors.some((e) => /made_up_attr/.test(e)));
  assert.ok(res.errors.some((e) => /missing entry for old event_type 'negotiation_meeting'/.test(e)));
  assert.ok(res.errors.some((e) => /process_resumed.*disposition/.test(e)));
});

test('drops are enumerated and justified', () => {
  const drops = Object.entries(crosswalk.entries).filter(([, e]) => e.disposition === 'drop');
  assert.deepEqual(drops.map(([k]) => k).sort(), ['activist_opposition_filed', 'counter_proxy_filed']);
  for (const [oldType, entry] of drops) {
    assert.ok(entry.rationale.length > 40, `${oldType}: drop must carry a real justification`);
    assert.ok(/zero corpus/i.test(entry.rationale), `${oldType}: justification must state zero-corpus evidence`);
    assert.ok(entry.open_world.candidates.length >= 1, `${oldType}: open-world candidates required`);
    assert.match(entry.open_world.proposed_family, /^F([1-9]|1[0-6])$/);
  }
});

test('adjudication entries carry pre-label rule candidates from boundary_rules.json', () => {
  const ruleIds = new Set(seeds.boundaryRules.boundary_rules.map((r) => r.rule_id));
  for (const oldType of ['process_paused', 'outreach_by_target', 'announcement']) {
    const entry = crosswalk.entries[oldType];
    assert.equal(entry.disposition, 'adjudication');
    assert.ok(entry.candidates.length >= 2);
    for (const c of entry.candidates) assert.ok(ruleIds.has(c.rule_ref), `${oldType}: ${c.rule_ref}`);
  }
});

test('interest family collapses to interest_disclosed/interest_cleared_or_recused with kind', () => {
  const expected = {
    director_conflict_disclosed: ['interest_disclosed', 'director_conflict'],
    director_conflict_cleared: ['interest_cleared_or_recused', 'director_conflict'],
    director_ownership_disclosed: ['interest_disclosed', 'ownership'],
    family_member_relationship_disclosed: ['interest_disclosed', 'family'],
    management_side_agreement_signed: ['interest_disclosed', 'side_agreement'],
    '280g_analysis_delivered': ['interest_disclosed', '280g'],
    contingent_payout_disclosed: ['interest_disclosed', 'contingent_payout'],
    related_party_agreement_disclosed: ['interest_disclosed', 'related_party'],
  };
  for (const [oldType, [target, kind]] of Object.entries(expected)) {
    const entry = crosswalk.entries[oldType];
    assert.equal(entry.action_type, target, oldType);
    assert.equal(entry.attrs.kind, kind, oldType);
    assert.ok(crosswalk.interest_kind_values.includes(kind));
  }
});

test('the §A collapses land where the amendments say', () => {
  assert.equal(crosswalk.entries.indication_received.action_type, 'ioi_submitted');
  assert.equal(crosswalk.entries.nda_signed.action_type, 'document_executed');
  assert.equal(crosswalk.entries.nda_signed.attrs.agreement_type, 'nda');
  assert.equal(crosswalk.entries.agreement_signed.action_type, 'document_executed');
  assert.equal(crosswalk.entries.agreement_signed.attrs.agreement_type, 'merger_agreement');
  assert.equal(crosswalk.entries.comments_shared.action_type, 'draft_exchanged');
  assert.equal(crosswalk.entries.comments_shared.attrs.document_stage, 'markup');
});

test('every entry carries a rationale and an amendment/taxonomy reference', () => {
  for (const [oldType, entry] of Object.entries(crosswalk.entries)) {
    assert.ok(entry.rationale && entry.rationale.trim().length > 0, oldType);
    assert.ok(entry.ref && entry.ref.trim().length > 0, oldType);
  }
});
