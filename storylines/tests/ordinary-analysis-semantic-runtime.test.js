'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createSemanticEncoderIdentity, createSemanticRetrievalPolicy,
  createSemanticRetrievalScope, createSemanticIndex, createSemanticQueryVector,
  createSemanticPackage, encodeSemanticVector }
  = require('../lib/storylines/ordinary-analysis-semantic-search');
const { createOrdinaryAnalysisSemanticRuntime }
  = require('../lib/server/ordinary-analysis-semantic-runtime');

const hex = value => String(value).repeat(64).slice(0, 64);
const id = (kind, value) => `${kind}:${hex(value)}`;
function fixture() {
  const encoder = createSemanticEncoderIdentity({ model: 'text-embedding-test', dimensions: 2 });
  const member = { scope_key: 'draft-a', label: 'Draft A', lane: 'DRAFT',
    transaction_id: hex('1'), ordinary_analysis_job_id: id('ordinary-analysis-job', '2'),
    analysis_run_id: id('analysis-run', '3'), analysis_snapshot_id: id('analysis-snapshot', '4'),
    storyline_release_id: null,
    ordinary_background_record_scope_id: id('ordinary-background-record-scope', '5'),
    background_record_ids: [id('candidate', '6')] };
  const scope = createSemanticRetrievalScope({ version: 'test-v1', encoder, members: [member] });
  const entry = { scope_key: 'draft-a', record_id: id('candidate', '6'),
    occurrence_id: id('occurrence', '7'), concept_id: 'deal.event', document_id: hex('8'),
    source_unit_id: id('source-unit', '9'), evidence_span_id: id('evidence-span', 'a'),
    start_byte: 10, end_byte: 15, quotation: 'alpha',
    quotation_sha256: crypto.createHash('sha256').update('alpha').digest('hex'),
    vector: encodeSemanticVector([1, 0], encoder) };
  const policy = createSemanticRetrievalPolicy({ name: 'tested', version: '1',
    minimum_score: 0.5, evaluation_id: id('semantic-retrieval-evaluation', 'b') });
  const index = createSemanticIndex({ version: 'index-v1', retrieval_scope: scope,
    retrieval_policy: policy, entries: [entry] });
  const cached = createSemanticQueryVector({ text: 'same idea', encoder, vector: [1, 0] });
  return { encoder, member, entry, semanticPackage: createSemanticPackage({
    retrieval_scope: scope, semantic_index: index, cached_query_vectors: [cached] }) };
}
const query = text => ({ schema: 'storylines-ordinary-analysis-semantic-search-query/1.0.0',
  scope_keys: ['draft-a'], text, cursor: null, limit: 10 });

test('disabled default and configured availability have exact public states', () => {
  const disabled = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: null });
  assert.deepEqual(disabled.getAvailability(), {
    schema: 'storylines-ordinary-analysis-semantic-search-availability/1.0.0',
    state: 'UNAVAILABLE', semantic_search_enabled: false, retrieval_scope: null,
    unavailable_reasons: ['SEMANTIC_INDEX_NOT_CONFIGURED'] });
  const value = fixture();
  const runtime = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: value.semanticPackage,
    scopeVerifier: { verifyMember: async () => true, verifyEvidence: async () => true } });
  const availability = runtime.getAvailability();
  assert.equal(availability.state, 'READY');
  assert.equal(availability.retrieval_scope.scopes[0].scope_key, 'draft-a');
});

test('cached query verifies saved membership and returned exact evidence without a provider', async () => {
  const value = fixture();
  const calls = [];
  const runtime = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: value.semanticPackage,
    scopeVerifier: { verifyMember: async (...args) => calls.push(['member', ...args]),
      verifyEvidence: async (...args) => calls.push(['evidence', ...args]) } });
  const result = await runtime.search(query('same idea'));
  assert.equal(result.state, 'READY');
  assert.equal(result.query_encoding.source, 'CACHE');
  assert.equal(result.lanes.draft[0].passage, 'alpha');
  assert.deepEqual(calls.map(row => row[0]), ['member', 'evidence']);
});

test('new free text uses the configured encoder and saved-scope drift fails before encoding', async () => {
  const value = fixture();
  let encodes = 0;
  const queryEncoder = { async encode(inputs) {
    encodes += 1;
    return [createSemanticQueryVector({ text: inputs[0], encoder: value.encoder, vector: [1, 0] })];
  } };
  const ready = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: value.semanticPackage,
    scopeVerifier: { verifyMember: async () => true, verifyEvidence: async () => true }, queryEncoder });
  assert.equal((await ready.search(query('new wording'))).query_encoding.source, 'PROVIDER');
  const drift = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: value.semanticPackage,
    scopeVerifier: { verifyMember: async () => { throw new Error('changed'); },
      verifyEvidence: async () => true }, queryEncoder });
  const result = await drift.search(query('other wording'));
  assert.equal(result.state, 'UNAVAILABLE');
  assert.deepEqual(result.unavailable_reasons, ['RETRIEVAL_SCOPE_DRIFT']);
  assert.deepEqual(result.unavailable_scopes, ['draft-a']);
  assert.equal(encodes, 1);
});

test('missing encoder and exact-source drift return complete UNAVAILABLE envelopes', async () => {
  const value = fixture();
  const noEncoder = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: value.semanticPackage,
    scopeVerifier: { verifyMember: async () => true, verifyEvidence: async () => true } });
  const missing = await noEncoder.search(query('uncached wording'));
  assert.equal(missing.state, 'UNAVAILABLE');
  assert.deepEqual(missing.unavailable_reasons, ['QUERY_ENCODING_NOT_CONFIGURED']);
  assert.deepEqual(Object.keys(missing).sort(), ['coverage', 'index_binding', 'lanes', 'next_cursor',
    'query', 'query_encoding', 'schema', 'state', 'unavailable_reasons', 'unavailable_scopes']);
  const drift = createOrdinaryAnalysisSemanticRuntime({ semanticPackage: value.semanticPackage,
    scopeVerifier: { verifyMember: async () => true,
      verifyEvidence: async () => { throw new Error('changed'); } } });
  const source = await drift.search(query('same idea'));
  assert.deepEqual(source.unavailable_reasons, ['SOURCE_BINDING_DRIFT']);
});
