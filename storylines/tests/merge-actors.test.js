// Pure-function tests for the actor merge tool's duplicate detection.
// The DB mutation path is exercised manually (reference-only migration of
// event_actors / actor_relationships / actor_aliases inside one transaction).

const test = require('node:test');
const assert = require('node:assert');

const { detectDuplicateGroups, firmTokens } = require('../scripts/merge-actors');

const A = (id, canonical_name, actor_type = 'law_firm', extra = {}) => ({
  id, canonical_name, actor_type, is_pseudonym: false, deal_id: null, ...extra,
});

test('firmTokens drops generic suffixes', () => {
  assert.deepEqual(firmTokens('Cravath, Swaine & Moore LLP'), ['cravath', 'swaine', 'moore']);
  assert.deepEqual(firmTokens('Goldman Sachs & Co. LLC'), ['goldman', 'sachs']);
});

test('detects short firm name as dup of full firm name', () => {
  const groups = detectDuplicateGroups([
    A('1', 'Paul, Weiss'),
    A('2', 'Paul, Weiss, Rifkind, Wharton & Garrison LLP'),
    A('3', 'Jones Day'),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].canonical.id, '2');
  assert.deepEqual(groups[0].dups.map((d) => d.id), ['1']);
});

test('chains collapse to the longest name', () => {
  const groups = detectDuplicateGroups([
    A('1', 'Ropes'),
    A('2', 'Ropes & Gray'),
    A('3', 'Ropes & Gray LLP'),
  ]);
  // "Ropes & Gray LLP" and "Ropes & Gray" have identical distinctive tokens
  // after suffix-stripping, so 3 wins only via 1; 2 and 3 tie — the group
  // for the fullest token list must survive and no canonical may also be a dup.
  const dupIds = new Set(groups.flatMap((g) => g.dups.map((d) => d.id)));
  for (const g of groups) assert.ok(!dupIds.has(g.canonical.id));
  assert.ok(dupIds.has('1'));
});

test('does not cross actor types or match unrelated firms', () => {
  const groups = detectDuplicateGroups([
    A('1', 'Goldman Sachs', 'financial_advisor'),
    A('2', 'Goldman Sachs & Co. LLC', 'financial_advisor'),
    A('3', 'Goldman Sachs', 'law_firm'), // hypothetical type clash
    A('4', 'Morgan Stanley', 'financial_advisor'),
    A('5', 'Lazard', 'financial_advisor'),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].canonical.id, '2');
  assert.deepEqual(groups[0].dups.map((d) => d.id), ['1']);
});

test('ignores pseudonyms and non-firm actors', () => {
  const groups = detectDuplicateGroups([
    A('1', 'Party 1', 'company'),
    A('2', 'Party 1 Sub', 'company'),
    A('3', 'Board (Dyax)', 'individual', { is_pseudonym: true }),
  ]);
  assert.equal(groups.length, 0);
});
