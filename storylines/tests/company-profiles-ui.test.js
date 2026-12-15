'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const ts = require('typescript'), React = require('react'), cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadCompanyProfiles } = require('../lib/server/completed-company-profiles');

function loadComponents() {
  const filename = path.resolve('components/storylines/CompanyProfiles.js');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText;
  const component = new Module(filename, module), actualRequire = Module.createRequire(filename);
  component.filename = filename; component.paths = Module._nodeModulePaths(path.dirname(filename));
  component.require = id => id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key })
    : id === 'next/link' ? function Link({ href, prefetch, children, ...props }) {
      return React.createElement('a', { ...props, href, 'data-prefetch': String(prefetch) }, children);
    } : actualRequire(id);
  component._compile(compiled, filename);
  return component.exports;
}

const components = loadComponents();
const render = (Component, props) => cheerio.load(renderToStaticMarkup(React.createElement(Component, props)));
let profiles;
const savedProfiles = async () => profiles || (profiles = await loadCompanyProfiles());
const values = $ => $('.metrics>div').toArray().map(element => {
  const cell = $(element);
  return { label: cell.find('dt').text(), value: cell.find('dd').clone().children().remove().end().text() };
});

test('company directory and reusable library shell share explicit navigation and a closed mobile control', async () => {
  const catalogue = await savedProfiles(), $ = render(components.CompanyIndex, { catalogue });
  assert.equal($('main').length, 1); assert.equal($('main h1').text(), 'Companies');
  assert.equal($('aside[aria-label="Library navigation"]').length, 1);
  assert.equal($('aside [aria-current="page"]').text(), 'Companies');
  assert.deepEqual($('aside nav:first a').map((_, link) => $(link).attr('href')).get(),
    ['/storylines/companies', '/storylines/deals', '/storylines/explore']);
  assert.equal($('.browseNavigation').attr('aria-expanded'), 'false');
  assert.equal($('.browseNavigation').attr('aria-controls'), 'company-navigation');
  assert.equal($('#company-navigation').attr('data-open'), 'false');
  assert.equal($('.directory tbody tr').length, catalogue.companies.length);
  assert.equal($('.heading p').length, 0);
  const library = render(components.LibraryLayout, { current: 'deals', children: React.createElement('h1', null, 'Deals') });
  assert.equal(library('aside [aria-current="page"]').text(), 'Deal library');
});

test('saved Momenta leads with history rather than target-count filler and retains source links', async () => {
  const catalogue = await savedProfiles(), company = catalogue.companies.find(row => row.id === 'momenta');
  assert(company); const before = JSON.stringify(company), $ = render(components.CompanyDetail, { company });
  assert.equal($('main h1').text(), company.name); assert.equal($('.metrics').length, 0);
  assert.equal($('aside [aria-current="page"]').text(), company.name);
  assert.doesNotMatch($('main').text(), /deal in the library|Target in\s*1|Deals as target|Bidder comparisons below|Available readings|Rival bids topped/);
  assert.equal($('main article.deal').length, company.deals.length);
  assert.equal($('.comparison tbody tr').length, company.deals.reduce((sum, row) => sum + row.deal.bidders.length, 0));
  for (const { deal } of company.deals) {
    const article = $(`#company-deal-${deal.key}`);
    assert.equal(article.length, 1);
    assert(article.find('a').toArray().some(link => $(link).attr('href') === deal.href));
    assert($('aside a').toArray().some(link => $(link).attr('href') === deal.processHref));
    for (const bidder of deal.bidders) for (const step of bidder.steps)
      assert(article.find('a').toArray().some(link => $(link).attr('href') === step.event.href));
  }
  assert.equal(JSON.stringify(company), before);
});

test('saved buyer statistics keep total and separate upfront increases distinct, with uncertainty intact', async () => {
  const company = (await savedProfiles()).companies.find(row => row.id === 'bristol-myers-squibb');
  assert(company); const before = JSON.stringify(company), $ = render(components.CompanyDetail, { company });
  assert.deepEqual(values($), [
    { label: 'Disclosed bid events', value: String(company.counts.bidEvents) },
    { label: 'Comparable total-price increases', value: String(company.counts.increases) },
    { label: 'Separate upfront increases', value: String(company.counts.upfrontIncreases) }
  ]);
  assert.match($('.metrics').text(), /not added to total-price increases/);
  assert.match($('.scope').text(), /does not establish that the bidder topped a rival/);
  assert.match($('main').text(), /unavailable, not zero/);
  for (const key of ['celgene', 'myokardia', 'turning-point']) {
    const deal = $('#company-deal-' + key);
    assert.match(deal.text(), /Process filing identified/);
    assert.equal(deal.find('.comparison').length, 0);
    assert.ok(deal.find('a[href^="https://www.sec.gov/Archives/"]').length > 0);
  }
  assert.match($('#company-deal-flexus').text(), /Source-limited/);
  assert.equal($('main article.deal').length, company.deals.length);
  assert.equal($('aside .dealJump').length, company.deals.length);
  assert($('aside a[data-prefetch]').toArray().every(link => $(link).attr('data-prefetch') === 'false'));
  assert.equal(JSON.stringify(company), before);
});

test('removing target headline counts never hides a second target history', async () => {
  const original = (await savedProfiles()).companies.find(row => row.id === 'momenta');
  const company = structuredClone(original), second = structuredClone(company.deals[0]);
  second.key = second.deal.key = 'second-target-history'; company.deals.push(second);
  company.counts.deals = company.counts.target = company.counts.available = 2;
  const $ = render(components.CompanyDetail, { company });
  assert.equal($('main article.deal').length, 2); assert.equal($('.metrics').length, 0);
  assert.equal($('aside a[href="#company-deal-second-target-history"]').length, 1);
  assert.equal($('#company-deal-second-target-history .comparison').length, 1);
  assert.equal(original.deals.length, 1);
});

test('a buyer without an identified bid keeps its deal and warning, without an empty statistics table', async () => {
  const original = (await savedProfiles()).companies.find(row => row.id === 'johnson-and-johnson');
  const company = structuredClone(original), relation = company.deals[0];
  relation.roles = ['buyer']; relation.deal.bidders = []; company.deals = [relation];
  Object.assign(company.counts, { bidder: 0, bidEvents: 0, increases: 0, available: 1, unavailable: 0, deals: 1 });
  const $ = render(components.CompanyDetail, { company });
  assert.equal($('.metrics').length, 0); assert.equal($('.comparison').length, 0);
  assert.equal($('main article.deal').length, 1);
  assert.match($('main').text(), /do not identify this company as the individual maker of a proposal/);
  assert($('main a').toArray().some(link => $(link).attr('href') === relation.deal.processHref));
});

test('company navigation toggle exposes its state without changing route or data', () => {
  const original = React.useState, originalContext = React.useContext; let opened = false;
  React.useState = () => [opened, update => { opened = update(opened); }];
  React.useContext = () => components.SALE_PROCESS_LIBRARY;
  try {
    let tree = components.LibraryLayout({ children: React.createElement('h1', null, 'Companies') });
    const aside = tree.props.children[0], button = aside.props.children[0];
    assert.equal(button.props['aria-expanded'], false); button.props.onClick();
    tree = components.LibraryLayout({ children: React.createElement('h1', null, 'Companies') });
    assert.equal(tree.props.children[0].props.children[0].props['aria-expanded'], true);
    assert.equal(tree.props.children[0].props.children[1].props['data-open'], true);
    tree.props.children[0].props.children[0].props.onClick(); assert.equal(opened, false);
  } finally { React.useState = original; React.useContext = originalContext; }
});
