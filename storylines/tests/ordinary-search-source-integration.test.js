'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };

const { createOrdinaryAnalysisSearchHandler }
  = require('../lib/server/ordinary-analysis-search-route');
const { createOrdinaryAnalysisResultHandler }
  = require('../lib/server/ordinary-analysis-result-route');
const { searchOrdinaryAnalysis } = require('../lib/storylines/ordinary-analysis-search');
const { searchOrdinaryAnalyses }
  = require('../lib/client/ordinary-analysis-search-client');
const { OrdinaryAnalysisSearch, SearchResults, SearchSource }
  = require('../components/storylines/OrdinaryAnalysisSearch');

const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'ben',
    reviewer_id: 'reviewer-ben', secret: 'a-long-test-only-secret-for-review' }]) };
const auth = `Basic ${Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}`;
const id = (kind, character) => `${kind}:${character.repeat(64)}`;

function occurrence(character) {
  const occurrenceId = id('occurrence', character);
  return { occurrence_id: occurrenceId,
    timing: { state: 'EXACT_DATE', field: 'decision_date',
      label: '2025-09-10', sort_key: '2025-09-10' }, records: [{
      record_id: id('candidate', character), record_kind: 'DRAFT_PROPOSAL',
      concept_id: 'governance.decision', occurrence_id: occurrenceId,
      value: { decision_date: '2025-09-10', decision_body: 'Board',
        decision_action: 'Discussed regulatory concerns about the Party 1 proposal.',
        subject: 'Party 1 proposal', conditions: ['Proceed only if the concerns are resolved.'] },
      evidence_span_ids: [id('evidence-span', character)],
      selected_revision_id: id('revision', character), later_revisions: [],
      review_state: 'PROPOSED', qualification: null, exception_state: null,
      automation_outcome: null }] };
}

function scope({ lane, character, transactionId, releaseCharacter = null }) {
  const selected = occurrence(character);
  const jobId = id('ordinary-analysis-job', character);
  const runId = id('analysis-run', character);
  const releaseId = releaseCharacter ? id('storyline-release', releaseCharacter) : null;
  return { scope_key: `${lane.toLowerCase()}-deal`, label: `${lane} saved deal`, lane,
    ordinary_analysis_job_id: jobId, storyline_release_id: releaseId,
    background_record_ids: selected.records.map(record => record.record_id),
    account: { schema: 'storylines-ordinary-chronological-account/1.0.0',
      scope_kind: lane === 'DRAFT' ? 'ANALYSIS_RUN' : 'STORYLINE_RELEASE',
      read_scope: lane === 'DRAFT' ? { analysis_run_id: runId }
        : { storyline_release_id: releaseId },
      transaction_id: transactionId, analysis_snapshot_id: id('analysis-snapshot', character),
      record_count: 1, occurrence_count: 1, coverage: { status: 'COMPLETE',
        source_gaps_present: false, source_scope: null,
        qualification: lane === 'DRAFT' ? 'UNQUALIFIED_DRAFT' : 'REVIEWED_RELEASE' },
      dated_occurrences: [selected], uncertain_occurrences: [] } };
}

const draft = scope({ lane: 'DRAFT', character: '1', transactionId: 'transaction:draft' });
const reviewed = scope({ lane: 'REVIEWED', character: '2', transactionId: 'transaction:reviewed',
  releaseCharacter: '3' });
const scopes = [draft, reviewed];
const catalogue = { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0',
  scopes: scopes.map(row => ({ scope_key: row.scope_key, label: row.label, lane: row.lane,
    result_locator: { transaction_id: row.account.transaction_id,
      ordinary_analysis_job_id: row.ordinary_analysis_job_id,
      storyline_release_id: row.storyline_release_id } })) };
const query = { schema: 'storylines-ordinary-analysis-search-query/1.1.0',
  scope_keys: scopes.map(row => row.scope_key), bidder: null, event: null,
  date_from: null, date_to: null, cursor: null, limit: 20,
  text: 'regulatory concerns', topic: 'PROPOSAL_RESPONSE' };

function response() {
  return { headers: {}, statusCode: null, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
}

async function invoke(handler, req) {
  const res = response();
  await handler(req, res);
  return res;
}

function evidenceEnvelope(selected, quotation) {
  const evidenceId = selected.account.dated_occurrences[0].records[0].evidence_span_ids[0];
  const bytes = Buffer.byteLength(quotation);
  return { state: 'READY', ordinary_analysis_job_id: selected.ordinary_analysis_job_id,
    analysis_run_id: selected.account.scope_kind === 'ANALYSIS_RUN'
      ? selected.account.read_scope.analysis_run_id : id('analysis-run', '4'),
    analysis_snapshot_id: selected.account.analysis_snapshot_id,
    result: { schema: 'storylines-scoped-evidence/1.0.0',
      read_scope: selected.account.read_scope, evidence_span_id: evidenceId,
      document_id: '5'.repeat(64), source_unit_id: id('source-unit', '6'),
      start_byte: 0, end_byte: bytes, quotation,
      context_start_byte: 0, context_end_byte: bytes, context_text: quotation } };
}

function handlers() {
  const search = createOrdinaryAnalysisSearchHandler({ env, runtimeProvider: () => ({
    listScopes: () => catalogue.scopes,
    search: selectedQuery => searchOrdinaryAnalysis({ scopes, query: selectedQuery })
  }) });
  const draftEvidence = evidenceEnvelope(draft, 'Draft source: regulatory concerns.');
  const reviewedEvidence = evidenceEnvelope(reviewed, 'Reviewed source: regulatory concerns.');
  const evidence = createOrdinaryAnalysisResultHandler({ env,
    servingRuntimeProvider: () => ({
      readEvidence: async () => structuredClone(draftEvidence),
      readSourceContext: async input => {
        const record = draft.account.dated_occurrences[0].records[0];
        assert.equal(input.job_id, draft.ordinary_analysis_job_id);
        assert.equal(input.analysis_snapshot_id, draft.account.analysis_snapshot_id);
        assert.equal(input.occurrence_id, record.occurrence_id);
        assert.equal(input.record_id, record.record_id);
        assert.equal(input.evidence_span_id, record.evidence_span_ids[0]);
        return structuredClone(draftEvidence);
      }
    }),
    runtimeProvider: () => ({ read: async () => structuredClone(reviewedEvidence),
      readSourceContext: async input => {
        const record = reviewed.account.dated_occurrences[0].records[0];
        assert.equal(input.job_id, reviewed.ordinary_analysis_job_id);
        assert.equal(input.analysis_snapshot_id, reviewed.account.analysis_snapshot_id);
        assert.equal(input.occurrence_id, record.occurrence_id);
        assert.equal(input.record_id, record.record_id);
        assert.equal(input.evidence_span_id, record.evidence_span_ids[0]);
        assert.equal(input.storyline_release_id, reviewed.storyline_release_id);
        return structuredClone(reviewedEvidence);
      } }) });
  return { search, evidence };
}

function routedFetcher(selectedHandlers, calls = []) {
  return async (url, options = {}) => {
    calls.push({ url, options });
    const parsed = new URL(url, 'https://preview.example');
    const handler = parsed.pathname === '/api/storylines/analysis-search'
      ? selectedHandlers.search : selectedHandlers.evidence;
    const method = options.method || 'GET';
    const req = { method, query: Object.fromEntries(parsed.searchParams),
      body: options.body ? JSON.parse(options.body) : '', headers: { authorization: auth,
        ...(method === 'POST' ? { 'content-type': 'application/json',
          origin: 'https://preview.example', host: 'preview.example',
          'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' } : {}) } };
    const res = await invoke(handler, req);
    return { ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode, json: async () => res.body };
  };
}

async function openSource(row, fetcher) {
  const originalState = React.useState;
  const originalRef = React.useRef;
  let state;
  const ref = { current: false };
  React.useState = initial => [state || initial, next => { state = next; }];
  React.useRef = () => ref;
  try {
    const render = () => SearchSource({ row, link: row.source_links[0], index: 0, fetcher });
    render().props.onToggle({ currentTarget: { open: true } });
    await new Promise(resolve => setImmediate(resolve));
    const html = renderToStaticMarkup(render());
    return { state, html };
  } finally {
    React.useState = originalState;
    React.useRef = originalRef;
  }
}

test('1.1 handler, client and source opener preserve exact draft and reviewed identity', async () => {
  const selectedHandlers = handlers();
  const calls = [];
  const fetcher = routedFetcher(selectedHandlers, calls);
  const result = await searchOrdinaryAnalyses({ query, catalogue, fetcher });
  assert.equal(result.lanes.draft[0].evidence_scope.analysis_run_id,
    draft.account.read_scope.analysis_run_id);
  assert.equal(result.lanes.reviewed[0].evidence_scope.storyline_release_id,
    reviewed.storyline_release_id);

  const draftSource = await openSource(result.lanes.draft[0], fetcher);
  const reviewedSource = await openSource(result.lanes.reviewed[0], fetcher);
  assert.equal(draftSource.state.status, 'READY');
  assert.equal(reviewedSource.state.status, 'READY');
  assert.match(draftSource.html, /Draft source: regulatory concerns/);
  assert.match(reviewedSource.html, /Reviewed source: regulatory concerns/);
  const evidenceCalls = calls.filter(call => call.url.includes('analysis-result'));
  assert.equal(evidenceCalls.length, 2);
  assert.ok(evidenceCalls.every(call => new URL(call.url, 'https://preview.example')
    .searchParams.get('source_context') === '1'));
  assert.match(evidenceCalls[0].url, /job_id=ordinary-analysis-job%3A1{64}/);
  assert.doesNotMatch(evidenceCalls[0].url, /storyline_release_id=/);
  assert.match(evidenceCalls[1].url, /storyline_release_id=storyline-release%3A3{64}/);
});

test('topic results expand sources in-page and never navigate to raw API JSON', async () => {
  const result = await searchOrdinaryAnalyses({ query, catalogue,
    fetcher: routedFetcher(handlers()) });
  const html = renderToStaticMarkup(React.createElement(SearchResults,
    { result, styles: {}, fetcher: routedFetcher(handlers()) }));
  assert.match(html, /<summary>Source 1<\/summary>/);
  assert.match(html, /Open saved event/);
  assert.doesNotMatch(html, /href="\/api\/storylines\/analysis-result/);
  assert.doesNotMatch(html, />Open source in saved event/);
});

test('source opening rejects valid-looking run and reviewed-version rebound identities', async () => {
  const fetcher = routedFetcher(handlers());
  const result = await searchOrdinaryAnalyses({ query, catalogue, fetcher });
  const changedDraft = structuredClone(result.lanes.draft[0]);
  changedDraft.evidence_scope.analysis_run_id = id('analysis-run', '9');
  const changedReviewed = structuredClone(result.lanes.reviewed[0]);
  changedReviewed.evidence_scope.storyline_release_id = id('storyline-release', '8');
  const draftSource = await openSource(changedDraft, fetcher);
  const reviewedSource = await openSource(changedReviewed, fetcher);
  assert.deepEqual(draftSource.state, { status: 'ERROR', evidence: null });
  assert.deepEqual(reviewedSource.state, { status: 'ERROR', evidence: null });
  assert.match(draftSource.html, /This source could not be verified/);
  assert.match(reviewedSource.html, /This source could not be verified/);
});

test('a completed search cannot restore results after its query becomes stale', async () => {
  const selectedHandlers = handlers();
  const liveFetcher = routedFetcher(selectedHandlers);
  let release;
  const delayedFetcher = (url, options) => new Promise(resolve => {
    release = () => { void liveFetcher(url, options).then(resolve); };
  });
  const originalState = React.useState;
  const originalRef = React.useRef;
  const originalEffect = React.useEffect;
  const values = [];
  const refs = [];
  let stateIndex = 0;
  let refIndex = 0;
  React.useState = initial => {
    const index = stateIndex++;
    if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial;
    return [values[index], next => { values[index] = typeof next === 'function'
      ? next(values[index]) : next; }];
  };
  React.useRef = initial => {
    const index = refIndex++;
    if (!(index in refs)) refs[index] = { current: initial };
    return refs[index];
  };
  React.useEffect = () => {};
  const render = () => {
    stateIndex = 0; refIndex = 0;
    return OrdinaryAnalysisSearch({ initialCatalogue: catalogue, fetcher: delayedFetcher });
  };
  function all(node, type, found = []) {
    if (!node || typeof node !== 'object') return found;
    if (node.type === type) found.push(node);
    React.Children.forEach(node.props?.children, child => all(child, type, found));
    return found;
  }
  try {
    const first = render();
    all(first, 'form')[0].props.onSubmit({ preventDefault() {} });
    const pending = render();
    const wording = all(pending, 'label').find(label =>
      label.props.children[0]?.props?.children === 'Words in saved detail');
    wording.props.children[1].props.onChange({ target: { value: 'different words' } });
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(values[8], null);
    assert.equal(values[4], 'different words');
  } finally {
    React.useState = originalState;
    React.useRef = originalRef;
    React.useEffect = originalEffect;
  }
});
