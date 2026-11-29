const test = require('node:test');
const assert = require('node:assert');

const { isEntity, resolveAffiliations, attributeSides } = require('../lib/ui/affiliation');

const qxo = { id: 'qxo', canonical_name: 'QXO, Inc.', actor_type: 'company', is_pseudonym: false };
const jacobs = { id: 'bj', canonical_name: 'Brad Jacobs', actor_type: 'company', is_pseudonym: false }; // extractor mislabels people as company
const essaid = { id: 'ie', canonical_name: 'Ihsan Essaid', actor_type: 'company', is_pseudonym: false };
const topbuild = { id: 'tb', canonical_name: 'TopBuild Corp.', actor_type: 'company', is_pseudonym: false };
const buck = { id: 'rb', canonical_name: 'Robert Buck', actor_type: 'company', is_pseudonym: false };
const partyA = { id: 'pa', canonical_name: 'Party A', actor_type: 'company', is_pseudonym: true };

function ev(id, actors, over = {}) {
  return {
    id,
    event_type: 'negotiation_meeting',
    date_start: '2026-01-10',
    verbatim_span: '',
    hallucination_check_passed: true,
    event_actors: actors.map(([actor, role, role_notes], i) => ({ id: `${id}-${i}`, actor, role, role_notes: role_notes || null })),
    ...over,
  };
}

test('isEntity: corp suffixes and pseudonyms are entities; Title Case names are people', () => {
  assert.equal(isEntity(qxo), true);
  assert.equal(isEntity(partyA), true);
  assert.equal(isEntity(jacobs), false);
  assert.equal(isEntity({ canonical_name: 'Mr. Kelman' }), false);
  assert.equal(isEntity({ canonical_name: 'Goldman Sachs & Co. LLC' }), true);
});

test('resolveAffiliations: role_notes possessive binds Jacobs to QXO', () => {
  const events = [
    ev('e1', [
      [jacobs, 'bidder', 'QXO’s Chairman and CEO'],
      [buck, 'target', 'TopBuild’s Chief Executive Officer'],
      [qxo, 'bidder'],
      [topbuild, 'target'],
    ]),
  ];
  const aff = resolveAffiliations(events);
  assert.equal(aff.get('bj'), 'qxo');
  assert.equal(aff.get('rb'), 'tb');
});

test('resolveAffiliations: co-occurrence binds a person to the single entity they bid with', () => {
  const events = [
    ev('e1', [
      [essaid, 'bidder'],
      [qxo, 'bidder'],
    ]),
    ev('e2', [
      [essaid, 'bidder'],
      [qxo, 'bidder'],
    ]),
  ];
  const aff = resolveAffiliations(events);
  assert.equal(aff.get('ie'), 'qxo');
});

test('resolveAffiliations: explicit affiliated_entity relationship wins', () => {
  const events = [ev('e1', [[jacobs, 'bidder'], [partyA, 'bidder'], [qxo, 'bidder']])];
  const rels = [{ relationship_type: 'affiliated_entity', actor_a_id: 'bj', actor_b_id: 'qxo' }];
  const aff = resolveAffiliations(events, rels, { bj: jacobs, qxo });
  assert.equal(aff.get('bj'), 'qxo');
});

test('attributeSides: majority vote with affiliation override and conflict flag', () => {
  const events = [
    ev('e1', [
      [jacobs, 'bidder', 'QXO’s Chairman and CEO'],
      [qxo, 'bidder'],
      [topbuild, 'target'],
    ]),
    // Jacobs narrated once alongside the target -> mixed votes, but the
    // affiliation override keeps him on the buyer side.
    ev('e2', [[jacobs, 'target']]),
    ev('e3', [[{ id: 'gs', canonical_name: 'Goldman Sachs' }, 'target_financial_advisor']]),
  ];
  const aff = resolveAffiliations(events);
  const sides = attributeSides(events, aff);
  assert.equal(sides.get('qxo').side, 'buyer');
  assert.equal(sides.get('tb').side, 'target');
  assert.equal(sides.get('gs').side, 'target');
  assert.equal(sides.get('bj').side, 'buyer');
  assert.equal(sides.get('bj').conflict, true); // mixed roles flagged, not hidden
});
