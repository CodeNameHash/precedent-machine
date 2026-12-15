'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };

const { OrdinaryAnalysisSearch, SearchResults }
  = require('../../components/storylines/OrdinaryAnalysisSearch');

const row = { scope_key: 'metsera-pfizer-draft', deal_label: 'Metsera / Pfizer, saved draft',
  lane: 'DRAFT', eligible_for_precedent: false,
  unresolved_issue: true,
  occurrence_id: `occurrence:${'a'.repeat(64)}`, event_types: ['bid.proposal'],
  date_state: 'EXACT_DATE', date: '2025-09-08', heading: 'Proposal',
  lead: 'Pfizer proposed cash and a CVR.', bidders: ['Pfizer'],
  source_links: [{ evidence_span_id: `evidence-span:${'b'.repeat(64)}`,
    href: '/api/storylines/analysis-result?job_id=hidden&evidence_span_id=exact' }],
  href: `/storylines/admin/storyline-analysis?job_id=hidden#occurrence%3A${'a'.repeat(64)}` };
const result = { schema: 'storylines-ordinary-analysis-search-result/1.0.0', query: {},
  coverage: { selected_scope_count: 2, examined_occurrence_count: 533,
    matched_occurrence_count: 1, excluded_unknown_date_count: 4, complete: true },
  lanes: { reviewed: [], draft: [row] }, next_cursor: null };

test('search form uses readable deal names and useful filters', () => {
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisSearch, {
    initialCatalogue: { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes: [
      { scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft', lane: 'DRAFT' },
      { scope_key: 'secureworks-sophos-reviewed', label: 'SecureWorks / Sophos, reviewed', lane: 'REVIEWED' }
    ] }, initialResult: null, styles: {} }));
  assert.match(html, /Metsera \/ Pfizer, saved draft/);
  assert.match(html, /SecureWorks \/ Sophos, reviewed/);
  assert.match(html, /Bidder/);
  assert.match(html, /Event/);
  assert.match(html, /Deal jumps/);
  assert.match(html, /Adviser fees/);
  assert.match(html, /Consideration calculations/);
  assert.match(html, /From date/);
  assert.doesNotMatch(html, /ordinary-analysis-job:/);
  assert.match(html, /may omit events not captured in those records/);
});

test('results visibly separate draft from reviewed facts and disclose unknown-date exclusions', () => {
  const html = renderToStaticMarkup(React.createElement(SearchResults, { result, styles: {} }));
  assert.match(html, /Draft, not precedent/);
  assert.match(html, /Reviewed precedent/);
  assert.match(html, /533 saved event records searched/);
  assert.match(html, /4 saved events without an exact date were excluded/);
  assert.match(html, /Pfizer proposed cash and a CVR/);
  assert.match(html, /Open saved event/);
  assert.match(html, /Open source in saved event 1/);
  assert.match(html, /This saved event has an unresolved issue\. Do not treat it as confirmed\./);
});

test('similar-passage results never claim complete Background examination', () => {
  const { SemanticResults } = require('../../components/storylines/OrdinaryAnalysisSemanticSearch');
  for (const matched of [0, 1]) for (const nextCursor of [null, 'next']) {
    const semantic = { state: 'READY', coverage: { complete: true, matched_passage_count: matched,
      indexed_passage_count: 12 }, lanes: { reviewed: [], draft: [] }, next_cursor: nextCursor };
    const html = renderToStaticMarkup(React.createElement(SemanticResults,
      { result: semantic, availability: {}, styles: {} }));
    assert.match(html, /not a complete examination of the Background/);
    assert.match(html, /Matches may omit relevant events/);
  }
});

test('empty lanes do not imply that later result pages are empty', () => {
  const paged = structuredClone(result);
  paged.lanes.draft = [];
  paged.next_cursor = `ordinary-analysis-search-cursor:${'d'.repeat(64)}`;
  const html = renderToStaticMarkup(React.createElement(SearchResults, { result: paged, styles: {} }));
  assert.match(html, /No saved draft events on this page\. More matching events remain\./);
  assert.doesNotMatch(html, /No saved draft events match these filters/);
});
