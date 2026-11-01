'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');

const h = React.createElement;
const TERM_CONCEPTS = new Set(['bid.change', 'negotiation.event', 'exclusivity.request',
  'exclusivity.conditional_authorisation', 'exclusivity.proposed_term_change']);
const NDA_MATERIAL_TOPICS = new Set(['Access to due diligence materials']);
const AGREEMENT_MATERIAL_TOPICS = new Set([
  'Exceptions to the definition of Company Material Adverse Effect'
]);
const TOPIC_FAMILIES = new Map([
  ['Termination fee', 'Termination fee'],
  ['Commitment to efforts to cause CVR payments to become payable', 'CVR payment efforts'],
  ['Spending towards achievement of the CVR milestones', 'CVR payment efforts'],
  ['Regulatory matters in the definition of Company Material Adverse Effect',
    'Company Material Adverse Effect'],
  ['Exceptions to the definition of Company Material Adverse Effect',
    'Company Material Adverse Effect']
]);

function disclosurePhase(reading) {
  const text = [reading.lead, ...(reading.bullets || [])].filter(Boolean).join(' ');
  if (/\binitial agreement provisions?\b/i.test(text)) return 'Initial disclosed provision';
  if (/\b(?:shared )?execution versions?\b/i.test(text)) {
    return 'Execution-version disclosure';
  }
  return null;
}

function documentSections(groups) {
  const sections = { ndas: [], agreements: [], terms: [] };
  for (const group of groups) for (const member of group.members) {
    let section = null;
    if (member.concept_id === 'process.signing') {
      section = member.reading.heading === 'NDA Signed' ? sections.ndas : sections.agreements;
    } else if (member.concept_id === 'confidentiality.standstill_terms') {
      section = sections.ndas;
    } else if (member.concept_id === 'process.material_event'
      && NDA_MATERIAL_TOPICS.has(member.reading.topic)) {
      section = sections.ndas;
    } else if (member.concept_id === 'process.material_event'
      && AGREEMENT_MATERIAL_TOPICS.has(member.reading.topic)) {
      section = sections.terms;
    } else if (['exclusivity.entered', 'exclusivity.extension', 'exclusivity.termination']
      .includes(member.concept_id)) section = sections.agreements;
    else if (TERM_CONCEPTS.has(member.concept_id)) section = sections.terms;
    if (section) section.push({ occurrenceId: member.occurrence_id, timing: group.timing,
      conceptId: member.concept_id, heading: member.reading.heading,
      subject: member.reading.topic || null, lead: member.reading.lead,
      bullets: member.reading.bullets,
      phaseLabel: disclosurePhase(member.reading),
      qualifications: (member.qualifiers || []).map(row => ({
        label: row.field.replaceAll('_', ' '), text: row.text })),
      hasIssue: member.has_review_issue });
  }
  return sections;
}

function topicAnchor(row) {
  return `document-topic-${row.occurrenceId}`;
}

function rowAnchor(row) {
  return `document-row-${row.occurrenceId}`;
}

function negotiatedTopics(rows) {
  const topics = [];
  const bySubject = new Map();
  const subjects = new Set(rows.map(row => row.subject));
  for (const row of rows) {
    let family = TOPIC_FAMILIES.get(row.subject) || row.subject;
    if (subjects.has('Termination fee') && row.phaseLabel === 'Initial disclosed provision'
      && typeof row.subject === 'string'
      && row.subject !== 'Termination fee' && row.subject.endsWith(' termination fee')) {
      family = 'Termination fee';
    }
    const key = family === null ? `occurrence:${row.occurrenceId}` : `subject:${family}`;
    let topic = bySubject.get(key);
    if (!topic) {
      topic = { key, anchor: topicAnchor(row),
        label: family || row.heading || 'Other disclosed term', rows: [] };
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
  const returnAnchor = rowAnchor(row);
  return h('article', { className: styles.dealSubviewRow, id: returnAnchor },
    h('p', { className: styles.dealSubviewDate }, readableDate(row.timing)),
    h(headingLevel, null, heading),
    row.phaseLabel && h('p', null, h('strong', null, row.phaseLabel)),
    row.lead && h('p', null, row.lead),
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
      event.preventDefault(); onOpenTimeline(row.occurrenceId, returnAnchor);
    } } }, 'Return to event and sources'));
}

class DocumentSectionTabs extends React.Component {
  constructor(props){super(props);this.state={active:props.sections[0]?.key||null};}
  render(){
    const {sections,styles}=this.props;
    const active=sections.some(section=>section.key===this.state.active)?this.state.active:sections[0]?.key;
    return h(React.Fragment,null,
      h('div',{className:styles.dealSubviewTabs,role:'tablist','aria-label':'Document instruments'},sections.map((section,index)=>h('button',{
        type:'button',role:'tab',id:`deal-document-tab-${index}`,key:section.key,'aria-selected':section.key===active,
        'aria-controls':`deal-document-panel-${index}`,onClick:()=>this.setState({active:section.key})},section.title))),
      sections.map((section,index)=>h('section',{className:styles.dealSubviewSection,key:section.key,id:`deal-document-panel-${index}`,
        role:'tabpanel','aria-labelledby':`deal-document-tab-${index}`,hidden:section.key!==active},section.content)));
  }
}

function DocumentsView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null }) {
  const sections = documentSections(groups);
  const topics = negotiatedTopics(sections.terms);
  const definitions = [['agreements', 'Other signed agreements and exclusivity'],
    ['ndas', 'NDAs and confidentiality agreements']];
  const tabSections=[];
  if(topics.length>0)tabSections.push({key:'terms',title:'Negotiated terms',content:h(React.Fragment,null,
    h('h2', null, 'Key negotiated points and party positions'),
    h('nav', { 'aria-label': 'Negotiated point navigation' },
      h('p', null, 'Jump to a disclosed subject'),
      h('ul', null, topics.map(topic => h('li', { key: topic.key },h('a', { href: `#${encodeURIComponent(topic.anchor)}` }, topic.label))))),
    topics.map(topic => h('section', { id: topic.anchor, key: topic.key },h('h3', null, topic.label), topic.rows.map(row => h(DocumentRow, {
      key: row.occurrenceId, row, styles, onOpenTimeline, timelineHref,headingLevel: 'h4', heading: termRecordLabel(row) })))))});
  for(const [key,title] of definitions)if(sections[key].length>0)tabSections.push({key,title,content:h(React.Fragment,null,
    h('h2',null,title),sections[key].map(row=>h(DocumentRow,{key:row.occurrenceId,row,styles,onOpenTimeline,timelineHref})))});
  const count = Object.values(sections).reduce((sum, rows) => sum + rows.length, 0);
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'documents-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'documents-title' }, 'Documents'),
      h('p', null, 'Disclosed agreement information. A source disclosure does not mean that the signed document is held.'),
      topics.length > 0 && h('p', null,
        'Matching subjects organise this view only. Each row remains a separate saved disclosure.')),
    tabSections.length>0&&h(DocumentSectionTabs,{sections:tabSections,styles}),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified document and term disclosures are loading.'),
    complete && count === 0 && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'No disclosed agreement events are in this saved account.'));
}

module.exports = { DocumentsView, documentSections, negotiatedTopics };
