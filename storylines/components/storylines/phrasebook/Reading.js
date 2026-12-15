// "Interpreted as: …" — the compilation disclosure, reduced to one line.
//
// Ben, 2026-07-26, requirement (e): "the compilation disclosure becomes a
// single unobtrusive 'Interpreted as: ...' line in plain language (e.g.
// 'Interpreted as: target declines or counters an exclusivity request' with
// matched-term underlines), expandable for detail — no key dumps, no scores
// unless expanded."
//
// What it replaced, verbatim from the live page:
//     Exclusivity declined (exclusivity_declined) — A party refuses a request…
//     ▸ structured paraphrase (what will be searched)
//     path: lexicon · outcome: concept_hit · confidence: 0.93 · emit: inline
//     concept exclusivity_declined is seeded status "active_amended"; the
//     executor's concept_ref loader admits "active" only …
//     CONCEPTS
//       exclusivity_declined
//     every part of the question was accounted for
//
// None of that is deleted — confidence, the unaccounted fragments and the
// compiled query all still live one disclosure down, because IV.5 rule 3
// requires the compiled query to stay inspectable. It is the FRONT of the page
// that stops being a debug dump.
//
// The typo-correction disclosure ("Showing results for …") stays on the face
// of the page: a silently rewritten question is the one thing a reader must
// never miss.

'use strict';

const React = require('react');

function correctionList(corrections, pick) {
  return corrections.map((c, i) =>
    React.createElement(React.Fragment, { key: `${pick}-${c[pick]}-${i}` }, i ? ', ' : '', `“${c[pick]}”`)
  );
}

function row(term, definition, key) {
  return [React.createElement('dt', { key: `${key}-t` }, term), React.createElement('dd', { key: `${key}-d` }, definition)];
}

function Reading({ reading, compiledQuery = null }) {
  if (!reading || !reading.sentence) return null;
  const terms = (reading.matchedTerms || []).slice(0, 8);
  const corrections = reading.corrections || [];

  return React.createElement(
    'section',
    { className: 'brf-reading', 'data-testid': 'reading' },

    corrections.length
      ? React.createElement(
          'p',
          {
            className: 'brf-reading-line',
            style: { color: 'var(--brf-ink-light)', marginBottom: 4 },
            'data-testid': 'typo-correction',
          },
          'Showing results for ',
          React.createElement('strong', { style: { color: 'var(--brf-ink)' } }, correctionList(corrections, 'to')),
          ' — searched instead of ',
          correctionList(corrections, 'from'),
          '.'
        )
      : null,

    React.createElement(
      'p',
      { className: 'brf-reading-line' },
      React.createElement('span', { className: 'brf-label brf-label-9', style: { marginRight: 6 } }, 'Interpreted as'),
      `${reading.sentence}.`
    ),

    React.createElement(
      'details',
      { className: 'brf-reading-more' },
      React.createElement('summary', null, 'How this was matched'),
      React.createElement(
        'div',
        { className: 'brf-reading-detail' },
        React.createElement(
          'dl',
          null,
          reading.title ? row('Pattern', reading.title, 'pattern') : null,
          reading.definition ? row('What it covers', reading.definition, 'covers') : null,
          terms.length
            ? row(
                'Phrasings looked for',
                terms.map((t, i) =>
                  React.createElement(
                    React.Fragment,
                    { key: t },
                    i ? ', ' : '',
                    React.createElement('span', { className: 'brf-reading-term' }, t)
                  )
                ),
                'terms'
              )
            : null,
          reading.alsoLookedFor && reading.alsoLookedFor.length
            ? row('Also filtered on', reading.alsoLookedFor.join('; '), 'filters')
            : null,
          row(
            'Confidence in the reading',
            `${typeof reading.confidence === 'number' ? `${Math.round(reading.confidence * 100)}%` : 'not recorded'}${
              reading.matchedAKnownPattern
                ? ' — matched a known pattern'
                : ' — no known pattern matched, so the search fell back to recorded action types'
            }`,
            'confidence'
          ),
          row(
            'Parts of the question not used',
            reading.unaccounted && reading.unaccounted.length
              ? reading.unaccounted.map((u) => `“${u.fragment}” (${u.reason})`).join('; ')
              : 'None — every part of the question was accounted for.',
            'unaccounted'
          )
        ),
        compiledQuery
          ? React.createElement(
              'details',
              { style: { marginTop: 10 }, 'data-testid': 'compiled-query-inspector' },
              React.createElement('summary', { className: 'brf-label brf-label-8', style: { cursor: 'pointer' } }, 'The query that ran'),
              React.createElement(
                'pre',
                {
                  style: {
                    margin: '8px 0 0',
                    fontFamily: 'var(--brf-mono)',
                    fontSize: 10,
                    lineHeight: 1.5,
                    color: 'var(--brf-ink-light)',
                    whiteSpace: 'pre-wrap',
                    overflowX: 'auto',
                  },
                },
                JSON.stringify(compiledQuery, null, 2)
              )
            )
          : null
      )
    )
  );
}

module.exports = { Reading };
