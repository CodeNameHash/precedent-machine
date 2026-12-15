// "Browse by pattern" — the human-text filters.
//
// Ben, 2026-07-27: "on the phrasebook I'd have a way to also search by filters
// - all looking human text like not machine code."
//
// What this pins:
//   (a) every chip on the page comes from db/seeds/vocab/concepts.json and only
//       from there (Principle 7 — no invented vocabulary), and every seeded
//       concept gets a chip
//   (b) the chip TEXT is the registry's own English label; not one snake_case
//       key reaches rendered text, only hrefs (a machine surface)
//   (c) ?concept=<key> resolves to that concept's SEEDED compiled_predicate,
//       byte-identical, and that predicate is valid Query IR — which is what
//       makes a chip's query executable through loadPhrasebookResult({ir})
//       rather than a bet on the label re-compiling

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const catalog = require('../../../components/storylines/phrasebook/concept-catalog');
const { ConceptChips } = require('../../../components/storylines/phrasebook/ConceptChips');
const { validate } = require('../../../lib/query-ir/validate');
const SEED = require('../../../db/seeds/vocab/concepts.json');

const RAW_KEY = /\b[a-z]+(?:_[a-z]+)+\b/g;

function visibleText(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

const GROUPS = catalog.buildConceptGroups();
const CHIPS = GROUPS.flatMap((g) => g.chips);

test('every seeded concept gets exactly one chip, and nothing else does', () => {
  const seededKeys = SEED.concepts.map((c) => c.key).sort();
  const chipKeys = CHIPS.map((c) => c.key).sort();
  assert.deepEqual(chipKeys, seededKeys, 'the chip set IS the seeded concept set — nothing invented, nothing dropped');
  assert.equal(new Set(chipKeys).size, chipKeys.length, 'no concept appears twice');
});

test('a chip is labelled in the registry’s own English, and carries its key only in the href', () => {
  const html = renderToStaticMarkup(React.createElement(ConceptChips, { groups: GROUPS, defaultOpen: true }));
  const text = visibleText(html);

  for (const chip of CHIPS) {
    const seeded = SEED.concepts.find((c) => c.key === chip.key);
    assert.equal(chip.label, seeded.label, `${chip.key} shows its seeded label`);
    assert.doesNotMatch(chip.label, RAW_KEY, `${chip.key} label "${chip.label}" still reads as a key`);
    assert.ok(text.includes(chip.label), `"${chip.label}" is rendered`);
    assert.ok(html.includes(`href="/storylines?concept=${chip.key}"`), `${chip.key} runs its query from the href`);
  }

  const hits = [...new Set(text.match(RAW_KEY) || [])];
  assert.deepEqual(hits, [], `the pattern chips show raw registry keys: ${hits.join(', ')}`);
});

test('group captions are human, and no caption is rendered with nothing under it', () => {
  for (const group of GROUPS) {
    assert.ok(group.chips.length, `"${group.title}" has chips`);
    assert.doesNotMatch(group.title, RAW_KEY, `group caption "${group.title}" reads as a key`);
  }
  // A drafted concept is shown for what it is rather than hidden or dressed up.
  const drafted = SEED.concepts.filter((c) => !String(c.status || '').startsWith('active'));
  if (drafted.length) {
    const group = GROUPS.find((g) => g.title === catalog.DRAFT_GROUP_TITLE);
    assert.ok(group, 'proposed concepts get their own honest caption');
    assert.deepEqual(group.chips.map((c) => c.key).sort(), drafted.map((c) => c.key).sort());
  }
});

test('?concept=<key> resolves to the concept’s seeded compiled predicate, as valid IR', () => {
  for (const seeded of SEED.concepts) {
    const ir = catalog.irForConcept(seeded.key);
    assert.ok(ir, `${seeded.key} resolves to an IR`);
    assert.deepEqual(ir, seeded.compiled_predicate, `${seeded.key} runs its SEEDED predicate, unmodified`);
    assert.equal(validate(ir).ok, true, `${seeded.key}'s predicate is valid Query IR`);
    // The page hands this straight to the executor: it must not be the frozen
    // seed object itself.
    assert.notEqual(ir, seeded.compiled_predicate, 'the IR is a clone, not the seed row');
  }
});

test('an unknown pattern key resolves to nothing rather than to a guess', () => {
  assert.equal(catalog.irForConcept('not_a_seeded_concept'), null);
  assert.equal(catalog.irForConcept(''), null);
  assert.equal(catalog.conceptHeading('not_a_seeded_concept'), null);
});

test('a chip’s heading reads as English, both title and reading', () => {
  for (const chip of CHIPS) {
    const heading = catalog.conceptHeading(chip.key);
    assert.ok(heading.title, `${chip.key} has a heading title`);
    assert.doesNotMatch(heading.title, RAW_KEY, `${chip.key} heading title reads as a key`);
    if (heading.reading) assert.doesNotMatch(heading.reading, RAW_KEY, `${chip.key} heading reading reads as a key`);
  }
});

test('the phrasebook page wires the chips to the seeded predicate, not to a re-compiled label', () => {
  // Cheap structural guard: the affordance is only honest if the page actually
  // takes the ?concept= route documented in concept-catalog.js.
  const fs = require('node:fs');
  const path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'pages', 'storylines', 'index.js'), 'utf8');
  assert.match(src, /query\.concept/, 'the page reads ?concept=');
  assert.match(src, /irForConcept/, 'the page resolves it through the seeded predicate');
  assert.doesNotMatch(src, /<BriefBanner/, 'the banner strip is gone (Ben, 2026-07-27)');
  assert.doesNotMatch(src, /href="\/storylines\/deals"/, 'the masthead no longer sends the reader off-page for the index');
});
