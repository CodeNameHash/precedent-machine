'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { parseFilters, searchCompletedDeals } = require('../lib/server/completed-deal-search');
const { queryEventSequence } = require('../lib/server/completed-event-sequence');
const { EVENTS, searchMode } = require('../lib/storylines/completed-search-vocabulary');
const { searchHref } = require('../lib/client/completed-deal-queries');
const selection = { selection_kind: 'COMBINED_READING', registration_key: 'sample',
  transaction_id: 'a'.repeat(64), reading_revision: 'b'.repeat(64) };
const deal = { key: 'sample', label: 'Target / Buyer', selection, state: 'ready', revision: selection.reading_revision,
  href: '/storylines/deals/sample' };
function record(id, concept, date, party = 'Buyer', options = {}) {
  return { record_ref: { record_id: id, concept_id: concept }, owner_event_id: 'event-' + id,
    explicit_dates: date ? [date] : [], party_values: ['Target', party],
    value: concept === 'bid.proposal' ? { bidder: party } : {}, coded_search_eligible: true, held_fields: [],
    source: [{ evidence_span_id: 'source-' + id, quotation: `Exact source wording ${id}: Target and ${party}.` }], ...options };
}

test('every listed event type can be searched alone or in a sequence without changing legacy pattern links', () => {
  assert(EVENTS.length > 20);
  for (const event of EVENTS) {
    assert.equal(parseFilters({ concept: event.key }).concept, event.key);
    const filters = parseFilters({ mode: 'sequence', event1: event.key, event2: 'bid.proposal' });
    assert.equal(filters.pattern, '');
    assert.match(searchHref(filters), /mode=sequence/);
  }
  assert.equal(searchMode({ pattern: 'exclusivity-resisted-then-granted' }), 'patterns');
  assert.equal(parseFilters({ event1: 'exclusivity_resisted', event2: 'exclusivity_granted' }).pattern,
    'exclusivity-resisted-then-granted');
  for (const query of [{ concept: 'invented.event' }, { event1: 'bid.proposal' },
    { event1: 'bid.proposal', event2: 'exclusivity_granted' }, { mode: 'invented' },
    { event1: 'bid.proposal', event2: 'bid.change', concept: 'bid.proposal' }]) {
    assert.throws(() => parseFilters(query), /QUERY_INVALID/);
  }
});

test('generic sequences require distinct events, exact dates, and the same bidder with source wording', () => {
  const filters = parseFilters({ event1: 'exclusivity.request', event2: 'bid.proposal', mode: 'sequence' });
  const first = record('first', 'exclusivity.request', '2025-01-01');
  const last = record('last', 'bid.proposal', '2025-01-10');
  const run = records => queryEventSequence({ index: { records }, deal, filters });
  const found = run([first, last]);
  assert.equal(found.matches.length, 1);
  assert.equal(found.matches[0].elapsedDays, 9);
  assert.deepEqual(found.matches[0].steps.map(step => step.evidence[0].quotation), [first.source[0].quotation, last.source[0].quotation]);
  for (const changed of [
    { ...last, explicit_dates: ['2025-01-01'] },
    { ...last, explicit_dates: [] },
    { ...last, party_values: ['Target', 'Other bidder'], value: { bidder: 'Other bidder' } },
    { ...last, owner_event_id: first.owner_event_id },
    { ...last, source: [] },
    { ...last, held_fields: ['bidder'] },
    { ...last, coded_search_eligible: false }
  ]) assert.equal(run([first, changed]).matches.length, 0);
  assert.equal(run([{ ...first, party_values: ['Target', 'Parent'] }, last]).matches.length, 1);
  const narrowed = queryEventSequence({ index: { records: [first, last] }, deal,
    filters: { ...filters, q: 'unmatched words' } });
  assert.equal(narrowed.matches.length, 0);
  const sameType = queryEventSequence({ index: { records: [
    record('bid1', 'bid.proposal', '2025-01-01'), record('bid2', 'bid.proposal', '2025-01-10')
  ] }, deal, filters: parseFilters({ event1: 'bid.proposal', event2: 'bid.proposal' }) });
  assert.equal(sameType.matches.length, 1);
});

test('word results include exact quotations for only the matched records from the checked reading version', async () => {
  const first = record('first', 'bid.proposal', '2025-01-01');
  const other = record('other', 'bid.proposal', '2025-01-02');
  const runtime = {
    metadata: async () => ({ readingRevision: deal.revision, indexId: 'index' }),
    search: async () => ({ results: [{ id: 'event-first', title: 'Proposal',
      matched_records: [{ record_ref: first.record_ref, fields: [['proposal_date', '2025-01-01']] }] }], coverage: { matched_result_count: 1 },
    background_passages: { state: 'AVAILABLE', results: [] } }),
    questionInput: async () => ({ reading_revision: deal.revision, index: { index_id: 'index', records: [first, other] } })
  };
  const result = await searchCompletedDeals({ catalogue: { deals: [deal] }, filters: parseFilters({ q: 'wording' }), runtimeProvider: () => runtime });
  assert.deepEqual(result.deals[0].results[0].matched_records[0].source, first.source);
  assert.equal(JSON.stringify(result).includes(other.source[0].quotation), false);
});

test('search page starts blank, offers four modes, and displays original language without expansion', () => {
  const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), ts = require('typescript');
  const filename = path.resolve('../pages/storylines/explore.js');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true }
  }).outputText;
  const page = new Module(filename, module);
  const actualRequire = Module.createRequire(filename);
  page.filename = filename; page.paths = Module._nodeModulePaths(path.dirname(filename));
  page.require = id => id.endsWith('.css') ? new Proxy({}, { get: (_, key) => key === '__esModule' ? false : key })
    : id.includes('ProductNavigation') ? () => null : actualRequire(id);
  page._compile(compiled, filename);
  const React = require('react'), { renderToStaticMarkup } = require('react-dom/server'), cheerio = require('cheerio');
  const render = props => cheerio.load(renderToStaticMarkup(React.createElement(page.exports.default,
    { catalogue: { deals: [deal], unavailableCount: 0 }, filters: {}, result: null, ...props })));
  const blank = render({});
  assert.equal(blank('[role=tab]').length, 4);
  assert.match(blank.text(), /Nothing runs automatically/);
  assert.equal(blank('input[placeholder="Company or buyer"]').length, 1);
  const text = 'The company rejected exclusivity until the bidder increased its offer.';
  const result = { mode: 'words', matchedCount: 1, searchedCount: 1, unavailableCount: 0,
    deals: [{ ...deal, href: '/storylines/deals/sample', results: [],
      coverage: { matched_result_count: 0 }, passages: { state: 'AVAILABLE', matched_passage_count: 1,
        results: [{ passage_id: 'p1', source_index: 0, text }] } }] };
  const found = render({ result, filters: { q: 'exclusivity' } });
  assert.equal(found('blockquote').text(), text);
  assert.equal(found('blockquote').parents('details').length, 0);
  assert.match(found.text(), /Copy paragraph/);
  const empty = render({ result: { ...result, matchedCount: 0, deals: [] } });
  assert.match(empty('[role=status]').text(), /0 matching deals/);
  assert.match(empty.text(), /No matches found/);
});
