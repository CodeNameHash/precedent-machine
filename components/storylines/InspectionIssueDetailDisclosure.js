'use strict';

const React = require('react');
const InspectionIssueDetail = require('./InspectionIssueDetail');
const { extractionReviewText }
  = require('../../lib/client/ordinary-inspection-issue-client');

function InspectionIssueDetailDisclosure({ candidateId, conceptId, revision, occurrenceId,
  loadDetail, styles = {} }) {
  const [state, setState] = React.useState({ status: 'idle', detail: null });
  if (!revision || typeof loadDetail !== 'function' || revision.candidate_id !== candidateId
    || revision.occurrence_id !== occurrenceId || typeof conceptId !== 'string') {
    throw new Error('INSPECTION_ISSUE_DISCLOSURE_INPUT_INVALID');
  }
  const extraction = { disposition: revision.disposition,
    disposition_reason: revision.disposition_reason ?? null };
  const whatToReview = extractionReviewText(revision.disposition_reason);
  async function open() {
    setState({ status: 'loading', detail: null });
    try {
      const detail = await loadDetail({ candidateId, revisionId: revision.revision_id,
        occurrenceId });
      if (detail.candidate_id !== candidateId || detail.concept_id !== conceptId
        || detail.revision_id !== revision.revision_id || detail.occurrence_id !== occurrenceId
        || JSON.stringify(detail.extraction) !== JSON.stringify(extraction)) throw new Error();
      setState({ status: 'ready', detail });
    } catch { setState({ status: 'error', detail: null }); }
  }
  if (state.status === 'ready') return React.createElement(InspectionIssueDetail, {
    issue: { detail_state: 'available', what_to_review:
      state.detail.source_audit.concept_fit.reason || whatToReview,
    extraction: state.detail.extraction, source_audit: state.detail.source_audit }, styles });
  return React.createElement('section', { 'aria-label': 'Review issue details',
    className: styles.issueDetail },
  React.createElement('h5', null, 'Initial result'), React.createElement('p', null, whatToReview),
  state.status === 'loading'
    ? React.createElement('p', { role: 'status' }, 'Loading the detailed saved source check…')
    : React.createElement(React.Fragment, null,
      state.status === 'error' ? React.createElement('p', { role: 'alert' },
        'The detailed saved source check is unavailable.') : null,
      React.createElement('button', { type: 'button', className: styles.accountTextButton,
        onClick: () => void open() }, state.status === 'error' ? 'Retry source check' : 'Open full saved issue detail')));
}

module.exports = InspectionIssueDetailDisclosure;
module.exports.InspectionIssueDetailDisclosure = InspectionIssueDetailDisclosure;
