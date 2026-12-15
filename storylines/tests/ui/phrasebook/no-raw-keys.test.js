// THE NO-RAW-KEYS RULE.
//
// Ben, 2026-07-26, verbatim: raw registry keys like "concepts * exclusivity_declined"
// and banner text like "coverage: low — extraction recall for exclusivity,
// exclusivity_declined, exclusivity_requested, proposal_response_given not yet
// certified" are unacceptable. Requirement (b): "NO raw registry keys/underscores
// anywhere user-facing".
//
// This file makes that a build gate rather than a promise. It renders the real
// components over real compiler/executor output and asserts that no snake_case
// identifier survives into VISIBLE TEXT. Attribute values, class names, test
// ids and hrefs are machine surfaces and are excluded — the rule is about what
// a reader sees, not about the DOM.
//
// If this test fails, something is printing a vocabulary key. The fix is a
// display label in lib/storylines/registry-labels.js (or, for the deal page, a
// template in lib/storylines/event-title.js), never a regex exemption here.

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

/** A snake_case identifier: two or more lowercase words joined by underscores. */
const RAW_KEY = /\b[a-z]+(?:_[a-z]+)+\b/g;

/**
 * The text a reader actually sees: tags stripped, and every attribute value
 * dropped with them (class names, data-testids, hrefs and title tooltips are
 * machine surfaces). Entities are decoded so "&#x27;" doesn't hide anything.
 */
function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ');
}

function assertNoRawKeys(html, where) {
  const text = visibleText(html);
  const hits = [...new Set(text.match(RAW_KEY) || [])];
  assert.deepEqual(hits, [], `${where} shows raw registry keys in visible text: ${hits.join(', ')}`);
}

function client() {
  return new FakeRest(build());
}

test('phrasebook results show no raw registry key in visible text', async () => {
  const compiled = await compile('How do people phrase turning down exclusivity?', { emit: 'inline' });
  const result = await execute(compiled.ir, { client: client(), release_id: RELEASE_ID });
  const p = buildPresentation({
    compileResult: { ok: true, compilation: compiled.compilation },
    execResult: result,
    dealLabels: new Map(result.rows.map((r) => [r.deal_id, 'Metsera, Inc. / Pfizer Inc.'])),
    filingLabels: new Map(),
    filingMeta: new Map(result.rows.map((r) => [r.citation.filing_version_id, { form: 'DEFM14A', filed: '2025-10-17' }])),
    dealCount: 12,
  });

  assertNoRawKeys(renderToStaticMarkup(React.createElement(ResultsList, { cards: p.cards })), 'the results list');
  // The Reading's own line and its OPEN disclosure both count: expanding a
  // detail must not reveal a key dump either. (The compiled query itself is
  // deliberately excluded — it is machine JSON, shown as such, two disclosures
  // down, and IV.5 rule 3 requires it to stay inspectable.)
  assertNoRawKeys(renderToStaticMarkup(React.createElement(Reading, { reading: p.reading })), 'the reading');
});

test('a typed refusal shows no raw registry key in visible text', async () => {
  const question = 'What did management think during the negotiations?';
  const compiled = await compile(question, { emit: 'inline' });
  const p = buildPresentation({
    compileResult: compiled,
    execResult: null,
    dealLabels: new Map(),
    filingLabels: new Map(),
    filingMeta: new Map(),
    dealCount: 12,
  });
  assertNoRawKeys(renderToStaticMarkup(React.createElement(Refusal, { failure: p.failure, question })), 'the refusal');
});

test('every registry key in the live vocabulary resolves to a label with no underscore', () => {
  const labels = require('../../../lib/storylines/registry-labels');
  const actionTypes = require('../../../db/seeds/vocab/action_types.json').action_types;
  const concepts = require('../../../db/seeds/vocab/concepts.json').concepts;
  const dimensions = require('../../../db/seeds/vocab/attributes.json').dimensions;

  for (const t of actionTypes) {
    const label = labels.actionTypeLabel(t.key);
    assert.ok(label, `${t.key} has a display label`);
    assert.doesNotMatch(label, RAW_KEY, `action type ${t.key} -> "${label}" still reads as a key`);
  }
  for (const c of concepts) {
    const label = labels.conceptLabel(c.key);
    assert.doesNotMatch(label, RAW_KEY, `concept ${c.key} -> "${label}" still reads as a key`);
    const reading = labels.conceptReading(c.key);
    if (reading) assert.doesNotMatch(reading, RAW_KEY, `concept ${c.key} reading still reads as a key`);
  }
  for (const dim of dimensions) {
    const label = labels.dimensionLabel(dim.dimension);
    assert.ok(label, `dimension ${dim.dimension} has a caption`);
    assert.doesNotMatch(label, RAW_KEY, `dimension ${dim.dimension} -> "${label}" still reads as a key`);
    for (const v of dim.values || []) {
      const vl = labels.attrValueLabel(dim.dimension, v.key);
      assert.ok(vl, `${dim.dimension}=${v.key} has a label`);
      assert.doesNotMatch(vl, RAW_KEY, `${dim.dimension}=${v.key} -> "${vl}" still reads as a key`);
    }
  }
});

test('every one of the 84 action types produces a title with no raw key, from typed fields only', () => {
  const { buildEventTitle } = require('../../../lib/storylines/event-title');
  const actionTypes = require('../../../db/seeds/vocab/action_types.json').action_types;
  assert.equal(actionTypes.length, 84, 'the vocabulary is still 84 action types');

  const participants = [
    { name: 'Pfizer', role: 'actor', side: 'bidder', actorType: 'company', cardinality: 1 },
    { name: 'Metsera', role: 'counterparty', side: 'target', actorType: 'company', cardinality: 1 },
    { name: 'Goldman Sachs & Co. LLC', role: 'actor', side: 'target', actorType: 'financial_advisor', cardinality: 1 },
  ];

  for (const t of actionTypes) {
    // (a) fully populated: the template fires
    const rich = buildEventTitle({
      actionType: t.key,
      family: t.family.id,
      displayLabel: t.display_label,
      agreementType: 'nda',
      documentStage: 'execution',
      channel: 'call',
      valence: 'reject',
      cause: 'price_disagreement',
      attrs: { scope: 'full', revision: 'revised', on_behalf_of: 'board' },
      participants,
      targetName: 'Metsera',
    });
    assert.ok(rich.title, `${t.key} produces a title`);
    assert.doesNotMatch(rich.title, RAW_KEY, `${t.key} rich title "${rich.title}" carries a raw key`);
    assert.ok(rich.rule, `${t.key} records its rule id`);

    // (b) bare: every template declines and the signed display label is the floor
    const bare = buildEventTitle({ actionType: t.key, family: t.family.id, displayLabel: t.display_label });
    assert.ok(bare.title, `${t.key} produces a title with no fields at all`);
    assert.doesNotMatch(bare.title, RAW_KEY, `${t.key} bare title "${bare.title}" carries a raw key`);
  }
});
