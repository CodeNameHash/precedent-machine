'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { evaluateSemanticRetrieval } = require('../lib/server/combined-semantic-evaluation');
const { evaluateSavedRetrieval } = require('../scripts/experiments/evaluate-combined-semantic.cjs');
const { prepareRun, run } = require('../scripts/experiments/run-combined-semantic-evaluation.cjs');
const { createSemanticEmbeddingAuthority } = require('../lib/server/ordinary-analysis-semantic-embedding-provider');
const { buildSemanticPackage } = require('../lib/server/combined-semantic-retrieval');
const { createSemanticEncoderIdentity, createSemanticQueryVector, encodeSemanticVector }
  = require('../lib/storylines/ordinary-analysis-semantic-search');
const index = require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
const cases = require('./fixtures/combined-meaning-retrieval-cases.json');

test('evaluation reports misses and separates absence from retrieval, using synthetic vectors only', async () => {
  const encoder = createSemanticEncoderIdentity({ model: 'synthetic-test-only', dimensions: 2 });
  const semanticPackage = await buildSemanticPackage({ index, provider: { encoder,
    async encode(texts) { return texts.map(text => ({ text,
      text_sha256: createHash('sha256').update(text).digest('hex'),
      encoder_identity_digest: encoder.encoder_identity_digest,
      vector: encodeSemanticVector([1, 0], encoder) })); } } });
  const queryVectors = cases.cases.map(row => createSemanticQueryVector({ text: row.question, encoder, vector: [1, 0] }));
  const args = { index, semanticPackage, cases, queryVectors, limit: 1 };
  const result = evaluateSemanticRetrieval(args);
  assert.equal(result.cases.length, 10);
  assert(result.cases.some(row => row.required_evidence.missing.length));
  assert.equal(result.cases[3].required_evidence.passage_recall, null);
  assert.deepEqual(result.cases[3].related_evidence.required, [77]);
  assert(result.cases.every(row => !row.absence_established && row.answer_correctness === 'NOT_EVALUATED'));
  assert.throws(() => evaluateSemanticRetrieval({ ...args, queryVectors: [...queryVectors].reverse() }), /QUERY_INVALID/);
  assert.throws(() => evaluateSemanticRetrieval({ ...args, cases: { ...cases, source_units_sha256: 'changed' } }), /SCOPE_INVALID/);
  const saved = evaluateSavedRetrieval(args);
  assert.deepEqual(saved.results.map(row => row.limit_per_result_kind), [5, 10, 20]);
  assert(saved.results.every(row => row.summary.scored_cases === 9));
  assert(saved.results.every(row => row.summary.excluded_from_absence_scoring.join() === 'R04'));
  assert.equal(saved.network_calls, 0);
  const preparation = prepareRun({ index, cases });
  assert.equal(preparation.index_requests, 14);
  assert.equal(preparation.index_inputs, 441);
  assert.equal(preparation.query_inputs, 10);
  assert.equal(preparation.network_calls, 0);
  assert.throws(() => prepareRun({ index, cases: { ...cases, source_units_sha256: 'changed' } }), /CASES_INVALID/);
  const gatewayEncoder = createSemanticEncoderIdentity({ provider: 'vercel-ai-gateway', model: 'openai/text-embedding-3-small', dimensions: 2 });
  const authority = (purpose, expires_at) => createSemanticEmbeddingAuthority({ purpose, expires_at,
    encoder: gatewayEncoder, package_name: 'retrieval-test', package_version: preparation.input_id,
    max_requests: 20, max_inputs: 500, max_input_bytes: 1000000 });
  await assert.rejects(run({ index, cases, indexAuthority: authority('INDEX_BUILD', '2099-01-01'),
    queryAuthority: authority('QUERY_ENCODING', '2000-01-01'), outputDirectory: '/must-not-be-created', credential: 'test-only' }), /RUN_AUTHORITY_EXPIRED/);
});
