'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { savedReleaseFixture } = require('./helpers/saved-release-comparison-fixture');
const { createOrdinaryAnalysisReleaseCollection, prepareOrdinaryAnalysisCollectionComparison }
  = require('../lib/storylines/ordinary-analysis-comparison');
const { createOrdinaryAnalysisComparisonRuntime } = require('../lib/server/ordinary-analysis-comparison-runtime');
const { createOrdinaryAnalysisComparisonHandler } = require('../lib/server/ordinary-analysis-comparison-route');
const { compareOrdinaryAnalyses, loadOrdinaryAnalysisComparisonAvailability,
  loadOrdinaryComparisonEvidence, loadOrdinaryComparisonEvent }
  = require('../lib/client/ordinary-analysis-comparison');

const env = { VERCEL_ENV: 'preview', NODE_ENV: 'production',
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{ login: 'test', reviewer_id: 'test-reviewer',
    secret: 'synthetic-comparison-test-password' }]) };
const auth = `Basic ${Buffer.from('test:synthetic-comparison-test-password').toString('base64')}`;
const queryFor = availability => ({ schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
  corpus_read_scope: availability.corpus_read_scope, concept_id: 'contact.event',
  selected_storyline_release_ids: availability.eligible_releases.map(row => row.storyline_release_id) });

async function fixture(t) {
  const fixtures = await Promise.all([savedReleaseFixture(t, 0), savedReleaseFixture(t, 1)]);
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Synthetic reviewed comparison',
    version: '1', search_index_version: '1', releases: fixtures.map(row => row.release) });
  const comparisonPackage = prepareOrdinaryAnalysisCollectionComparison({ collection,
    collection_id: collection.collection_id }).comparison_package;
  const options = { comparisonPackage, savedReleaseMembers: fixtures.map(row => ({
    member_id: row.member.member_id, configuration: row.configuration })) };
  const runtime = createOrdinaryAnalysisComparisonRuntime(options);
  const handler = createOrdinaryAnalysisComparisonHandler({ env, runtimeProvider: () => runtime });
  const calls = [];
  async function fetcher(href, init = {}, authorised = true) {
    calls.push({ href, init });
    const url = new URL(href, 'https://preview.example');
    const res = { headers: {}, statusCode: null, body: null,
      setHeader(key, value) { this.headers[key] = value; },
      status(status) { this.statusCode = status; return this; }, json(body) { this.body = body; return this; } };
    const query = {};
    for (const [key, value] of url.searchParams) query[key] = Object.hasOwn(query, key)
      ? [].concat(query[key], value) : value;
    await handler({ method: init.method || 'GET', query,
      body: init.body ? JSON.parse(init.body) : '', headers: {
        ...(authorised ? { authorization: auth } : {}),
        'content-type': init.headers?.['Content-Type'], origin: 'https://preview.example',
        host: 'preview.example', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' } }, res);
    assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
    return { ok: res.statusCode === 200, status: res.statusCode, json: async () => structuredClone(res.body) };
  }
  return { fixtures, collection, options, runtime, handler, fetcher, calls };
}

test('two synthetic reviewed releases compare through authenticated handler and client, without jobs', async t => {
  const f = await fixture(t);
  const before = f.fixtures.map(row => fs.readFileSync(row.configuration.workspace_file));
  const availability = await loadOrdinaryAnalysisComparisonAvailability({ fetcher: f.fetcher });
  assert.equal(availability.comparison_enabled, true);
  assert(availability.eligible_releases.every(row => row.member_kind === 'SAVED_RELEASE'
    && !Object.hasOwn(row, 'ordinary_analysis_job_id')));
  const result = await compareOrdinaryAnalyses({ query: queryFor(availability), availability, fetcher: f.fetcher });
  assert.deepEqual(result.coverage, { selected_release_count: 2, eligible_positive_fact_count: 2,
    matching_fact_count: 2, complete: true });
  for (const row of result.releases) {
    const release = availability.eligible_releases.find(item => item.storyline_release_id === row.storyline_release_id);
    const fact = row.facts[0], link = fact.source_links[0];
    const evidence = await loadOrdinaryComparisonEvidence({ release, fact, link, fetcher: f.fetcher });
    assert.equal(evidence.quotation, 'On 3 September, Café Alpha made an initial approach.');
    assert.equal(evidence.context_text, evidence.quotation);
    assert.equal(evidence.start_byte, link.evidence.start_byte);
    assert.equal(evidence.end_byte, link.evidence.end_byte);
    assert.equal(evidence.document_id, link.evidence.document_id);
    assert.deepEqual(evidence.read_scope, { storyline_release_id: release.storyline_release_id });
    const event = await loadOrdinaryComparisonEvent({ release, fact, fetcher: f.fetcher });
    assert.deepEqual(event.facts, row.facts);
    assert.equal(event.member_id, release.saved_release_member_id);
    assert.equal(event.occurrence_id, fact.occurrence_id);
    assert.equal(row.release_coverage.status, 'PARTIAL');
  }
  assert(f.calls.every(call => !/job_id=/.test(call.href)));
  f.fixtures.forEach((row, index) => assert.deepEqual(fs.readFileSync(row.configuration.workspace_file), before[index]));
  assert.doesNotMatch(JSON.stringify(result), /workspace_file|source_bundle_sha256|\/tmp\//);
});

test('source/event handler refuses unauthenticated, foreign, repeated and mismatched selectors', async t => {
  const f = await fixture(t);
  const fact = f.fixtures[0].release.facts[0];
  assert.equal((await f.fetcher(fact.event_href, {}, false)).status, 401);
  for (const field of ['member', 'release', 'snapshot', 'occurrence', 'record', 'evidence']) {
    const url = new URL(fact.source_links[0].href, 'https://preview.example');
    url.searchParams.set(field, 'wrong');
    assert.equal((await f.fetcher(`${url.pathname}${url.search}`)).status, 400, field);
  }
  assert.equal((await f.fetcher(`${fact.event_href}&mode=event`)).status, 400);
  assert.equal((await f.fetcher(`${fact.event_href}&directory=/tmp`)).status, 400);
  const wrong = new URL(fact.source_links[0].href, 'https://preview.example');
  wrong.searchParams.set('occurrence', f.fixtures[1].release.facts[0].occurrence_id);
  assert.equal((await f.fetcher(`${wrong.pathname}${wrong.search}`)).status, 400);
});

test('changed file, missing trusted configuration and coherent stale index refuse', async t => {
  const f = await fixture(t);
  const availability = f.runtime.getAvailability();
  assert.throws(() => createOrdinaryAnalysisComparisonRuntime({
    comparisonPackage: f.options.comparisonPackage }), /CONFIG_INVALID/);
  const wrong = structuredClone(f.fixtures.map(row => row.release));
  wrong[0].facts[0].lead = 'Changed indexed interpretation';
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Stale', version: '2',
    search_index_version: '2', releases: wrong });
  const stale = createOrdinaryAnalysisComparisonRuntime({ ...f.options,
    comparisonPackage: prepareOrdinaryAnalysisCollectionComparison({ collection,
      collection_id: collection.collection_id }).comparison_package });
  await assert.rejects(stale.compare(queryFor(stale.getAvailability())), /BINDING_INVALID/);
  await assert.rejects(stale.readSaved(Object.fromEntries(new URL(wrong[0].facts[0].event_href,
    'https://preview.example').searchParams)), /BINDING_INVALID/);
  fs.appendFileSync(f.fixtures[0].configuration.workspace_file, ' ');
  await assert.rejects(f.runtime.compare(queryFor(availability)), /FILE_CHANGED/);
  assert.equal((await f.fetcher(f.fixtures[0].release.facts[0].event_href)).status, 503);
});

test('client refuses changed evidence, event identity and mutated in-flight caller state', async t => {
  const f = await fixture(t), availability = f.runtime.getAvailability();
  const release = availability.eligible_releases.find(row => row.scope_key === 'synthetic-0');
  const fact = structuredClone(f.fixtures[0].release.facts[0]);
  const link = structuredClone(fact.source_links[0]);
  for (const mutate of [body => { body.analysis_snapshot_id = f.fixtures[1].release.analysis_snapshot_id; },
    body => { body.evidence.quotation = 'x'.repeat(Buffer.byteLength(body.evidence.quotation)); }]) {
    const fetcher = async (...args) => { const response = await f.fetcher(...args);
      const body = await response.json(); mutate(body); return { ...response, json: async () => body }; };
    await assert.rejects(loadOrdinaryComparisonEvidence({ release, fact, link, fetcher }), /RESPONSE_INVALID/);
  }
  const badLink = structuredClone(link); badLink.evidence.quotation = 'x'.repeat(Buffer.byteLength(link.evidence.quotation));
  await assert.rejects(loadOrdinaryComparisonEvidence({ release, fact, link: badLink, fetcher: f.fetcher }), /RESPONSE_INVALID/);
  const fetcher = async (...args) => { const response = await f.fetcher(...args);
    const body = await response.json(); body.facts[0].lead = 'Replaced';
    return { ...response, json: async () => body }; };
  await assert.rejects(loadOrdinaryComparisonEvent({ release, fact, fetcher }), /RESPONSE_INVALID/);
  const mutationFetcher = async (...args) => {
    const response = await f.fetcher(...args); fact.lead = 'Changed after request';
    release.analysis_snapshot_id = 'changed'; link.evidence.quotation = 'Changed'; return response;
  };
  const opened = await loadOrdinaryComparisonEvent({ release, fact, fetcher: mutationFetcher });
  assert.notEqual(opened.facts[0].lead, fact.lead);
});

test('saved member uses an inline event consumer, not a fabricated job page', async t => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const priorCss = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = {}; };
  t.after(() => { if (priorCss) require.extensions['.css'] = priorCss;
    else delete require.extensions['.css']; });
  const { ComparisonResults } = require('../components/storylines/OrdinaryAnalysisComparison');
  const f = await fixture(t), availability = f.runtime.getAvailability();
  const result = await f.runtime.compare(queryFor(availability));
  const html = renderToStaticMarkup(React.createElement(ComparisonResults,
    { result, availability, styles: {}, fetcher: f.fetcher }));
  assert.equal((html.match(/Open saved event/g) || []).length, 2);
  assert.match(html, /<summary>Open saved event<\/summary>/);
  assert.doesNotMatch(html, /href="\/api\/|job_id=/);
  assert.match(html, /Source coverage is partial/);
  const tree = ComparisonResults({ result, availability, styles: {}, fetcher: f.fetcher });
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of React.Children.toArray(node.props?.children)) {
      const found = find(child, predicate); if (found) return found;
    }
    return null;
  }
  const eventElement = find(tree, node => node.type?.name === 'SavedComparisonEvent');
  assert(eventElement);
  const originalState = React.useState, originalRef = React.useRef;
  let state = null; const loading = { current: false };
  React.useState = initial => [state ??= initial, value => { state = value; }];
  React.useRef = () => loading;
  let loaded;
  try {
    const idle = eventElement.type(eventElement.props);
    const beforeCalls = f.calls.length;
    idle.props.onToggle({ currentTarget: { open: true } });
    for (let n = 0; n < 20 && state.status === 'LOADING'; n++) {
      await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(state.status, 'READY');
    assert.equal(f.calls.length, beforeCalls + 1);
    loaded = eventElement.type(eventElement.props);
    loaded.props.onToggle({ currentTarget: { open: false } });
    loaded.props.onToggle({ currentTarget: { open: true } });
    assert.equal(f.calls.length, beforeCalls + 1);
  } finally { React.useState = originalState; React.useRef = originalRef; }
  const openedHtml = renderToStaticMarkup(loaded);
  assert.match(openedHtml, /Initial approach/);
  assert.match(openedHtml, /not a full account of the event/);
  assert.match(openedHtml, /Source 1/);
});

test('mixed saved and ordinary job members retain separate readers and exact source links', async t => {
  const f = await fixture(t), second = f.fixtures[1];
  const legacy = structuredClone(second.release);
  delete legacy.member_kind; delete legacy.saved_release_member_id;
  legacy.ordinary_analysis_job_id = `ordinary-analysis-job:${'a'.repeat(64)}`;
  for (const fact of legacy.facts) {
    fact.event_href = `/storylines/deals/${legacy.transaction_id}?${new URLSearchParams({
      job_id: legacy.ordinary_analysis_job_id, storyline_release_id: legacy.storyline_release_id })}#${
      encodeURIComponent(fact.occurrence_id)}`;
    fact.source_links = fact.source_links.map(link => ({ evidence_span_id: link.evidence_span_id,
      href: `/api/storylines/analysis-result?${new URLSearchParams({ job_id: legacy.ordinary_analysis_job_id,
        storyline_release_id: legacy.storyline_release_id, evidence_span_id: link.evidence_span_id,
        source_context: '1', analysis_snapshot_id: legacy.analysis_snapshot_id,
        occurrence_id: fact.occurrence_id, record_id: fact.record_id })}` }));
  }
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Mixed synthetic collection',
    version: '1', search_index_version: '1', releases: [f.fixtures[0].release, legacy] });
  const snapshot = second.workspace.state.analysis_snapshot;
  const facts = Object.values(second.workspace.state.reviewed_snapshots)[0].accepted_revisions;
  let reads = 0;
  const envelope = result => ({ state: 'READY', ordinary_analysis_job_id: legacy.ordinary_analysis_job_id,
    analysis_run_id: snapshot.analysis_run_id, analysis_snapshot_id: snapshot.analysis_snapshot_id, result });
  const resultReader = { async read(input) {
    assert.equal(input.job_id, legacy.ordinary_analysis_job_id); reads++;
    return envelope({ schema: 'storylines-read-scope/1.0.0', scope_kind: 'STORYLINE_RELEASE',
      read_scope: { storyline_release_id: legacy.storyline_release_id }, status: 'ready',
      transaction_id: legacy.transaction_id, analysis_snapshot_id: legacy.analysis_snapshot_id,
      proposals: [], facts, execution_coverage: snapshot.execution_coverage });
  }, async readBackgroundRecordScope(input) {
    assert.equal(input.job_id, legacy.ordinary_analysis_job_id);
    return envelope({ contract_version: 'storylines-ordinary-background-record-scope/1.0.0',
      analysis_run_id: snapshot.analysis_run_id, analysis_snapshot_id: snapshot.analysis_snapshot_id,
      transaction_id: snapshot.transaction_id, background_candidate_ids: facts.map(row => row.candidate_id),
      outside_background_candidate_ids: [], unknown_scope_candidate_ids: [],
      candidate_counts: { all: 1, background: 1, outside_background: 0, unknown_scope: 0 } });
  } };
  const runtime = createOrdinaryAnalysisComparisonRuntime({ resultReader,
    savedReleaseMembers: f.options.savedReleaseMembers.slice(0, 1),
    comparisonPackage: prepareOrdinaryAnalysisCollectionComparison({ collection,
      collection_id: collection.collection_id }).comparison_package });
  const availability = runtime.getAvailability();
  const result = await compareOrdinaryAnalyses({ availability, query: queryFor(availability),
    fetcher: async (_url, init) => ({ ok: true, status: 200,
      json: async () => runtime.compare(JSON.parse(init.body)) }) });
  assert.equal(reads, 1);
  assert.equal(result.coverage.matching_fact_count, 2);
  assert.deepEqual(result.releases.find(row => row.storyline_release_id === legacy.storyline_release_id).facts,
    legacy.facts);
});
