'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };
const { OrdinaryAnalysisSearch, SearchResults, SearchSource } = require('../components/storylines/OrdinaryAnalysisSearch');
const { ProcessValueList } = require('../components/storylines/ReadScopeView');

test('search offers topic and detailed wording filters rather than claiming an automatic rejection judgement', () => {
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisSearch, {
    initialCatalogue: { scopes: [] }, fetcher: async () => { throw new Error('NO_REQUEST'); } }));
  assert.match(html, /Proposal responses/);
  assert.match(html, /Words in saved detail/);
  assert.match(html, /insufficient or regulatory concerns/);
  assert.doesNotMatch(html, /Confirmed rejections/);
  assert.match(html, /Saved response category/);
});

test('renders saved proposal responses without merging their meaning or authority', () => {
  const source = number => ({ evidence_span_id: `evidence-span:${number.repeat(64)}`,
    href: `/source-${number}` });
  const proposal = { occurrence_id: `occurrence:${'b'.repeat(64)}`,
    heading: 'Party 1 proposal', lead: '$45.00 in cash plus a CVR.', unresolved_issue: false,
    date_state: 'EXACT_DATE', date: '2025-09-10', source_link: source('c') };
  const result = { schema: 'storylines-ordinary-analysis-search-result/1.2.0',
    query: { response_category: 'CONDITIONAL_REFUSAL' },
    coverage: { matched_occurrence_count: 1, examined_occurrence_count: 3,
      excluded_unknown_date_count: 0 }, next_cursor: null, lanes: { reviewed: [], draft: [{
      occurrence_id: `occurrence:${'a'.repeat(64)}`, deal_label: 'Synthetic deal',
      date_state: 'EXACT_DATE', date: '2025-09-11', heading: 'Board response', lead: null,
      decision_details: [], referenced_proposals: [], match_explanation: 'Exact saved response.',
      proposal_responses: [{ record_id: `governance-decision:${'d'.repeat(64)}`,
        concept_id: 'governance.decision',
        revision_id: `candidate-revision:${'e'.repeat(64)}`, category: 'CONDITIONAL_REFUSAL',
        stated_reason: 'The price was insufficient.', action: 'The Board declined to proceed.',
        conditions: ['A materially improved proposal'], source_links: [source('f')],
        referenced_proposals: [proposal] }],
      unresolved_issue: false, bidders: ['Party 1'], source_links: [source('9')], href: '/event'
    }] } };
  const html = renderToStaticMarkup(React.createElement(SearchResults, { result }));
  assert.match(html, /Draft, not precedent/);
  assert.match(html, /Draft response category: Conditional refusal/);
  assert.match(html, /The price was insufficient/);
  assert.match(html, /The Board declined to proceed/);
  assert.match(html, /A materially improved proposal/);
  assert.match(html, /Response source 1/);
  assert.match(html, /Referenced proposal/);
  assert.match(html, /\$45\.00 in cash plus a CVR/);
});

test('category-filtered empty lanes state that no match does not prove absence', () => {
  const result = { query: { response_category: 'OUTRIGHT_REJECTION' },
    coverage: { matched_occurrence_count: 0, examined_occurrence_count: 25,
      excluded_unknown_date_count: 0 }, next_cursor: null,
    lanes: { reviewed: [], draft: [] } };
  const html = renderToStaticMarkup(React.createElement(SearchResults, { result }));
  assert.match(html, /No saved event with this response category matched/);
  assert.match(html, /does not prove that no such response occurred/);
  assert.match(html, /Reviewed precedent/);
  assert.match(html, /Draft, not precedent/);
});

test('inspection renders proposal response fields with source-scoped labels', () => {
  const value = { event_date: '2025-01-23', relative_time: null, actors: ['the Board'],
    subject: 'Party 1 proposal', description: 'The Board discussed closing certainty.',
    conditions: [], related_event_references: [],
    proposal_response_category: 'CONCERN_WITHOUT_REJECTION',
    proposal_response_stated_reason: 'The Board raised a closing-certainty concern.' };
  const html = renderToStaticMarkup(React.createElement(ProcessValueList,
    { conceptId: 'process.material_event', value }));
  assert.match(html, /Saved response category/);
  assert.match(html, /Concern discussed, no refusal stated/);
  assert.match(html, /Stated response reason or concern/);
  assert.doesNotMatch(html, /concern_without_rejection/);
});

test('Board search results show the action and conditions behind the short result and keep draft authority', () => {
  const proposalEvidenceId = `evidence-span:${'a'.repeat(64)}`;
  const result = { coverage: { matched_occurrence_count: 1, examined_occurrence_count: 10,
    excluded_unknown_date_count: 0 }, next_cursor: null, lanes: { reviewed: [], draft: [{
    occurrence_id: 'synthetic', deal_label: 'Synthetic deal', date_state: 'EXACT_DATE', date: '2025-01-23',
    heading: 'Board decision', lead: 'Proceed with the IPO unless the offer improves.',
    decision_details: [{ label: 'Conditions', text: 'Unless the proposal is materially improved.' }],
    referenced_proposals: [{ occurrence_id: `occurrence:${'b'.repeat(64)}`,
      heading: 'Non-binding proposal',
      lead: 'Party 1 proposed to acquire Metsera for $21.13 per share.',
      unresolved_issue: true, date_state: 'EXACT_DATE', date: '2025-01-23', source_link: {
        evidence_span_id: proposalEvidenceId, href: `/source?evidence_span_id=${proposalEvidenceId}` } }],
    match_explanation: 'Saved wording mentions a proposal. This does not establish rejection.',
    unresolved_issue: false, bidders: [], source_links: [{ evidence_span_id: proposalEvidenceId,
      href: `/board-source?evidence_span_id=${proposalEvidenceId}` }],
    evidence_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` }, href: '/synthetic' }] } };
  const html = renderToStaticMarkup(React.createElement(SearchResults, { result }));
  assert.match(html, /Draft, not precedent/);
  assert.match(html, /Stated reason or concern, Board action and conditions/);
  assert.match(html, /Unless the proposal is materially improved/);
  assert.match(html, /Relevant saved proposal/);
  assert.match(html, /Party 1 proposed to acquire Metsera for \$21\.13 per share/);
  assert.match(html, /Proposal source/);
  assert.match(html, /This linked proposal has an unresolved issue\. Do not treat it as confirmed\./);
  assert.match(html, /Source 1/);
  assert.match(html, /does not establish rejection/);
  assert.match(html, /Open saved event/);
});

test('search source opens lazily in the page and rejects evidence from another saved run', async () => {
  const originalState = React.useState; const originalRef = React.useRef;
  let state; const ref = { current: false }; let calls = 0;
  React.useState = initial => [state || initial, next => { state = next; }];
  React.useRef = () => ref;
  const id = (kind, value) => `${kind}:${value.repeat(64)}`;
  const jobId = id('ordinary-analysis-job', 'a');
  const readScope = { analysis_run_id: id('analysis-run', 'b') };
  const evidenceId = id('evidence-span', 'c');
  const link = { evidence_span_id: evidenceId,
    href: `/api/storylines/analysis-result?${new URLSearchParams({ job_id: jobId, evidence_span_id: evidenceId })}` };
  let wrongRun = false;
  const fetcher = async () => { calls++; return { ok: true, status: 200, json: async () => ({
    status: 'ready', ordinary_analysis_job_id: jobId,
    analysis_run_id: wrongRun ? id('analysis-run', 'f') : readScope.analysis_run_id,
    analysis_snapshot_id: id('analysis-snapshot', 'd'), result: {
      schema: 'storylines-scoped-evidence/1.0.0', read_scope: readScope,
      evidence_span_id: evidenceId, document_id: 'e'.repeat(64),
      source_unit_id: id('source-unit', 'f'), start_byte: 0, end_byte: 6,
      quotation: 'Source', context_start_byte: 0, context_end_byte: 6, context_text: 'Source'
    } }) }; };
  const render = () => SearchSource({ row: { evidence_scope: readScope,
    occurrence_id: id('occurrence', 'd'), source_links: [link],
    href: `/storylines/deals/test?${new URLSearchParams({ job_id: jobId })}` },
  link, index: 0, fetcher });
  try {
    let tree = render(); assert.equal(calls, 0);
    tree.props.onToggle({ currentTarget: { open: false } }); assert.equal(calls, 0);
    tree.props.onToggle({ currentTarget: { open: true } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.status, 'READY'); assert.equal(state.evidence.quotation, 'Source');
    tree = render(); tree.props.onToggle({ currentTarget: { open: true } });
    assert.equal(calls, 1);
    state = undefined; wrongRun = true;
    render().props.onToggle({ currentTarget: { open: true } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(state.status, 'ERROR'); assert.equal(state.evidence, null);
  } finally { React.useState = originalState; React.useRef = originalRef; }
});
