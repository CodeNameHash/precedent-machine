// Actor resolution tests: pseudonym scoping + match ladder (WP3 spec).

const test = require('node:test');
const assert = require('node:assert');

const { isPseudonym } = require('../lib/extract/constants');
const { matchActor, editDistance, actorTypeForRole } = require('../lib/extract/resolve-actors');

test('pseudonym detection: Party/Company letters, boards, unnamed directors', () => {
  assert.equal(isPseudonym('Party A'), true);
  assert.equal(isPseudonym('Party D'), true);
  assert.equal(isPseudonym('Company B'), true);
  assert.equal(isPseudonym('Board (Dyax)'), true);
  assert.equal(isPseudonym('Director (unnamed, Dyax)'), true);
  assert.equal(isPseudonym('Special Committee (SecureWorks)'), true);
  assert.equal(isPseudonym('Goldman Sachs'), false);
  assert.equal(isPseudonym('Party Animal Inc.'), false);
});

test('pseudonyms are deal-scoped: same alias in another deal does not match', () => {
  const actors = [
    { id: 'a1', canonical_name: 'Party X', is_pseudonym: true, deal_id: 'deal-prometheus' },
  ];
  const aliases = [
    { actor_id: 'a1', alias: 'Party X', alias_scope: 'deal', scope_id: 'deal-prometheus' },
  ];
  // Same deal: resolves.
  assert.equal(matchActor('Party X', 'deal-prometheus', actors, aliases).match, 'a1');
  // Different deal: must NOT resolve (SecureWorks "Party X" is a different actor).
  assert.equal(matchActor('Party X', 'deal-secureworks', actors, aliases).match, null);
});

test('exact canonical match is case/punctuation-insensitive', () => {
  const actors = [{ id: 'g1', canonical_name: 'Goldman Sachs', is_pseudonym: false, deal_id: null }];
  assert.equal(matchActor('goldman sachs', 'd1', actors, []).match, 'g1');
  assert.equal(matchActor("Goldman Sachs", 'd1', actors, []).method, 'canonical');
});

test('global alias match', () => {
  const actors = [{ id: 'g1', canonical_name: 'Goldman Sachs & Co. LLC', is_pseudonym: false, deal_id: null }];
  const aliases = [{ actor_id: 'g1', alias: 'Goldman Sachs', alias_scope: 'global', scope_id: null }];
  const r = matchActor('Goldman Sachs', 'd1', actors, aliases);
  assert.equal(r.match, 'g1');
  assert.equal(r.method, 'alias');
});

test('fuzzy near-match flags for review, never auto-merges', () => {
  const actors = [{ id: 'c1', canonical_name: 'Centerview', is_pseudonym: false, deal_id: null }];
  const r = matchActor('Centervew', 'd1', actors, []); // 1 edit away
  assert.equal(r.match, null);
  assert.equal(r.method, 'fuzzy');
  assert.equal(r.candidate.id, 'c1');
});

test('unrelated names produce no match and no fuzzy flag', () => {
  const actors = [{ id: 'c1', canonical_name: 'Centerview', is_pseudonym: false, deal_id: null }];
  const r = matchActor('Moelis', 'd1', actors, []);
  assert.equal(r.match, null);
  assert.equal(r.method, null);
});

test('editDistance early-exits above the cap', () => {
  assert.equal(editDistance('abc', 'abd', 2), 1);
  assert.ok(editDistance('completely', 'different!!', 2) > 2);
});

test('actorTypeForRole maps roles to actor types', () => {
  assert.equal(actorTypeForRole('target_financial_advisor', 'X'), 'financial_advisor');
  assert.equal(actorTypeForRole('bidder_legal_counsel', 'X'), 'law_firm');
  assert.equal(actorTypeForRole('target_regular_counsel', 'X'), 'law_firm');
  assert.equal(actorTypeForRole('conflicts_counsel', 'X'), 'law_firm');
  assert.equal(actorTypeForRole('director', 'X'), 'individual');
  assert.equal(actorTypeForRole('bidder', 'X'), 'company');
  assert.equal(actorTypeForRole('other', 'Party A'), 'company');
  assert.equal(actorTypeForRole(null, 'Board (Dyax)'), 'other');
});
