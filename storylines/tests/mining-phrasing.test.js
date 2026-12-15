// WP5 Level 3: word-bigram domain LM with leave-one-out scoring surfaces
// the genuinely odd span in a sea of boilerplate.

const test = require('node:test');
const assert = require('node:assert');
const { tokenize, scoreCorpus, trainModel, scoreSpan } = require('../lib/mining/phrasing');

const BOILERPLATE = [
  'On January 15, 2024, the board of directors held a meeting to discuss the proposed transaction.',
  'On February 2, 2024, the board of directors held a meeting to discuss the proposed transaction.',
  'On March 9, 2024, the board of directors held a meeting to review the terms of the merger agreement.',
  'On April 1, 2024, the board of directors held a meeting to discuss the proposed transaction with its advisors.',
  'On May 5, 2024, the board of directors held a meeting to review the terms of the merger agreement.',
  'On June 8, 2024, the board of directors held a meeting to discuss the proposed transaction.',
  'On July 4, 2024, the board of directors held a meeting to review the proposed transaction.',
  'On August 2, 2024, the board of directors held a meeting to discuss the merger agreement.',
];
const WEIRD =
  'unless the parties reached agreement.by 5:00 p.m., Central Standard Time, zugzwang notwithstanding';

test('tokenize splits words and punctuation', () => {
  assert.deepStrictEqual(tokenize('Hello, world.'), ['hello', ',', 'world', '.']);
  assert.deepStrictEqual(tokenize(''), []);
});

test('anomaly ranking puts the odd span on top', () => {
  const spans = [...BOILERPLATE.map((text, i) => ({ id: `b${i}`, text })), { id: 'weird', text: WEIRD }];
  const { scored, anomalies } = scoreCorpus(spans, { fraction: 0.15, minTokens: 5 });
  assert.strictEqual(scored.length, spans.length);
  assert.ok(anomalies.length >= 1);
  const top = [...scored].sort((a, b) => b.perplexity - a.perplexity)[0];
  assert.strictEqual(top.id, 'weird');
  assert.ok(anomalies.some((a) => a.id === 'weird'));
});

test('leave-one-out: a unique span is not rewarded for its own counts', () => {
  const spans = [...BOILERPLATE.map((text, i) => ({ id: `b${i}`, text })), { id: 'weird', text: WEIRD }];
  const model = trainModel(spans);
  const weird = scoreSpan(model, 'weird');
  const boiler = scoreSpan(model, 'b0');
  assert.ok(
    weird.perplexity > boiler.perplexity * 2,
    `weird ppl ${weird.perplexity} should dwarf boilerplate ppl ${boiler.perplexity}`
  );
});

test('short spans are scored but never flagged as anomalies', () => {
  const spans = [
    ...BOILERPLATE.map((text, i) => ({ id: `b${i}`, text })),
    { id: 'short', text: 'xylophone qat' },
  ];
  const { anomalies, scored } = scoreCorpus(spans, { fraction: 0.2, minTokens: 5 });
  assert.ok(scored.find((s) => s.id === 'short'));
  assert.ok(!anomalies.some((a) => a.id === 'short'));
});

test('empty corpus yields no anomalies and does not throw', () => {
  const { scored, anomalies } = scoreCorpus([]);
  assert.deepStrictEqual(scored, []);
  assert.deepStrictEqual(anomalies, []);
});
