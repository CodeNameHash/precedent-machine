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
      conceptId: member.concept_id, heading: member.reading.heading,
      subject: member.reading.topic || null, lead: member.reading.lead,
      bullets: member.reading.bullets,
      qualifications: (member.qualifiers || []).map(row => ({
        label: row.field.replaceAll('_', ' '), text: row.text })),
      hasIssue: member.has_review_issue });
  }
  return sections;
}

function topicAnchor(row) {
  return `document-topic-${row.occurrenceId}`;
}

function negotiatedTopics(rows) {
  const topics = [];
  const bySubject = new Map();
  for (const row of rows) {
    const key = row.subject === null ? `occurrence:${row.occurrenceId}` : `subject:${row.subject}`;
    let topic = bySubject.get(key);
    if (!topic) {
      topic = { key, anchor: topicAnchor(row),
        label: row.subject || row.heading || 'Other disclosed term', rows: [] };
      bySubject.set(key, topic); topics.push(topic);
    }
    topic.rows.push(row);
  }
  return topics;
}

function termRecordLabel(row) {
  if (row.conceptId === 'bid.change') return 'Change to proposal';
  if (row.conceptId === 'negotiation.event') return 'Party position';
  return row.heading;
}

function DocumentRow({ row, styles, onOpenTimeline, timelineHref,
  headingLevel = 'h3', heading = row.heading }) {
  return h('article', { className: styles.dealSubviewRow },
    h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
    h(headingLevel, null, heading), row.lead && h('p', null, row.lead),
    row.qualifications.length > 0 && h('div', null,
      h('strong', null, row.qualifications.length === 1 ? 'Qualification' : 'Qualifications'),
      h('ul', null, row.qualifications.map(({ label, text }) => h('li', {
        key: `${label}:${text}` }, `${label[0].toUpperCase()}${label.slice(1)}: ${text}`)))),
    row.bullets.length > 0 && h('details', { className: styles.dealSubviewDetails },
      h('summary', null, 'Full saved detail'), h('ul', null,
        row.bullets.map((text, index) => h('li', { key: `${index}:${text}` }, text)))),
    row.hasIssue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
    h('a', { href: typeof timelineHref === 'function' ? timelineHref(row.occurrenceId)
      : `#${encodeURIComponent(row.occurrenceId)}`,
    onClick: event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey
      && !event.shiftKey && !event.altKey && typeof onOpenTimeline === 'function') {
      event.preventDefault(); onOpenTimeline(row.occurrenceId);
    } } }, 'Return to event and sources'));
}

function DocumentsView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null }) {
  const sections = documentSections(groups);
  const topics = negotiatedTopics(sections.terms);
  const definitions = [['agreements', 'Other signed agreements and exclusivity'],
    ['ndas', 'NDAs and confidentiality agreements']];
  const count = Object.values(sections).reduce((sum, rows) => sum + rows.length, 0);
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'documents-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'documents-title' }, 'Documents'),
      h('p', null, 'Disclosed agreement information. A source disclosure does not mean that the signed document is held.'),
      topics.length > 0 && h('p', null,
        'Matching subjects organise this view only. Each row remains a separate saved disclosure.')),
    topics.length > 0 && h('section', { className: styles.dealSubviewSection },
      h('h2', null, 'Key negotiated points and party positions'),
      h('nav', { 'aria-label': 'Negotiated point navigation' },
        h('p', null, 'Jump to a disclosed subject'),
        h('ul', null, topics.map(topic => h('li', { key: topic.key },
          h('a', { href: `#${encodeURIComponent(topic.anchor)}` }, topic.label))))),
      topics.map(topic => h('section', { id: topic.anchor, key: topic.key },
        h('h3', null, topic.label), topic.rows.map(row => h(DocumentRow, {
          key: row.occurrenceId, row, styles, onOpenTimeline, timelineHref,
          headingLevel: 'h4', heading: termRecordLabel(row) }))))),
    definitions.map(([key, title]) => sections[key].length > 0 && h('section', {
      className: styles.dealSubviewSection, key }, h('h2', null, title),
    sections[key].map(row => h(DocumentRow, { key: row.occurrenceId, row, styles,
      onOpenTimeline, timelineHref })))),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified document and term disclosures are loading.'),
    complete && count === 0 && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'No disclosed agreement events are in this saved account.'));
}

module.exports = { DocumentsView, documentSections, negotiatedTopics };
