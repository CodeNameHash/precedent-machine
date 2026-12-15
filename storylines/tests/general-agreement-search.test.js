'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const { parseFilters, loadCompletedDealSearchPage } = require('../lib/server/completed-deal-search');
const { searchAgreementCollection } = require('../lib/server/general-agreement-search');
const { combineCatalogue } = require('../lib/server/deal-terms-product');
const { searchHref, saveQuery, readSavedQueries } = require('../lib/client/completed-deal-queries');
const { localTypeFromHref } = require('../lib/client/completed-search-results');
const h = char => char.repeat(64);

function fixture() {
  const unit = { node_occurrence_id: h('5'), heading_or_reference: 'Section 7.1', document_order: 1,
    text: 'The obligation to close is subject to regulatory approval.', context_spans: [
      { kind: 'GOVERNING_CHAPEAU', node_occurrence_id: h('6'), text: 'The following conditions apply to both parties.' }] };
  const claim = { claim_occurrence_id: h('7'), family_key: 'CLOSING_CONDITIONS',
    classification_levels: [{ value: 'Both parties' }, { value: 'Closing conditions' }],
    state: { review_state: 'APPROVED_LIMITED' }, limitation: { text: 'No deadline is stated.' },
    source: { node_occurrence_ids: [unit.node_occurrence_id], spans: [] }, fields: [] };
  const document = { transaction_id: h('1'), deal_key: h('2'),
    deal_identity: { issuer_cik: '0000000123', accession: '0000000123-26-000001', document_role_key: 'MERGER_AGREEMENT' },
    provenance: { sec_document_name: 'agreement.htm' }, source_units: [unit], claims: [claim] };
  const agreement = { transactionId: h('1'), label: 'Same / Name', href: `/storylines/terms/${h('1')}`, documents: [document] };
  const registry = { deals: [agreement], unavailableCount: 0 };
  const deal = { key: 'matched', label: 'Same / Name', state: 'ready', selection: { transaction_id: h('1'), reading_revision: h('a') }, revision: h('a'), href: '/deal' };
  const original = { deals: [deal, { ...deal, key: 'same-name-only', selection: { transaction_id: h('9') } }], unavailableCount: 0 };
  return { unit, claim, document, registry, original, catalogue: combineCatalogue(original, registry) };
}

function context(query = {}, env = { VERCEL_ENV: 'preview', STORYLINES_SAVED_PREVIEW_ENABLED: '1' }) {
  const headers = {};
  return { query, env, req: { method: 'GET' }, res: { setHeader(key, value) { headers[key] = value; }, removeHeader(key) { delete headers[key]; } }, headers };
}

test('agreement search uses exact transaction IDs and source wording, never company-name matches', () => {
  const f = fixture();
  const run = filters => searchAgreementCollection({ ...f, filters: parseFilters({ collection: 'agreements', ...filters }) });
  assert.equal(run({ q: '' }), null);
  assert.equal(run({ q: 'Same' }).total, 0);
  assert.equal(run({ q: 'regulatory approval', deal: 'same-name-only' }).total, 0);
  const found = run({ q: 'regulatory approval', deal: 'matched' });
  assert.equal(found.total, 1); assert.equal(found.rows[0].unit.text, f.unit.text);
  assert.deepEqual(found.rows[0].unit.context_spans, f.unit.context_spans);
  assert.equal(found.rows[0].claims[0].limitation.text, f.claim.limitation.text);
  assert.equal(found.rows[0].claims[0].source, undefined);
  assert.equal(found.rows[0].sourceHref, 'https://www.sec.gov/Archives/edgar/data/123/000000012326000001/agreement.htm');
});

test('duplicate document units collapse into one result without losing claim limitations', () => {
  const f = fixture();
  const second = { ...f.document, deal_key: h('3'), claims: [{ ...f.claim, claim_occurrence_id: h('8'),
    limitation: { text: 'A second limitation.' } }] };
  f.registry.deals[0].documents.push(second);
  const result = searchAgreementCollection({ ...f, filters: { q: 'regulatory approval' } });
  assert.equal(result.total, 1); assert.equal(result.rows[0].claims.length, 2);
  f.registry.deals[0].documents = [{ ...f.document, claims: [{ ...f.claim, state: { review_state: 'REVIEW_ONLY' } }] }];
  assert.equal(searchAgreementCollection({ ...f, filters: { q: 'regulatory approval' } }).total, 0);
});

test('agreement collection cannot reinterpret event, party or negotiation date filters', () => {
  for (const extra of [{ mode: 'events' }, { concept: 'bid.proposal' }, { event1: 'bid.proposal', event2: 'bid.proposal' },
    { party: 'Buyer' }, { from: '2025-01-01' }, { type: 'board', collection: 'agreements' }]) {
    assert.throws(() => parseFilters({ collection: 'both', q: 'approval', ...extra }), /QUERY_INVALID/);
  }
  for (const bad of [{ collection: 'unknown' }, { collection: ['both'] }, { agreementPage: '2' },
    { collection: 'agreements', agreementPage: '0', q: 'approval' }]) assert.throws(() => parseFilters(bad), /QUERY_INVALID/);
  assert.equal(parseFilters({ collection: 'both', mode: 'language', q: 'approval', type: 'board' }).type, 'board');
});

test('blank search and agreement-only searches do not load negotiation runtimes', async () => {
  const f = fixture(); let runtimeCalls = 0;
  const options = { authenticate() {}, catalogueLoader: async () => f.original, registryLoader: async () => f.registry,
    runtimeProvider() { runtimeCalls++; throw Error('Negotiations must not run'); } };
  const blank = await loadCompletedDealSearchPage(context(), options);
  assert.equal(blank.props.result, null); assert.equal(blank.props.agreementResults, undefined);
  const searched = await loadCompletedDealSearchPage(context({ collection: 'agreements', q: 'regulatory approval' }), options);
  assert.equal(searched.props.agreementResults.total, 1); assert.equal(searched.props.result.searchedCount, 0);
  assert.equal(runtimeCalls, 0);
  const absent = await loadCompletedDealSearchPage(context({ collection: 'agreements', q: 'approval' }), {
    ...options, registryLoader: async () => ({ deals: [], unavailableCount: 0 }) });
  assert.deepEqual(absent, { notFound: true });
});

test('both collections retain distinct results and accept exact agreement-only deal selections', async () => {
  const f = fixture(); let calls = 0;
  const options = { authenticate() {}, catalogueLoader: async () => ({ ...f.original, deals: [f.original.deals[0]] }),
    registryLoader: async () => f.registry, runtimeProvider: async () => {
      calls++; return { metadata: async () => ({ readingRevision: h('a'), indexId: 'index' }),
        search: async () => ({ results: [], background_passages: { state: 'AVAILABLE', results: [] } }) };
    } };
  const both = await loadCompletedDealSearchPage(context({ collection: 'both', q: 'approval' }), options);
  assert.equal(calls, 1); assert.equal(both.props.result.matchedCount, 0); assert.equal(both.props.agreementResults.total, 1);
  const alone = await loadCompletedDealSearchPage(context({ collection: 'both', q: 'approval', deal: `terms-${h('1')}` }), {
    ...options, catalogueLoader: async () => ({ deals: [], unavailableCount: 0 }) });
  assert.equal(alone.props.agreementResults.total, 1); assert.equal(calls, 1);
});

test('authentication and feature checks happen before any agreement data is loaded', async () => {
  let loads = 0;
  const options = { authenticate() { throw Error('Denied'); }, registryLoader: async () => { loads++; throw Error('must not load'); },
    catalogueLoader: async () => { loads++; throw Error('must not load'); } };
  const privateRequest = context({}, { NODE_ENV: 'development', STORYLINES_SAVED_PREVIEW_ENABLED: '1' });
  const denied = await loadCompletedDealSearchPage(privateRequest, options);
  assert.equal(denied.props.authenticationRequired, true); assert.equal(privateRequest.res.statusCode, 401);
  assert.deepEqual(await loadCompletedDealSearchPage(context({}, { VERCEL_ENV: 'production' }), options), { notFound: true });
  assert.equal(loads, 0);
});

test('pagination, copied searches and local event filters preserve the selected collection', () => {
  const f = fixture();
  f.document.source_units = Array.from({ length: 41 }, (_, index) => ({ ...f.unit, node_occurrence_id: String(index), document_order: index }));
  f.claim.source.node_occurrence_ids = f.document.source_units.map(unit => unit.node_occurrence_id);
  const result = searchAgreementCollection({ ...f, filters: { q: 'approval', agreementPage: '2' } });
  assert.equal(result.total, 41); assert.equal(result.rows.length, 1); assert.equal(result.hasMore, false);
  assert.throws(() => searchAgreementCollection({ ...f, filters: { q: 'approval', agreementPage: '3' } }), /QUERY_INVALID/);
  const filters = { q: 'approval', collection: 'both', mode: 'language', agreementPage: '2' };
  assert.match(searchHref(filters), /collection=both/);
  assert.equal(localTypeFromHref(searchHref({ ...filters, type: 'board' }), filters), 'board');
  assert.equal(localTypeFromHref(searchHref({ ...filters, collection: 'agreements' }), filters), null);
  let saved; const storage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  saveQuery(storage, filters, 'Both sources'); assert.deepEqual(readSavedQueries(storage)[0].filters, filters);
});

test('General search has one conditional collection control, exact quotations and clear source context', async () => {
  const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), ts = require('typescript');
  const React = require('react'), { renderToStaticMarkup } = require('react-dom/server'), cheerio = require('cheerio');
  const filename = path.resolve('../pages/storylines/explore.js'), page = new Module(filename, module), realRequire = Module.createRequire(filename);
  page.filename = filename; page.paths = Module._nodeModulePaths(path.dirname(filename));
  page.require = id => id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key })
    : id.includes('ProductNavigation') ? () => null : realRequire(id);
  page._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, filename);
  const render = props => cheerio.load(renderToStaticMarkup(React.createElement(page.exports.default, props)));
  const f = fixture();
  assert.equal(render({ catalogue: f.original, filters: {}, result: null })('select[name=collection]').length, 0);
  const blank = render({ catalogue: f.catalogue, filters: {}, result: null });
  assert.equal(blank('select[name=collection] option').length, 3); assert.equal(blank('blockquote').length, 0);
  const props = (await loadCompletedDealSearchPage(context({ collection: 'agreements', mode: 'language', q: 'approval' }), {
    authenticate() {}, catalogueLoader: async () => f.original, registryLoader: async () => f.registry })).props;
  const found = render(props);
  assert.equal(found('[aria-label="Filter search results"]').length, 0);
  assert.equal(found('[aria-label="Agreement wording results"] article').length, 1);
  assert.equal(found('blockquote').first().text(), f.unit.text);
  assert.match(found.text(), /No deadline is stated/); assert.match(found.text(), /Provision context/);
  assert.equal(found('input[name=party]').length, 0); assert(!found.text().includes('No matches found'));
});
