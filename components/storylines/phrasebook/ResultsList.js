// WP-V5-018c-front-door/019 — results grouped by phrasing cluster (Part IV:
// "Phrasebook results: quote cards grouped by phrasing cluster").

'use strict';

const React = require('react');
const { PhraseCard } = require('./PhraseCard');
const { groupByCluster } = require('./lib');

function clusterGroup(group, dealLabels, filingLabels) {
  return React.createElement(
    'div',
    { className: 'mtx-phrase-cluster', key: group.clusterId, 'data-testid': 'phrase-cluster' },
    React.createElement('p', { className: 'mtx-phrase-cluster-heading' }, `${group.rows.length} example${group.rows.length === 1 ? '' : 's'}`),
    group.rows.map((row) =>
      React.createElement(PhraseCard, {
        key: row.id,
        row,
        dealLabel: dealLabels ? dealLabels[row.deal_id] : null,
        filingLabel: filingLabels ? filingLabels[row.citation.filing_version_id] : null,
      })
    )
  );
}

function ResultsList({ rows, dealLabels = {}, filingLabels = {} }) {
  if (!rows || !rows.length) return null;
  const clusters = groupByCluster(rows);
  return React.createElement(
    'div',
    { className: 'mtx-phrase-results', 'data-testid': 'phrasebook-results' },
    clusters.map((group) => clusterGroup(group, dealLabels, filingLabels))
  );
}

module.exports = { ResultsList };
