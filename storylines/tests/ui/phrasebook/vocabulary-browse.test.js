// "The full vocabulary" — the browse over all 84 action types.
//
// Ben, 2026-07-27, verbatim: "why do few options - why can't we show the full
// suite of options - like board met - offer received with all of the sub
// categories?"
//
// What this pins:
//   (a) every action type in db/seeds/vocab/action_types.json gets a chip, and
//       every chip reads as its registry display_label — zero snake_case
//       survives into visible text (the no-raw-keys rule this page lives under)
//   (b) ?type= and ?type=&attr= compile to IR that lib/query-ir/validate.js
//       accepts, addressing attribute dimensions as `attrs.<dimension>` — the
//       bare name is not queryable on `actions` and throws at execution
//   (c) a sub-filter row only ever offers values whose dimension `applies_to`
//       the type showing, and refuses anything else rather than building a
//       query the registry does not sanction

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const vocab = require('../../../components/storylines/phrasebook/vocabulary-catalog');
const { VocabularyBrowse, SubFilterRow } = require('../../../components/storylines/phrasebook/VocabularyChips');
const { validate } = require('../../../lib/query-ir/validate');

const ACTION_TYPES = require('../../../db/seeds/vocab/action_types.json').action_types;
const DIMENSIONS = require('../../../db/seeds/vocab/attributes.json').dimensions;

/** A snake_case identifier: two or more lowercase words joined by underscores. */
const RAW_KEY = /\b[a-z]+(?:_[a-z]+)+\b/g;

/** The text a reader actually sees — attributes (hrefs, titles, testids) are machine surfaces. */
function visibleText(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

const GROUPS = vocab.buildVocabularyGroups();

/* ------------------------------------------------------------ the browse -- */

test('every action type in the registry gets a chip, grouped by its own family', () => {
  const chips = GROUPS.flatMap((g) => g.chips);
  assert.equal(chips.length, ACTION_TYPES.length, 'no type is dropped from the browse');
  assert.equal(chips.length, 84, 'the vocabulary is still 84 action types');

  const seen = new Set(chips.map((c) => c.key));
  for (const t of ACTION_TYPES) assert.ok(seen.has(t.key), `${t.key} has a chip`);

  const families = new Set(ACTION_TYPES.map((t) => t.family.name));
  assert.deepEqual(new Set(GROUPS.map((g) => g.title)), families, 'the captions are the registry families, verbatim');

  for (const chip of chips) {
    const row = ACTION_TYPES.find((t) => t.key === chip.key);
    assert.equal(chip.label, row.display_label, `${chip.key} renders its registry display label`);
    assert.ok(chip.href.includes(encodeURIComponent(chip.key)), 'the key travels in the href, a machine surface');
  }
});

test('the rendered browse shows no snake_case in visible text', () => {
  const html = renderToStaticMarkup(React.createElement(VocabularyBrowse, { groups: GROUPS, defaultOpen: true }));
  const hits = [...new Set(visibleText(html).match(RAW_KEY) || [])];
  assert.deepEqual(hits, [], `the vocabulary browse shows raw registry keys: ${hits.join(', ')}`);
  assert.equal((html.match(/data-testid="vocab-type-chip"/g) || []).length, 84, 'all 84 chips render');
});

test('a drafted, uncertified type is shown for what it is rather than hidden', () => {
  const drafts = ACTION_TYPES.filter((t) => !String(t.status || '').startsWith('active'));
  assert.ok(drafts.length, 'the registry does carry drafted types');
  const chips = GROUPS.flatMap((g) => g.chips);
  for (const d of drafts) {
    assert.equal(chips.find((c) => c.key === d.key).draft, true, `${d.key} is marked as a draft`);
  }
  const html = renderToStaticMarkup(React.createElement(VocabularyBrowse, { groups: GROUPS, defaultOpen: true }));
  assert.ok(html.includes('data-draft="true"'), 'drafts are distinguishable in the markup');
  assert.match(visibleText(html), /drafted but not yet certified/, 'and the distinction is explained in a sentence');
});

/* ---------------------------------------------------------------- the IR -- */

test('every type chip compiles to IR the validator accepts', () => {
  for (const t of ACTION_TYPES) {
    const ir = vocab.irForType(t.key);
    assert.ok(ir, `${t.key} produces IR`);
    assert.equal(ir.kind, 'PHRASEBOOK');
    assert.deepEqual(validate(ir).errors, [], `${t.key} IR validates clean`);
    assert.deepEqual(ir.select.union[0].where, [{ field: 'action_type', op: 'eq', value: t.key }]);
  }
});

test('an attribute filter is addressed as attrs.<dimension> — the bare name is not queryable', () => {
  const ir = vocab.irForType('diligence_session_held', {
    dimension: 'session_kind',
    value: 'management_presentation',
  });
  assert.ok(ir, 'the applicable sub-category compiles');
  assert.deepEqual(validate(ir).errors, []);
  assert.deepEqual(ir.select.union[0].where, [
    { field: 'action_type', op: 'eq', value: 'diligence_session_held' },
    { field: 'attrs.session_kind', op: 'eq', value: 'management_presentation' },
  ]);
  // Verified live against the corpus: `{field: 'session_kind'}` returns
  // "field \"session_kind\" is not queryable on source \"actions\"". Nothing in
  // this module may emit a bare dimension name.
  const fields = ir.select.union[0].where.map((w) => w.field);
  for (const f of fields.slice(1)) assert.match(f, /^attrs\./, `${f} carries the attrs prefix`);
});

test('every applicable sub-category of every type compiles to valid IR', () => {
  let checked = 0;
  for (const t of ACTION_TYPES) {
    for (const dim of vocab.subFiltersFor(t.key)) {
      for (const v of dim.values) {
        const ir = vocab.irForType(t.key, { dimension: dim.dimension, value: v.value });
        assert.ok(ir, `${t.key} + ${dim.dimension} compiles`);
        assert.deepEqual(validate(ir).errors, [], `${t.key} + ${dim.dimension} IR validates clean`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 30, `a meaningful number of sub-categories were checked (${checked})`);
});

test('an unknown type, an inapplicable dimension or an out-of-registry value returns null, never a partial IR', () => {
  assert.equal(vocab.irForType('not_a_real_type'), null);
  // `session_kind` applies_to diligence_session_held only.
  assert.equal(vocab.irForType('board_met', { dimension: 'session_kind', value: 'site_visit' }), null);
  assert.equal(vocab.irForType('diligence_session_held', { dimension: 'session_kind', value: 'invented' }), null);
  // A dimension with no applies_to is corpus-wide, not a SUB-category of a type.
  assert.equal(vocab.irForType('approach_made', { dimension: 'channel', value: 'call' }), null);
  assert.equal(vocab.irForType('diligence_session_held', { dimension: 'session_kind', value: null }), null);
});

/* --------------------------------------------------------- sub-categories - */

test('a sub-filter row only offers values whose dimension applies_to that type', () => {
  const scoped = DIMENSIONS.filter((d) => Array.isArray(d.applies_to) && d.applies_to.length && (d.values || []).length);
  assert.ok(scoped.length, 'the registry does scope dimensions to types');

  for (const t of ACTION_TYPES) {
    const offered = vocab.subFiltersFor(t.key);
    const expected = scoped.filter((d) => d.applies_to.includes(t.key) && String(d.status || '').startsWith('active'));
    assert.deepEqual(
      offered.map((d) => d.dimension).sort(),
      expected.map((d) => d.dimension).sort(),
      `${t.key} offers exactly the dimensions the registry scopes to it`
    );
    for (const d of offered) {
      const row = scoped.find((x) => x.dimension === d.dimension);
      assert.deepEqual(
        d.values.map((v) => v.value),
        row.values.map((v) => v.key),
        `${t.key}/${d.dimension} offers exactly the registry's values`
      );
      for (const v of d.values) assert.ok(vocab.isApplicable(t.key, d.dimension, v.value));
    }
  }
});

test('the sub-filter row renders display labels and carries the key only in its hrefs', () => {
  const view = vocab.subFilterView('ioi_submitted', { dimension: 'context', value: 'topping' });
  assert.ok(view, 'IOI submitted has sub-categories');
  const html = renderToStaticMarkup(React.createElement(SubFilterRow, { view }));

  const hits = [...new Set(visibleText(html).match(RAW_KEY) || [])];
  assert.deepEqual(hits, [], `the sub-filter row shows raw keys: ${hits.join(', ')}`);
  assert.match(visibleText(html), /Topping bid \(post-signing\)/, 'the value reads as its display label');
  assert.ok(html.includes('attr=context%3Atopping'), 'the dimension and value travel in the href');
  assert.ok(html.includes('aria-current="true"'), 'the applied value is marked as chosen');
  assert.match(visibleText(html), /Clear this sub-category/, 'and there is a way back out');
});

test('a type with no enumerable sub-category says so rather than reading as having none', () => {
  // Ben named "board met". The only dimension the registry scopes to it,
  // board_impression, is free text — so there is no finite list of chips.
  assert.deepEqual(vocab.subFiltersFor('board_met'), []);
  const view = vocab.subFilterView('board_met');
  assert.ok(view, 'the row still renders, to explain why there are no chips');
  const html = renderToStaticMarkup(React.createElement(SubFilterRow, { view }));
  assert.match(visibleText(html), /free text rather than a fixed list/);
  assert.deepEqual([...new Set(visibleText(html).match(RAW_KEY) || [])], []);

  // A type the registry scopes nothing to renders no row at all.
  assert.equal(vocab.subFilterView('merger_agreement_announced') || null, null);
  assert.equal(renderToStaticMarkup(React.createElement(SubFilterRow, { view: null })), '');
});

test('the attr param parses only a well-formed dimension:value pair', () => {
  assert.deepEqual(vocab.parseAttrParam('session_kind:site_visit'), {
    dimension: 'session_kind',
    value: 'site_visit',
  });
  assert.equal(vocab.parseAttrParam('session_kind'), null);
  assert.equal(vocab.parseAttrParam(':site_visit'), null);
  assert.equal(vocab.parseAttrParam('session_kind:'), null);
  assert.equal(vocab.parseAttrParam(null), null);
});

test('the result heading names the type and its filter in display labels only', () => {
  const plain = vocab.typeHeading('diligence_session_held');
  assert.equal(plain.title, 'Diligence session held');
  assert.equal(plain.reading, null);

  const filtered = vocab.typeHeading('diligence_session_held', {
    dimension: 'session_kind',
    value: 'management_presentation',
  });
  assert.equal(filtered.reading, 'Session: Management presentation');
  assert.doesNotMatch(`${filtered.title} ${filtered.reading}`, RAW_KEY);

  assert.equal(vocab.typeHeading('not_a_real_type'), null);
  // An inapplicable pair never becomes a heading that claims a filter is on.
  assert.equal(vocab.typeHeading('board_met', { dimension: 'session_kind', value: 'site_visit' }).reading, null);
});
