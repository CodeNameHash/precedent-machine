'use strict';

const React = require('react');
const { readableDate } = require('./ChronologicalDealAccount');

const h = React.createElement;

function unique(values) {
  const result = [];
  for (const value of values) if (value && !result.includes(value)) result.push(value);
  return result;
}

function validFilterText(value, maximum) {
  return typeof value === 'string' && value.length <= maximum
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function readBoardMeetingFilterState(windowObject, allowedTopics) {
  let current;
  try { current = new URL(windowObject?.location?.href); } catch { return { query: '', topic: '' }; }
  const queries = current.searchParams.getAll('meeting_query');
  const topics = current.searchParams.getAll('meeting_topic');
  const query = queries.length === 0 ? '' : queries.length === 1 ? queries[0] : null;
  const topic = topics.length === 0 ? '' : topics.length === 1 ? topics[0] : null;
  if (current.searchParams.get('view') !== 'meetings' || !validFilterText(query, 200)
    || !validFilterText(topic, 512) || (topic && !allowedTopics.includes(topic))) {
    return { query: '', topic: '' };
  }
  return { query, topic };
}

function writeBoardMeetingFilterState(windowObject, filterState, allowedTopics) {
  if (!windowObject?.history?.replaceState || !filterState
    || !validFilterText(filterState.query, 200) || !validFilterText(filterState.topic, 512)
    || (filterState.topic && !allowedTopics.includes(filterState.topic))) return false;
  let current;
  try { current = new URL(windowObject.location.href); } catch { return false; }
  if (current.searchParams.get('view') !== 'meetings') return false;
  current.searchParams.delete('meeting_query');
  current.searchParams.delete('meeting_topic');
  if (filterState.query) current.searchParams.set('meeting_query', filterState.query);
  if (filterState.topic) current.searchParams.set('meeting_topic', filterState.topic);
  const href = `${current.pathname}${current.search}${current.hash}`;
  const state = windowObject.history.state && typeof windowObject.history.state === 'object'
    && !Array.isArray(windowObject.history.state)
    ? { ...windowObject.history.state, url: href, as: href } : windowObject.history.state;
  try { windowObject.history.replaceState(state, '', href); } catch { return false; }
  return true;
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

function EventLink({ occurrenceId, returnAnchor, timelineHref, onOpenTimeline,
  label = 'Return to event and sources' }) {
  return h('a', { href: eventHref(occurrenceId, timelineHref), onClick: event => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey
      && !event.altKey && typeof onOpenTimeline === 'function') {
      event.preventDefault(); onOpenTimeline(occurrenceId, returnAnchor);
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

function recordAnchor(member) {
  return `board-record-${member.occurrence_id}`;
}

function MeetingRecord({ member, styles, timelineHref, onOpenTimeline }) {
  const reading = member.reading;
  const heading = reading.topic || reading.heading;
  return h('article', { className: styles.dealSubviewRow, id: recordAnchor(member) },
    h('h4', null, heading), reading.lead && h('p', null, reading.lead),
    h(Qualifications, { member }),
    reading.bullets?.length > 0 && h('details', { className: styles.dealSubviewDetails },
      h('summary', null, 'Full saved detail'), h('ul', null,
        reading.bullets.map((text, index) => h('li', { key: `${index}:${text}` }, text)))),
    member.has_review_issue && h('p', { className: styles.dealSubviewIssue }, 'Flagged draft'),
    h(EventLink, { occurrenceId: member.occurrence_id, returnAnchor: recordAnchor(member),
      timelineHref, onOpenTimeline }));
}

function meetingAnchor(row) {
  return `board-meeting-${row.meeting.occurrence_id}`;
}

function exactDate(timing) {
  if (timing?.state !== 'EXACT_DATE' || !/^\d{4}-\d{2}-\d{2}$/.test(timing.sort_key || '')) {
    return null;
  }
  const date = new Date(`${timing.sort_key}T00:00:00Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== timing.sort_key
    ? null : timing.sort_key;
}

function sameTopicMeetingLabel(label, currentTiming, relatedTiming) {
  const current = exactDate(currentTiming);
  const related = exactDate(relatedTiming);
  const relation = current && related && current !== related
    ? related < current ? 'Earlier saved topic' : 'Later saved topic'
    : 'Same saved topic';
  return `${relation}: ${label}, ${readableDate(relatedTiming)}`;
}

function boardMeetingOverview(rows) {
  return rows.map(row => ({ meetingOccurrenceId: row.meeting.occurrence_id,
    heading: row.meeting.reading.heading, timing: row.group.timing,
    labels: unique([...(row.group.topics || []).map(saved => saved.label),
      ...row.actions.flatMap(member => [member.reading?.topic,
        member.reading?.topic && member.reading?.heading === 'Governance action'
          ? null : member.reading?.heading])]) }))
    .filter(row => row.labels.length > 0);
}

function BoardMeetingsView({ groups = [], complete = false, styles = {},
  onOpenTimeline = null, timelineHref = null, filterState = null,
  onFilterStateChange = null }) {
  const [localFilters, setLocalFilters] = React.useState({ query: '', topic: '' });
  const controlled = filterState && typeof filterState.query === 'string'
    && typeof filterState.topic === 'string';
  const suppliedFilters = controlled ? filterState : localFilters;
  const allRows = boardMeetingRows(groups);
  const topics = unique(allRows.flatMap(row => row.savedTopics));
  const topicIsInvalid = suppliedFilters.topic && !topics.includes(suppliedFilters.topic);
  const filters = React.useMemo(() => topicIsInvalid
    ? { ...suppliedFilters, topic: '' } : suppliedFilters, [suppliedFilters, topicIsInvalid]);
  const { query, topic } = filters;
  function updateFilters(next, allowedTopics) {
    if (typeof window !== 'undefined') writeBoardMeetingFilterState(window, next, allowedTopics);
    if (!controlled) setLocalFilters(next);
    if (typeof onFilterStateChange === 'function') onFilterStateChange(next);
  }
  const rows = boardMeetingRows(groups, { query, topic });
  React.useEffect(() => {
    if (filters === suppliedFilters) return;
    if (typeof window !== 'undefined') writeBoardMeetingFilterState(window, filters, topics);
    if (!controlled) setLocalFilters(filters);
    if (typeof onFilterStateChange === 'function') onFilterStateChange(filters);
  }, [controlled, filters, onFilterStateChange, suppliedFilters, topics]);
  const overview = new Map(boardMeetingOverview(rows).map(row => [row.meetingOccurrenceId, row]));
  return h('section', { className: styles.dealSubview, 'aria-labelledby': 'board-meetings-title' },
    h('header', { className: styles.dealSubviewHeader },
      h('p', { className: styles.dealSubviewEyebrow }, 'Deal record'),
      h('h1', { id: 'board-meetings-title' }, 'Board and committee meetings'),
      h('p', null, 'Saved meeting records keep attendance, discussion, advice and actions separate. Meeting records without a stated type are identified separately.')),
    allRows.length > 0 && h('form', { role: 'search', onSubmit: event => event.preventDefault() },
      h('label', null, 'Search meetings', h('input', { type: 'search', value: query,
        maxLength: 200,
        placeholder: 'Search saved wording, e.g. insufficient, regulatory concerns',
        onChange: event => updateFilters({ ...filters, query: event.target.value }, topics) })),
      h('p', null, 'Search matches all entered words in the saved wording.'),
      h('label', null, 'Saved topic', h('select', { value: topic,
        onChange: event => updateFilters({ ...filters, topic: event.target.value }, topics) },
      h('option', { value: '' }, 'All saved topics'),
      topics.map(value => h('option', { value, key: value }, value))))),
    rows.map(row => h('article', { className: styles.dealSubviewSection,
      id: meetingAnchor(row), key: row.group.group_id },
    h('header', { className: styles.dealSubviewRowHeader },
      h('div', null, h('p', { className: styles.dealSubviewDate }, readableDate(row.group.timing)),
        h('h2', null, row.meeting.reading.heading)),
      row.attendees.length > 0 && h('ul', { className: styles.meetingAttendees,
        'aria-label': 'Attendees' }, row.attendees.map(member => h('li', {
        key: member.occurrence_id, id: recordAnchor(member) },
      h('span', null, member.attendance?.name || member.reading.participants?.join(', '),
        member.attendance?.role ? `, ${member.attendance.role}` : ''), ' ',
      h(EventLink, { occurrenceId: member.occurrence_id, returnAnchor: recordAnchor(member),
        timelineHref, onOpenTimeline, label: 'Sources' }))))),
    overview.has(row.meeting.occurrence_id) && h('p', { 'aria-label': 'Meeting summary' },
      h('strong', null, 'Key saved topics: '),
      overview.get(row.meeting.occurrence_id).labels.join(', ')),
    row.meetingType === 'UNSPECIFIED' && h('p', { className: styles.dealSubviewStatus },
      'Meeting type not stated in the saved heading or summary.'),
    row.meeting.reading.lead && h('p', null, row.meeting.reading.lead),
    h(EventLink, { occurrenceId: row.meeting.occurrence_id, returnAnchor: meetingAnchor(row),
      timelineHref, onOpenTimeline }),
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
          returnAnchor: meetingAnchor(row), label: sameTopicMeetingLabel(related.label,
            row.group.timing, related.timing) }))))))),
    allRows.length > 0 && rows.length === 0 && h('p', {
      className: styles.dealSubviewStatus, role: 'status' },
    'No saved board meetings match these filters.'),
    !complete && h('p', { className: styles.dealSubviewStatus, role: 'status' },
      'More verified board meeting records are loading.'),
    complete && allRows.length === 0 && h('p', {
      className: styles.dealSubviewStatus, role: 'status' },
    'No board meetings are in this saved account.'));
}

module.exports = { BoardMeetingsView, EventLink, boardMeetingOverview, boardMeetingRows,
  meetingType, readBoardMeetingFilterState, sameTopicMeetingLabel,
  writeBoardMeetingFilterState };
