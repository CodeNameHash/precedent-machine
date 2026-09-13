'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };

const { OrdinaryAnalysisComparison, ComparisonResults }
  = require('../components/storylines/OrdinaryAnalysisComparison');
const { COMPARISON_QUALIFICATION }
  = require('../lib/storylines/ordinary-analysis-comparison-public');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;

const unavailable = { schema: 'storylines-ordinary-analysis-comparison-availability/1.0.0',
  state: 'CORPUS_READ_SCOPE_REQUIRED', comparison_enabled: false, corpus_read_scope: null,
  comparison_universe: null, search_index: null, eligible_releases: [],
  missing_inputs: ['CORPUS_READ_SCOPE', 'EXACT_ELIGIBLE_RELEASE_IDS',
    'ELIGIBLE_POSITIVE_FACTS', 'SEARCH_INDEX_VERSION', 'COMPARISON_UNIVERSE_VERSION'] };

const available = { ...unavailable, state: 'READY', comparison_enabled: true,
  corpus_read_scope: { corpus_scope_id: id('corpus-scope', '1') },
  comparison_universe: { name: 'Five reviewed deals', version: '2026-09-12.1' },
  search_index: { search_index_id: id('ordinary-analysis-search-index', '2'),
    version: '2026-09-12.1' }, missing_inputs: [], eligible_releases: [
    { scope_key: 'deal-one', label: 'Deal One reviewed', transaction_id: 'transaction:one',
      ordinary_analysis_job_id: id('ordinary-analysis-job', '3'),
      analysis_snapshot_id: id('analysis-snapshot', '3'),
      storyline_release_id: id('storyline-release', '3'), eligible_positive_fact_count: 2 },
    { scope_key: 'deal-two', label: 'Deal Two reviewed', transaction_id: 'transaction:two',
      ordinary_analysis_job_id: id('ordinary-analysis-job', '4'),
      analysis_snapshot_id: id('analysis-snapshot', '4'),
      storyline_release_id: id('storyline-release', '4'), eligible_positive_fact_count: 1 }
  ] };

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return React.Children.toArray(node?.props?.children).map(textOf).join('');
}
function find(node, type, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (node.type === type) found.push(node);
  React.Children.forEach(node.props?.children, child => find(child, type, found));
  return found;
}
function comparisonResult(conceptId, lead) {
  const first = available.eligible_releases[0];
  const occurrenceId = id('occurrence', conceptId === 'governance.decision' ? '5' : '6');
  const recordId = id('revision', conceptId === 'governance.decision' ? '7' : '8');
  const evidenceId = id('evidence-span', conceptId === 'governance.decision' ? '9' : 'a');
  const fact = { record_id: recordId, occurrence_id: occurrenceId, concept_id: conceptId,
    date_state: 'EXACT_DATE', date: '2025-01-02', heading: 'Compared fact', lead,
    details: ['Only if price improves.'],
    source_links: [{ evidence_span_id: evidenceId,
      href: `/api/storylines/analysis-result?${new URLSearchParams({
        job_id: first.ordinary_analysis_job_id,
        storyline_release_id: first.storyline_release_id,
        evidence_span_id: evidenceId, source_context: '1',
        analysis_snapshot_id: first.analysis_snapshot_id, occurrence_id: occurrenceId,
        record_id: recordId }).toString()}` }],
    event_href: `/storylines/deals/${encodeURIComponent(first.transaction_id)}?${
      new URLSearchParams({ job_id: first.ordinary_analysis_job_id,
        storyline_release_id: first.storyline_release_id }).toString()}#${
      encodeURIComponent(occurrenceId)}` };
  return { schema: 'storylines-ordinary-analysis-comparison-result/1.0.0',
    corpus_read_scope: available.corpus_read_scope,
    comparison_universe: available.comparison_universe, search_index: available.search_index,
    concept_id: conceptId, coverage: { selected_release_count: 2,
      eligible_positive_fact_count: 3, matching_fact_count: 1, complete: true }, releases: [
      { storyline_release_id: first.storyline_release_id, scope_key: first.scope_key,
        label: first.label, transaction_id: first.transaction_id,
        release_coverage: { status: 'COMPLETE', source_gaps_present: false,
          qualification: 'REVIEWED_RELEASE' },
        state: 'MATCHING_ELIGIBLE_POSITIVE_FACTS', matching_fact_count: 1, facts: [fact] },
      { storyline_release_id: available.eligible_releases[1].storyline_release_id,
        scope_key: 'deal-two', label: 'Deal Two reviewed', transaction_id: 'transaction:two',
        release_coverage: { status: 'COMPLETE', source_gaps_present: false,
          qualification: 'REVIEWED_RELEASE' },
        state: 'NO_MATCHING_ELIGIBLE_POSITIVE_FACT', matching_fact_count: 0, facts: [] }
    ], qualification: COMPARISON_QUALIFICATION };
}
function mountedHarness(t, fetcher) {
  const original = Object.fromEntries(['useState', 'useRef', 'useEffect']
    .map(name => [name, React[name]]));
  const hooks = []; let index = 0; let effects = []; let mounted = true;
  let writesAfterUnmount = 0;
  React.useState = initial => {
    const position = index++;
    if (!hooks[position]) hooks[position] = {
      value: typeof initial === 'function' ? initial() : initial };
    return [hooks[position].value, next => {
      if (!mounted) writesAfterUnmount += 1;
      hooks[position].value = typeof next === 'function' ? next(hooks[position].value) : next;
    }];
  };
  React.useRef = initial => {
    const position = index++;
    if (!hooks[position]) hooks[position] = { ref: { current: initial } };
    return hooks[position].ref;
  };
  React.useEffect = callback => {
    const position = index++;
    if (!hooks[position]) effects.push(() => {
      hooks[position] = { cleanup: callback() };
    });
  };
  function unmount() {
    if (!mounted) return;
    mounted = false; hooks.forEach(hook => hook?.cleanup?.());
  }
  t.after(() => {
    unmount(); Object.entries(original).forEach(([name, value]) => { React[name] = value; });
  });
  return { render() {
    index = 0; effects = [];
    const tree = OrdinaryAnalysisComparison({ initialAvailability: available,
      styles: {}, fetcher });
    effects.forEach(effect => effect());
    return tree;
  }, unmount, writesAfterUnmount: () => writesAfterUnmount,
  stateValues: () => hooks.map(row => row?.value) };
}

test('shows the honest live blocker without offering a comparison action', () => {
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisComparison,
    { initialAvailability: unavailable, styles: {} }));
  assert.match(html, /Compare reviewed deal histories/);
  assert.match(html, /Comparison is not available yet/);
  assert.match(html, /at least two reviewed deals have been checked/i);
  assert.match(html, /one saved comparison set/i);
  assert.doesNotMatch(html, /CorpusReadScope|eligible positive facts|search index|comparison universe/i);
  assert.match(html, /href="\/storylines\/search"/);
  assert.doesNotMatch(html, /<button|Compare now|typical|unusual/i);
});

test('offers deterministic structured comparison only for the bound corpus releases', () => {
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisComparison,
    { initialAvailability: available, styles: {}, fetcher: async () => null }));
  assert.match(html, /Five reviewed deals/);
  assert.match(html, /Deal One reviewed/);
  assert.match(html, /Deal Two reviewed/);
  assert.match(html, /Reviewed facts: 2/);
  assert.match(html, /Event type/);
  assert.doesNotMatch(html, /eligible positive|corpus|search index|reviewed releases/i);
  assert.match(html, /<button[^>]*>Compare selected deals<\/button>/);
  assert.doesNotMatch(html, /draft|typical|unusual/i);
});

test('renders exact event return navigation and source context controls without an absence claim', () => {
  const first = available.eligible_releases[0];
  const occurrenceId = id('occurrence', '5');
  const recordId = id('revision', '6');
  const evidenceId = id('evidence-span', '7');
  const eventHref = `/storylines/deals/${encodeURIComponent(first.transaction_id)}?${
    new URLSearchParams({ job_id: first.ordinary_analysis_job_id,
      storyline_release_id: first.storyline_release_id }).toString()}#${
    encodeURIComponent(occurrenceId)}`;
  const sourceHref = `/api/storylines/analysis-result?${new URLSearchParams({
    job_id: first.ordinary_analysis_job_id, storyline_release_id: first.storyline_release_id,
    evidence_span_id: evidenceId, source_context: '1',
    analysis_snapshot_id: first.analysis_snapshot_id, occurrence_id: occurrenceId,
    record_id: recordId }).toString()}`;
  const result = { coverage: { matching_fact_count: 1, selected_release_count: 2 },
    qualification: COMPARISON_QUALIFICATION, releases: [
      { ...first, state: 'MATCHING_ELIGIBLE_POSITIVE_FACTS', matching_fact_count: 1,
        release_coverage: { status: 'COMPLETE', source_gaps_present: false,
          qualification: 'REVIEWED_RELEASE' },
        facts: [{ record_id: recordId, occurrence_id: occurrenceId,
          concept_id: 'governance.decision', date_state: 'EXACT_DATE', date: '2025-01-02',
          heading: 'Board decision', lead: 'The Board approved the proposal.',
          details: ['Only if price improves.'],
          event_href: eventHref, source_links: [{ evidence_span_id: evidenceId,
            href: sourceHref }] }] },
      { ...available.eligible_releases[1],
        release_coverage: { status: 'PARTIAL', source_gaps_present: true,
          qualification: 'REVIEWED_RELEASE' }, state: 'NO_MATCHING_ELIGIBLE_POSITIVE_FACT',
        matching_fact_count: 0, facts: [] }
    ] };
  const html = renderToStaticMarkup(React.createElement(ComparisonResults,
    { result, availability: available, styles: {}, fetcher: async () => null }));
  assert.ok(html.includes(`href="${eventHref.replace('&', '&amp;')}"`));
  assert.match(html, /<summary>Source 1<\/summary>/);
  assert.match(html, /Only if price improves\./);
  assert.match(html, /This reviewed deal records source gaps\./);
  assert.match(html, /Source coverage is partial\./);
  assert.match(html, /No reviewed facts match this filter\. This does not show that the event did not happen\./);
  assert.ok(html.includes(COMPARISON_QUALIFICATION));
  assert.doesNotMatch(html.replace(COMPARISON_QUALIFICATION, ''), /typical|unusual|ABSENT/i);
});

test('does not display a late result after the selected concept changes', async t => {
  const pending = [deferred(), deferred()]; let call = 0;
  const view = mountedHarness(t, () => pending[call++].promise);
  let tree = view.render();
  find(tree, 'form')[0].props.onSubmit({ preventDefault() {} });
  tree = view.render();
  find(tree, 'select')[0].props.onChange({ target: { value: 'bid.proposal' } });
  pending[0].resolve({ ok: true, status: 200,
    json: async () => comparisonResult('governance.decision', 'Stale response.') });
  await tick(); await tick();
  tree = view.render();
  assert.equal(view.stateValues()[2], null);
  find(tree, 'form')[0].props.onSubmit({ preventDefault() {} });
  pending[1].resolve({ ok: true, status: 200,
    json: async () => comparisonResult('bid.proposal', 'Current response.') });
  await tick(); await tick();
  assert.equal(call, 2);
  assert.equal(view.stateValues()[4], '');
  assert.equal(view.stateValues()[2]?.releases?.[0]?.facts?.[0]?.lead, 'Current response.');
});

test('does not display a late result after the selected releases change', async t => {
  const pending = deferred();
  const view = mountedHarness(t, () => pending.promise);
  let tree = view.render();
  find(tree, 'form')[0].props.onSubmit({ preventDefault() {} });
  tree = view.render();
  find(tree, 'input')[0].props.onChange({ target: { checked: false } });
  pending.resolve({ ok: true, status: 200,
    json: async () => comparisonResult('governance.decision', 'Wrong selection.') });
  await tick(); await tick();
  assert.equal(view.stateValues()[2], null);
  assert.equal(view.stateValues()[0].length, 1);
});

test('does not write comparison state after unmount', async t => {
  const pending = deferred();
  const view = mountedHarness(t, () => pending.promise);
  find(view.render(), 'form')[0].props.onSubmit({ preventDefault() {} });
  view.unmount();
  pending.resolve({ ok: true, status: 200,
    json: async () => comparisonResult('governance.decision', 'Late response.') });
  await tick(); await tick();
  assert.equal(view.writesAfterUnmount(), 0);
});
