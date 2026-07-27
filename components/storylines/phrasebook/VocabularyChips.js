// "The full vocabulary" — the browse disclosure and the sub-filter row.
//
// RETIRED, 2026-07-27. Ben, verbatim, on the affordance below: "this should be
// fucking simple" — a wall of 84 chips plus a sub-category row is not. Neither
// component is rendered by any page any more: ./DetailedFilters.js carries all
// of it as a cascade of dropdowns, and ./cascade-catalog.js is the model.
// The file is kept ONLY because tests/ui/phrasebook/vocabulary-browse.test.js
// exercises vocabulary-catalog.buildVocabularyGroups()/subFilterView() through
// it and that coverage is still worth having. Do not put it back on a page.
//
// Ben, 2026-07-27, verbatim: "why do few options - why can't we show the full
// suite of options - like board met - offer received with all of the sub
// categories?"
//
// Two components, both fed finished strings by ./vocabulary-catalog.js — there
// is nothing here that could print a registry key even by accident (a key
// travels in the href, which is a machine surface):
//
//   VocabularyBrowse  the collapsed-by-default disclosure, one caption per
//                     registry family, one chip per action type. It sits BELOW
//                     the concepts group, which is unchanged: the concepts are
//                     the compiled patterns and are still the better first
//                     move; this is the whole vocabulary underneath them.
//   SubFilterRow      shown next to a type's results when the registry scopes
//                     attribute dimensions to that type — the sub-categories,
//                     as value chips that narrow the same query.
//
// Plain React.createElement, no JSX, so tests/ui/*.test.js can require() and
// render it directly under `node --test`.

'use strict';

const React = require('react');

function TypeChip({ chip }) {
  return React.createElement(
    'a',
    {
      className: chip.draft ? 'brf-suggest brf-suggest-draft' : 'brf-suggest',
      href: chip.href,
      // The type's own definition, first sentence, already humanised — a
      // tooltip rather than body text, because 84 definitions between the ask
      // box and the answer is the wall of prose the concept chips already avoid.
      title: chip.draft ? `${chip.reading || chip.label} — drafted, not yet certified` : chip.reading || undefined,
      'data-testid': 'vocab-type-chip',
      'data-draft': chip.draft ? 'true' : undefined,
    },
    chip.label
  );
}

/**
 * @param {{groups: {familyId: string, title: string, chips: object[]}[], defaultOpen?: boolean}}
 *   props `groups` as built by vocabulary-catalog.buildVocabularyGroups().
 *   Collapsed by default everywhere: 84 chips open on arrival would bury the
 *   ask box, and the concepts above it are the shorter road to an answer.
 */
function VocabularyBrowse({ groups, defaultOpen = false }) {
  if (!groups || !groups.length) return null;
  const total = groups.reduce((n, g) => n + g.chips.length, 0);
  return React.createElement(
    'details',
    { className: 'brf-patterns brf-vocab', 'data-testid': 'vocabulary-browse', open: defaultOpen || undefined },
    React.createElement(
      'summary',
      null,
      React.createElement('span', { className: 'brf-label brf-label-9' }, 'The full vocabulary'),
      React.createElement(
        'span',
        { className: 'brf-patterns-hint' },
        `every one of the ${total} things the ledger can record, by family — pick one to see how it is worded`
      )
    ),
    React.createElement(
      'div',
      { className: 'brf-patterns-body' },
      groups.map((group) =>
        React.createElement(
          'div',
          { className: 'brf-pattern-group', key: group.familyId },
          React.createElement('p', { className: 'brf-label brf-label-8' }, group.title),
          React.createElement(
            'div',
            { className: 'brf-notice-list' },
            group.chips.map((chip) => React.createElement(TypeChip, { chip, key: chip.key }))
          )
        )
      ),
      React.createElement(
        'p',
        { className: 'brf-vocab-note' },
        'A dotted outline marks a pattern the vocabulary has drafted but not yet certified. Picking any of these runs it as a typed query over the corpus — an empty result is a statement about the deals indexed so far, not about the market.'
      )
    )
  );
}

/**
 * The sub-categories of the type currently showing. Rendered under the result
 * heading rather than inside the browse disclosure: a reader narrows AFTER they
 * have seen what the type returns, and the row would otherwise have to be
 * repeated 84 times in a collapsed list.
 *
 * @param {{view: object|null}} props `view` as built by
 *   vocabulary-catalog.subFilterView(): `{groups, freeText, allHref, anyActive}`.
 */
function SubFilterRow({ view }) {
  if (!view) return null;
  return React.createElement(
    'div',
    { className: 'brf-subfilters', 'data-testid': 'vocab-subfilters' },
    view.groups.map((group) =>
      React.createElement(
        'div',
        { className: 'brf-subfilter-group', key: group.dimension },
        React.createElement('span', { className: 'brf-label brf-label-8' }, group.label),
        React.createElement(
          'span',
          { className: 'brf-subfilter-values' },
          group.values.map((v) =>
            React.createElement(
              'a',
              {
                className: v.active ? 'brf-suggest brf-suggest-on' : 'brf-suggest',
                href: v.href,
                key: v.value,
                'data-testid': 'vocab-subfilter-chip',
                'aria-current': v.active ? 'true' : undefined,
              },
              v.label
            )
          )
        )
      )
    ),
    view.anyActive
      ? React.createElement(
          'a',
          { className: 'brf-subfilter-clear', href: view.allHref },
          'Clear this sub-category'
        )
      : null,
    // Ben named "board met" as an example. The only sub-category the registry
    // scopes to it is free text, so there is no finite list of chips to offer —
    // said plainly rather than left to read as "this type has none".
    view.freeText && view.freeText.length
      ? React.createElement(
          'p',
          { className: 'brf-vocab-note' },
          `Also recorded against this pattern, but as free text rather than a fixed list of options: ${view.freeText.join(', ').toLowerCase()}.`
        )
      : null
  );
}

module.exports = { VocabularyBrowse, SubFilterRow };
