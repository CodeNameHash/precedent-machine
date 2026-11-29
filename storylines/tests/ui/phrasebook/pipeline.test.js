// compile -> execute -> present -> render pipeline tests.
//
// Exercises the real lib/query-nl compiler and lib/query-exec executor (never
// mocked) over the WP-V5-015 fixture harness, then the REAL presentation layer
// (lib/server/phrasebook-data.js#buildPresentation, which resolves every
// registry key through lib/storylines/registry-labels.js), then renders the
// actual phrasebook components over the result — the full path the page ships,
// minus only the network.
//
// The contract changed on 2026-07-26 (Ben: the phrasebook "looks like computer
// / AI slop... It's a rewrite job on the UI"), so these assertions changed with
// it: what used to be asserted PRESENT (raw concept keys, compiler path names,
// score dumps) is now asserted ABSENT from rendered text, and the plain-English
// surface is asserted in its place. tests/ui/phrasebook/no-raw-keys.test.js
// enforces the absence rule across every surface, not just this one.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { compile } = require('../../../lib/query-nl');
const { execute } = require('../../../lib/query-exec');
const { FakeRest } = require('../../query-exec/fake-client');
const { build, RELEASE_ID } = require('../../query-exec/fixtures');
const { buildPresentation } = require('../../../lib/server/phrasebook-data');

const { ResultsList } = require('../../../components/storylines/phrasebook/ResultsList');
const { Reading } = require('../../../components/storylines/phrasebook/Reading');
const { Refusal } = require('../../../components/storylines/phrasebook/Refusal');
const { formatCitationBlock } = require('../../../lib/storylines/citation-export');

const FLAGSHIP_QUESTION = 'How do people phrase turning down exclusivity?';

function client() {
  return new FakeRest(build());
}

/** The page's own server-side props path, without the network. */
function present(compiled, result, { dealLabels = new Map(), filingMeta = new Map() } = {}) {
  return buildPresentation({
    compileResult: compiled && compiled.ok ? { ok: true, compilation: compiled.compilation } : compiled,
    execResult: result,
    dealLabels,
    filingLabels: new Map(),
    filingMeta,
    dealCount: 12,
  });
}

test('flagship question: compiles to a concept inline, executes, and renders cited quote cards', async () => {
  const compiled = await compile(FLAGSHIP_QUESTION, { emit: 'inline' });
  assert.equal(compiled.ok, true);
  assert.equal(compiled.compilation.emit, 'inline');
  assert.equal(compiled.compilation.matched.concepts[0].key, 'exclusivity_declined');

  const result = await execute(compiled.ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(result.kind, 'PHRASEBOOK');
  assert.ok(result.rows.length > 0, 'the flagship question returns at least one cited example');
  // inline emission never touches the concepts table
  assert.equal(result.concept, null);

  for (const row of result.rows) {
    assert.ok(row.citation.filing_version_id, `${row.id} carries a filing_version_id`);
    assert.equal(typeof row.citation.char_start, 'number');
    assert.equal(typeof row.citation.char_end, 'number');
  }

  const p = present(compiled, result, {
    dealLabels: new Map(result.rows.map((r) => [r.deal_id, 'Metsera, Inc. / Pfizer Inc.'])),
    filingMeta: new Map(result.rows.map((r) => [r.citation.filing_version_id, { form: 'DEFM14A', filed: '2025-10-17' }])),
  });
  assert.equal(p.cards.length, result.rows.length);

  const html = renderToStaticMarkup(React.createElement(ResultsList, { cards: p.cards }));
  // the quote leads, behind the 2px rule that is the quote mark
  assert.match(html, /brf-card-quote/);
  // one citation line, deal first
  assert.match(html, /brf-card-cite-deal/);
  assert.match(html, /Metsera, Inc\. \/ Pfizer Inc\./);
  assert.match(html, /DEFM14A/);
  // no scores, no cluster ids, no "quality_score" on the face of a card
  assert.doesNotMatch(html, /quality_score/);
  assert.doesNotMatch(html, /phrase_cluster_id/);
});

test('the reading is one plain-English line, and the machinery is one disclosure down', async () => {
  const compiled = await compile(FLAGSHIP_QUESTION, { emit: 'inline' });
  const result = await execute(compiled.ir, { client: client(), release_id: RELEASE_ID });
  const p = present(compiled, result);

  assert.ok(p.reading.sentence, 'a concept hit yields a plain-English reading');
  assert.doesNotMatch(p.reading.sentence, /_/, 'the reading carries no registry key');

  const html = renderToStaticMarkup(React.createElement(Reading, { reading: p.reading, compiledQuery: result.compiled_query }));
  assert.match(html, /Interpreted as/);
  assert.match(html, /A party refuses a request for exclusive negotiations/);
  // the old front-of-page debug dump is gone
  assert.doesNotMatch(html, /compiler_path/);
  assert.doesNotMatch(html, /outcome: concept_hit/);
  assert.doesNotMatch(html, /emit: inline/);
  // but the detail is still reachable, inside the disclosure
  assert.match(html, /How this was matched/);
  assert.match(html, /Confidence in the reading/);
});

test('an untyped-dimension question refuses in plain English and offers real questions', async () => {
  const question = 'What did management think during the negotiations?';
  const compiled = await compile(question, { emit: 'inline' });
  assert.equal(compiled.ok, false);
  assert.equal(compiled.failure.reason, 'untyped_dimension');
  assert.ok(compiled.failure.nearest_concepts.length > 0);
  assert.ok(compiled.failure.text_search_offer);

  const p = present(compiled, null);
  const html = renderToStaticMarkup(React.createElement(Refusal, { failure: p.failure, question }));

  assert.match(html, /can&#x27;t be answered from the index|can’t be answered from the index/);
  assert.match(html, /data-testid="suggestion"/);
  assert.match(html, /search the filings for those words/);
  // the typed reason is said, not printed
  assert.doesNotMatch(html, /untyped_dimension/);
  assert.doesNotMatch(html, /nearest_concepts/);
  assert.doesNotMatch(html, /score \d/);
});

test('an ambiguous question still returns a ranked alternate whose IR round-trips through the URL', async () => {
  const question = 'How did the board reject the offer and decline exclusivity?';
  const compiled = await compile(question, { emit: 'inline' });
  assert.equal(compiled.ok, true);
  assert.equal(compiled.ambiguous, true);
  assert.ok(compiled.alternates.length >= 1);

  const primaryKey = compiled.primary.compilation.matched.concepts[0].key;
  const altKey = compiled.alternates[0].compilation.matched.concepts[0].key;
  assert.notEqual(primaryKey, altKey, 'the alternate is a genuinely different reading');

  // The share mechanism is unchanged by the rewrite: the alternate's own IR
  // survives a round trip through the URL.
  const { buildShareUrl, decodeIrFromUrl } = require('../../../lib/storylines/ir-url');
  const url = new URL(buildShareUrl({ ir: compiled.alternates[0].ir, nl: question }), 'http://localhost');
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
    assert.ok(text.includes(String(row.citation.char_start)), 'every example is cited by span offset');
  }
});

test('a suppressed pipeline attribute never becomes a chip', () => {
  const { recordChips } = require('../../../lib/storylines/registry-labels');
  const chips = recordChips({
    channel: 'call',
    attrs: { _r4_attrs_note: 'positions/postures linkage pending resolver task', on_behalf_of: 'board' },
  });
  const dims = chips.map((c) => c.dimension);
  assert.ok(dims.includes('Channel'));
  assert.ok(dims.includes('Acting for'));
  assert.ok(
    !chips.some((c) => /r4|attrs note/i.test(c.dimension) || /resolver task/i.test(c.value)),
    'the resolver round-4 bookkeeping note is never shown to a reader'
  );
  assert.deepEqual(
    chips.find((c) => c.dimension === 'Channel'),
    { dimension: 'Channel', value: 'Phone call' }
  );
});
