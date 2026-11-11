'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sha256 } = require('../lib/publish/hash');
const { convertCorpusPublishedRelease: convert, hydrateCorpusUnitContext: hydrate, producerContentId: id } = require('../lib/server/corpus-published-release');
const { searchTerms, sourceHref } = require('../lib/storylines/deal-terms-presentation');
const h = char => char.repeat(64);
const copy = value => JSON.parse(JSON.stringify(value));

function resign(input) {
  const { summary_id, ...body } = input.release.summary;
  input.release.summary.summary_id = id(body.schema_version, body);
  input.release.release_id = sha256([input.source.source_document_id, input.release.run_id,
    input.release.publication_version, input.release.summary.summary_id].join('\u001f'));
  input.head.release_id = input.release.release_id;
  return input;
}

function fixture() {
  const canonical = 'The Company shall pay £50 million.\nSubject to Section 8.1.';
  const source = { source_document_id: h('1'), canonical_text: canonical, canonical_text_sha256: sha256(canonical),
    retrieval_url: 'https://www.sec.gov/Archives/edgar/data/123/000000012326000001/agreement.htm' };
  function span(start, end, kind) {
    const exact = Buffer.from(canonical).subarray(start, end).toString('utf8');
    const body = { source_document_id: source.source_document_id, kind, structure_node_id: h('2'),
      coordinate_system: 'UTF8_CANONICAL_TEXT_HALF_OPEN', start_byte: start, end_byte: end, text_sha256: sha256(exact) };
    return { schema_version: 'PRODUCT_SOURCE_SPAN/V1', span_id: id('PRODUCT_SOURCE_SPAN/V1', body), ...body, exact_text: exact };
  }
  const operative = span(0, Buffer.byteLength(canonical.split('\n')[0]), 'OPERATIVE');
  const full = span(0, Buffer.byteLength(canonical), 'FULL_SECTION');
  const spans = [operative, full];
  const closureBody = { schema_version: 'SOURCE_CLOSURE/V1', source_document_id: source.source_document_id,
    structure_node_id: h('2'), section_node_id: h('2'), section_reference: '8.2',
    operative_span_ids: [operative.span_id], chapeau_span_ids: [], definition_span_ids: [], cross_reference_span_ids: [],
    full_section_span_id: full.span_id, sec_mapping: { canonical_text_sha256: source.canonical_text_sha256, retrieval_url: source.retrieval_url },
    context_diagnostics: { traversal_complete: true, unresolved_section_references: [] } };
  const closure = { ...closureBody, source_closure_id: id(closureBody.schema_version, closureBody), spans };
  const fact = { review_item_id: h('3'), source_id: h('4'), structure_node_id: h('2'), family_key: 'TERMINATION_FEE',
    subtype_key: 'FEE_AMOUNT', fact_type: 'PAYMENT', statement: 'Company termination fee: £50 million.',
    source_closure_id: closure.source_closure_id, source_span_ids: [operative.span_id], section_reference: '8.2',
    roles: { payer: 'Company' }, canonical_value: { amount: 50000000, currency: 'GBP' },
    headline: { label: 'Termination fee', distinguishing_component_ids: [h('5')] },
    components: [{ component_id: h('5'), source_span_id: operative.span_id, label: 'Fee provision', kind: 'OPERATION',
      text: operative.exact_text, start_byte: operative.start_byte, end_byte: operative.end_byte, origin: 'OWN', children: [] }] };
  return resign({ head: { source_document_id: source.source_document_id, release_id: '' },
    release: { source_document_id: source.source_document_id, run_id: 'd1f37a50-0dc6-4c36-b101-64523632c680',
      publication_version: 1, review_version: 5, published_at: '2026-11-11T15:00:00Z',
      summary: { schema_version: 'PRODUCT_REVIEW_SUMMARY/V1', draft_analysis_id: h('6'),
        families: [{ family_key: 'TERMINATION_FEE', facts: [fact] }], relationships: [] } }, source, spans, source_closures: [closure],
    mapping: { transaction_id: h('7'), source_document_id: source.source_document_id, retrieval_url: source.retrieval_url,
      canonical_text_sha256: source.canonical_text_sha256, label: 'Company / Buyer', target: 'Company', buyer: 'Buyer' } });
}

test('published release converts to existing terms reader/search with verbatim UTF-8 evidence and producer context', () => {
  const input = fixture(), before = copy(input), deal = convert(input), document = deal.documents[0], claim = document.claims[0];
  assert.deepEqual(input, before);
  assert.equal(deal.transactionId, h('7'));
  assert.equal(deal.releaseId, input.release.release_id);
  assert.equal(document.provenance.published_at, input.release.published_at);
  assert.deepEqual(document.provenance.current_head, input.head);
  assert.deepEqual(claim.producer_fact, input.release.summary.families[0].facts[0]);
  assert.equal(claim.state.producer_state, 'PUBLISHED');
  assert.equal(claim.fields[0].rendered_value, 'Company termination fee: £50 million.');
  assert.equal(document.source_units[0].text, input.spans[0].exact_text);
  assert.equal(document.source_context_units[0].text, input.source.canonical_text);
  assert.deepEqual(document.source_units[0].context_group_ids, [input.source_closures[0].source_closure_id]);
  assert.equal(hydrate(document, document.source_units[0]).context_spans[0].text, input.source.canonical_text);
  assert.equal(document.source_units[0].context_spans.length, 0, 'hydrate only the selected page, not the stored corpus');
  assert.equal(sourceHref(document), input.source.retrieval_url);
  assert.equal(searchTerms([deal], '£50 million')[0].unit.text, input.spans[0].exact_text);
  assert.equal(searchTerms([deal], 'Company termination fee').length, 0, 'search uses source text, not model wording');
  claim.producer_fact.statement = 'changed';
  assert.equal(input.release.summary.families[0].facts[0].statement, before.release.summary.families[0].facts[0].statement);
});

test('exact source mapping and current release head are required; names never establish identity', () => {
  for (const mutate of [x => { x.head.release_id = h('a'); }, x => { x.head.source_document_id = h('a'); },
    x => { x.mapping.source_document_id = h('a'); }, x => { x.mapping.canonical_text_sha256 = h('a'); },
    x => { x.mapping.retrieval_url = 'https://www.sec.gov/Archives/edgar/data/124/000000012326000001/agreement.htm'; },
    x => { x.mapping.transaction_id = 'Company / Buyer'; }]) {
    const input = fixture(); mutate(input); assert.throws(() => convert(input), /CORPUS_/);
  }
});

test('changed summary, release version, source bytes and malformed UTF-8 spans are rejected', () => {
  for (const mutate of [x => { x.release.summary.families[0].facts[0].statement = 'Invented'; },
    x => { x.release.publication_version = 2; }, x => { x.source.canonical_text += ' changed'; },
    x => { x.spans[0].exact_text = 'Changed'; }, x => { x.spans[0].end_byte -= 1; },
    x => { x.spans[0].text_sha256 = h('a'); }, x => { x.spans[0].span_id = h('a'); },
    x => { x.source_closures[0].sec_mapping.retrieval_url += '?changed'; },
    x => { x.release.published_at = ''; }]) {
    const input = fixture(); mutate(input); assert.throws(() => convert(input), /CORPUS_/);
  }
});

test('draft, held, rejected and unresolved facts cannot be displayed as accepted published facts', () => {
  for (const [key, value] of [['status', 'DRAFT'], ['decision', 'REJECTED'], ['validation_status', 'INVALID'],
    ['review_state', 'HELD'], ['decision', 'PENDING'], ['state', 'UNRESOLVED']]) {
    const input = fixture(); input.release.summary.families[0].facts[0][key] = value; resign(input);
    assert.throws(() => convert(input), /UNPUBLISHED_INPUT/);
  }
  const preview = fixture(); preview.release.status = 'DRAFT'; assert.throws(() => convert(preview), /UNPUBLISHED_INPUT/);
});

test('missing cited spans, wrong closures and unsupported component quotes fail closed', () => {
  for (const mutate of [x => { x.spans = x.spans.slice(1); },
    x => { x.release.summary.families[0].facts[0].source_closure_id = h('a'); resign(x); },
    x => { x.release.summary.families[0].facts[0].source_span_ids = [h('a')]; resign(x); },
    x => { x.release.summary.families[0].facts[0].components[0].text = '£100 million'; resign(x); },
    x => { x.release.summary.families[0].facts[0].components[0].source_span_id = h('a'); resign(x); },
    x => { x.release.summary.families[0].facts.push(copy(x.release.summary.families[0].facts[0])); resign(x); }]) {
    const input = fixture(); mutate(input); assert.throws(() => convert(input), /CORPUS_/);
  }
});

test('limitations and relationship meaning remain unchanged, without inferred absence or comparison eligibility', () => {
  const input = fixture(), fact = input.release.summary.families[0].facts[0];
  fact.limitation = { text: 'Fee trigger not examined in this fact.', reason: 'SCOPE' };
  input.release.summary.relationships = [{ relationship_type: 'CONDITION_OF', from: fact.review_item_id, to: h('a') }];
  resign(input);
  const document = convert(input).documents[0];
  assert.deepEqual(document.claims[0].limitation, fact.limitation);
  assert.equal(document.claims[0].state.review_state, 'NORMAL');
  assert.deepEqual(document.producer_relationships, input.release.summary.relationships);
  assert(document.claims[0].fields.every(field => field.fact_state === 'PRESENT'));
});

test('source URL must be an exact SEC filing URL and empty published families do not create claims', () => {
  const input = fixture(); input.mapping.retrieval_url = input.source.retrieval_url = 'https://example.com/agreement.htm';
  assert.throws(() => convert(input), /SOURCE_URL_INVALID/);
  const empty = fixture(); empty.release.summary.families[0].facts = []; resign(empty);
  assert.deepEqual(convert(empty).documents[0].claims, []);
  assert.deepEqual(searchTerms([convert(empty)], 'fee'), []);
});

test('producer release warnings remain exact and cannot disappear behind a default false', () => {
  const input = fixture();
  assert.equal(convert(input).documents[0].provenance.released_with_warning, null);
  input.release.released_with_warning = true;
  assert.throws(() => convert(input), /RELEASE_WARNING_INVALID/);
  input.release.release_warning = { code: 'COVERAGE_LIMITED', text: 'One section has limited coverage.' };
  assert.deepEqual(convert(input).documents[0].provenance.release_warning, input.release.release_warning);
  assert.equal(convert(input).documents[0].provenance.released_with_warning, true);
  input.release.released_with_warning = false; input.release.release_warning = null;
  assert.equal(convert(input).documents[0].provenance.released_with_warning, false);
});
