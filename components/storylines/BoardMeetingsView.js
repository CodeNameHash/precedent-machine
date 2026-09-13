'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');

const h = React.createElement;

function unique(values) {
  const result = [];
  for (const value of values) if (value && !result.includes(value)) result.push(value);
  return result;
}

function memberText(member) {
  const reading = member.reading || {};
  return [reading.heading, reading.lead, reading.topic, ...(reading.bullets || []),
    ...(reading.participants || []), ...(member.qualifiers || []).flatMap(row =>
      [row.field, row.text]), member.attendance?.name, member.attendance?.role]
    .filter(value => typeof value === 'string').join('\n');
}

function meetingType(member) {
  const reading = member.reading || {};
  const heading = typeof reading.heading === 'string' ? reading.heading : '';
  const detail = [reading.lead, reading.topic].filter(value =>
    typeof value === 'string').join(' ');
  const explicitOther = /\bmanagement meeting\b|\bnegotiation meeting\b|\bmeeting (?:with|between)\b|\bcounterpart(?:y|ies) meeting\b/i;
  if (explicitOther.test(heading)) return 'OTHER';
  if (/\b(?:board|committee)\b/i.test(heading)) return 'BOARD_OR_COMMITTEE';
  if (explicitOther.test(detail)) return 'OTHER';
  if (/\b(?:board|committee)\b/i.test(detail)) return 'BOARD_OR_COMMITTEE';
  return 'UNSPECIFIED';
}

function boardMeetingRows(groups, { query = '', topic = '' } = {}) {
  const all = groups.flatMap(group => {
    const meeting = group.members.find(member => member.concept_id === 'meeting.occurrence');
    if (!meeting) return [];
    const type = meetingType(meeting);
    if (type === 'OTHER') return [];
    const attendees = group.members.filter(member => member.concept_id === 'meeting.attendance');
    const actions = group.members.filter(member => member.concept_id === 'governance.decision');
    const advice = group.members.filter(member => member.concept_id === 'adviser.advice');
    const discussion = group.members.filter(member => !['meeting.occurrence', 'meeting.attendance',
      'governance.decision', 'adviser.advice'].includes(member.concept_id));
    const savedTopics = unique([...(group.topics || []).map(row => row.label),
      ...group.members.map(member => member.reading?.topic)]);
    return [{ group, meeting, meetingType: type, attendees, actions, advice, discussion, savedTopics,
      sameTopicMeetings: [] }];
  });
  const byTopic = new Map();
  for (const row of all) for (const saved of row.group.topics || []) {
    if (saved.group_count < 2 || typeof saved.key !== 'string' || typeof saved.label !== 'string') {
      continue;
    }
    const key = `${saved.key}\0${saved.label}`;
    byTopic.set(key, [...(byTopic.get(key) || []), { row, label: saved.label }]);
  }
  for (const matches of byTopic.values()) if (matches.length > 1) {
    for (const current of matches) for (const related of matches) {
      if (current.row === related.row) continue;
      const identity = `${related.label}\0${related.row.meeting.occurrence_id}`;
      if (!current.row.sameTopicMeetings.some(item => item.identity === identity)) {
        current.row.sameTopicMeetings.push({ identity, label: related.label,
          meetingOccurrenceId: related.row.meeting.occurrence_id,
          timing: related.row.group.timing });
      }
    }
  }
  const selectedQuery = typeof query === 'string' ? query.toLocaleLowerCase('en') : '';
  const queryWords = selectedQuery.match(/[\p{L}\p{N}]+/gu) || [];
  return all.filter(row => (!topic || row.savedTopics.includes(topic))
    && (queryWords.length === 0 || queryWords.every(word => [memberText(row.meeting),
      ...row.attendees.map(memberText),
      ...row.advice.map(memberText), ...row.discussion.map(memberText),
      ...row.actions.map(memberText), ...row.savedTopics].join('\n')
      .toLocaleLowerCase('en').includes(word))));
}

function eventHref(occurrenceId, timelineHref) {
  return typeof timelineHref === 'function' ? timelineHref(occurrenceId)
    : `#${encodeURIComponent(occurrenceId)}`;
}

function EventLink({ occurrenceId, timelineHref, onOpenTimeline, label = 'Return to event and sources' }) {
  return h('a', { href: eventHref(occurrenceId, timelineHref), onClick: event => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey
      && !event.altKey && typeof onOpenTimeline === 'function') {
      event.preventDefault(); onOpenTimeline(occurrenceId);
    }
  } }, label);
}

function Qualifications({ member }) {
  if (!member.qualifiers?.length) return null;
  return h('div', null,
    h('strong', null, member.qualifiers.length === 1 ? 'Qualification' : 'Qualifications'),
    h('ul', null, member.qualifiers.map(row => {
      const label = row.field.replaceAll('_', ' ');
      return h('li', { key: `${row.field}:${row.text}` },
        `${label[0].toUpperCase()}${label.slice(1)}: ${row.text}`);
    })));
}

function MeetingRecord({ member, styles, timelineHref, onOpenTimeline }) {
  const reading = member.reading;
  const heading = reading.topic || reading.heading;
  return h('article', { className: styles.dealSubviewRow },
    h('h4', null, heading), reading.lead && h('p', null, reading.lead),
    h(Qualifications, { member }),
    reading.bullets?.length > 0 && h('details', { className: styles.dealSubviewDetails },
      h('summary', null, 'Full saved detail'), h('ul', null,
        reading.bullets.map((text, index) => h('li', { key: `${index}:${text}` }, text)))),
    member.has_review_issue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
    h(EventLink, { occurrenceId: member.occurrence_id, timelineHref, onOpenTimeline }));
}

function meetingAnchor(row) {
  return `board-meeting-${row.meeting.occurrence_id}`;
}

function BoardMeetingsView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null }) {
  const [query, setQuery] = React.useState('');
  const [topic, setTopic] = React.useState('');
  const allRows = boardMeetingRows(groups);
  const rows = boardMeetingRows(groups, { query, topic });
  const topics = unique(allRows.flatMap(row => row.savedTopics));
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'board-meetings-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'board-meetings-title' }, 'Board and committee meetings'),
      h('p', null, 'Saved meeting records keep attendance, discussion, advice and actions separate. Meeting records without a stated type are identified separately.')),
    allRows.length > 0 && h('form', { role: 'search', onSubmit: event => event.preventDefault() },
      h('label', null, 'Search meetings', h('input', { type: 'search', value: query,
        placeholder: 'Search saved wording, e.g. insufficient, regulatory concerns',
        onChange: event => setQuery(event.target.value) })),
      h('p', null, 'Search matches all entered words in the saved wording.'),
      h('label', null, 'Saved topic', h('select', { value: topic,
        onChange: event => setTopic(event.target.value) },
      h('option', { value: '' }, 'All saved topics'),
      topics.map(value => h('option', { value, key: value }, value))))),
    rows.map(row => h('article', { className: styles.dealSubviewSection,
      id: meetingAnchor(row), key: row.group.group_id },
    h('header', { className: styles.dealSubviewRowHeader },
      h('div', null, h('p', { className: styles.dealSubviewDate }, readableDate(row.group.timing)),
        h('h2', null, row.meeting.reading.heading))),
    row.meetingType === 'UNSPECIFIED' && h('p', { className: styles.dealSubviewStatus },
      'Meeting type not stated in the saved heading or summary.'),
    row.meeting.reading.lead && h('p', null, row.meeting.reading.lead),
    h(EventLink, { occurrenceId: row.meeting.occurrence_id, timelineHref, onOpenTimeline }),
    row.attendees.length > 0 && h('section', null, h('h3', null, 'Attendees'),
      h('ul', null, row.attendees.map(member => h('li', { key: member.occurrence_id },
        h('span', null, member.attendance?.name || member.reading.participants?.join(', '),
          member.attendance?.role ? `, ${member.attendance.role}` : ''), ' ',
        h(EventLink, { occurrenceId: member.occurrence_id, timelineHref,
          onOpenTimeline, label: 'Sources' }))))),
    row.advice.length + row.discussion.length > 0 && h('section', null,
      h('h3', null, 'Advice and discussion'), [...row.advice, ...row.discussion].map(member =>
        h(MeetingRecord, { key: member.occurrence_id, member, styles,
          timelineHref, onOpenTimeline }))),
    row.actions.length > 0 && h('section', null, h('h3', null, 'Actions and decisions'),
      row.actions.map(member => h(MeetingRecord, { key: member.occurrence_id, member, styles,
        timelineHref, onOpenTimeline }))),
    row.sameTopicMeetings.length > 0 && h('aside', null, h('h3', null, 'Same saved topic'),
      h('ul', null, row.sameTopicMeetings.map(related => h('li', { key: related.identity },
        h(EventLink, { occurrenceId: related.meetingOccurrenceId, timelineHref, onOpenTimeline,
          label: `Same saved topic: ${related.label}, ${readableDate(related.timing)}` }))))))),
    allRows.length > 0 && rows.length === 0 && h('p', {
      className: styles.dealSubviewStatus, role: 'status' },
    'No saved board meetings match these filters.'),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified board meeting records are loading.'),
    complete && allRows.length === 0 && h('p', {
      className: styles.dealSubviewStatus, role: 'status' },
    'No board meetings are in this saved account.'));
}

module.exports = { BoardMeetingsView, boardMeetingRows, meetingType };
