'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const { EventEmitter } = require('node:events');
const React = require('react'), ts = require('typescript'), cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');
const { groupResultWording } = require('../lib/storylines/search-wording');
const { searchHref } = require('../lib/client/completed-deal-queries');
const { selectSearchResults, newSearchFilters, localTypeFromHref, changeResultType }
  = require('../lib/client/completed-search-results');
const { parseFilters, searchCompletedDeals } = require('../lib/server/completed-deal-search');

const selection = { selection_kind: 'COMBINED_READING', registration_key: 'sample',
  transaction_id: 'a'.repeat(64), reading_revision: 'b'.repeat(64) };
const deal = { key: 'sample', label: 'Target / Buyer', state: 'ready', selection,
  revision: selection.reading_revision, href: '/storylines/deals/sample' };
const catalogue = { deals: [deal], unavailableCount: 0 };
const records = [
  { record_ref: { record_id: 'proposal', concept_id: 'bid.proposal' }, value: { bidder: 'Buyer' },
    source: [{ evidence_span_id: 'p', quotation: 'The buyer stated its closing certainty position.' }] },
  { record_ref: { record_id: 'board', concept_id: 'governance.decision' }, value: { decision_body: 'Board', decision_action: 'Rejected the bid.' },
    source: [{ evidence_span_id: 'b', quotation: 'The Board assessed closing certainty.' }] }
];
function resultFixture() {
  const rows = records.map((record, index) => ({ id: record.record_ref.record_id, title: index ? 'Board assessment' : 'Buyer proposal',
    result_types: index ? ['board', 'response'] : ['proposal'], preview_link: `/events/${index}`,
    matched_records: [{ ...record, fields: [], attributions: [{ kind: index ? 'board' : 'bidder',
      label: index ? 'Board assessment / decision' : 'Bidder proposal', actor: index ? 'Target board' : 'Buyer' }] }] }));
  const wording = groupResultWording(rows, [], 'closing certainty');
  wording.groups[0].contexts = [{ passage_id: 'context', text: records[0].source[0].quotation + ' More context.' }];
  return { mode: 'words', searchedCount: 1, matchedCount: 1, unavailableCount: 0, unavailableDeals: [],
    typeCounts: { proposal: 1, board: 1, response: 1, other: 0 }, deals: [{ ...deal, results: rows,
      wordingGroups: wording.groups, passages: { state: 'AVAILABLE', results: [{ passage_id: 'raw', source_index: 3, text: 'Other closing certainty wording.' }] } }] };
}

function loadPage(react = React, router) {
  const filename = path.resolve('../pages/storylines/explore.js');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText;
  const page = new Module(filename, module), actual = Module.createRequire(filename);
  page.filename = filename; page.paths = Module._nodeModulePaths(path.dirname(filename));
  page.require = id => id === 'react' ? react : id === 'next/router' && router ? router
    : id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key })
      : id.includes('ProductNavigation') ? () => null : actual(id);
  page._compile(compiled, filename);
  return page.exports.default;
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
const groups = tree => all(tree, node => node.type?.name === 'WordingResult').map(node => node.props.group.events[0].id);
function harness(initialProps) {
  const cells = [], pendingEffects = [], events = new EventEmitter(), history = [{ href: searchHref(initialProps.filters), options: {} }];
  let cursor = 0, position = 0, serverLoads = 0, props = initialProps;
  const fakeReact = { ...React,
    useState(initial) { const index = cursor++; if (!(index in cells)) cells[index] = typeof initial === 'function' ? initial() : initial;
      return [cells[index], next => { cells[index] = typeof next === 'function' ? next(cells[index]) : next; }]; },
    useRef(initial) { const index = cursor++; return cells[index] ||= { current: initial }; },
    useMemo(factory) { cursor++; return factory(); },
    useEffect(callback, deps) { const index = cursor++, prior = cells[index];
      if (!prior || deps.some((value, i) => value !== prior.deps[i])) pendingEffects.push(() => {
        prior?.cleanup?.(); cells[index] = { deps, cleanup: callback() };
      }); }
  };
  function complete(href, options) { events.emit('routeChangeStart', href, options); if (!options?.shallow) serverLoads++;
    events.emit('routeChangeComplete', href, options); return Promise.resolve(true); }
  const router = { events,
    replace(href, _as, options) { history[position] = { href, options }; return complete(href, options); },
    push(href, _as, options = {}) { history.splice(++position); history.push({ href, options }); return complete(href, options); }
  };
  const Page = loadPage(fakeReact, router);
  return { router, events, history,
    render(next) { if (next) props = next; cursor = 0; return Page(props); },
    effects() { pendingEffects.splice(0).forEach(run => run()); },
    back() { position--; const row = history[position]; return complete(row.href, row.options); },
    forward() { position++; const row = history[position]; return complete(row.href, row.options); },
    get serverLoads() { return serverLoads; },
    close() { for (const cell of cells) cell?.cleanup?.(); }
  };
}

test('a filtered deep link loads every event and every passage page for local restoration', async () => {
  const calls = [];
  const runtime = { metadata: async () => ({ indexId: 'index', readingRevision: deal.revision }),
    questionInput: async () => ({ reading_revision: deal.revision, index: { index_id: 'index', records } }),
    search: async (_, query) => { calls.push(query);
      if (query.mode === 'passages') return { results: [{ passage_id: 'later', text: 'Later closing certainty passage.' }], next_cursor: null };
      const index = query.cursor ? 1 : 0;
      return { results: [{ id: records[index].record_ref.record_id, title: 'Match', matched_records: [{ record_ref: records[index].record_ref, fields: [] }] }],
        next_cursor: index ? null : 'next', background_passages: { state: 'AVAILABLE',
          results: [{ passage_id: 'first', text: 'First closing certainty passage.' }], next_cursor: 'more-passages' } };
    } };
  const result = await searchCompletedDeals({ catalogue, filters: parseFilters({ q: 'closing certainty', type: 'board' }), runtimeProvider: () => runtime });
  assert.equal(calls.length, 3); assert.equal(result.deals[0].results.length, 2);
  assert.equal(result.deals[0].passages.results.length, 2);
  const selected = selectSearchResults(result, 'board', 'closing certainty');
  assert.deepEqual(selected.deals[0].results.map(row => row.id), ['board']);
  assert.equal(selected.deals[0].passages.results.length, 0);
  assert.equal(selected.typeCounts.proposal, 1);
  assert.strictEqual(selectSearchResults(result, '', 'closing certainty'), result);
  assert.equal(calls.length, 3);
});

test('local filtering preserves source wording, context and the matching attribution only', () => {
  const result = resultFixture(), before = JSON.stringify(result);
  const selected = selectSearchResults(result, 'proposal', 'closing certainty');
  assert.equal(selected.deals[0].wordingGroups[0].text, records[0].source[0].quotation);
  assert.equal(selected.deals[0].wordingGroups[0].contexts.length, 1);
  assert.deepEqual(selected.deals[0].wordingGroups[0].attributions.map(row => row.actor), ['Buyer']);
  assert.equal(selectSearchResults(result, 'other', 'closing certainty').matchedCount, 0);
  assert.equal(JSON.stringify(result), before);
});

test('filter-only history preserves the initial entry, Back and Forward without a server search', async () => {
  const props = { catalogue, filters: parseFilters({ q: 'closing certainty' }), result: resultFixture() };
  const app = harness(props);
  try {
    app.render(); app.effects(); let tree = app.render();
    const board = all(tree, node => node.type === 'button' && text(node).startsWith('Board meetings'))[0];
    const navigation = board.props.onClick();
    assert.deepEqual(groups(app.render()), ['board']);
    await navigation;
    assert.equal(app.history.length, 2); assert.equal(app.history[0].options.shallow, true);
    assert.match(app.history[1].href, /type=board/); assert.equal(app.serverLoads, 0);
    await app.back(); assert.deepEqual(groups(app.render()), ['proposal', 'board']);
    await app.forward(); assert.deepEqual(groups(app.render()), ['board']);
    assert.equal(app.serverLoads, 0);
    const allEvents = all(app.render(), node => node.type === 'button' && text(node) === 'All events')[0];
    await allEvents.props.onClick(); assert.deepEqual(groups(app.render()), ['proposal', 'board']);
    assert.equal(app.serverLoads, 0);
  } finally { app.close(); }
});

test('empty page makes no navigation and a real new search retains old results while pending', () => {
  const empty = harness({ catalogue, filters: parseFilters({}), result: null });
  try { empty.render(); empty.effects(); empty.render(); assert.equal(empty.history.length, 1); assert.equal(empty.serverLoads, 0); }
  finally { empty.close(); }
  const props = { catalogue, filters: parseFilters({ q: 'closing certainty', type: 'board' }), result: resultFixture() };
  const app = harness(props);
  try {
    app.render(); app.effects(); app.events.emit('routeChangeStart', '/storylines/explore?q=buyer', { shallow: false });
    const pending = app.render(); assert.deepEqual(groups(pending), ['board']);
    assert.match(text(pending), /Previous results remain below/);
    const previousForm = all(pending, node => node.type === 'form')[0];
    const next = { ...props, filters: parseFilters({ q: 'buyer' }), result: resultFixture() };
    const fresh = app.render(next);
    assert.deepEqual(groups(fresh), ['proposal', 'board']);
    assert.notEqual(all(fresh, node => node.type === 'form')[0].key, previousForm.key);
    assert.equal(newSearchFilters({ q: 'buyer', type: 'board' }).type, undefined);
    assert.equal(localTypeFromHref('/storylines/explore?q=buyer&type=board', props.filters), null);
  } finally { app.close(); }
});

test('submitted controls are compact, zero filters are absent, and a zero-result deep link has an escape', () => {
  const Page = loadPage();
  const render = type => cheerio.load(renderToStaticMarkup(React.createElement(Page, {
    catalogue, filters: parseFilters({ q: 'closing certainty', type }), result: resultFixture()
  })));
  const board = render('board');
  assert.equal(board('button[aria-label="Browse deals"]').attr('aria-expanded'), 'false');
  assert.equal(board('button[aria-label="Browse deals"]').attr('aria-controls'), 'search-deal-navigation');
  assert.equal(board('[aria-label="Current search"]').length, 1);
  assert.equal(board('#search-controls').parents('[hidden]').length, 1);
  assert.equal(board('input[name="type"]').length, 0);
  assert.equal(board('.resultsToolbar .count').length, 1);
  assert.equal(board('.resultsToolbar button').length, 2);
  assert.equal(board('[aria-label="Filter search results"] a').length, 0);
  assert.doesNotMatch(board('[aria-label="Filter search results"]').text(), /\(0\)/);
  assert.equal(board('[aria-label="Filter search results"] [aria-pressed=true]').text(), 'Board meetings / decisions (1)');
  assert.match(board('.attribution').text(), /Board assessment \/ decision: Target board/);
  const missing = render('other');
  assert.match(missing.text(), /No matches in other events/); assert.match(missing.text(), /Show all events/);
});

test('filter links retain all search constraints and do not treat a new query as a local filter', async () => {
  const filters = parseFilters({ q: 'closing certainty', deal: 'sample', party: 'Buyer', from: '2025-01-01', mode: 'language' });
  const calls = [], router = { replace: async (...args) => calls.push(['replace', ...args]), push: async (...args) => calls.push(['push', ...args]) };
  await changeResultType(router, filters, 'board');
  assert.equal(localTypeFromHref(calls[1][1], filters), 'board');
  assert.equal(localTypeFromHref(calls[0][1], filters), '');
  assert.deepEqual(calls.map(row => row[3]), [{ shallow: true, scroll: false }, { shallow: true, scroll: false }]);
  assert.equal(localTypeFromHref('/storylines/explore?q=different&type=board', filters), null);
  assert.equal(localTypeFromHref('/storylines/deals', filters), null);
});
