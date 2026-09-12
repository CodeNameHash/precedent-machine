'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');

const h = React.createElement;
const CATEGORY = { 'adviser.engagement': 'Roles and engagements',
  'adviser.advice': 'Advice and involvement', 'adviser.opinion': 'Opinions',
  'adviser.fee': 'Fees' };
const CATEGORY_ORDER = Object.values(CATEGORY);

function adviserSections(groups) {
  const categories = new Map();
  for (const group of groups) for (const member of group.members) {
    const category = CATEGORY[member.concept_id];
    if (!category) continue;
    if (!categories.has(category)) categories.set(category, []);
    categories.get(category).push({ occurrenceId: member.occurrence_id, timing: group.timing,
      heading: member.reading.heading, lead: member.reading.lead,
      bullets: member.reading.bullets, hasIssue: member.has_review_issue });
  }
  return categories;
}

function AdviserRow({ row, styles, onOpenTimeline, timelineHref }) {
  return h('article', { className: styles.dealSubviewRow },
    h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
    row.lead && h('p', null, row.lead),
    row.bullets.length > 0 && h('ul', null,
      row.bullets.map((text, index) => h('li', { key: `${index}:${text}` }, text))),
    row.hasIssue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
    h('a', { href: typeof timelineHref === 'function' ? timelineHref(row.occurrenceId)
      : `#${encodeURIComponent(row.occurrenceId)}`,
    onClick: event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey
      && !event.shiftKey && !event.altKey && typeof onOpenTimeline === 'function') {
      event.preventDefault(); onOpenTimeline(row.occurrenceId);
    } } }, 'Open event and sources'));
}

function AdvisersView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null }) {
  const categories = adviserSections(groups);
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'advisers-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'advisers-title' }, 'Advisers'),
      h('p', null, 'Disclosed roles, involvement, advice, opinions and fees.')),
    [...categories].sort(([left], [right]) => CATEGORY_ORDER.indexOf(left)
      - CATEGORY_ORDER.indexOf(right)).map(([category, rows]) => h('section', {
        className: styles.dealSubviewSection, key: category }, h('h2', null, category),
      rows.map(row => h(AdviserRow, { key: row.occurrenceId, row, styles,
        onOpenTimeline, timelineHref })))),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified adviser disclosures are loading.'),
    complete && categories.size === 0 && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'No adviser events are in this saved account.'));
}

module.exports = { AdvisersView, adviserSections };
