// "Browse by pattern" — the chips themselves.
//
// Ben, 2026-07-27: the filters must be "all looking human text like not machine
// code". This component receives finished strings only: every label and reading
// was resolved server-side from the seeded concept registry by
// ./concept-catalog.js, so there is nothing here that could print a key even by
// accident (the key travels in the href, a machine surface).
//
// Plain React.createElement, no JSX, so tests/ui/*.test.js can require() and
// render it directly under `node --test`.

// RETIRED, 2026-07-27. The 21 concept chips are now the "Curated patterns"
// dropdown inside ./DetailedFilters.js (model: ./cascade-catalog.js). No page
// renders this component; it is kept only for the coverage
// tests/ui/phrasebook/concept-chips.test.js gets over concept-catalog.js
// through it. Do not put it back on a page.

'use strict';

const React = require('react');

function Chip({ chip }) {
  return React.createElement(
    'a',
    {
      className: 'brf-suggest',
      href: chip.href,
      // The reading is the concept's own definition, already humanised; it is a
      // tooltip rather than body text so a wall of 21 definitions does not sit
      // between the ask box and the answer.
      title: chip.reading || undefined,
      'data-testid': 'concept-chip',
    },
    chip.label
  );
}

/**
 * @param {{groups: {title: string, chips: object[]}[], defaultOpen?: boolean}}
 *   props `groups` as built by concept-catalog.buildConceptGroups().
 *   `defaultOpen` is true on the empty state — with nothing else on the page,
 *   the patterns ARE the page — and false once results are showing, where a
 *   21-chip block would sit between the reader and the answer they asked for.
 */
function ConceptChips({ groups, defaultOpen = false }) {
  if (!groups || !groups.length) return null;
  return React.createElement(
    'details',
    { className: 'brf-patterns', 'data-testid': 'concept-chips', open: defaultOpen || undefined },
    React.createElement(
      'summary',
      null,
      React.createElement('span', { className: 'brf-label brf-label-9' }, 'Browse by pattern'),
      React.createElement(
        'span',
        { className: 'brf-patterns-hint' },
        'the patterns the vocabulary already records — pick one to run it'
      )
    ),
    React.createElement(
      'div',
      { className: 'brf-patterns-body' },
      groups.map((group) =>
        React.createElement(
          'div',
          { className: 'brf-pattern-group', key: group.title },
          React.createElement('p', { className: 'brf-label brf-label-8' }, group.title),
          React.createElement(
            'div',
            { className: 'brf-notice-list' },
            group.chips.map((chip) => React.createElement(Chip, { chip, key: chip.key }))
          )
        )
      )
    )
  );
}

module.exports = { ConceptChips };
