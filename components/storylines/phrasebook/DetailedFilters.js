// "Detailed filters" — one collapsed disclosure, a cascade of dropdowns.
//
// Ben, 2026-07-27, verbatim: "this should be fucking simple". It replaces the
// two chip walls this page used to carry ("Browse by pattern", 21 chips, and
// "The full vocabulary", 84 chips plus a sub-category row): everything they
// offered is now an ordinary <select>, and nothing is offered twice.
//
// The model is ./cascade-catalog.js — this file is only the rendering, so the
// cascade's actual behaviour (which type sits in which select, what the second
// dropdown fills with) is tested against the pure helper rather than a DOM.
//
// THREE ROWS, THREE FORMS. Each row is its own <form method="get"
// action="/storylines">, so "Go" submits to a handler that already exists and
// no JavaScript is required to READ the page:
//
//   Event type       -> ?type= (+ &attr=)   handled by vocabulary-catalog
//   Curated patterns -> ?concept=           handled by concept-catalog
//   Who does what    -> ?q=                 the IR-in-URL door, unchanged
//
// WHY THE TYPE ROW USES A HIDDEN INPUT. Two selects both named `type` would
// submit `type=&type=` and Next would hand getServerSideProps an array, which
// its `typeof query.type === 'string'` guard silently reads as "no type". So
// the two selects carry no name at all; they drive React state, and ONE hidden
// input named `type` carries whichever was picked. The `attr` select is named
// directly because there is only ever one of it, and its option values are
// already `<dimension>:<value>` — exactly what parseAttrParam() expects, so
// nothing is assembled on the way out.
//
// UI COPY RULE (CLAUDE.md, binding): every control here is a labelled dropdown
// with a Go button. That is self-evident, so it gets no explainer sentence.
// The only prose in the file is the one line about drafted vocabulary, which
// is a statement about the DATA, not about the control.
//
// Plain React.createElement, no JSX, so tests/ui/**.test.js can require() and
// render it under `node --test` with no build step.

'use strict';

const React = require('react');
const { useState } = React;
const { subFilterSelectsFor } = require('./cascade-catalog');

const h = React.createElement;

/** The one option every select opens on — never a silently pre-picked filter. */
function blank(label) {
  return h('option', { value: '' }, label);
}

function optionsOf(options) {
  return options.map((o) =>
    h('option', { key: o.value, value: o.value }, o.draft ? `${o.label} (drafted)` : o.label)
  );
}

function groupedOptions(groups) {
  return groups.map((g) => h('optgroup', { key: g.label, label: g.label }, optionsOf(g.options)));
}

/** A labelled row: caption, controls, Go. */
function Row({ id, title, children, testId }) {
  return h(
    'div',
    { className: 'brf-cascade-row', 'data-testid': testId },
    h('span', { className: 'brf-label brf-label-8', id: `${id}-caption` }, title),
    h('div', { className: 'brf-cascade-controls' }, children),
    h('button', { type: 'submit', className: 'brf-btn brf-btn-quiet brf-cascade-go' }, 'Go')
  );
}

/* ------------------------------------------------------- the type cascade - */

function TypeCascade({ typeSelects, subFilterMap, current }) {
  const [typeKey, setTypeKey] = useState(current.type || '');
  const [attrValue, setAttrValue] = useState(current.attr || '');

  // Picking a type in EITHER select clears the other and resets the
  // sub-category, because the sub-categories belong to the type.
  const pick = (value) => {
    setTypeKey(value);
    setAttrValue('');
  };

  const subSelects = subFilterSelectsFor(subFilterMap, typeKey || null);

  return h(
    'form',
    { method: 'get', action: '/storylines', className: 'brf-cascade-form' },
    h('input', { type: 'hidden', name: 'type', value: typeKey }),
    h(
      Row,
      { id: 'cascade-type', title: 'Event type', testId: 'cascade-type-row' },
      typeSelects.map((sel) =>
        h(
          'select',
          {
            key: sel.id,
            className: 'brf-cascade-select',
            'aria-label': sel.title,
            'data-testid': `cascade-type-select-${sel.id}`,
            // Only the select the current type lives in shows it selected; the
            // other sits blank, which is what "one type at a time" looks like.
            value: sel.groups.some((g) => g.options.some((o) => o.value === typeKey)) ? typeKey : '',
            onChange: (e) => pick(e.target.value),
          },
          blank(sel.title),
          groupedOptions(sel.groups)
        )
      ),
      // The second dropdown, filled from the first. Rendered only when the
      // picked type actually has enumerated sub-categories — 63 of the 84 do
      // not, and an empty control is worse than no control.
      subSelects.map((dim) =>
        h(
          'select',
          {
            key: dim.dimension,
            className: 'brf-cascade-select',
            name: 'attr',
            'aria-label': dim.label,
            'data-testid': 'cascade-attr-select',
            value: dim.options.some((o) => o.value === attrValue) ? attrValue : '',
            onChange: (e) => setAttrValue(e.target.value),
          },
          blank(`${dim.label}: any`),
          optionsOf(dim.options)
        )
      )
    )
  );
}

/* ------------------------------------------------------------- the whole --- */

/**
 * @param {{model: object, defaultOpen?: boolean}} props `model` as built by
 *   cascade-catalog.buildCascadeModel(). Collapsed by default; opened when the
 *   page is already showing a filtered view, so a reader sees the controls that
 *   produced it instead of an empty form.
 */
function DetailedFilters({ model, defaultOpen = false }) {
  if (!model) return null;
  const { typeSelects, subFilterMap, conceptGroups, whoOptions, current } = model;
  const open = defaultOpen || Boolean(current.type || current.concept);

  return h(
    'details',
    { className: 'brf-cascade', 'data-testid': 'detailed-filters', open: open || undefined },
    h('summary', null, h('span', { className: 'brf-label brf-label-9' }, 'Detailed filters')),
    h(
      'div',
      { className: 'brf-cascade-body' },
      h(TypeCascade, { typeSelects, subFilterMap, current }),

      h(
        'form',
        { method: 'get', action: '/storylines', className: 'brf-cascade-form' },
        h(
          Row,
          { id: 'cascade-concept', title: 'Curated patterns', testId: 'cascade-concept-row' },
          h(
            'select',
            {
              className: 'brf-cascade-select',
              name: 'concept',
              'aria-label': 'Curated patterns',
              'data-testid': 'cascade-concept-select',
              defaultValue: current.concept || '',
            },
            blank('Any pattern'),
            groupedOptions(conceptGroups)
          )
        )
      ),

      whoOptions && whoOptions.length
        ? h(
            'form',
            { method: 'get', action: '/storylines', className: 'brf-cascade-form' },
            h(
              Row,
              { id: 'cascade-who', title: 'Who does what', testId: 'cascade-who-row' },
              h(
                'select',
                {
                  className: 'brf-cascade-select',
                  name: 'q',
                  'aria-label': 'Who does what',
                  'data-testid': 'cascade-who-select',
                  defaultValue: '',
                },
                blank('Any party'),
                optionsOf(whoOptions)
              )
            )
          )
        : null,

      // About the DATA, not about the control — a reader picking a "(drafted)"
      // entry is entitled to know the vocabulary has not certified it.
      h(
        'p',
        { className: 'brf-cascade-note' },
        'Entries marked (drafted) are recorded in the vocabulary but not yet certified for recall.'
      )
    )
  );
}

module.exports = { DetailedFilters };
