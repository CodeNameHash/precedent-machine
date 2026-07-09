// WP8: pipeline — citations always attached, insufficient_corpus honesty,
// LLM steps never fabricate (rerank subsets, synthesis refs validated).

const test = require('node:test');
const assert = require('node:assert');
const { retrieveExemplars, answerQuestion } = require('../lib/canon/pipeline');
const { rerankWithLlm, synthesizeWithLlm } = require('../lib/canon/synthesize');

function doc(id, dealId, text, extra = {}) {
  return {
    id,
    deal_id: dealId,
    target: `Target-${dealId}`,
    acquirer: `Acquirer-${dealId}`,
    sector: extra.sector || 'tech',
    announce_date: extra.announce_date || '2024-01-01',
    event_type: extra.event_type || 'board_meeting',
    verbatim_span: text,
    narrative_summary: null,
    filing_version_id: `fv-${id}`,
    char_start: 100,
    char_end: 100 + text.length,
    hallucination_check_passed: true,
    perplexity: extra.perplexity ?? 100,
    is_anomaly: extra.is_anomaly ?? false,
    text,
    ...extra,
  };
}

const DOCS = [
  doc('e1', 'd1', 'The board determined that the proposal was inadequate and undervalued the company.'),
  doc('e2', 'd2', 'The board of directors concluded the revised offer remained inadequate in light of the projections.'),
  doc('e3', 'd3', 'The special committee determined the price per share was insufficient and rejected the proposal.'),
  doc('e4', 'd4', 'Representatives of counsel circulated a draft merger agreement to the working group.'),
];

const REQUEST = {
  intent: 'narrative',
  terms: ['inadequate', 'undervalued', 'insufficient', 'rejected', 'proposal', 'board'],
  event_types: ['board_meeting'],
  require: [],
  cohort: {},
  parser: 'test',
};

test('every exemplar carries filing_version_id + char span citation', () => {
  const result = retrieveExemplars(DOCS, REQUEST);
  assert.strictEqual(result.status, 'ok');
  assert.ok(result.exemplars.length >= 3);
  for (const e of result.exemplars) {
    assert.ok(e.citation.filing_version_id);
    assert.ok(Number.isInteger(e.citation.char_start));
    assert.ok(e.citation.char_end > e.citation.char_start);
  }
});

test('insufficient_corpus when fewer than 3 relevant exemplars exist', () => {
  const result = retrieveExemplars(DOCS, { ...REQUEST, terms: ['zugzwang', 'stalking', 'horse'] });
  assert.strictEqual(result.status, 'insufficient_corpus');
  assert.strictEqual(result.exemplars.length, 0);
});

test('cohort filter affects results', () => {
  const docs = [
    ...DOCS,
    doc('e5', 'd5', 'The board rejected the inadequate proposal after review.', { sector: 'biopharma' }),
  ];
  const all = retrieveExemplars(docs, REQUEST);
  const bio = retrieveExemplars(docs, { ...REQUEST, cohort: { sector: 'biopharma' } });
  assert.ok(all.exemplars.length > bio.exemplars.length);
  assert.ok(bio.exemplars.every((e) => e.sector === 'biopharma'));
});

test('answerQuestion with stubbed LLM: rerank subsets, synthesis refs validated', async () => {
  let calls = 0;
  const backend = {
    name: 'stub',
    complete: async ({ system }) => {
      calls += 1;
      if (system.includes('structured retrieval request')) {
        return JSON.stringify({ intent: 'narrative', terms: REQUEST.terms, event_types: ['board_meeting'], stance_terms: [], cohort: {} });
      }
      if (system.includes('re-ranking')) return JSON.stringify({ keep: [2, 1, 3] });
      return JSON.stringify({
        canonical_pattern: 'The board typically "determines" the proposal is inadequate [1][2].',
        drafting_notes: ['Some spans use "insufficient" instead [3].'],
        confidence: 'MEDIUM',
        confidence_reason: '3 exemplars',
      });
    },
  };
  const result = await answerQuestion(DOCS, 'How do we say the board rejected the offer as inadequate?', {
    llm: backend,
  });
  assert.strictEqual(result.status, 'ok');
  assert.strictEqual(result.exemplars.length, 3);
  assert.ok(result.synthesis);
  assert.strictEqual(result.synthesis.confidence, 'MEDIUM');
  assert.ok(calls >= 3);
});

test('rerank keeping nothing yields insufficient_corpus, not fabrication', async () => {
  const backend = {
    name: 'stub',
    complete: async ({ system }) => {
      if (system.includes('structured retrieval request')) {
        return JSON.stringify({ intent: 'narrative', terms: REQUEST.terms, event_types: [], stance_terms: [], cohort: {} });
      }
      return JSON.stringify({ keep: [] });
    },
  };
  const result = await answerQuestion(DOCS, 'How do we say the board rejected the offer as inadequate?', {
    llm: backend,
  });
  assert.strictEqual(result.status, 'insufficient_corpus');
  assert.strictEqual(result.synthesis, undefined);
  assert.ok(result.miss_reason.includes('no examples invented'));
});

test('rerank can only subset — invented candidate numbers are dropped', async () => {
  const backend = { name: 'stub', complete: async () => JSON.stringify({ keep: [1, 99, 2] }) };
  const hits = retrieveExemplars(DOCS, REQUEST).ranked;
  const kept = await rerankWithLlm(backend, 'q', hits);
  assert.strictEqual(kept.length, 2);
});

test('synthesis citing a non-existent exemplar number throws', async () => {
  const backend = {
    name: 'stub',
    complete: async () =>
      JSON.stringify({ canonical_pattern: 'Pattern [7].', drafting_notes: [], confidence: 'HIGH', confidence_reason: 'x' }),
  };
  const hits = retrieveExemplars(DOCS, REQUEST).ranked;
  await assert.rejects(() => synthesizeWithLlm(backend, 'q', hits), /non-existent exemplar/);
});
