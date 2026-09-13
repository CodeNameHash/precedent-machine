'use strict';

const React = require('react');
const { EXTRACTION_REASON_TEXT, NO_FINER_DETAIL }
  = require('../../lib/client/ordinary-inspection-issue-client');

function label(value) {
  if (typeof value !== 'string' || !value) return 'Not recorded';
  return value.toLowerCase().split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
function fieldLabel(pointer) {
  if (typeof pointer !== 'string' || !pointer) return 'Field';
  return pointer.split('/').filter(Boolean).map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'))
    .map(part => /^\d+$/.test(part) ? `item ${Number(part) + 1}` : part.replaceAll('_', ' ')).join(' › ');
}
const CHECK_TEXT = Object.freeze({
  PRIMARY_EVIDENCE_NOT_UNIQUE: 'The cited text matched more than one source passage.',
  PRIMARY_EVIDENCE_NOT_FOUND: 'The cited text was not found in the saved source.',
  PRIMARY_EVIDENCE_NOT_PROVIDED: 'The record has no primary source quotation.',
  FIELD_SUPPORT_INCOMPLETE: 'One or more displayed fields lack complete source support.',
  PROPOSAL_BASIS_NOT_ESTABLISHED: 'The source does not establish that the bidder made this bid.',
  NEGOTIATING_POSITION_NOT_PROPOSAL: 'The source describes a negotiating position, rather than a bid.',
  TARGET_ORIGINATED_TERM_SHEET: 'The source describes a term sheet from the target.',
  ATTRIBUTED_LATER_NEGATIVE: 'Later attributed text raises a question about this event.',
  PROPOSAL_COMPOSITION_INCOMPLETE: 'The saved bid does not include all disclosed components.',
  PROPOSAL_SOURCE_AUDIT_INCOMPLETE: 'The saved source checks for this bid are incomplete.',
  SOURCE_AUDIT_FINDING_INVALID: 'A saved source finding failed validation.',
  CONCEPT_FIT_INVALID: 'The event-type check failed validation.',
  CONCEPT_FIT_UNSUPPORTED: 'The saved source check did not accept this event category.',
  CONCEPT_FIT_UNCERTAIN: 'The saved source check was uncertain whether the passage fits this event category.',
  SOURCE_AUDIT_PROPOSAL_INVALID: 'A proposed correction from the source check failed validation.',
  DEPENDENCY_SOURCE_AUDIT_ISSUE: 'A referenced event has a saved source issue.'
});
const ORIGIN_TEXT = Object.freeze({ CANDIDATE_QUOTATION: 'The event quotation supports this field',
  SAME_UNIT_CONTEXT: 'Other text in the same source passage supports this field',
  OTHER_UNIT_CONTEXT: 'A different source passage supports this field',
  MULTI_UNIT_COMPOSITION: 'Several source passages together support this field',
  UNSUPPORTED: 'No source support was saved for this field' });
const FINDING_TEXT = Object.freeze({ PROPOSAL_BASIS: 'Basis of the bid',
  DOCUMENT_ORIGIN: 'Whose account the document gives',
  COMMUNICATION_FORM: 'Form of communication', COMPOSITION: 'How the bid terms are assembled',
  ATTRIBUTED_LATER_NEGATIVE: 'Later attributed context' });
function checkText(code) {
  return CHECK_TEXT[code] || `The saved check recorded ${label(code).toLowerCase()}.`;
}
function quotes(items) {
  return items.map(row => React.createElement('blockquote',
    { key: row.evidence_span_id }, row.quotation));
}
function explanation(extraction) {
  const reason = extraction?.disposition_reason;
  if (reason === null) return 'No specific extraction reason was saved.';
  return EXTRACTION_REASON_TEXT[reason] || `The saved extraction recorded ${label(reason).toLowerCase()}.`;
}
function sourceCheckSeparation(audit) {
  if (audit.selected_value_scope !== 'ORIGINAL_AUDITED'
    || !['UNSUPPORTED', 'UNCERTAIN'].includes(audit.concept_fit.state)) return null;
  const fields = audit.field_support_state === 'SUPPORTED'
    ? 'The saved source check supports the original saved fields'
    : 'The saved source check did not confirm support for every original saved field';
  const category = audit.concept_fit.state === 'UNSUPPORTED'
    ? 'it did not accept this event category.'
    : 'it was uncertain whether the passage fits this event category.';
  return `${fields}, ${audit.field_support_state === 'SUPPORTED' ? 'but' : 'and'} ${category}`;
}
function FindingList({ title, values, styles }) {
  if (!values?.length) return null;
  return React.createElement('section', { className: styles?.issueDetailSection },
    React.createElement('h5', null, title),
    React.createElement('ul', null, values.map((value, index) =>
      React.createElement('li', { key: `${value}-${index}` }, value))));
}

function InspectionIssueDetail({ issue, styles = {} }) {
  if (!issue || !['available', 'unavailable'].includes(issue.detail_state)
    || typeof issue.what_to_review !== 'string' || !issue.what_to_review) {
    throw new Error('INSPECTION_ISSUE_DETAIL_INPUT_INVALID');
  }
  const audit = issue.source_audit;
  const validation = audit ? [...audit.validation_errors,
    ...audit.concept_fit_validation_errors].map(checkText) : [];
  const normalisation = audit?.normalisation_summaries.flatMap(row => [
    `Saved proposed text state: ${label(row.proposal_state)}.`,
    ...row.validation_errors.map(checkText)
  ]) || [];
  const dependency = audit?.dependency_issues.map(row =>
    `A referenced event has these saved findings: ${row.issue_codes.map(checkText).join(' ')}`) || [];
  const derived = audit?.derived_warnings.map(row => row.referenced_issue_codes
    ? `The displayed value refers to an event with saved issues. ${row.referenced_issue_codes.map(checkText).join(' ')}`
    : `The field “${fieldLabel(row.json_pointer)}” overlaps source text for an event with saved issues. ${row.overlapping_issue_codes.map(checkText).join(' ')}`) || [];
  return React.createElement('section', { className: styles.issueDetail,
    'aria-label': 'Review issue details' },
  React.createElement('section', { className: styles.issueDetailSection },
    React.createElement('h5', null, 'What to review'),
    React.createElement('p', null, issue.what_to_review)),
  React.createElement('section', { className: styles.issueDetailSection },
    React.createElement('h5', null, 'Initial result'),
    React.createElement('p', null, explanation(issue.extraction)),
    React.createElement('p', null, issue.extraction?.disposition === 'review_queue'
      ? 'Saved state: Needs review.' : `Saved state: ${label(issue.extraction?.disposition)}.`)),
  issue.detail_state === 'unavailable'
    ? React.createElement('p', { role: 'status' }, 'The detailed saved source check is unavailable.')
    : React.createElement(React.Fragment, null,
      React.createElement('section', { className: styles.issueDetailSection },
        React.createElement('h5', null, 'Source check'),
        React.createElement('p', null,
          'These are separate source checks. A supported result here does not clear the original flag or accept the event as a fact.'),
        sourceCheckSeparation(audit)
          ? React.createElement('p', null, sourceCheckSeparation(audit)) : null,
        React.createElement('p', null,
          `Saved event-category check: ${label(audit.concept_fit.state)}. This check asks whether the passage describes this type of event.`),
        audit.concept_fit.reason ? React.createElement('p', null, audit.concept_fit.reason) : null,
        !audit.concept_fit.reason ? React.createElement('p', null, NO_FINER_DETAIL) : null,
        ...quotes(audit.concept_fit.evidence_items),
        React.createElement('p', null, `Field support: ${label(audit.field_support_state)}.`),
        React.createElement('p', null, audit.selected_value_scope === 'ORIGINAL_AUDITED'
          ? 'The check covers the original saved value.'
          : `Scope of the saved check: ${label(audit.selected_value_scope)}.`)),
      audit.field_support.length ? React.createElement('section',
        { className: styles.issueDetailSection },
        React.createElement('h5', null, 'Field support'),
        React.createElement('dl', null, audit.field_support.flatMap((row, index) => [
          React.createElement('dt', { key: `term-${index}` }, fieldLabel(row.json_pointer)),
          React.createElement('dd', { key: `definition-${index}` },
            React.createElement('p', null, `${ORIGIN_TEXT[row.origin] || label(row.origin)}.`),
            ...quotes(row.evidence_items))
        ]))) : null,
      audit.source_findings.length ? React.createElement('section',
        { className: styles.issueDetailSection },
        React.createElement('h5', null, 'Source findings'),
        React.createElement('ul', null, audit.source_findings.map((row, index) =>
          React.createElement('li', { key: `${row.kind}-${index}` },
            React.createElement('p', null,
              `${FINDING_TEXT[row.kind] || label(row.kind)}: ${label(row.value)}.`),
            row.attribution ? ` Attribution: ${row.attribution}.` : '',
            row.temporal_wording ? ` Timing words: ${row.temporal_wording}.` : '',
            ...quotes(row.evidence_items))))) : null,
      React.createElement(FindingList, { title: 'Other saved findings', styles,
        values: [...audit.issue_codes.map(checkText), ...validation] }),
      React.createElement(FindingList, { title: 'Proposed text changes', styles,
        values: normalisation }),
      React.createElement(FindingList, { title: 'Referenced event findings', styles,
        values: [...dependency, ...derived] })));
}

module.exports = InspectionIssueDetail;
module.exports.InspectionIssueDetail = InspectionIssueDetail;
