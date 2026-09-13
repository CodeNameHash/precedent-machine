'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');
const h = React.createElement;

function isStructuralProposalIntroduction(member, members) {
  const proposal = member.concept_id === 'bid.proposal' && member.reading?.compact?.proposal;
  if (!proposal || !proposal.bidder || proposal.per_share || proposal.aggregate || proposal.stated_terms
    || proposal.components?.length > 0) return false;
  return members.some(other => other !== member && other.concept_id === 'bid.proposal'
    && other.reading?.compact?.proposal?.bidder === proposal.bidder
    && (other.reading.compact.proposal.per_share || other.reading.compact.proposal.aggregate
      || other.reading.compact.proposal.stated_terms
      || other.reading.compact.proposal.components?.length > 0));
}

function proposalHistoryRows(groups, topic) {
  return groups.flatMap(group => group.members.filter(member => member.concept_id === 'bid.proposal'
    && (topic.key === 'all-proposals' || group.topics.find(row => row.key === topic.key)
      ?.occurrence_ids.includes(member.occurrence_id)))
    .map(member => ({ occurrenceId: member.occurrence_id, timing: group.timing,
      proposal: member.reading.compact?.proposal || null, hasIssue: member.has_review_issue,
      introductory: isStructuralProposalIntroduction(member, group.members),
      lead: member.reading.lead,
      calculations: (group.summary_links || []).filter(link =>
        link.basis === 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION'
        && link.anchor_occurrence_id === member.occurrence_id).flatMap(link => {
        const child = group.members.find(item => item.occurrence_id === link.child_occurrence_id
          && item.concept_id === 'process.consideration_calculation');
        const calculation = child?.reading.compact?.calculation;
        if (!child) return [];
        return [{ ...(calculation || {}), occurrenceId: child.occurrence_id,
          formatted: Boolean(calculation), heading: child.reading?.heading,
          lead: child.reading?.lead,
          conditions: [...new Set([...(calculation?.conditions || []),
            ...(child.reading?.bullets || []), ...(child.qualifiers || []).map(item => item.text)]
            .filter(value => typeof value === 'string' && value.trim()))],
          hasIssue: child.has_review_issue }];
      }) })));
}

function proposalRowAnchor(occurrenceId) {
  return /^occurrence:[a-f0-9]{64}$/.test(occurrenceId || '')
    ? `proposal-row-${occurrenceId}` : null;
}

function componentLabel(component) {
  return `${component.basis === 'CALCULATED' ? 'Calculated: ' : ''}${component.display}`
    + (component.contingent ? ' · contingent' : '');
}

function ProposalCalculations({ row, onJump, timelineHref = null, returnAnchor = null }) {
  if (!row.calculations?.length) return null;
  return h('ul', { 'aria-label': 'Linked proposal calculations' }, row.calculations.map(item =>
    h('li', { key: item.occurrenceId },
      h('strong', null, item.kind && item.display
        ? `Source-reported ${item.kind.toLowerCase()}: ${item.display}`
        : item.heading || 'Disclosed calculation'),
      (item.subject || item.lead) && h('p', null, item.subject || item.lead),
      item.conditions?.length > 0 && h('ul', null,
        item.conditions.map((text, index) => h('li', { key: index }, text))),
      item.hasIssue && h('p', null, 'Flagged draft'),
      h('a', { href: typeof timelineHref === 'function' ? timelineHref(item.occurrenceId)
        : `#${encodeURIComponent(item.occurrenceId)}`, onClick: event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey
          || event.altKey || typeof onJump !== 'function') return;
        event.preventDefault(); onJump(item.occurrenceId, returnAnchor);
      } }, 'Calculation source'))));
}

function proposalChartPoints(rows) {
  return rows.flatMap(row => {
    const day = row.timing.sort_key;
    if (row.timing.state !== 'EXACT_DATE' || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')
      || !Number.isFinite(Date.parse(day + 'T00:00:00Z'))
      || new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) return [];
    const proposal = row.proposal;
    if (!proposal) return [];
    const components = proposal.components || [];
    const upfront = components.find(value => value.kind === 'UPFRONT')
      || (proposal.per_share?.maximum === false ? proposal.per_share : null);
    const maximum = proposal.per_share?.maximum ? proposal.per_share : null;
    return [['upfront', upfront], ['maximum', maximum]].flatMap(([kind, value]) =>
      value && value.unit === 'PER_SHARE' && value.currency === 'USD'
        && value.basis === 'STATED' && /^\d+(?:\.\d+)?$/.test(String(value.amount))
        && Number.isFinite(Number(value.amount))
        ? [{ ...row, kind, amount: Number(value.amount), display: value.display,
          bidder: proposal.bidder || 'Proposal', date: Date.parse(day + 'T00:00:00Z') }]
        : []);
  });
}

function ProposalChart({ rows, styles, onJump, timelineHref = null, returnAnchorFor = null }) {
  const points = proposalChartPoints(rows);
  if (points.length < 2) return null;
  const bidders = [...new Set(points.map(point => point.bidder))];
  const colors = ['#171d1a', '#627667', '#79869b', '#927d60', '#80677f'];
  const first = Math.min(...points.map(point => point.date));
  const last = Math.max(...points.map(point => point.date));
  const top = Math.max(10, Math.ceil(Math.max(...points.map(point => point.amount)) / 10) * 10);
  const x = date => first === last ? 155 : 34 + ((date - first) / (last - first)) * 238;
  const y = amount => 148 - amount / top * 118;
  const series = bidders.flatMap((bidder, index) => ['upfront', 'maximum'].map(kind => ({
    bidder, kind, color: colors[index % colors.length],
    points: points.filter(point => point.bidder === bidder && point.kind === kind)
      .sort((a, b) => a.date - b.date)
  }))).filter(series => series.points.length > 0);
  const dateLabel = date => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric',
    timeZone: 'UTC' }).format(new Date(date));
  return h('figure', { className: styles.proposalChart },
    h('figcaption', null, 'Stated USD per share'),
    h('svg', { viewBox: '0 0 290 182', role: 'img', 'aria-label': 'Stated proposal values over time' },
      [0, top / 2, top].map(value => h('g', { key: value },
        h('line', { x1: 34, x2: 272, y1: y(value), y2: y(value), stroke: '#deded7' }),
        h('text', { x: 28, y: y(value) + 3, textAnchor: 'end', fontSize: 9, fill: '#666' }, `$${value}`))),
      h('text', { x: 34, y: 172, fontSize: 9, fill: '#666' }, dateLabel(first)),
      h('text', { x: 272, y: 172, textAnchor: 'end', fontSize: 9, fill: '#666' }, dateLabel(last)),
      series.map(series => h('g', { key: `${series.bidder}:${series.kind}` },
        series.points.length > 1 && h('polyline', { fill: 'none', stroke: series.color,
          strokeWidth: 1.6, strokeDasharray: series.kind === 'maximum' ? '4 4' : undefined,
          points: series.points.map(point => `${x(point.date)},${y(point.amount)}`).join(' ') }),
        series.points.map(point => h('a', { key: `${point.occurrenceId}:${point.kind}`,
          href: typeof timelineHref === 'function' ? timelineHref(point.occurrenceId)
            : `#${encodeURIComponent(point.occurrenceId)}`,
          onClick: event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey
              || event.altKey || typeof onJump !== 'function') return;
            event.preventDefault(); onJump(point.occurrenceId,
              typeof returnAnchorFor === 'function' ? returnAnchorFor(point.occurrenceId) : null);
          },
          'aria-label': `${dateLabel(point.date)}, ${point.bidder}, ${point.kind === 'maximum' ? 'maximum' : 'stated price or initial payment'}: ${point.display}. ${point.proposal.stated_terms || 'Payment form not shown.'} Jump to event` },
          h('circle', { cx: x(point.date), cy: y(point.amount), r: 3.6, stroke: series.color,
            strokeWidth: 1.4, fill: series.kind === 'maximum' ? '#f6f6f3' : series.color }),
          h('title', null, `${point.bidder}: ${point.display}. ${point.proposal.stated_terms || 'Payment form not shown.'}`)))))),
    h('div', { className: styles.proposalChartLegend }, bidders.map((bidder, index) =>
      h('span', { key: bidder }, h('i', { style: { background: colors[index % colors.length] } }), bidder))),
    h('p', null, 'Solid: stated price or initial payment. Dashed: maximum including contingent payments.'),
    h('p', null, 'Stock prices and CVR payment conditions differ. Lines show stated amounts, not comparable economic value.'),
    rows.some(row => row.hasIssue) && h('p', null, 'Draft values include flagged proposals.'));
}

function ProposalHistory({ rows, styles, onJump }) {
  const visible = rows.filter(row => row.proposal?.per_share || row.proposal?.aggregate
    || row.proposal?.components?.length);
  return h(React.Fragment, null,
    h(ProposalChart, { rows: visible, styles, onJump }),
    rows.map(row => h('section', { className: styles.proposalHistoryRow, key: row.occurrenceId },
      h('header', null, h('h4', null, readableDate(row.timing)),
        row.proposal?.bidder && h('span', null, row.proposal.bidder)),
      row.hasIssue && h('p', { className: styles.proposalIssue }, 'Flagged draft'),
      row.proposal?.per_share && h('p', { className: styles.proposalPrice }, row.proposal.per_share.display,
        row.proposal.payment_form ? ` in ${row.proposal.payment_form}` : ''),
      row.proposal?.components?.length > 0 && h('p', { className: styles.proposalComponents },
        row.proposal.components.map(componentLabel).join(' + ')),
      row.proposal?.aggregate && h('p', { className: styles.proposalAggregate },
        row.proposal.aggregate.basis === 'CALCULATED' ? 'Calculated: ' : '',
        row.proposal.aggregate.display),
      !visible.includes(row) && h('p', { className: styles.accountNote }, 'See event for proposal terms.'),
      h(ProposalCalculations, { row, onJump }),
      h('a', { href: `#${encodeURIComponent(row.occurrenceId)}`, onClick: event => {
        event.preventDefault(); onJump(row.occurrenceId); } }, 'Jump to event'))),
    rows.length > visible.length && h('p', { className: styles.accountNote },
      `${rows.length - visible.length} proposal ${rows.length - visible.length === 1 ? 'record is' : 'records are'} not reduced to a numeric value here.`));
}

module.exports = { ProposalHistory, ProposalChart, proposalHistoryRows, proposalChartPoints,
  proposalRowAnchor, componentLabel, ProposalCalculations, isStructuralProposalIntroduction };
