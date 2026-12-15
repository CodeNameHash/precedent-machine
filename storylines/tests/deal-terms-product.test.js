'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const React = require('react'), ts = require('typescript'), cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');
const { validateConfig, loadTermsRegistry, combineCatalogue, loadTermsPage, attachTermsToReading } = require('../lib/server/deal-terms-product');
const { termsHref, sourceHref, fieldText, searchTerms, displayClaim } = require('../lib/storylines/deal-terms-presentation');
const h = char => char.repeat(64);

function fixture() {
  const unit = { node_occurrence_id: h('5'), heading_or_reference: 'Section 7.1', document_order: 1,
    text: 'The parties did not agree to exclusivity. The conditions remain subject to regulatory approval.', context_spans: [
      { kind: 'GOVERNING_CHAPEAU', node_occurrence_id: h('6'), text: 'The following conditions apply to the obligations of both parties.' }] };
  const claim = { claim_occurrence_id: h('7'), claim_revision_id: h('8'), family_key: 'CLOSING_CONDITIONS',
    classification_levels: [{ level: 'APPLIES_TO', value: 'Both parties' }, { level: 'PROVISION_TYPE', value: 'Closing conditions' }],
    section_reference: 'Section 7.1', state: { review_state: 'APPROVED_LIMITED' }, limitation: { text: 'The clause does not state a deadline.' },
    fields: [{ field_key: 'CONSENT', label: 'Consent required', fact_state: 'PRESENT', typed_value: false, rendered_value: 'No' },
      { field_key: 'DEADLINE', label: 'Deadline', fact_state: 'ABSENT', typed_value: null, examined_source_unit_id: h('5') },
      { field_key: 'INTEREST', label: 'Interest', fact_state: 'NOT_EXAMINED', typed_value: null }],
    source: { node_occurrence_ids: [h('5')], spans: [] } };
  const document = { transaction_id: h('1'), deal_key: h('2'),
    deal_identity: { issuer_cik: '0000000123', accession: '0000000123-26-000001', document_role_key: 'MERGER_AGREEMENT' },
    provenance: { sec_document_name: 'agreement.htm' }, source_units: [unit], claims: [claim] };
  const release = { corpus_id: h('a'), package_digest: h('b'), bundle_digest: h('c'),
    transactions: [{ transaction_id: h('1'), label: 'Sample / Buyer', target: 'Sample', buyer: 'Buyer' }] };
  return { unit, claim, document, release, config: { schema: 'deal-terms-releases/1', releases: [release] },
    loaded: { state: 'AVAILABLE', corpus_id: h('a'), package_digest: h('b'), production_release_id: h('d'), documents: [document] } };
}

test('empty configuration performs no package read and does not add placeholder modules', async () => {
  const result = await loadTermsRegistry({ config: { schema: 'deal-terms-releases/1', releases: [] }, packageLoader() { throw Error('must not read'); } });
  assert.deepEqual(result, { deals: [], unavailableCount: 0 });
  assert.throws(() => validateConfig({ schema: 'unknown', releases: [] }), /CONFIG_INVALID/);
});

test('registry requires exact corpus, package and transaction membership, never a name join', async () => {
  const f = fixture(); let request;
  const result = await loadTermsRegistry({ config: f.config, packageLoader: async input => { request = input; return f.loaded; } });
  assert.deepEqual(request.trustedBundleDigests, [h('c')]); assert.equal(request.digest, h('b'));
  assert.equal(result.deals[0].transactionId, h('1')); assert.equal(result.deals[0].documents[0], f.document);
  for (const bad of [{ ...f.loaded, state: 'UNAVAILABLE' }, { ...f.loaded, corpus_id: h('e') },
    { ...f.loaded, package_digest: h('e') }, { ...f.loaded, documents: [{ ...f.document, transaction_id: h('e') }] }]) {
    assert.deepEqual(await loadTermsRegistry({ config: f.config, packageLoader: async () => bad }), { deals: [], unavailableCount: 1 });
  }
  assert.throws(() => validateConfig({ ...f.config, releases: [f.release, f.release] }), /CONFIG_INVALID/);
});

test('shared catalogue joins exact transaction IDs and keeps agreement-only deals separate', async () => {
  const f = fixture(), terms = await loadTermsRegistry({ config: f.config, packageLoader: async () => f.loaded });
  const base = { deals: [{ key: 'same', label: 'Sample / Buyer', state: 'ready', selection: { transaction_id: h('1') } },
    { key: 'name-only', label: 'Sample / Buyer', state: 'ready', selection: { transaction_id: h('e') } }], unavailableCount: 0 };
  const joined = combineCatalogue(base, terms);
  assert.equal(joined.deals.length, 2); assert.equal(joined.deals[0].termsHref, termsHref(h('1')));
  assert.equal(joined.deals[1].termsHref, undefined); assert.equal(base.deals[0].termsHref, undefined);
  const alone = combineCatalogue({ deals: [], unavailableCount: 0 }, terms).deals[0];
  assert.equal(alone.state, 'terms_only'); assert.equal(alone.href, undefined);
  const { dealCompanyLinks } = require('../lib/storylines/company-identity');
  assert.deepEqual(dealCompanyLinks({ ...alone, label: 'Acquisition', target: 'Acme', buyer: 'Beta' })
    .map(row => row.href), ['/storylines/companies/acme', '/storylines/companies/beta']);
  assert.deepEqual(dealCompanyLinks({ ...alone, label: 'Acme / Beta merger of equals', target: null, buyer: null }),
    [{ name: 'Acme / Beta merger of equals', href: null }]);
});

test('wording search is blank until submitted, quotes exact full units and omits unresolved rows', () => {
  const f = fixture(), deal = { transactionId: h('1'), label: 'Sample / Buyer', documents: [f.document] };
  assert.equal(searchTerms([deal], ''), null);
  const result = searchTerms([deal], 'exclusivity'); assert.equal(result.length, 1);
  assert.equal(result[0].unit.text, f.unit.text); assert.deepEqual(result[0].unit.context_spans, f.unit.context_spans);
  assert.equal(result[0].claims[0].limitation.text, f.claim.limitation.text);
  assert.equal(searchTerms([deal], 'unrelated').length, 0);
  for (const state of ['REVIEW_ONLY', 'NO_OUTPUT']) {
    assert.equal(searchTerms([{ ...deal, documents: [{ ...f.document, claims: [{ ...f.claim, state: { review_state: state } }] }] }], 'exclusivity').length, 0);
  }
  assert.equal(displayClaim({ ...f.claim, limitation: null }), false);
});

test('field states retain zero and false without turning missing values into answers', () => {
  assert.equal(fieldText({ fact_state: 'PRESENT', rendered_value: '0', typed_value: 0 }), '0');
  assert.equal(fieldText({ fact_state: 'PRESENT', rendered_value: 'No', typed_value: false }), 'No');
  const states = ['ABSENT', 'NOT_APPLICABLE', 'NOT_EXAMINED', 'FAILED'].map(fact_state => fieldText({ fact_state }));
  assert.equal(new Set(states).size, 4); assert(states.every(value => value && value !== '0'));
});

test('per-deal links require a loaded reading and the exact available transaction', async () => {
  const loader = async () => ({ deals: [{ transactionId: h('1'), href: termsHref(h('1')) }] });
  const reading = { props: { registeredCombinedReading: { binding: { transaction_id: h('1') } } } };
  const options = { registryLoader: loader, env: { STORYLINES_SAVED_PREVIEW_ENABLED: '1' } };
  assert.equal((await attachTermsToReading(reading, h('1'), options)).props.agreementTermsHref, termsHref(h('1')));
  assert.equal(await attachTermsToReading(reading, h('e'), options), reading);
  assert.equal(await attachTermsToReading(reading, h('1'), { ...options, env: {} }), reading);
  const packed = { props: { registeredCombinedReading: require('../lib/storylines/reading-page-payload').compactReadingPreview({
    binding: { transaction_id: h('1') }, rows: Array.from({length: 1000}, () => ({ text: 'Repeated source-bound content. '.repeat(8) })) }) } };
  assert(packed.props.registeredCombinedReading.packedPreview);
  assert.equal((await attachTermsToReading(packed, h('1'), options)).props.agreementTermsHref, termsHref(h('1')));
  const denied = { props: { authenticationRequired: true } };
  assert.equal(await attachTermsToReading(denied, h('1'), { registryLoader() { throw Error('must not load'); } }), denied);
});

test('source links derive only from the admitted filing identity and reject unsafe locators', () => {
  const { document } = fixture();
  assert.equal(sourceHref(document), 'https://www.sec.gov/Archives/edgar/data/123/000000012326000001/agreement.htm');
  assert.equal(sourceHref({ ...document, provenance: { sec_document_name: '../other.htm' } }), null);
  assert.equal(termsHref('../bad'), null);
});

test('terms links default to the Sale Process page and accept the research release base', () => {
  assert.equal(termsHref(h('1')), `/storylines/terms/${h('1')}`);
  assert.equal(termsHref(h('1'), h('2'), '/research/storylines/terms'),
    `/research/storylines/terms/${h('1')}?claim=${h('2')}#claim-${h('2')}`);
});

function context(query = {}, params = {}, env = { VERCEL_ENV: 'preview', STORYLINES_SAVED_PREVIEW_ENABLED: '1' }) {
  const headers = {}; return { req: { method: 'GET' }, res: { setHeader: (key, value) => { headers[key] = value; },
    removeHeader: key => { delete headers[key]; } }, params, query, env, headers };
}

test('terms routes retain access checks, reject unknown IDs and keep the absent module out of navigation', async () => {
  const f = fixture(), registry = await loadTermsRegistry({ config: f.config, packageLoader: async () => f.loaded });
  const opts = { registryLoader: async () => registry, catalogueLoader: async () => ({ deals: [] }), authenticate() { throw Error('no'); } };
  const page = await loadTermsPage(context(), opts); assert.equal(page.props.query, ''); assert.equal(page.props.results, null);
  assert.equal(page.props.deals, undefined);
  const searched = await loadTermsPage(context({q:'exclusivity'}), opts);
  assert.equal(searched.props.results.rows.length, 1); assert.equal(searched.props.results.total, 1);
  assert.equal((await loadTermsPage(context({}, { transactionId: h('1') }), opts)).props.deal.transactionId, h('1'));
  assert.deepEqual(await loadTermsPage(context({}, { transactionId: h('e') }), opts), { notFound: true });
  assert.deepEqual(await loadTermsPage(context({ q: ['bad'] }), opts), { notFound: true });
  assert.deepEqual(await loadTermsPage(context(), { ...opts, registryLoader: async () => ({ deals: [] }) }), { notFound: true });
  assert.deepEqual(await loadTermsPage(context({}, {}, { VERCEL_ENV: 'production', STORYLINES_SAVED_PREVIEW_ENABLED: '1' }), opts), { notFound: true });
  const privateContext = context({}, {}, { NODE_ENV: 'development', STORYLINES_SAVED_PREVIEW_ENABLED: '1' });
  assert.equal((await loadTermsPage(privateContext, opts)).props.authenticationRequired, true);
  assert.equal(privateContext.res.statusCode, 401);
});

function loadComponent(relative) {
  const filename = path.resolve(relative), component = new Module(filename, module), realRequire = Module.createRequire(filename);
  component.filename = filename; component.paths = Module._nodeModulePaths(path.dirname(filename));
  component.require = id => id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key })
    : id === 'next/link' ? ({ href, prefetch, children, ...props }) => React.createElement('a', { href, ...props }, children)
      : id === 'next/router' ? { useRouter: () => ({ isReady: false }) }
      : id === './CompanyProfiles' ? loadComponent('components/storylines/CompanyProfiles.js') : realRequire(id);
  component._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, filename);
  return component.exports;
}

test('agreement reader shows exact limitations beside fields, linked full text and same navigation', () => {
  const f = fixture(), { DealTermsReader, DealTermsSearch } = loadComponent('components/storylines/DealTerms.js');
  const deal = { transactionId: h('1'), label: 'Sample / Buyer', documents: [f.document], storyline: {
    state: 'ready', href: '/timeline', processHref: '/process', searchHref: '/search' } };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal })));
  assert.equal($('aside').length, 1); assert.equal($('main h1').text(), 'Agreement terms');
  assert.equal($('.warning').text(), f.claim.limitation.text); assert.equal($('.fields dd').first().text(), 'No');
  assert.equal($('.source blockquote').length, 0);
  assert.equal($('.evidence>summary').text(), 'Source wording');
  assert($('aside a[href="/timeline"]').length); assert($('aside a[href="/process"]').length);
  const blank = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsSearch, { results: null })));
  assert.equal(blank('article').length, 0);
  const found = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsSearch, {
    results: { rows: searchTerms([deal], 'exclusivity'), total: 1, page: 1, pageSize: 40, hasMore: false }, query: 'exclusivity' })));
  assert.equal(found('article').length, 1); assert.equal(found('.warning').text(), f.claim.limitation.text);
});
