'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSemanticEncoderIdentity, createSemanticRetrievalPolicy,
  createSemanticRetrievalScope, createSemanticIndex, createSemanticQueryVector,
  createSemanticPackage, assertSemanticPackage, searchSemanticPackage }
  = require('../lib/storylines/ordinary-analysis-semantic-search');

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
  const entry = { scope_key: member.scope_key, record_id: member.background_record_ids[0],
    occurrence_id: id('occurrence', '7'), concept_id: 'deal.event', document_id: hex('8'),
    source_unit_id: id('source-unit', '9'), evidence_span_id: id('evidence-span', 'a'),
    start_byte: 10, end_byte: 15, quotation: 'alpha',
    quotation_sha256: require('node:crypto').createHash('sha256').update('alpha').digest('hex'),
    vector: require('../lib/storylines/ordinary-analysis-semantic-search')
      .encodeSemanticVector([1, 0], encoder) };
  const policy = createSemanticRetrievalPolicy({ name: 'tested', version: '1',
    minimum_score: 0.5, evaluation_id: id('semantic-retrieval-evaluation', 'b') });
  const index = createSemanticIndex({ version: 'index-v1', retrieval_scope: scope,
    retrieval_policy: policy, entries: [entry] });
  const queryVector = createSemanticQueryVector({ text: 'same idea', encoder, vector: [1, 0] });
  const semanticPackage = createSemanticPackage({ retrieval_scope: scope,
    semantic_index: index, cached_query_vectors: [queryVector] });
  return { encoder, member, scope, entry, policy, index, queryVector, semanticPackage };
}

test('content-pinned package returns exact quotation and navigation identities', () => {
  const value = fixture();
  const query = { schema: 'storylines-ordinary-analysis-semantic-search-query/1.0.0',
    scope_keys: ['draft-a'], text: 'same idea', cursor: null, limit: 10 };
  const result = searchSemanticPackage({ semantic_package: value.semanticPackage,
    query, query_vector: value.queryVector, query_vector_source: 'CACHE' });
  assert.equal(result.state, 'READY');
  assert.equal(result.lanes.draft[0].passage, 'alpha');
  assert.equal(result.lanes.draft[0].match_label, 'SIMILAR_WORDING');
  assert.equal(result.lanes.draft[0].eligible_for_precedent, false);
  assert.match(result.lanes.draft[0].source_link.href, /evidence_span_id=evidence-span%3A/);
  assert.deepEqual(result.lanes.reviewed, []);
  assert.equal(result.coverage.complete, true);
});

test('package validation rejects index tampering and incomplete record coverage', () => {
  const value = fixture();
  const changed = JSON.parse(JSON.stringify(value.semanticPackage));
  changed.semantic_index.entries[0].quotation = 'bravo';
  assert.throws(() => assertSemanticPackage(changed), /PACKAGE_INVALID/);
  assert.throws(() => createSemanticIndex({ version: 'index-v1',
    retrieval_scope: value.scope, retrieval_policy: value.policy, entries: [] }),
  /SEMANTIC_SEARCH_INPUT_INVALID/);
});

test('Float32 encoding rejects values that overflow or underflow the durable bytes', () => {
  const { encoder } = fixture();
  assert.throws(() => require('../lib/storylines/ordinary-analysis-semantic-search')
    .encodeSemanticVector([Number.MAX_VALUE, 1], encoder), /VECTOR_INVALID/);
  assert.throws(() => require('../lib/storylines/ordinary-analysis-semantic-search')
    .encodeSemanticVector([Number.MIN_VALUE, -Number.MIN_VALUE], encoder), /VECTOR_INVALID/);
});

test('complete indexed search does not establish a complete page or full source examination', () => {
  const { semanticSearchCoverage } = require('../lib/client/ordinary-analysis-semantic-search-client');
  const value = fixture();
  const second = { ...value.entry, record_id: id('candidate', 'c'), evidence_span_id: id('evidence-span', 'd') };
  const scope = createSemanticRetrievalScope({ version: 'two-records', encoder: value.encoder,
    members: [{ ...value.member, background_record_ids: [value.entry.record_id, second.record_id] }] });
  const index = createSemanticIndex({ version: 'two-passages', retrieval_scope: scope,
    retrieval_policy: value.policy, entries: [value.entry, second] });
  const packageValue = createSemanticPackage({ retrieval_scope: scope, semantic_index: index,
    cached_query_vectors: [value.queryVector] });
  const query = { schema: 'storylines-ordinary-analysis-semantic-search-query/1.0.0',
    scope_keys: ['draft-a'], text: 'same idea', cursor: null, limit: 1 };
  const first = searchSemanticPackage({ semantic_package: packageValue, query, query_vector: value.queryVector });
  assert.equal(first.coverage.complete, true);
  assert.deepEqual(semanticSearchCoverage(first), { indexed_search_complete: true,
    more_indexed_matches: true, source_examination: 'NOT_ESTABLISHED' });
  const last = searchSemanticPackage({ semantic_package: packageValue,
    query: { ...query, cursor: first.next_cursor }, query_vector: value.queryVector });
  assert.deepEqual(semanticSearchCoverage(last), { indexed_search_complete: true,
    more_indexed_matches: false, source_examination: 'NOT_ESTABLISHED' });
  assert.deepEqual(semanticSearchCoverage({ state: 'UNAVAILABLE', coverage: { complete: false }, next_cursor: null }),
    { indexed_search_complete: false, more_indexed_matches: false, source_examination: 'NOT_ESTABLISHED' });
});
