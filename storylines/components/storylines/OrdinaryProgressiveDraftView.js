const React = require('react');
const { OrdinaryDraftView } = require('./OrdinaryDraftView.js');

function OrdinaryProgressiveDraftView({ assembly, jobId, busy, error, title, evidenceLoader,
  linkedProposalsLoader, onLoadMore, onLoadAll, reviewScopeExtensionRef, styles = {} }) {
  return React.createElement(React.Fragment, null,
    React.createElement('p', { role: 'status' }, `Loaded ${assembly.loaded} of ${assembly.total} proposals.`),
    !assembly.complete && React.createElement('div', { className: styles.actions },
      React.createElement('button', { type: 'button', disabled: busy, onClick: onLoadMore }, 'Load more'),
      React.createElement('button', { className: styles.secondary, type: 'button', disabled: busy,
        onClick: onLoadAll }, 'Load all remaining rows')),
    assembly.result.reference_followup && React.createElement('p', null,
      `Saved analysis correction check: ${assembly.result.reference_followup.status}. Showing ${
        assembly.loaded} of ${assembly.total} proposals.`),
    error && React.createElement('p', { role: 'alert' }, error),
    React.createElement(OrdinaryDraftView, { jobId, scopeView: assembly.result, navigation: null,
      displayTitle: title, evidenceLoader, linkedProposalsLoader, reviewScopeExtensionRef }));
}

module.exports = { OrdinaryProgressiveDraftView };
