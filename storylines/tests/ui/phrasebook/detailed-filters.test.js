// The "Detailed filters" cascade — Ben, 2026-07-27: "this should be fucking
// simple", and "Why can't I filter by bidder offering best and final or target
// asking for it?"
//
// What this file gates:
//
//   1. COMPLETENESS. Every one of the 84 registry action types appears exactly
//      once across the two type selects. A family the seed adds and
//      FAMILY_SPLIT does not know about must fail here, not silently drop six
//      types off the page.
//   2. NO KEYS IN RENDERED TEXT. The same rule
//      tests/ui/phrasebook/no-raw-keys.test.js enforces for the results,
//      applied to this control: option VALUES carry keys (a machine surface,
//      exactly as an href is), option TEXT never does.
//   3. THE CASCADE ITSELF, as the pure helper rather than as a DOM. Picking a
//      type repopulates the next dropdown with THAT type's sub-categories.
//   4. THE "WHO DOES WHAT" ENTRIES compile to IR the validator accepts and the
//      `?q=` door decodes.
//
// The live half of (4) — that each entry returns at least one passage against
// the real corpus — is not asserted here: this suite runs with no network. It
// was verified against the live ledger during the packet and the counts are in
// the report (17 and 1). What IS asserted here is that the predicates are the
// ones that were verified.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const cascade = require('../../../components/storylines/phrasebook/cascade-catalog');
const { DetailedFilters } = require('../../../components/storylines/phrasebook/DetailedFilters');
const vocab = require('../../../components/storylines/phrasebook/vocabulary-catalog');
const { validate } = require('../../../lib/query-ir/validate');
const { decodeIrFromUrl } = require('../../../lib/storylines/ir-url');
const ACTION_TYPES = require('../../../db/seeds/vocab/action_types.json');

const RAW_KEY = /\b[a-z]+(?:_[a-z]+)+\b/g;

/** Rendered text only: tags and every attribute value stripped with them. */
function visibleText(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/* ------------------------------------------------------------ completeness */

test('the two type selects carry every action type exactly once', () => {
  const selects = cascade.buildTypeSelects();
  const seen = [];
  for (const sel of selects) for (const g of sel.groups) for (const o of g.options) seen.push(o.value);

  const registry = ACTION_TYPES.action_types.map((r) => r.key).sort();
  assert.equal(seen.length, registry.length, 'a type is missing from, or doubled across, the selects');
  assert.deepEqual([...seen].sort(), registry);
  assert.equal(new Set(seen).size, seen.length, 'an action type appears in both selects');
});

test('the split is two selects, both non-trivial, captioned in English', () => {
  const selects = cascade.buildTypeSelects();
  assert.equal(selects.length, 2);
  for (const sel of selects) {
    const n = sel.groups.reduce((a, g) => a + g.options.length, 0);
    assert.ok(n > 10, `select "${sel.title}" holds only ${n} types — the split is not pulling its weight`);
    assert.doesNotMatch(sel.title, RAW_KEY, 'a select caption carries a registry key');
    for (const g of sel.groups) assert.doesNotMatch(g.label, RAW_KEY, 'an optgroup caption carries a registry key');
  }
});

test('every option label is the registry display label, never the key', () => {
  const byKey = new Map(ACTION_TYPES.action_types.map((r) => [r.key, r.display_label]));
  for (const sel of cascade.buildTypeSelects()) {
    for (const g of sel.groups) {
      for (const o of g.options) {
        assert.equal(o.label, byKey.get(o.value), `option "${o.value}" is not labelled from the registry`);
        assert.doesNotMatch(o.label, RAW_KEY, `option label "${o.label}" is a raw key`);
      }
    }
  }
});

/* --------------------------------------------------- the cascade behaviour */

test('the sub-filter dropdown repopulates per type', () => {
  const map = cascade.buildSubFilterMap();

  // The example Ben named in the brief.
  const dims = cascade.subFilterSelectsFor(map, 'diligence_session_held');
  assert.equal(dims.length, 1);
  assert.equal(dims[0].dimension, 'session_kind');
  assert.equal(dims[0].label, 'Session');
  assert.ok(
    dims[0].options.some((o) => o.value === 'session_kind:management_presentation' && o.label === 'Management presentation'),
    'the management-presentation sub-category is missing or unlabelled'
  );

  // A different type gets a DIFFERENT list — the point of a cascade.
  const other = cascade.subFilterSelectsFor(map, 'deadline_imposed');
  assert.notDeepEqual(other, dims);
  assert.ok(other.some((d) => d.dimension === 'deadline_subject'));

  // No type picked, and a type the registry scopes nothing to: [] both times,
  // never null — a caller never branches on shape.
  assert.deepEqual(cascade.subFilterSelectsFor(map, null), []);
  assert.deepEqual(cascade.subFilterSelectsFor(map, ''), []);
  assert.deepEqual(cascade.subFilterSelectsFor(map, 'no_such_type'), []);
});

test('every sub-filter option value is exactly what ?attr= parses', () => {
  const map = cascade.buildSubFilterMap();
  for (const [typeKey, dims] of Object.entries(map)) {
    for (const d of dims) {
      for (const o of d.options) {
        const parsed = vocab.parseAttrParam(o.value);
        assert.ok(parsed, `"${o.value}" does not parse as an attr param`);
        assert.equal(parsed.dimension, d.dimension);
        assert.ok(
          vocab.isApplicable(typeKey, parsed.dimension, parsed.value),
          `${o.value} is offered under ${typeKey} but the registry does not scope it there`
        );
        assert.doesNotMatch(o.label, RAW_KEY, `sub-filter label "${o.label}" is a raw key`);
      }
    }
  }
});

test('the model pre-selects the currently applied type and sub-category', () => {
  const m = cascade.buildCascadeModel({
    typeKey: 'diligence_session_held',
    attr: { dimension: 'session_kind', value: 'management_presentation' },
  });
  assert.equal(m.current.type, 'diligence_session_held');
  assert.equal(m.current.attr, 'session_kind:management_presentation');

  // A hand-edited URL naming a sub-category the registry does not scope to the
  // type pre-selects nothing rather than showing a filter that is not applied.
  const bad = cascade.buildCascadeModel({
    typeKey: 'diligence_session_held',
    attr: { dimension: 'deadline_subject', value: 'final_bids' },
  });
  assert.equal(bad.current.type, 'diligence_session_held');
  assert.equal(bad.current.attr, null);

  const unknown = cascade.buildCascadeModel({ typeKey: 'no_such_type' });
  assert.equal(unknown.current.type, null);
});

/* --------------------------------------------------------- who does what -- */

test('the "who does what" entries compile to IR the validator accepts', () => {
  assert.equal(cascade.WHO_ENTRIES.length, 2);
  for (const entry of cascade.WHO_ENTRIES) {
    const ir = cascade.irForWho(entry.id);
    assert.ok(ir, `${entry.id} did not produce IR`);
    const result = validate(ir);
    assert.deepEqual(result.errors, [], `${entry.id} IR is invalid`);
    assert.ok(result.ok);
    assert.doesNotMatch(entry.label, RAW_KEY, 'a "who does what" label is a raw key');
  }
});

test('the "who does what" predicates are the ones verified against the corpus', () => {
  // Pinned, not paraphrased: if someone edits the predicate, the live counts in
  // the packet report no longer describe what the page runs, and this fails.
  const bidder = cascade.irForWho('bidder_best_and_final');
  assert.equal(bidder.select.union.length, 1);
  assert.equal(bidder.select.union[0].source, 'postures');
  assert.deepEqual(
    bidder.select.union[0].where.map(({ field, op, value }) => ({ field, op, value })),
    [{ field: 'posture_type', op: 'eq', value: 'best_and_final' }]
  );

  const target = cascade.irForWho('target_solicits_final_bids');
  assert.equal(target.select.union.length, 2);
  assert.deepEqual(
    target.select.union.map((s) => [s.source, s.where.map((w) => `${w.field}${w.op === 'eq' ? '=' : ' '}${w.value}`)]),
    [
      ['actions', ['action_type=deadline_imposed', 'attrs.deadline_subject=final_bids']],
      ['actions', ['action_type=bid_solicited']],
    ]
  );
});

test('each "who does what" option value round-trips through the ?q= door', () => {
  const options = cascade.buildWhoSelect();
  assert.equal(options.length, cascade.WHO_ENTRIES.length, 'an entry was dropped — its IR did not validate');
  for (const [i, o] of options.entries()) {
    const decoded = decodeIrFromUrl(o.value);
    assert.ok(decoded.ok, `option "${o.label}" does not decode: ${decoded.reason}`);
    // The page executes exactly the IR the entry declares.
    assert.deepEqual(decoded.ir, cascade.irForWho(cascade.WHO_ENTRIES[i].id));
  }
});

/* ------------------------------------------------------------- the render */

test('the disclosure renders every type, and no raw key reaches visible text', () => {
  const model = cascade.buildCascadeModel({});
  const html = renderToStaticMarkup(React.createElement(DetailedFilters, { model, defaultOpen: true }));
  const text = visibleText(html);

  const hits = [...new Set(text.match(RAW_KEY) || [])];
  assert.deepEqual(hits, [], `the cascade shows raw registry keys in visible text: ${hits.join(', ')}`);

  // Every type is really on the page, by its label.
  for (const row of ACTION_TYPES.action_types) {
    assert.ok(text.includes(row.display_label), `"${row.display_label}" is not rendered`);
  }
  // …and its key is present only as a machine surface.
  assert.ok(html.includes('value="diligence_session_held"'));
});

test('the disclosure is collapsed by default and open when a filter is applied', () => {
  const plain = renderToStaticMarkup(
    React.createElement(DetailedFilters, { model: cascade.buildCascadeModel({}) })
  );
  assert.ok(!/<details[^>]*\sopen/.test(plain), 'the cascade is open on a page with no filter applied');

  const applied = renderToStaticMarkup(
    React.createElement(DetailedFilters, { model: cascade.buildCascadeModel({ typeKey: 'board_met' }) })
  );
  assert.ok(/<details[^>]*\sopen/.test(applied), 'the cascade is closed while showing a filtered view');
});

test('each row is a GET form onto a handler the page already has', () => {
  const model = cascade.buildCascadeModel({});
  const html = renderToStaticMarkup(React.createElement(DetailedFilters, { model, defaultOpen: true }));
  const forms = html.match(/<form[^>]*>/g) || [];
  assert.equal(forms.length, 3, 'expected one form each for type, concept and who');
  for (const f of forms) {
    assert.match(f, /method="get"/);
    assert.match(f, /action="\/storylines"/);
  }
  // The type row submits ONE `type` param (two named selects would give Next an
  // array, which its string guard reads as "no type"), plus `attr`.
  assert.equal((html.match(/name="type"/g) || []).length, 1);
  assert.match(html, /name="concept"/);
  assert.match(html, /name="q"/);
});

test('the concept dropdown carries all 21 seeded patterns, by label', () => {
  const groups = cascade.buildConceptSelect();
  const options = groups.flatMap((g) => g.options);
  assert.equal(options.length, 21);
  for (const o of options) {
    assert.doesNotMatch(o.label, RAW_KEY, `concept label "${o.label}" is a raw key`);
    assert.ok(o.value.length, 'a concept option has no key to submit');
  }
});
