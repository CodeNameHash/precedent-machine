'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const React = require('react'), ts = require('typescript'), cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');
const h = char => char.repeat(64);

function loadComponents(react = React) {
  const filename = path.resolve('components/storylines/DealTerms.js'), component = new Module(filename, module), realRequire = Module.createRequire(filename);
  component.filename = filename; component.paths = Module._nodeModulePaths(path.dirname(filename));
  component.require = id => id === 'react' ? react : id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key })
    : id === 'next/link' ? ({ href, prefetch, scroll, children, ...props }) => React.createElement('a', { href, ...props }, children)
      : id === 'next/router' ? { useRouter: () => ({ events: null }) }
        : id === './CompanyProfiles' ? { LibraryLayout: ({ children, relatedLinks }) => React.createElement('main', {},
          React.createElement('nav', {}, relatedLinks.map(link => React.createElement('a', { href: link.href, key: link.href, 'aria-current': link.current ? 'page' : undefined }, link.label))), children) }
          : realRequire(id);
  component._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, filename);
  return component.exports;
}

function fixture() {
  const unit = { node_occurrence_id: h('5'), heading_or_reference: 'Section 7.1', document_order: 1,
    text: 'The buyer shall obtain approval before Closing.', context_spans: [{ kind: 'DEFINITION', node_occurrence_id: h('6'), text: 'Closing means completion of the merger.' }] };
  const claim = { claim_occurrence_id: h('7'), family_key: 'CLOSING_CONDITIONS', section_reference: 'Section 7.1',
    classification_levels: [{ value: 'CLOSING_CONDITIONS' }, { value: 'REGULATORY_APPROVAL' }],
    state: { review_state: 'NORMAL', producer_state: 'PUBLISHED' }, limitation: null,
    fields: [{ field_key: 'ACCEPTED_STATEMENT', label: 'Provision', fact_state: 'PRESENT', rendered_value: 'Regulatory approval is required.' }],
    producer_fact: { statement: 'Regulatory approval is required.', components: [{ component_id: 'root', kind: 'CONDITION',
      text: 'The buyer shall obtain approval before Closing.', children: [{ component_id: 'child', label: 'Timing', text: 'before Closing' }] }] },
    source: { node_occurrence_ids: [h('5')], spans: [] } };
  const document = { deal_key: h('2'), deal_identity: { issuer_cik: '0000000123', accession: '0000000123-26-000001', document_role_key: 'MERGER_AGREEMENT' },
    provenance: { producer: 'CORPUS_PRODUCT', sec_document_name: 'agreement.htm', published_at: '2026-11-11T03:04:05Z', publication_version: 2 },
    claims: [claim], source_units: [unit] };
  const deal = { transactionId: h('1'), label: 'Target / Buyer', href: `/storylines/terms/${h('1')}`, documents: [document],
    storyline: { key: 'target-deal', state: 'ready', href: '/timeline', processHref: '/process', searchHref: '/search' } };
  return { unit, claim, document, deal };
}

test('Corpus terms show a readable provision once, then expandable breakdown and exact source', () => {
  const f = fixture(), { DealTermsReader } = loadComponents();
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal: f.deal })));
  assert.equal($('h3').text(), 'Regulatory approval');
  assert.equal($('.provision').text(), f.claim.producer_fact.statement);
  assert.equal($.text().split(f.claim.producer_fact.statement).length - 1, 1);
  assert.equal($('.breakdown').attr('open'), undefined);
  assert.equal($('.breakdown>summary').text(), 'Term breakdown');
  assert.equal($('.breakdown dt').length, 0);
  assert.equal($('.evidence').attr('open'), undefined);
  assert.equal($('.evidence blockquote').length, 0);
  const OpenReader = loadComponents({ ...React, useState: initial => [initial === false ? true : initial, () => {}] }).DealTermsReader;
  const opened = cheerio.load(renderToStaticMarkup(React.createElement(OpenReader, { deal: f.deal })));
  assert.equal(opened('.breakdown dt').first().text(), 'Condition');
  assert.equal(opened('.breakdown details summary').text(), 'Further detail');
  assert.match(opened('.breakdown details').text(), /before Closing/);
  assert.equal(opened('.evidence blockquote').first().text(), f.unit.text);
  assert.equal(opened('.source .context blockquote').text(), f.unit.context_spans[0].text);
  assert.equal(opened('.evidence a').attr('href'), 'https://www.sec.gov/Archives/edgar/data/123/000000012326000001/agreement.htm');
});

test('source metadata stays secondary and does not imply human legal approval', () => {
  const f = fixture(), { DealTermsReader } = loadComponents();
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal: f.deal })));
  assert.equal($('.publication').attr('open'), undefined);
  assert.match($('.publication').text(), /Publication does not establish human legal review/);
  assert.equal($('.publication time').text(), '2026-11-11');
  assert.equal($('.publication time').attr('datetime'), f.document.provenance.published_at);
  assert.match($('.publication').text(), /Publication version2/);
  assert.doesNotMatch($.text(), /APPROVED_LIMITED|NORMAL|ACCEPTED_STATEMENT|Human reviewed/);
});

test('reader joins General search by exact deal key and preserves deal navigation', () => {
  const f = fixture(), { DealTermsReader } = loadComponents();
  const render = () => cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal: f.deal })));
  const $ = render(), search = $('nav a').filter((_, node) => $(node).text() === 'Search this agreement');
  const url = new URL(search.attr('href'), 'http://local');
  assert.equal(url.pathname, '/storylines/explore'); assert.equal(url.searchParams.get('deal'), 'target-deal');
  assert.equal(url.searchParams.get('collection'), 'agreements'); assert.equal(url.searchParams.get('q'), null);
  assert.equal($('a[aria-current=page]').text(), 'Agreement terms');
  assert.equal($('a[href="/timeline"]').length, 1); assert.equal($('a[href="/process"]').length, 1);
  delete f.deal.storyline;
  assert.match(render()('nav a').filter((_, node) => node.children[0]?.data === 'Search this agreement').attr('href'), new RegExp(`deal=terms-${h('1')}`));
});

test('limitations remain visible and unpublished or empty document sections are absent', () => {
  const f = fixture(), { DealTermsReader } = loadComponents();
  f.claim.state.review_state = 'APPROVED_LIMITED'; f.claim.limitation = { text: 'The deadline was not resolved.' };
  f.deal.documents.push({ ...f.document, deal_key: h('3'), claims: [{ ...f.claim, state: { review_state: 'REVIEW_ONLY' } }] });
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal: f.deal })));
  assert.equal($('.document').length, 1); assert.equal($('.warning').text(), 'The deadline was not resolved.');
  assert.equal($('.warning').parents('details').length, 0);
});

test('legacy agreement search retains query when moving to General search and flags no-comparison wording', () => {
  const f = fixture(), { DealTermsSearch } = loadComponents();
  f.claim.state.review_state = 'NO_COMPARISON';
  const results = { rows: [{ dealKey: f.document.deal_key, label: f.deal.label, href: f.deal.href,
    sourceHref: 'https://www.sec.gov/Archives/edgar/data/123/000000012326000001/agreement.htm', unit: f.unit, claims: [f.claim] }], total: 1, page: 1, pageSize: 40, hasMore: false };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsSearch, { query: 'approval', results })));
  assert.match($('.modules a').attr('href'), /q=approval/); assert.match($('.modules a').attr('href'), /collection=both/);
  assert.equal($('.modules a').text(), 'General search');
  assert.match($('.warning').text(), /not suitable for cross-deal comparison/);
});

test('paged terms retain the server family and provide bounded navigation without rendering other families', () => {
  const f = fixture(), { DealTermsReader } = loadComponents();
  Object.assign(f.deal, { families: ['CLOSING_CONDITIONS', 'TERMINATION_FEES'], family: 'CLOSING_CONDITIONS',
    page: 2, pageSize: 20, total: 50, hasMore: true });
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal: f.deal })));
  assert.equal($('select option[selected]').attr('value'), 'CLOSING_CONDITIONS');
  assert.match($('[role=status]').text(), /Showing 21–21 of 50 provisions/);
  const links = $('[aria-label="Agreement provision pages"] a');
  assert.equal(links.length, 2);
  for (const [index, node] of links.toArray().entries()) {
    const url = new URL($(node).attr('href'), 'http://local');
    assert.equal(url.searchParams.get('family'), 'CLOSING_CONDITIONS');
    assert.equal(url.searchParams.get('page'), index ? '3' : '1');
  }
  assert.equal($('.claim').length, 1);
});

test('published NORMAL limitations and actual release warnings are visible without implied approval', () => {
  const f = fixture(), { DealTermsReader } = loadComponents();
  f.claim.limitation = { text: 'The precise deadline remains unresolved.' };
  f.document.provenance.released_with_warning = true; f.document.provenance.release_warning = 'A cross-reference was not resolved.';
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(DealTermsReader, { deal: f.deal })));
  assert.match($('.warning').text(), /precise deadline remains unresolved/);
  assert.match($('.warning').text(), /cross-reference was not resolved/);
  assert.equal($('.warning').parents('details').length, 0);
  assert.doesNotMatch($.text(), /Approved|Reviewed by/);
});

test('Corpus source uses its own full section once and keeps distinct context individually lazy', () => {
  const f = fixture();
  const section = { node_occurrence_id: 'section', kind: 'FULL_SECTION', text: 'Section 7.1. The buyer shall obtain approval before Closing. Other conditions apply.' };
  const definition = { node_occurrence_id: 'definition', kind: 'DEFINITION', text: 'Closing means completion of the merger. ' + 'Additional exact definition wording. '.repeat(20) };
  f.claim.producer_fact.source_closure_id = 'owned';
  f.document.source_context_groups = [
    { source_closure_id: 'owned', context_span_ids: ['section', 'part', 'definition', 'duplicate'] },
    { source_closure_id: 'other', context_span_ids: ['wrong-section'] }
  ];
  f.document.source_context_units = [section, { node_occurrence_id: 'part', kind: 'CHAPEAU', text: 'The buyer shall obtain approval before Closing.' },
    definition, { ...definition, node_occurrence_id: 'duplicate' },
    { node_occurrence_id: 'wrong-section', kind: 'FULL_SECTION', text: 'This is a different unrelated section.' }];
  f.unit.context_spans = []; f.unit.context_group_ids = ['owned', 'other'];
  f.document.source_units.push({ ...f.unit, node_occurrence_id: 'fragment-two', text: 'before Closing' });
  f.claim.source.node_occurrence_ids.push('fragment-two');
  let calls = 0;
  const Reader = loadComponents({ ...React, useState: initial => [[4, 5].includes(calls++) ? true : initial, () => {}] }).DealTermsReader;
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(Reader, { deal: f.deal })));
  assert.equal($('.evidence .source').length, 1);
  assert.equal($('.evidence blockquote').length, 1);
  assert.equal($('.evidence blockquote').text(), section.text);
  assert.equal($('.contextPassage').length, 1);
  assert.match($('.contextPassage>summary').text(), /Definition · Closing means completion of the merger/);
  assert.equal($('.contextPassage blockquote').length, 0);
  assert.equal($('.contextPassage').attr('open'), undefined);
  assert.doesNotMatch($.text(), /different unrelated section/);
  const OpenReader = loadComponents({ ...React, useState: initial => [initial === false ? true : initial, () => {}] }).DealTermsReader;
  const opened = cheerio.load(renderToStaticMarkup(React.createElement(OpenReader, { deal: f.deal })));
  assert.equal(opened('.contextPassage blockquote').text(), definition.text);
});
