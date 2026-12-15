// WP5 Level 4: prompt assembly, response parsing (no live LLM), sampling.

const test = require('node:test');
const assert = require('node:assert');
const {
  buildConceptPrompt,
  parseConceptResponse,
  selectSamples,
  discoverConcepts,
} = require('../lib/mining/concepts');

test('parseConceptResponse: strict JSON, fenced JSON, junk, bad names', () => {
  const good = '[{"kind":"event_type","name":"go_shop_commenced","description":"x","evidence_indices":[0]}]';
  assert.strictEqual(parseConceptResponse(good).length, 1);
  assert.strictEqual(parseConceptResponse('```json\n' + good + '\n```').length, 1);
  assert.strictEqual(parseConceptResponse('Here you go:\n' + good).length, 1);
  assert.deepStrictEqual(parseConceptResponse('no json here'), []);
  assert.deepStrictEqual(parseConceptResponse('{"kind":"rule"}'), []);
  // invalid kind / non-snake-case names rejected
  assert.deepStrictEqual(
    parseConceptResponse('[{"kind":"vibe","name":"x","evidence_indices":[0]}]'),
    []
  );
  assert.deepStrictEqual(
    parseConceptResponse('[{"kind":"rule","name":"Bad Name!","evidence_indices":[0]}]'),
    []
  );
});

test('selectSamples: caps both pools and skips storyline-attached events', () => {
  const scoredSpans = Array.from({ length: 300 }, (_, i) => ({
    id: `s${i}`,
    text: `span ${i}`,
    perplexity: i,
  }));
  const events = Array.from({ length: 300 }, (_, i) => ({
    id: `e${i}`,
    narrative_summary: i % 2 ? `summary ${i}` : null,
  }));
  const attached = new Set(['e1', 'e3', 'e5']);
  const samples = selectSamples({ scoredSpans, events, storylineEventIds: attached, maxEach: 50 });
  const spans = samples.filter((s) => s.source === 'high_perplexity_span');
  const sums = samples.filter((s) => s.source === 'unclustered_summary');
  assert.strictEqual(spans.length, 50);
  assert.strictEqual(spans[0].event_id, 's299'); // highest perplexity first
  assert.strictEqual(sums.length, 50);
  assert.ok(!sums.some((s) => attached.has(s.event_id)));
});

test('discoverConcepts maps evidence indices back to event ids and dedupes', async () => {
  const samples = [
    { source: 'high_perplexity_span', event_id: 'ev-a', text: 'go-shop period commenced' },
    { source: 'unclustered_summary', event_id: 'ev-b', text: 'another go-shop reference' },
  ];
  const backend = {
    complete: async ({ system, prompt }) => {
      assert.ok(system.includes('JSON'));
      assert.ok(prompt.includes('[0]'));
      return JSON.stringify([
        { kind: 'event_type', name: 'go_shop_commenced', description: 'd', evidence_indices: [0, 1] },
        { kind: 'event_type', name: 'go_shop_commenced', description: 'd', evidence_indices: [1] },
        { kind: 'rule', name: 'phantom', description: 'no evidence', evidence_indices: [99] },
      ]);
    },
  };
  const out = await discoverConcepts({ backend, samples, knownEventTypes: ['nda_signed'], knownRules: ['cvr_present'] });
  assert.strictEqual(out.length, 1); // deduped; phantom dropped (no valid evidence)
  assert.strictEqual(out[0].name, 'go_shop_commenced');
  assert.deepStrictEqual(out[0].sample_event_ids.sort(), ['ev-a', 'ev-b']);
});

test('buildConceptPrompt embeds known vocab as exclusions', () => {
  const { prompt } = buildConceptPrompt({
    samples: [{ source: 'high_perplexity_span', text: 'x' }],
    knownEventTypes: ['nda_signed'],
    knownRules: ['cvr_present'],
  });
  assert.ok(prompt.includes('nda_signed'));
  assert.ok(prompt.includes('cvr_present'));
});
