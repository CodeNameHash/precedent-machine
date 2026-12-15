// WP8: query parse — deterministic fallback + LLM-parse merge behaviour.

const test = require('node:test');
const assert = require('node:assert');
const { fallbackParse, parseWithLlm, extractJson } = require('../lib/canon/parse');

test('fallbackParse maps a refusal question to stance require group', () => {
  const req = fallbackParse('How do we say the target refused to sign an NDA?');
  assert.strictEqual(req.intent, 'narrative');
  assert.ok(req.terms.includes('nda'));
  assert.ok(req.terms.includes('confidentiality')); // keyword expansion
  assert.strictEqual(req.require.length, 1);
  assert.ok(req.require[0].includes('declined'));
});

test('fallbackParse maps topic keywords to event types', () => {
  const req = fallbackParse('How do we state the rationale for forming a special committee?');
  assert.ok(req.event_types.includes('special_committee_formed'));
});

test('fallbackParse detects provision intent for clause questions', () => {
  const req = fallbackParse('How do we phrase a no-shop provision with a fiduciary out?');
  assert.strictEqual(req.intent, 'provision');
});

test('stance-neutral question has no require groups', () => {
  const req = fallbackParse('How do we describe the market check?');
  assert.deepStrictEqual(req.require, []);
});

test('extractJson handles fenced and prefixed replies', () => {
  assert.deepStrictEqual(extractJson('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepStrictEqual(extractJson('Here you go: {"a": 1}'), { a: 1 });
  assert.throws(() => extractJson('no json here'));
});

test('parseWithLlm unions LLM terms with deterministic terms and stance facets', async () => {
  const backend = {
    name: 'stub',
    complete: async () => JSON.stringify({
      intent: 'narrative',
      terms: ['exclusivity', 'bespoke'],
      event_types: ['exclusivity_requested'],
      stance_terms: ['declined', 'refused'],
      cohort: {},
    }),
  };
  const req = await parseWithLlm(backend, 'How do we say the board declined a request for exclusivity?');
  assert.ok(req.terms.includes('bespoke')); // LLM addition kept
  assert.ok(req.terms.includes('exclusivity'));
  assert.ok(req.require.some((g) => g.includes('declined'))); // LLM stance facet
  assert.deepStrictEqual(req.event_types, ['exclusivity_requested']);
  assert.strictEqual(req.parser, 'llm:stub');
});

test('parseWithLlm surfaces malformed replies (caller falls back)', async () => {
  const backend = { name: 'stub', complete: async () => 'sorry, cannot help' };
  await assert.rejects(() => parseWithLlm(backend, 'anything at all'));
});
