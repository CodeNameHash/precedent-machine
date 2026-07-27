// The deal index, back on /storylines and in the brief language.
//
// Ben, 2026-07-27: "/storylines should have the phrase book at the top then the
// index below (where has the index gone)?" — and the legacy Shell/mtx table it
// used to live in was "AWFUL".
//
// What this pins:
//   (a) rows render from real shapeDealSummary() output, one per deal, each
//       linking to /storylines/deals/<deal_id>
//   (b) the typed per-share envelope is formatted by the shared formatter and
//       a null-valued one degrades to an em dash — never to a reason code
//       (IV.5 rule 1, and the no-raw-keys rule this page lives under)
//   (c) a failed library read renders the section as one quiet line instead of
//       throwing: the index may never be able to take the phrasebook down
//   (d) nothing in the section's visible text reads as a registry key

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { DealIndex, announcedLabel, partiesLabel } = require('../../../components/storylines/library/DealIndex');
const { shapeDealSummary } = require('../../../lib/server/library-data');

/** Two real deal_summaries payload shapes, trimmed to what the index reads. */
const SUMMARY_ROWS = [
  {
    deal_id: '1f80bec7-294b-4590-b861-2c156e75aadc',
    payload: {
      header: {
        sector: 'Financial Technology',
        target: 'Envestnet, Inc.',
        acquirer: 'BCPE Pequod Buyer, Inc.',
        announce_date: '2024-07-11',
      },
      consideration: {
        present: true,
        headline_per_share: {
          unit: 'usd_per_share',
          value: 63.15,
          basis_ref: { id: '8f838877-d976-5657-849c-778947281773', table: 'consideration_packages' },
          null_reason: null,
        },
      },
    },
  },
  {
    deal_id: '13894e33-b5b6-4412-96bb-940b841d5130',
    payload: {
      header: {
        sector: 'Technology',
        target: 'SkyWater Technology, Inc.',
        acquirer: 'IonQ, Inc.',
        announce_date: '2026-01-25',
      },
      consideration: {
        present: true,
        headline_per_share: {
          unit: 'usd_per_share',
          value: null,
          basis_ref: { id: 'aaa44991-4989-551a-a40b-183edb53f239', table: 'consideration_packages' },
          // The live row's real reason — it must not reach the page.
          null_reason: 'mixed_value_basis',
        },
      },
    },
  },
];

const DEALS = SUMMARY_ROWS.map(shapeDealSummary);

function visibleText(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

const RAW_KEY = /\b[a-z]+(?:_[a-z]+)+\b/g;

test('the index renders one row per deal, each linking to its deal page', () => {
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: DEALS }));

  const rows = html.match(/data-testid="deal-index-row"/g) || [];
  assert.equal(rows.length, 2, 'one row per deal summary');

  for (const deal of DEALS) {
    assert.ok(html.includes(`href="/storylines/deals/${deal.deal_id}"`), `${deal.deal_id} row links to its deal page`);
  }

  const text = visibleText(html);
  // Target and acquirer became columns of their own when the index gained
  // precedent-machine's per-column filters (Ben, 2026-07-27: "why can't we
  // filter by all the columns available in the table") — each is filterable and
  // sortable in its own right, so they are no longer one "Target / Acquirer"
  // cell. partiesLabel() still exists and is still exercised below.
  assert.match(text, /Envestnet, Inc\./, 'the target is shown');
  assert.match(text, /BCPE Pequod Buyer, Inc\./, 'the acquirer is shown');
  assert.match(text, /11 Jul 2024/, 'the announced date reads as a date');
  assert.match(text, /Financial Technology/, 'the sector is shown');
  assert.match(text, /\$63\.15 \/ share/, 'the typed per-share envelope is formatted, not raw');
  assert.ok(html.includes('id="deals"'), 'the section is the anchor the masthead action points at');
});

test('a null per-share envelope shows an em dash, never its reason code', () => {
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: DEALS }));
  const text = visibleText(html);
  assert.doesNotMatch(text, /mixed_value_basis/, 'the null reason stays off the index');
  assert.match(text, /—/, 'absence is shown, not silently blank');
});

test('the index shows no raw registry key in visible text', () => {
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: DEALS }));
  const hits = [...new Set(visibleText(html).match(RAW_KEY) || [])];
  assert.deepEqual(hits, [], `the deal index shows raw keys: ${hits.join(', ')}`);
});

test('an unreadable library degrades to one quiet line, never to a throw', () => {
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: [], unavailable: true }));
  assert.match(visibleText(html), /could not be read/, 'the failure is stated in a sentence');
  assert.equal((html.match(/data-testid="deal-index-row"/g) || []).length, 0, 'no rows are invented');

  const empty = renderToStaticMarkup(React.createElement(DealIndex, { deals: [] }));
  assert.match(visibleText(empty), /No deals are published/, 'an empty release is distinguished from a failed read');
});

test('date and party helpers are total over missing fields', () => {
  assert.equal(announcedLabel('2015-11-02'), '2 Nov 2015');
  assert.equal(announcedLabel(null), null);
  assert.equal(announcedLabel('not a date'), null);
  assert.equal(partiesLabel({ target: 'Dyax Corp.', acquirer: null }), 'Dyax Corp.');
  assert.equal(partiesLabel({}), null);
});

test('a summary with no party names still renders an openable row', () => {
  const bare = shapeDealSummary({ deal_id: 'deal-0', payload: {} });
  const html = renderToStaticMarkup(React.createElement(DealIndex, { deals: [bare] }));
  assert.ok(html.includes('href="/storylines/deals/deal-0"'));
  assert.match(visibleText(html), /Parties not recorded/);
});
