'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { compileExtraction } = require('../lib/product/agreement-draft');
const { initialiseReviewState, applyReviewCommand } = require('../lib/product/review-state');
const { previewFactsFromWorkspace } = require('../lib/product/provisions-preview');
const legalSchema = require('../contracts/product/legal-schema.v2.json');
const tableShapes = require('../contracts/product/table-shapes.v3.json');
const fixture = require('./fixtures/product/ncs-generation-5-6-4-extraction-call.json');

function recordedSectionAnalysis() {
  const closure = fixture.closure;
  const node = fixture.structure.nodes.find(candidate => candidate.node_id === closure.structure_node_id);
  const compiled = compileExtraction({
    sourceDocument: fixture.source_document, node, closure, response: fixture.answer, legalSchema, tableShapes,
    agreementStructure: fixture.structure, call: { model_call_id: fixture.model_call_id },
    routedFamilies: fixture.routed_families, ownedNodeIds: new Set([node.node_id]),
  });
  const spans = new Map([...closure.spans, ...compiled.spans].map(span => [span.span_id,
    { ...span, source_closure_ids: [closure.source_closure_id] }]));
  return {
    kind: 'draftAnalysis', analysis_run_id: 'ncs-review-replay', draft_analysis_id: fixture.model_call_id,
    source_document: fixture.source_document, agreement_structure: fixture.structure,
    source_closures: [closure], spans: [...spans.values()], proposals: compiled.proposals,
    proposition_groups: compiled.groups, fact_links: compiled.links,
    issues: [], coverage_assertions: [],
    sections: [{ structure_node_id: node.node_id, section_reference: '6.4', families: fixture.routed_families }],
  };
}

test('NCS 6.4 published facts and Review show the same reviewer-selected source and condition', () => {
  const analysis = recordedSectionAnalysis();
  const source = Buffer.from(analysis.source_document.canonical_text);
  const spanById = new Map(analysis.spans.map(span => [span.span_id, span]));
  const options = { analysis, legalSchema };
  let state = initialiseReviewState(analysis);
  const apply = command => { state = applyReviewCommand(state, command, options); };
  const displayed = () => previewFactsFromWorkspace({ analysis, review: { state } }, { includeRejected: true });
  assert.equal(analysis.proposals.length, 3);
  assert.ok(analysis.proposals.every(proposal => proposal.validation_status === 'VALID'));

  // The actual recorded answer grounded the prohibition and its causal
  // qualifier in two separate exact passages for each of the three parties.
  for (const proposal of analysis.proposals) {
    const cited = displayed().citedWordsByFactId.get(proposal.proposal_id);
    assert.equal(cited.length, 2);
    assert.match(cited[0].text, /None of Parent, Merger Sub or the Company may rely/);
    assert.match(cited[1].text, /if such failure was caused by such Party’s breach/);
    for (const passage of cited) {
      assert.equal(source.subarray(passage.start_byte, passage.start_byte + Buffer.byteLength(passage.text)).toString(), passage.text);
    }
  }
  const parent = state.items.find(item => item.kind === 'PROPOSAL' && item.original.statement.startsWith('Parent may not rely'));
  const reviewedSpan = spanById.get(fixture.closure.full_section_span_id);
  const statement = 'Parent may not rely on a failed Article VI condition if Parent’s breach caused the failure.';
  apply({ type: 'DECIDE_ITEM', item_id: parent.item_id, decision: 'EDITED', statement, source_span_ids: [reviewedSpan.span_id] });
  for (const item of state.items.filter(item => item.decision === 'PENDING')) {
    apply({ type: 'DECIDE_ITEM', item_id: item.item_id, decision: 'ACCEPTED' });
  }
  apply({ type: 'CONFIRM_AGREEMENT_COVERAGE', confirmed: true });
  apply({ type: 'PUBLISH' });
  const facts = state.summary.families.flatMap(family => family.facts);
  assert.equal(facts.length, 3);
  const published = facts.find(fact => fact.review_item_id === parent.item_id);
  assert.equal(published.statement, statement);
  assert.deepEqual(published.source_span_ids, [reviewedSpan.span_id]);
  const reader = displayed();
  assert.equal(reader.facts.find(fact => fact.fact_id === parent.source_id).statement, statement);
  assert.deepEqual(reader.citedWordsByFactId.get(parent.source_id), [
    { text: reviewedSpan.exact_text.trim(), start_byte: reviewedSpan.start_byte },
  ]);
  for (const other of analysis.proposals.filter(p => p.proposal_id !== parent.source_id)) {
    assert.equal(reader.citedWordsByFactId.get(other.proposal_id).length, 2);
  }
});
