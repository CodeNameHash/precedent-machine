// positions.stance derivation rules (lib/enrich/stance.js).
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { STANCE_VALUES, NULL_REASONS, TYPE_DEFAULT, deriveStance } = require('../../lib/enrich/stance');

const attributes = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'attributes.json'), 'utf8')
);

test('stance vocabulary is exactly the position_stance registry dimension (Principle 7)', () => {
  const dim = attributes.dimensions.find((d) => d.dimension === 'position_stance');
  assert.ok(dim, 'position_stance dimension missing from the seed registry');
  assert.deepStrictEqual(STANCE_VALUES.slice().sort(), dim.values.map((v) => v.key).sort());
});

test('every action-type default is a registry value', () => {
  for (const [type, stance] of Object.entries(TYPE_DEFAULT)) {
    assert.ok(STANCE_VALUES.includes(stance), `${type} -> ${stance}`);
  }
});

test('proposal_response_given takes its stance from the action valence', () => {
  assert.strictEqual(deriveStance({ action_type: 'proposal_response_given', valence: 'reject', value_text: 'x' }).stance, 'rejected');
  assert.strictEqual(deriveStance({ action_type: 'proposal_response_given', valence: 'counter', value_text: 'x' }).stance, 'countered');
  assert.strictEqual(deriveStance({ action_type: 'proposal_response_given', valence: 'accept', value_text: 'x' }).stance, 'granted');
});

test('a defer/absent response valence is a TYPED null, not a guessed stance', () => {
  const r = deriveStance({ action_type: 'proposal_response_given', valence: 'defer', value_text: 'x' });
  assert.strictEqual(r.stance, null);
  assert.strictEqual(r.reason, 'response_valence_indeterminate');
  assert.ok(NULL_REASONS[r.reason]);
});

test('deliberative contexts carry no default stance', () => {
  for (const t of ['board_met', 'special_committee_met', 'negotiation_session_held']) {
    const r = deriveStance({ action_type: t, valence: null, value_text: 'the board reviewed the proposed exchange ratio' });
    assert.strictEqual(r.stance, null, t);
    assert.strictEqual(r.reason, 'deliberative_no_speech_act');
  }
});

test('a fairness opinion is not a party stance', () => {
  const r = deriveStance({ action_type: 'fairness_opinion_delivered', valence: null, value_text: '$8.50 per share cash consideration' });
  assert.strictEqual(r.stance, null);
  assert.strictEqual(r.reason, 'advisory_not_a_party_stance');
});

test('a position with no owning action gets the no_owning_action reason', () => {
  const r = deriveStance({ action_type: null, valence: null, value_text: 'anything' });
  assert.strictEqual(r.stance, null);
  assert.strictEqual(r.reason, 'no_owning_action');
});

test('the flagship decline phrasings resolve to rejected / countered', () => {
  const cases = [
    ['board_met', 'Prometheus was not willing to enter into an exclusivity agreement', 'rejected'],
    ['negotiation_session_held', 'on an expedited but non-exclusive basis', 'rejected'],
    ['negotiation_session_held', 'with no exclusivity period during negotiations', 'rejected'],
    ['board_met', 'a month long period of exclusivity was longer than it was prepared to agree to if it would agree to exclusivity at all', 'countered'],
  ];
  for (const [type, text, want] of cases) {
    const r = deriveStance({ action_type: type, valence: null, value_text: text });
    assert.strictEqual(r.stance, want, `${text} -> ${r.stance}`);
    assert.ok(r.evidence, 'a lexical decision must record its evidence phrase');
  }
});

test('lexical evidence overrides the action-type default', () => {
  // a draft that refuses a term is not "proposed" just because it is a draft
  const r = deriveStance({ action_type: 'draft_exchanged', valence: null, value_text: 'did not accept the Marketing Period Proposal' });
  assert.strictEqual(r.stance, 'rejected');
  assert.strictEqual(deriveStance({ action_type: 'draft_exchanged', valence: null, value_text: 'accepted the RTF Proposal' }).stance, 'granted');
});

test('"was not withdrawn" inside a term condition is not a withdrawal', () => {
  const text = 'an alternative acquisition proposal was publicly disclosed and was not withdrawn as of such date';
  const r = deriveStance({ action_type: 'draft_exchanged', valence: null, value_text: text });
  assert.notStrictEqual(r.stance, 'withdrawn');
});

test('"recommended or accepted such offer" inside a standstill fall-away is not an acceptance rule hit', () => {
  const text = 'a one-year mutual standstill provision … if SkyWater or the SkyWater Board recommended or accepted such offer';
  const r = deriveStance({ action_type: 'document_executed', valence: null, value_text: text });
  assert.strictEqual(r.rule, 'type.term_in_force', 'should fall through to the executed-document default, not a lexical accept');
});

test('deliberative open-item deficiencies read as countered, draft descriptions do not', () => {
  const text = 'did not include an exception in the definition of Company Material Adverse Effect for regulatory matters';
  assert.strictEqual(deriveStance({ action_type: 'board_met', valence: null, value_text: text }).stance, 'countered');
  assert.strictEqual(deriveStance({ action_type: 'draft_exchanged', valence: null, value_text: text }).stance, 'proposed');
});

test('derivation never emits a non-registry stance', () => {
  const samples = ['countered with an 18% collar', 'the parties agreed to negotiate exclusively', 'rejected the collar concept', ''];
  for (const type of Object.keys(TYPE_DEFAULT).concat(['board_met', 'proposal_response_given'])) {
    for (const text of samples) {
      const r = deriveStance({ action_type: type, valence: 'reject', value_text: text });
      assert.ok(r.stance === null || STANCE_VALUES.includes(r.stance));
      if (r.stance === null) assert.ok(NULL_REASONS[r.reason], 'a null must carry a typed reason');
    }
  }
});
