'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const { EventEmitter } = require('node:events');
const React = require('react'), ts = require('typescript'), cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');

function result(label = 'Sample / Buyer', word = 'consent', page = 1, total = 1) {
  return { rows: [{ dealKey: `${label}-document`, label, href: '/storylines/terms/sample#claim-one',
    sourceHref: 'https://www.sec.gov/Archives/edgar/data/123/filing/agreement.htm',
    unit: { node_occurrence_id: `${label}-unit`, heading_or_reference: 'Section 7.1',
      text: `The parties did not agree to ${word}.`, context_spans: [] },
    claims: [{ claim_occurrence_id: `${label}-claim`, family_key: 'CLOSING_CONDITIONS',
      state: { review_state: 'APPROVED_LIMITED' }, limitation: { text: 'The clause does not state a deadline.' },
      classification_levels: [{ value: 'Both parties' }, { value: 'Closing conditions' }] }] }],
    total, page, pageSize: 40, hasMore: page * 40 < total };
}

function loadSearch(react = React, router = { events: new EventEmitter() }) {
  const filename = path.resolve('components/storylines/DealTerms.js'), component = new Module(filename, module);
  const actual = Module.createRequire(filename);
  component.filename = filename; component.paths = Module._nodeModulePaths(path.dirname(filename));
  component.require = id => id === 'react' ? react : id === 'next/router' ? { useRouter: () => router }
    : id === 'next/link' ? function Link({ href, prefetch, scroll, children, ...props }) {
      return React.createElement('a', { href, ...props }, children);
    } : id === './CompanyProfiles' ? { LibraryLayout: ({ children }) => React.createElement('main', {}, children) }
      : id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key }) : actual(id);
  component._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, filename);
  return component.exports.DealTermsSearch;
}

function all(node, predicate, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (predicate(node)) found.push(node);
  React.Children.forEach(node.props?.children, child => all(child, predicate, found));
  return found;
}
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return React.Children.toArray(node?.props?.children).map(text).join('');
}
const input = tree => all(tree, node => node.type === 'input')[0];
const form = tree => all(tree, node => node.type === 'form')[0];
const articles = tree => all(tree, node => node.type === 'article');
const status = tree => text(all(tree, node => node.props?.role === 'status')[0]);

function harness(initialProps) {
  const cells = [], effects = [], events = new EventEmitter(), calls = [];
  let cursor = 0, props = initialProps;
  const fakeReact = { ...React,
    useState(initial) { const index = cursor++;
      if (!(index in cells)) cells[index] = typeof initial === 'function' ? initial() : initial;
      return [cells[index], next => { cells[index] = typeof next === 'function' ? next(cells[index]) : next; }]; },
    useRef(initial) { const index = cursor++; return cells[index] ||= { current: initial }; },
    useEffect(callback, deps) { const index = cursor++, previous = cells[index];
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) effects.push(() => {
        previous?.cleanup?.(); cells[index] = { deps, cleanup: callback() };
      }); }
  };
  const router = { events, push(destination, as, options) {
    const href = `${destination.pathname}${Object.keys(destination.query).length ? `?${new URLSearchParams(destination.query)}` : ''}`;
    calls.push({ destination, as, options, href }); events.emit('routeChangeStart', href);
    return Promise.resolve(true);
  } };
  const Search = loadSearch(fakeReact, router);
  return { calls, events,
    render(next) { if (next) props = next; cursor = 0; return Search(props); },
    effects() { effects.splice(0).forEach(run => run()); },
    complete(href, next) { this.render(next); this.effects(); events.emit('routeChangeComplete', href); return this.render(); },
    close() { cells.forEach(cell => cell?.cleanup?.()); }
  };
}

test('empty search has no results, local filter or automatic navigation', () => {
  const app = harness({ query: '', results: null });
  try {
    app.render(); app.effects(); const tree = app.render();
    assert.equal(app.calls.length, 0); assert.equal(articles(tree).length, 0);
    assert.equal(all(tree, node => node.type === 'select').length, 0);
    assert.match(status(tree), /No search runs until you submit/);
  } finally { app.close(); }
});

test('server rows retain exact limitations and show an expandable source snippet', () => {
  const results = result();
  results.rows[0].unit.text = `${'This is preceding source context. '.repeat(20)}The parties did not agree to consent. ${'This is following source context. '.repeat(20)}`;
  results.rows[0].unit.context_spans = [{ kind: 'GOVERNING_CHAPEAU', node_occurrence_id: 'context', text: 'Except as stated in this section.' }];
  const original = JSON.stringify(results), Search = loadSearch();
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(Search, { query: 'consent', results })));
  assert.equal($('article').length, 1); assert.equal($('select').length, 0);
  assert.equal($('.warning').text(), results.rows[0].claims[0].limitation.text);
  const snippet = $('[data-source-view="snippet"]').text();
  assert.match(snippet, /did not agree to consent/); assert(snippet.length < 450);
  assert.match($('button').text(), /Show full paragraph/);
  assert.equal($('details.context blockquote').length, 0);
  assert.equal($('details.context summary').text(), 'Related source context');
  assert.equal(JSON.stringify(results), original);
});

test('new searches use a server navigation and keep the previous result and query until completion', () => {
  const previous = result(), app = harness({ query: 'consent', results: previous });
  try {
    app.render(); app.effects(); input(app.render()).props.onChange({ target: { value: '  approval  ' } });
    form(app.render()).props.onSubmit({ preventDefault() {} });
    const pending = app.render();
    assert.deepEqual(app.calls[0].destination, { pathname: '/storylines/terms', query: { q: 'approval' } });
    assert.deepEqual(app.calls[0].options, { shallow: false, scroll: false });
    assert.equal(articles(pending).length, 1); assert.match(text(articles(pending)[0]), /Sample \/ Buyer/);
    assert.equal(all(pending, node => node.type?.name === 'SourceUnit')[0].props.query, 'consent');
    assert.match(status(pending), /Searching… Previous results remain below/);
    assert.equal(all(pending, node => node.props?.['aria-label'] === 'Agreement wording results')[0].props['aria-busy'], true);
    const fresh = app.complete(app.calls[0].href, { query: 'approval', results: result('Other / Buyer', 'approval') });
    assert.equal(input(fresh).props.value, 'approval'); assert.match(text(articles(fresh)[0]), /Other \/ Buyer/);
    assert.doesNotMatch(status(fresh), /Searching/);
  } finally { app.close(); }
});

test('deep links and Back restore query, page and results, including a changed page with the same query', () => {
  const first = { query: 'consent & approval', results: result('First / Buyer', 'consent', 1, 81) };
  const second = { query: first.query, results: result('Second / Buyer', 'consent', 2, 81) };
  const app = harness(second);
  try {
    app.render(); app.effects(); let tree = app.render();
    assert.equal(input(tree).props.value, first.query); assert.match(status(tree), /Showing 41–41 of 81/);
    const links = all(tree, node => node.type?.name === 'Link' && /page$/.test(text(node)));
    assert.equal(links.length, 2);
    for (const [index, link] of links.entries()) {
      const url = new URL(link.props.href, 'https://example.test');
      assert.equal(url.searchParams.get('q'), first.query); assert.equal(url.searchParams.get('page'), String(index ? 3 : 1));
      assert.equal(link.props.prefetch, false); assert.equal(link.props.scroll, false);
    }
    input(tree).props.onChange({ target: { value: 'unsubmitted changes' } });
    app.events.emit('routeChangeStart', '/storylines/terms?q=consent+%26+approval&page=1');
    tree = app.complete('/storylines/terms?q=consent+%26+approval&page=1', first);
    assert.equal(input(tree).props.value, first.query); assert.match(text(articles(tree)[0]), /First \/ Buyer/);
    app.events.emit('routeChangeStart', '/storylines/terms?q=consent+%26+approval&page=2');
    tree = app.complete('/storylines/terms?q=consent+%26+approval&page=2', second);
    assert.match(text(articles(tree)[0]), /Second \/ Buyer/); assert.match(status(tree), /Showing 41–41/);
  } finally { app.close(); }
});

test('clearing a query retains prior rows while pending and removes them when the blank response arrives', () => {
  const app = harness({ query: 'consent', results: result() });
  try {
    app.render(); app.effects(); input(app.render()).props.onChange({ target: { value: ' ' } });
    form(app.render()).props.onSubmit({ preventDefault() {} });
    assert.deepEqual(app.calls[0].destination.query, {}); assert.equal(articles(app.render()).length, 1);
    const blank = app.complete('/storylines/terms', { query: '', results: null });
    assert.equal(articles(blank).length, 0); assert.equal(input(blank).props.value, '');
    assert.match(status(blank), /Enter words to search/);
  } finally { app.close(); }
});

test('failed or cancelled navigation never removes results or lets an old request clear a newer status', () => {
  const app = harness({ query: 'consent', results: result() });
  try {
    app.render(); app.effects();
    app.events.emit('routeChangeStart', '/storylines/terms?q=old');
    app.events.emit('routeChangeStart', '/storylines/terms?q=new');
    app.events.emit('routeChangeError', { cancelled: true }, '/storylines/terms?q=old');
    assert.match(status(app.render()), /Searching/); assert.equal(articles(app.render()).length, 1);
    app.events.emit('routeChangeError', Error('network'), '/storylines/terms?q=new');
    const failed = app.render(); assert.doesNotMatch(status(failed), /Searching/);
    assert.match(text(all(failed, node => node.props?.role === 'alert')[0]), /could not be loaded/);
    assert.equal(articles(failed).length, 1);
    app.close(); assert.equal(app.events.listenerCount('routeChangeStart'), 0);
  } finally { app.close(); }
});
