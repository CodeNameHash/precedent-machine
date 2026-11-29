// WP-V5-014 — coverage_index counting rules (II.7 + the II.1 text_signature
// boundary).

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildCoverageIndex,
  buildCoverageMatrix,
  summarizeMatrix,
  matchesSignature,
  tokens,
  REASONS,
} = require('../../lib/publish/coverage');
const { planPublish } = require('../../lib/publish');
const { loadStatRegistry } = require('../../lib/resolve/comparability');
const { makeLedger, CONCEPTS, DEALS } = require('./fixtures');

const registry = loadStatRegistry();

test('coverage_index holds ONLY open-world and guard-failed spans', () => {
  const l = makeLedger();
  const rows = buildCoverageIndex(l.actions);
  assert.deepEqual(rows.map((r) => r.action_id).sort(), ['a6', 'a7']);
  for (const r of rows) assert.ok(REASONS.includes(r.reason));
  assert.equal(rows.find((r) => r.action_id === 'a6').reason, 'guard_failed');
  assert.equal(rows.find((r) => r.action_id === 'a7').reason, 'open_world');
});

test('a clean, guard-passing action never enters the coverage index', () => {
  const l = makeLedger();
  const rows = buildCoverageIndex(l.actions);
  assert.equal(rows.some((r) => r.action_id === 'a1'), false);
});

test('an action that is both open-world and guard-failed is filed once, under open_world', () => {
  const rows = buildCoverageIndex([
    { id: 'x', deal_id: 'D', action_type: 'open_world', guard_passed: false, verbatim_span: 'text here' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reason, 'open_world');
});

test('an empty span cannot answer a tsquery and is not indexed', () => {
  const rows = buildCoverageIndex([{ id: 'x', deal_id: 'D', action_type: 'open_world', guard_passed: true, verbatim_span: '  ' }]);
  assert.equal(rows.length, 0);
});

test('coverage_index rows are emitted in a deterministic order', () => {
  const l = makeLedger();
  const a = buildCoverageIndex(l.actions);
  const b = buildCoverageIndex([...l.actions].reverse());
  assert.deepEqual(a, b);
});

test('signature matching is plainto_tsquery semantics: AND within a term, OR across terms', () => {
  assert.equal(matchesSignature('the exclusivity period ended', ['exclusivity']), true);
  assert.equal(matchesSignature('the standstill provisions apply', ['standstill provisions']), true);
  assert.equal(matchesSignature('the standstill applies', ['standstill provisions']), false, 'all tokens of a term must be present');
  assert.equal(matchesSignature('nothing relevant', ['exclusivity', 'standstill']), false);
  assert.equal(matchesSignature('exclusivity here', []), false, 'an empty signature counts nothing');
  assert.deepEqual(tokens('The, Board-Met!'), ['the', 'board', 'met']);
});

test('the coverage matrix is one cell per (concept, deal) — 21x12 shape at corpus scale', () => {
  const l = makeLedger();
  const rows = buildCoverageIndex(l.actions);
  const matrix = buildCoverageMatrix(CONCEPTS, rows, new Map(), DEALS.map((d) => d.deal_id));
  assert.equal(matrix.length, CONCEPTS.length * DEALS.length);
  const keys = new Set(matrix.map((c) => `${c.concept_key}|${c.deal_id}`));
  assert.equal(keys.size, matrix.length, 'no duplicate cells');
});

test('text_signature drives ONLY the open_world/guard_failed counts, never matched', () => {
  const l = makeLedger();
  const rows = buildCoverageIndex(l.actions);
  // The concept's signature hits both coverage rows (both mention exclusivity),
  // but `matched` is supplied separately from the compiled predicate.
  const matched = new Map([
    ['exclusivity_granted_concept', { matched: new Map([['D-ONE', 1]]), date_fuzzy: new Map([['D-ONE', 0]]) }],
  ]);
  const matrix = buildCoverageMatrix(CONCEPTS, rows, matched, DEALS.map((d) => d.deal_id));
  const one = matrix.find((c) => c.deal_id === 'D-ONE');
  const two = matrix.find((c) => c.deal_id === 'D-TWO');
  assert.equal(one.matched, 1, 'matched comes from the typed predicate');
  assert.equal(one.open_world + one.guard_failed, 0, 'D-ONE has no coverage rows');
  assert.equal(two.matched, 0, 'a deal with no predicate match reports 0 matched, not a signature hit');
  assert.equal(two.guard_failed, 1, 'signature hit on the guard-failed span');
  assert.equal(two.open_world, 1, 'signature hit on the open-world span');
});

test('a concept whose signature matches nothing reports zeros, not silence', () => {
  const l = makeLedger();
  const rows = buildCoverageIndex(l.actions);
  const concepts = [{ key: 'nothing', status: 'active', version: 1, text_signature: ['zzzznotaword'] }];
  const matrix = buildCoverageMatrix(concepts, rows, new Map(), DEALS.map((d) => d.deal_id));
  assert.equal(matrix.length, DEALS.length);
  for (const c of matrix) {
    assert.equal(c.open_world, 0);
    assert.equal(c.guard_failed, 0);
    assert.equal(c.matched, 0);
  }
});

test('matrix totals add up', () => {
  const l = makeLedger();
  const rows = buildCoverageIndex(l.actions);
  const matrix = buildCoverageMatrix(CONCEPTS, rows, new Map(), DEALS.map((d) => d.deal_id));
  const s = summarizeMatrix(matrix);
  assert.equal(s.totals.cells, matrix.length);
  assert.equal(
    s.totals.guard_failed,
    matrix.reduce((n, c) => n + c.guard_failed, 0)
  );
});

test('planPublish carries the per-deal coverage slice into deal_summaries', () => {
  const plan = planPublish(makeLedger(), { registry });
  for (const s of plan.deal_summaries) {
    assert.equal(s.payload.coverage.by_concept.length, CONCEPTS.length);
    assert.ok(s.payload.coverage.note.includes('text_signature'));
  }
});
