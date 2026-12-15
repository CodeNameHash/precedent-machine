// Results, grouped by phrasing cluster — quietly.
//
// Ben, 2026-07-26, requirement (d): "cluster grouping quiet". The old version
// printed a boxed "1 EXAMPLE" heading above every single card, which on the
// flagship query produced five identical headings above five cards and read as
// five separate sections. A cluster now announces itself only when it actually
// groups something (2+ passages with the same phrasing); a cluster of one is
// just a card.

'use strict';

const React = require('react');
const { ResultCard } = require('./ResultCard');

/** Group already-ordered cards by their cluster id, preserving order. */
function groupCards(cards) {
  const order = [];
  const byCluster = new Map();
  for (const card of cards || []) {
    const key = card.clusterId || `single:${card.id}`;
    if (!byCluster.has(key)) {
      byCluster.set(key, []);
      order.push(key);
    }
    byCluster.get(key).push(card);
  }
  return order.map((key) => ({ clusterId: key, cards: byCluster.get(key) }));
}

function ResultsList({ cards }) {
  if (!cards || !cards.length) return null;
  const groups = groupCards(cards);

  return React.createElement(
    'div',
    { className: 'brf-results', 'data-testid': 'phrasebook-results' },
    React.createElement(
      'div',
      { className: 'brf-cluster-head' },
      React.createElement('p', { className: 'brf-label brf-label-9' }, `${cards.length} ${cards.length === 1 ? 'passage' : 'passages'}`),
      React.createElement(
        'p',
        {
          className: 'brf-label brf-label-9',
          style: { fontWeight: 400, letterSpacing: 0, textTransform: 'none', fontSize: 11 },
        },
        'each quoted verbatim from the filing it was found in'
      )
    ),
    groups.map((group) =>
      React.createElement(
        'div',
        { className: 'brf-cluster', key: group.clusterId, 'data-testid': 'phrase-cluster' },
        group.cards.length > 1
          ? React.createElement(
              'p',
              { className: 'brf-label brf-label-8', style: { margin: '14px 0 6px' } },
              `${group.cards.length} deals phrase this the same way`
            )
          : null,
        group.cards.map((card) => React.createElement(ResultCard, { card, key: card.id }))
      )
    )
  );
}

module.exports = { ResultsList, groupCards };
