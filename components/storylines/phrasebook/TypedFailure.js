// WP-V5-018c-front-door/019 — typed-failure rendering (compile outcome (c)):
// nearest_concepts as suggested rewrites (each a real, clickable question),
// plus the TEXT_SEARCH offer named honestly as "text search, not a typed
// answer" (III.0).

'use strict';

const React = require('react');

function nearestConceptLink(c, idx) {
  return React.createElement(
    'li',
    { className: 'mtx-typed-failure-suggestion', key: `nc-${idx}` },
    React.createElement(
      'a',
      { href: `/storylines?nl=${encodeURIComponent(c.suggested_question || c.label || c.key)}`, 'data-testid': 'nearest-concept-link' },
      c.suggested_question || c.label || c.key
    ),
    typeof c.score === 'number' ? React.createElement('span', { className: 'mtx-typed-failure-score' }, ` (score ${c.score.toFixed(2)})`) : null
  );
}

function nearestActionTypeItem(t, idx) {
  return React.createElement('li', { key: `at-${idx}` }, t.key || t);
}

function TypedFailure({ failure, question = null }) {
  if (!failure) return null;
  const concepts = failure.nearest_concepts || [];
  const actionTypes = failure.nearest_action_types || [];
  return React.createElement(
    'section',
    { className: 'mtx-typed-failure', 'data-testid': 'typed-failure' },
    React.createElement('p', { className: 'mtx-typed-failure-title' }, 'not answerable from the typed index'),
    React.createElement('p', { className: 'mtx-typed-failure-message' }, failure.message),
    React.createElement('p', { className: 'mtx-typed-failure-reason' }, `reason: ${failure.reason.replace(/_/g, ' ')}`),
    concepts.length
      ? React.createElement(
          'div',
          { className: 'mtx-typed-failure-nearest' },
          React.createElement('p', null, 'did you mean:'),
          React.createElement('ul', null, concepts.map(nearestConceptLink))
        )
      : null,
    !concepts.length && actionTypes.length
      ? React.createElement(
          'div',
          { className: 'mtx-typed-failure-nearest' },
          React.createElement('p', null, 'nearest action types:'),
          React.createElement('ul', null, actionTypes.map(nearestActionTypeItem))
        )
      : null,
    failure.text_search_offer
      ? React.createElement(
          'p',
          { className: 'mtx-typed-failure-text-search' },
          failure.text_search_note,
          ' — ',
          React.createElement(
            'a',
            { href: `/storylines?nl=${encodeURIComponent(question || '')}&force_text_search=1`, 'data-testid': 'text-search-offer-link' },
            'run as text search'
          )
        )
      : null
  );
}

module.exports = { TypedFailure };
