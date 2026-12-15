'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');

const h = React.createElement;
const CATEGORY = { 'adviser.engagement': 'Roles and engagements',
  'adviser.advice': 'Advice and involvement', 'adviser.opinion': 'Opinions',
  'adviser.fee': 'Fees', 'process.disclosed_interest': 'Disclosed interests' };
const CATEGORY_ORDER = Object.values(CATEGORY);

function savedAttribution(member) {
  const adviser = member.reading.compact?.parties?.find(party => party.role === 'ADVISER');
  if (adviser?.text) return adviser.text;
  return member.reading.participants?.[0] || member.participants?.[0]
    || member.reading.heading;
}

function adviserSections(groups) {
  const categories = new Map();
  for (const group of groups) for (const member of group.members) {
    const category = CATEGORY[member.concept_id];
    if (!category) continue;
    if (!categories.has(category)) categories.set(category, []);
    categories.get(category).push({ occurrenceId: member.occurrence_id, timing: group.timing,
      heading: member.reading.heading, attribution: savedAttribution(member),
      backgroundDisclosure: member.reading.compact?.disclosure_kind === 'ADVISER_SCOPE',
      lead: member.reading.lead, bullets: member.reading.bullets,
      qualifications: member.qualifiers || [], hasIssue: member.has_review_issue });
  }
  return categories;
}

function Qualifications({ rows }) {
  if (rows.length === 0) return null;
  return h('div', null,
    h('strong', null, rows.length === 1 ? 'Qualification' : 'Qualifications'),
    h('ul', null, rows.map(row => {
      const label = row.field.replaceAll('_', ' ');
      return h('li', { key: `${row.field}:${row.text}` },
        `${label[0].toUpperCase()}${label.slice(1)}: ${row.text}`);
    })));
}

function AdviserRow({ row, styles, onOpenTimeline, timelineHref }) {
  const returnAnchor = /^occurrence:[a-f0-9]{64}$/.test(row.occurrenceId || '')
    ? `adviser-row-${row.occurrenceId}` : null;
  return h('article', { className: styles.dealSubviewRow, id: returnAnchor },
    h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
    h('h3', null, row.attribution),
    row.lead && h('p', null, row.lead),
    h(Qualifications, { rows: row.qualifications }),
    row.bullets.length > 0 && h('details', { className: styles.dealSubviewDetails },
      h('summary', null, 'Full saved detail'), h('ul', null,
        row.bullets.map((text, index) => h('li', { key: `${index}:${text}` }, text)))),
    row.hasIssue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
    h('a', { href: typeof timelineHref === 'function' ? timelineHref(row.occurrenceId)
      : `#${encodeURIComponent(row.occurrenceId)}`,
    onClick: event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey
      && !event.shiftKey && !event.altKey && typeof onOpenTimeline === 'function') {
      event.preventDefault(); onOpenTimeline(row.occurrenceId, returnAnchor);
    } } }, row.backgroundDisclosure ? 'Open disclosure and sources' : 'Open event and sources'));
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

module.exports = { AdvisersView, AdviserRow, adviserSections, savedAttribution };
