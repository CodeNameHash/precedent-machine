// A typed refusal, said in English.
//
// Ben, 2026-07-26, requirement (f): "typed refusals and suggestions in plain
// language too."
//
// The refusal is not softened — the whole point of a typed index is that it
// says no rather than guessing, and PM's own empty states are complete
// sentences differentiated by cause. What changes is the voice: "reason:
// untyped dimension" becomes a sentence, and the suggested rewrites are shown
// as the questions they actually are rather than as scored concept keys
// ("exclusivity_declined (score 0.71)").

'use strict';

const React = require('react');

function suggestion(s) {
  return React.createElement(
    'a',
    {
      className: 'brf-suggest',
      href: `/storylines?nl=${encodeURIComponent(s.question)}`,
      key: s.question,
      'data-testid': 'suggestion',
      title: s.reading || undefined,
    },
    s.question
  );
}

function Refusal({ failure, question = null }) {
  if (!failure) return null;

  return React.createElement(
    'section',
    { className: 'brf-notice', 'data-testid': 'refusal' },
    React.createElement('p', { className: 'brf-notice-title' }, 'This one can’t be answered from the index'),
    React.createElement(
      'p',
      { className: 'brf-notice-body' },
      `${failure.sentence} The corpus only answers questions it can trace to a recorded, cited entry — so rather than guess at an answer it cannot evidence, it says so.`
    ),

    failure.suggestions && failure.suggestions.length
      ? React.createElement(
          React.Fragment,
          null,
          React.createElement(
            'p',
            { className: 'brf-notice-body', style: { marginTop: 12 } },
            'These are close, and they are answerable:'
          ),
          React.createElement('ul', { className: 'brf-notice-list' }, failure.suggestions.map(suggestion))
        )
      : failure.nearestTypes && failure.nearestTypes.length
        ? React.createElement(
            'p',
            { className: 'brf-notice-body', style: { marginTop: 12 } },
            `The nearest things the corpus does record are ${failure.nearestTypes.slice(0, 4).join(', ').toLowerCase()}.`
          )
        : null,

    failure.textSearchOffered
      ? React.createElement(
          'p',
          { className: 'brf-notice-body', style: { marginTop: 12 } },
          'You can also ',
          React.createElement(
            'a',
            {
              className: 'brf-seetext',
              style: { display: 'inline' },
              href: `/storylines?nl=${encodeURIComponent(question || '')}&force_text_search=1`,
              'data-testid': 'text-search-offer-link',
            },
            'search the filings for those words'
          ),
          ' — that returns passages containing the phrase, not a typed answer, so nothing about the results is guaranteed to be on point.'
        )
      : null
  );
}

module.exports = { Refusal };
