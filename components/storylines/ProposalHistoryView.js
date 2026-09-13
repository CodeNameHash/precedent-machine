'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');
const { ProposalChart, proposalHistoryRows, proposalRowAnchor, componentLabel,
  ProposalCalculations } = require('./ProposalHistory');

const h = React.createElement;

function proposalTerms(row, groups) {
  const member = groups.flatMap(group => group.members)
    .find(item => item.occurrence_id === row.occurrenceId);
  return [...new Set([row.proposal?.stated_terms, ...(member?.reading?.bullets || [])]
    .filter(value => typeof value === 'string' && value.trim()))];
}

function eventHref(occurrenceId, timelineHref) {
  return typeof timelineHref === 'function' ? timelineHref(occurrenceId)
    : `#${encodeURIComponent(occurrenceId)}`;
}

function separateEconomicsRows(groups, proposalRows) {
  const attached = new Set(proposalRows.flatMap(row =>
    (row.calculations || []).map(item => item.occurrenceId)));
  return groups.flatMap(group => group.members.filter(member =>
    member.concept_id === 'process.consideration_calculation'
      && !attached.has(member.occurrence_id)).map(member => ({
    occurrenceId: member.occurrence_id, timing: group.timing,
    reading: member.reading, qualifiers: member.qualifiers || [],
    hasIssue: member.has_review_issue === true
  })));
}

function SeparateEconomics({ rows, styles, onOpenTimeline, timelineHref }) {
  if (!rows.length) return null;
  return h('section', { 'aria-labelledby': 'separate-proposal-economics' },
    h('h2', { id: 'separate-proposal-economics' }, 'Other disclosed premiums and values'),
    h('p', null, 'These disclosures have no saved link to a specific proposal. Their stated basis is shown below.'),
    rows.map(row => {
      const calculation = row.reading?.compact?.calculation;
      const returnAnchor = proposalRowAnchor(row.occurrenceId);
      const details = [...new Set([...(calculation?.conditions || []),
        ...(row.reading?.bullets || []), ...row.qualifiers.filter(item =>
          !calculation || item.field !== 'result_origin' || item.text !== 'source reported')
          .map(item => item.text)]
        .filter(value => typeof value === 'string' && value.trim()))];
      const detailList = details.length > 0
        && h('ul', null, details.map((text, index) => h('li', { key: index }, text)));
      return h('article', { className: styles.dealSubviewRow, key: row.occurrenceId,
        id: returnAnchor },
      h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
      h('h3', null, calculation
        ? `Source-reported ${calculation.kind.toLowerCase()}: ${calculation.display}`
        : row.reading?.heading || 'Disclosed calculation'),
      calculation ? h(React.Fragment, null,
        calculation.subject && h('p', null, calculation.subject), detailList)
        : h('details', { className: styles.dealSubviewDetails },
          h('summary', null, 'Saved calculation details'),
          row.reading?.lead && h('p', null, row.reading.lead), detailList),
      row.hasIssue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
      h('a', { href: eventHref(row.occurrenceId, timelineHref), onClick: event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey
          || event.altKey || typeof onOpenTimeline !== 'function') return;
        event.preventDefault(); onOpenTimeline(row.occurrenceId, returnAnchor);
      } }, 'Open disclosure and sources'));
    }));
}

function ProposalHistoryView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null }) {
  const rows = proposalHistoryRows(groups, { key: 'all-proposals' });
  const plottedRows = rows.filter(row => row.proposal?.per_share || row.proposal?.aggregate
    || row.proposal?.components?.length);
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'proposal-history-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'proposal-history-title' }, 'Proposal history'),
      h('p', null, 'Stated offer values and terms remain separate. The chart does not compare unlike consideration.')),
    h(ProposalChart, { rows: plottedRows, styles,
      onJump: onOpenTimeline, timelineHref, returnAnchorFor: proposalRowAnchor }),
    rows.map(row => {
      const proposal = row.proposal;
      const terms = proposalTerms(row, groups);
      const returnAnchor = proposalRowAnchor(row.occurrenceId);
      const sourceLink = h('a', { href: eventHref(row.occurrenceId, timelineHref),
        onClick: event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey
          && !event.shiftKey && !event.altKey && typeof onOpenTimeline === 'function') {
          event.preventDefault(); onOpenTimeline(row.occurrenceId, returnAnchor);
        } } }, 'Open event and sources');
      if (row.introductory) return h('details', { className: styles.dealSubviewDetails,
        key: row.occurrenceId, id: returnAnchor },
      h('summary', null, `${readableDate(row.timing)} · ${proposal.bidder}: additional saved disclosure`,
        row.hasIssue ? ' · Flagged draft' : ''),
      row.lead && h('p', null, row.lead),
      terms.length > 0 && h('ul', null, terms.map((term, index) =>
        h('li', { key: `${index}:${term}` }, term))),
      sourceLink);
      return h('article', { className: styles.dealSubviewRow, key: row.occurrenceId,
        id: returnAnchor },
        h('header', { className: styles.dealSubviewRowHeader },
          h('div', null, h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
            h('h2', null, proposal?.bidder || 'Proposal')),
          proposal?.per_share && h('strong', { className: styles.dealSubviewValue },
            proposal.per_share.display,
            proposal.payment_form ? ` in ${proposal.payment_form}` : '')),
        proposal?.components?.length > 0 && h('p', null,
          proposal.components.map(componentLabel).join(' + ')),
        proposal?.aggregate && h('p', null,
          proposal.aggregate.basis === 'CALCULATED' ? 'Calculated: ' : '',
          proposal.aggregate.display),
        !proposal?.per_share && !proposal?.aggregate && !proposal?.components?.length
          && h('p', { className: styles.dealSubviewStatus }, 'See the event for the stated proposal terms.'),
        row.hasIssue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
        h(ProposalCalculations, { row, onJump: onOpenTimeline, timelineHref, returnAnchor }),
        terms.length > 0 && h('details', { className: styles.dealSubviewDetails },
          h('summary', null, 'Disclosed terms and conditions'),
          h('ul', null, terms.map((term, index) => h('li', { key: `${index}:${term}` }, term)))),
        sourceLink);
    }),
    h(SeparateEconomics, { rows: separateEconomicsRows(groups, rows), styles,
      onOpenTimeline, timelineHref }),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified proposal events are loading.'),
    complete && rows.length === 0 && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'No proposal events are in this saved account.'));
}

module.exports = { ProposalHistoryView, proposalTerms, separateEconomicsRows, SeparateEconomics };
