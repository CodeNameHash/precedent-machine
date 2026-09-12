'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');

const h = React.createElement;
const TERM_CONCEPTS = new Set(['bid.change', 'negotiation.event', 'exclusivity.request',
  'exclusivity.conditional_authorisation', 'exclusivity.proposed_term_change']);

function documentSections(groups) {
  const sections = { ndas: [], agreements: [], terms: [] };
  for (const group of groups) for (const member of group.members) {
    let section = null;
    if (member.concept_id === 'process.signing') {
      section = member.reading.heading === 'NDA Signed' ? sections.ndas : sections.agreements;
    } else if (['exclusivity.entered', 'exclusivity.extension', 'exclusivity.termination']
      .includes(member.concept_id)) section = sections.agreements;
    else if (TERM_CONCEPTS.has(member.concept_id)) section = sections.terms;
    if (section) section.push({ occurrenceId: member.occurrence_id, timing: group.timing,
      heading: member.reading.heading, lead: member.reading.lead,
      bullets: member.reading.bullets, hasIssue: member.has_review_issue });
  }
  return sections;
}

function DocumentRow({ row, styles, onOpenTimeline, timelineHref }) {
  return h('article', { className: styles.dealSubviewRow },
    h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
    h('h3', null, row.heading), row.lead && h('p', null, row.lead),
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

function DocumentsView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null }) {
  const sections = documentSections(groups);
  const definitions = [['ndas', 'NDAs and confidentiality agreements'],
    ['agreements', 'Other signed agreements and exclusivity'],
    ['terms', 'Proposed or discussed terms']];
  const count = Object.values(sections).reduce((sum, rows) => sum + rows.length, 0);
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'documents-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'documents-title' }, 'Documents'),
      h('p', null, 'Disclosed agreement information. A source disclosure does not mean that the signed document is held.')),
    definitions.map(([key, title]) => sections[key].length > 0 && h('section', {
      className: styles.dealSubviewSection, key }, h('h2', null, title),
    sections[key].map(row => h(DocumentRow, { key: row.occurrenceId, row, styles,
      onOpenTimeline, timelineHref })))),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified document and term disclosures are loading.'),
    complete && count === 0 && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'No disclosed agreement events are in this saved account.'));
}

module.exports = { DocumentsView, documentSections };
