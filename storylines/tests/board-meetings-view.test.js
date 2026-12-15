'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => key
}); };
const { BoardMeetingsView, boardMeetingRows, readBoardMeetingFilterState,
  writeBoardMeetingFilterState }
  = require('../components/storylines/BoardMeetingsView');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');
const { projectOrdinaryEventAccount } = require('../lib/storylines/ordinary-event-account');
const recorded = require('./fixtures/phase2-recorded-metsera-batch13-governance-observations.json');

const styles = new Proxy({}, { get: (_target, key) => key });
const occurrenceId = character => `occurrence:${character.repeat(64)}`;

function renderBoardEffects(props) {
  const originalState = React.useState;
  const originalEffect = React.useEffect;
  const originalMemo = React.useMemo;
  const effects = [];
  React.useState = initial => [typeof initial === 'function' ? initial() : initial, () => {}];
  React.useEffect = effect => { effects.push(effect); };
  React.useMemo = value => value();
  try {
    const tree = BoardMeetingsView(props);
    effects.forEach(effect => effect());
    return tree;
  } finally {
    React.useState = originalState;
    React.useEffect = originalEffect;
    React.useMemo = originalMemo;
  }
}

function elementNodes(node) {
  if (!React.isValidElement(node)) return [];
  return [node, ...React.Children.toArray(node.props.children).flatMap(elementNodes)];
}

function projectedMember(character, candidate, extra = {}) {
  const account = projectOrdinaryEventAccount(candidate.concept_id, candidate.value);
  return { occurrence_id: occurrenceId(character), concept_id: candidate.concept_id,
    reading: projectReadingRecord(candidate), qualifiers: account.qualifiers,
    has_review_issue: false, ...extra };
}

function metseraMeetingGroup() {
  const request = recorded.recorded_batches[0].completed_model_record.request;
  const meeting = request.reference_candidates.find(row => row.concept_id === 'meeting.occurrence');
  const advice = request.candidates.find(row => row.concept_id === 'adviser.advice');
  assert.ok(meeting); assert.ok(advice);
  const actions = recorded.candidates.filter(row => row.value.decision_date === '2025-08-12');
  return { group_id: occurrenceId('1'),
    timing: { state: 'EXACT_DATE', label: '2025-08-12', sort_key: '2025-08-12' },
    members: [projectedMember('1', meeting), {
      occurrence_id: occurrenceId('2'), concept_id: 'meeting.attendance',
      reading: { heading: 'Meeting attendance', lead: null, bullets: [],
        participants: ['members of Metsera management'], topic: null },
      attendance: { name: 'members of Metsera management', role: 'Metsera management' },
      qualifiers: [], has_review_issue: false
    }, projectedMember('3', advice), ...actions.map((candidate, index) =>
      projectedMember(String(index + 4), candidate))],
    topics: actions.map(candidate => ({ key: `saved:${candidate.value.subject}`,
      label: candidate.value.subject, group_count: 1,
      occurrence_ids: [occurrenceId(String(actions.indexOf(candidate) + 4))] })) };
}

function timelineHref(id) {
  return `/storylines/deals/transaction%3Atest?job_id=job&storyline_release_id=release&view=account#${
    encodeURIComponent(id)}`;
}

test('board meeting rows preserve actual Metsera advice, actions, conditions and attendees', () => {
  const group = metseraMeetingGroup();
  const [row] = boardMeetingRows([group]);
  assert.equal(row.meeting.occurrence_id, occurrenceId('1'));
  assert.deepEqual(row.attendees.map(item => item.attendance.name),
    ['members of Metsera management']);
  assert.equal(row.advice.length, 1);
  assert.equal(row.actions.length, 5);
  assert.ok(row.actions.some(item => item.reading.lead.includes(
    'meaningful commitments from Party 2')));
  assert.ok(row.actions.some(item => item.qualifiers.some(qualifier =>
    qualifier.text === 'If the Board would agree to exclusivity at all')));
  assert.ok(row.savedTopics.includes('Length of potential exclusivity with Party 2'));
});

test('board view renders compact meeting detail with a source return for each saved record', () => {
  const group = metseraMeetingGroup();
  const html = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [group], complete: true, styles, timelineHref }));
  assert.match(html, /Board and committee meetings/);
  assert.match(html, /insufficient, regulatory concerns/);
  assert.match(html, /Search matches all entered words in the saved wording/);
  assert.match(html, /<header[^>]*dealSubviewRowHeader[^>]*>.*aria-label="Attendees".*<\/header>/s);
  assert.doesNotMatch(html, /<h3>Attendees<\/h3>/);
  assert.match(html, /members of Metsera management/);
  assert.match(html, /Advice and discussion/);
  assert.match(html, /August 11 Party 2 Open Items/);
  assert.match(html, /Actions and decisions/);
  assert.match(html, /Length of potential exclusivity with Party 2/);
  assert.match(html, /If the Board would agree to exclusivity at all/);
  assert.match(html, /Return to event and sources/);
  for (const member of group.members) {
    assert.match(html, new RegExp(`view=account#${encodeURIComponent(member.occurrence_id)}`));
  }
});

test('search and topic filters use only text present in saved meeting records', () => {
  const group = metseraMeetingGroup();
  assert.equal(boardMeetingRows([group], { query: 'clinical trial-related risk' }).length, 1);
  assert.equal(boardMeetingRows([group], { query: 'risk clinical' }).length, 1);
  assert.equal(boardMeetingRows([group], { query: 'clinical, risk' }).length, 1);
  assert.equal(boardMeetingRows([group], { query: 'not in the saved meeting' }).length, 0);
  assert.equal(boardMeetingRows([group], {
    topic: 'Length of potential exclusivity with Party 2' }).length, 1);
  assert.equal(boardMeetingRows([group], { topic: 'length of potential exclusivity with Party 2' })
    .length, 0);
});

test('board filters round-trip through one bounded meetings URL', () => {
  const calls = [];
  const windowObject = {
    location: { href: 'https://example.test/deal?job_id=job&view=meetings' },
    history: { state: { marker: 1 }, replaceState(state, title, href) {
      calls.push({ state, title, href }); this.state = state;
      windowObject.location.href = `https://example.test${href}`;
    } }
  };
  const allowed = ['CVR efforts'];
  assert.equal(writeBoardMeetingFilterState(windowObject,
    { query: 'clinical risk', topic: 'CVR efforts' }, allowed), true);
  assert.match(calls[0].href, /meeting_query=clinical\+risk/);
  assert.match(calls[0].href, /meeting_topic=CVR\+efforts/);
  assert.equal(calls[0].state.url, calls[0].href);
  assert.equal(calls[0].state.as, calls[0].href);
  assert.deepEqual(readBoardMeetingFilterState(windowObject, allowed),
    { query: 'clinical risk', topic: 'CVR efforts' });
  assert.equal(writeBoardMeetingFilterState(windowObject, { query: '', topic: '' }, allowed), true);
  assert.doesNotMatch(calls[1].href, /meeting_(?:query|topic)/);
  assert.equal(writeBoardMeetingFilterState(windowObject,
    { query: 'x'.repeat(201), topic: '' }, allowed), false);
  windowObject.history.replaceState = () => { throw new Error('HISTORY_UNAVAILABLE'); };
  assert.equal(writeBoardMeetingFilterState(windowObject,
    { query: 'clinical', topic: '' }, allowed), false);
  windowObject.location.href = 'https://example.test/deal?view=meetings&meeting_topic=Other';
  assert.deepEqual(readBoardMeetingFilterState(windowObject, allowed), { query: '', topic: '' });
  windowObject.location.href = 'https://example.test/deal?view=meetings&meeting_query=a&meeting_query=b';
  assert.deepEqual(readBoardMeetingFilterState(windowObject, allowed), { query: '', topic: '' });
});

test('board filter effects clear an unknown bookmark and survive unavailable history', () => {
  const group = metseraMeetingGroup();
  const changes = [];
  renderBoardEffects({ groups: [group], complete: true, styles, timelineHref,
    filterState: { query: 'clinical', topic: 'Unknown topic' },
    onFilterStateChange: value => changes.push(value) });
  assert.deepEqual(changes, [{ query: 'clinical', topic: '' }]);

  const priorWindow = global.window;
  global.window = { location: { href: 'https://example.test/deal?view=meetings' },
    history: { replaceState() { throw new Error('HISTORY_UNAVAILABLE'); } } };
  try {
    const tree = renderBoardEffects({ groups: [group], complete: true, styles, timelineHref,
      filterState: { query: '', topic: '' },
      onFilterStateChange: value => changes.push(value) });
    const input = elementNodes(tree).find(node => node.type === 'input' && node.props.type === 'search');
    input.props.onChange({ target: { value: 'regulatory risk' } });
  } finally { global.window = priorWindow; }
  assert.deepEqual(changes.at(-1), { query: 'regulatory risk', topic: '' });
});

test('exact shared topics are labelled without an inferred sequence or outcome', () => {
  const first = metseraMeetingGroup();
  const second = structuredClone(first);
  second.group_id = occurrenceId('a');
  second.timing = { state: 'EXACT_DATE', label: '2025-08-13', sort_key: '2025-08-13' };
  second.members = second.members.map((member, index) => ({ ...member,
    occurrence_id: occurrenceId(String.fromCharCode('a'.charCodeAt(0) + index)) }));
  const shared = { key: 'saved:CVR efforts', label: 'CVR efforts', group_count: 2 };
  first.topics = [{ ...shared, occurrence_ids: [first.members[3].occurrence_id] }];
  second.topics = [{ ...shared, occurrence_ids: [second.members[3].occurrence_id] }];
  const html = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [first, second], complete: true, styles, timelineHref }));
  assert.match(html, /Same saved topic/);
  assert.match(html, /Later saved topic: CVR efforts, Aug 13, 2025/);
  assert.match(html, /Earlier saved topic: CVR efforts, Aug 12, 2025/);
  assert.match(html, /CVR efforts/);
  assert.match(html, new RegExp(`view=account#${encodeURIComponent(second.members[0].occurrence_id)}`));
  assert.ok(html.includes(`id="board-meeting-${second.members[0].occurrence_id}"`));
  assert.doesNotMatch(html, /earlier meeting|later meeting|continued|resolved|superseded/i);
});

test('explicit management meetings are excluded and unspecified meetings are labelled separately', () => {
  const board = metseraMeetingGroup();
  const management = structuredClone(board);
  management.group_id = occurrenceId('d');
  management.members[0] = { ...management.members[0], occurrence_id: occurrenceId('d'),
    reading: { ...management.members[0].reading, heading: 'Management meeting',
      lead: 'Management discussed the Board response with Party 1.' } };
  const unspecified = structuredClone(board);
  unspecified.group_id = occurrenceId('e');
  unspecified.members[0] = { ...unspecified.members[0], occurrence_id: occurrenceId('e'),
    reading: { ...unspecified.members[0].reading, heading: 'Meeting', lead: null } };
  const rows = boardMeetingRows([board, management, unspecified]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.meetingType), ['BOARD_OR_COMMITTEE', 'UNSPECIFIED']);
  const html = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [board, management, unspecified], complete: true, styles, timelineHref }));
  assert.doesNotMatch(html, /Management discussed the Board response with Party 1/);
  assert.match(html, /Meeting type not stated in the saved heading or summary/);
});

test('board view distinguishes loading, filtered-empty and complete-empty states', () => {
  const loading = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [], styles }));
  assert.match(loading, /More verified board meeting records are loading/);
  const empty = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [], complete: true, styles }));
  assert.match(empty, /No board meetings are in this saved account/);
});

test('detail grid cannot expand past its available page width', () => {
  const css = fs.readFileSync(path.join(__dirname,
    '../components/storylines/DealSubview.module.css'), 'utf8');
  assert.match(css, /\.dealSubview\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s);
  assert.match(css, /\.dealSubview\s+label\s*\{[^}]*display:\s*grid/s);
  assert.match(css, /\.dealSubview\s+:is\(input,\s*select\)\s*\{[^}]*max-width:\s*100%/s);
  assert.match(css, /\.meetingAttendees\s*\{[^}]*flex-wrap:\s*wrap/s);
});
