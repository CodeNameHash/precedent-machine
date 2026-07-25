// WP-V5-018c-front-door/019 — compile -> execute -> render pipeline tests.
// Exercises the real lib/query-nl compiler and lib/query-exec executor (never
// mocked) over the same FakeRest fixture harness WP-V5-015 built
// (tests/query-exec/fixtures.js + fake-client.js), then renders the actual
// phrasebook components over the real result — the full path this packet
// ships, minus only the network.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { compile } = require('../../../lib/query-nl');
const { execute } = require('../../../lib/query-exec');
const { FakeRest } = require('../../query-exec/fake-client');
const { build, RELEASE_ID } = require('../../query-exec/fixtures');

const { ResultsList } = require('../../../components/storylines/phrasebook/ResultsList');
const { CompilationPanel } = require('../../../components/storylines/phrasebook/CompilationPanel');
const { TypedFailure } = require('../../../components/storylines/phrasebook/TypedFailure');
const { formatCitationBlock } = require('../../../lib/storylines/citation-export');

const FLAGSHIP_QUESTION = 'How do people phrase turning down exclusivity?';

function client() {
  return new FakeRest(build());
}

test('flagship question: compiles to exclusivity_declined inline, executes, and renders cited quote cards', async () => {
  const compiled = await compile(FLAGSHIP_QUESTION, { emit: 'inline' });
  assert.equal(compiled.ok, true);
  assert.equal(compiled.compilation.emit, 'inline');
  assert.equal(compiled.compilation.matched.concepts[0].key, 'exclusivity_declined');

  const result = await execute(compiled.ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(result.kind, 'PHRASEBOOK');
  assert.ok(result.rows.length > 0, 'the flagship question returns at least one cited example');
  // inline emission never touches the concepts table (lib/query-exec/concepts.js
  // resolveSelect: `if (ir.select) return { concept: null, ... }`) — the
  // packet's degrade-gracefully requirement is structural, not a UI patch.
  assert.equal(result.concept, null);

  for (const row of result.rows) {
    assert.ok(row.citation.filing_version_id, `${row.id} carries a filing_version_id`);
    assert.equal(typeof row.citation.char_start, 'number');
    assert.equal(typeof row.citation.char_end, 'number');
  }

  const html = renderToStaticMarkup(
    React.createElement(ResultsList, { rows: result.rows, dealLabels: {}, filingLabels: {} })
  );
  assert.match(html, /mtx-phrase-card/);
  assert.match(html, /mtx-phrase-card-quote/);
  assert.match(html, /see text/); // CitationChip affordance

  const panelHtml = renderToStaticMarkup(
    React.createElement(CompilationPanel, { compilation: compiled.compilation, alternates: compiled.alternates, question: FLAGSHIP_QUESTION })
  );
  assert.match(panelHtml, /exclusivity_declined/);
  assert.match(panelHtml, /lexicon/);
});

test('an untyped-dimension question renders as a typed failure with nearest_concepts and a text-search offer', async () => {
  const compiled = await compile('What did management think during the negotiations?', { emit: 'inline' });
  assert.equal(compiled.ok, false);
  assert.equal(compiled.failure.reason, 'untyped_dimension');
  assert.ok(compiled.failure.nearest_concepts.length > 0);
  assert.ok(compiled.failure.text_search_offer);

  const html = renderToStaticMarkup(React.createElement(TypedFailure, { failure: compiled.failure, question: 'What did management think during the negotiations?' }));
  assert.match(html, /not answerable from the typed index/);
  assert.match(html, /did you mean/);
  assert.match(html, /run as text search/);
});

test('an ambiguous question returns a ranked alternate, and the alternate rerun link carries the alternate\'s own IR', async () => {
  const question = 'How did the board reject the offer and decline exclusivity?';
  const compiled = await compile(question, { emit: 'inline' });
  assert.equal(compiled.ok, true);
  assert.equal(compiled.ambiguous, true);
  assert.ok(compiled.alternates.length >= 1);

  const primaryKey = compiled.primary.compilation.matched.concepts[0].key;
  const altKey = compiled.alternates[0].compilation.matched.concepts[0].key;
  assert.notEqual(primaryKey, altKey, 'the alternate is a genuinely different reading, not a duplicate of the primary');

  const html = renderToStaticMarkup(
    React.createElement(CompilationPanel, { compilation: compiled.compilation, alternates: compiled.alternates, question })
  );
  assert.match(html, /alternate-rerun-link/);
  assert.match(html, /storylines\?q=/);

  // The rerun link's IR round-trips and, executed, answers the alternate reading.
  const { decodeIrFromUrl } = require('../../../lib/storylines/ir-url');
  const hrefMatch = /href="([^"]+)"/.exec(html);
  assert.ok(hrefMatch);
  const url = new URL(hrefMatch[1].replace(/&amp;/g, '&'), 'http://localhost');
  const decoded = decodeIrFromUrl(url.searchParams.get('q'));
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.ir, compiled.alternates[0].ir);
});

test('the export text block carries a citation for every example returned', async () => {
  const compiled = await compile(FLAGSHIP_QUESTION, { emit: 'inline' });
  const result = await execute(compiled.ir, { client: client(), release_id: RELEASE_ID });
  const text = formatCitationBlock(result.rows, { question: FLAGSHIP_QUESTION });

  assert.match(text, new RegExp(FLAGSHIP_QUESTION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  for (const row of result.rows) {
    // Every example's own citation quintuple bits appear somewhere in the block.
    assert.ok(text.includes(String(row.citation.char_start)), `char_start for ${row.id} present in export`);
    assert.ok(text.includes(String(row.citation.char_end)), `char_end for ${row.id} present in export`);
    assert.ok(text.includes(row.deal_id), `deal_id for ${row.id} present in export`);
  }
});
