'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };
const { OrdinaryAnalysisSearch, SearchResults, SearchSource } = require('../components/storylines/OrdinaryAnalysisSearch');

test('search offers topic and detailed wording filters rather than claiming an automatic rejection judgement', () => {
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisSearch, {
    initialCatalogue: { scopes: [] }, fetcher: async () => { throw new Error('NO_REQUEST'); } }));
  assert.match(html, /Board responses to proposals/);
  assert.match(html, /Words in saved detail/);
  assert.match(html, /insufficient or regulatory concerns/);
  assert.doesNotMatch(html, /Confirmed rejections/);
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
