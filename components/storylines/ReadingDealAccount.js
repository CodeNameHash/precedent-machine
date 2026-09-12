'use strict';

const React = require('react');
const { ChronologicalDealAccount, ChronologicalOccurrence, CompactReading, ReadingProjection, readableDate, dealDisplay }
  = require('./ChronologicalDealAccount');
const { loadAllReadingPages } = require('../../lib/client/ordinary-reading-client');
const { ProposalHistory, proposalHistoryRows } = require('./ProposalHistory');
const h = React.createElement;
const EMPTY_FILTER = { bidder: '', event: '', topic: '' };

function scrollToReadingOccurrence(hash, document) {
  let id;
  try { id = decodeURIComponent(hash.slice(1)); } catch { return false; }
  if (!/^occurrence:[a-f0-9]{64}$/.test(id)) return false;
  const target = document.getElementById(id);
  if (!target) return false;
  target.scrollIntoView({ block: 'center' });
  return true;
}

function RelatedHistory({ topic, binding, styles, onClose, onJump }) {
  const [preview, setPreview] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const loading = React.useRef(false);
  const generation = React.useRef(0);
  async function open() {
    if (loading.current) return;
    const current = ++generation.current;
    loading.current = true; setBusy(true); setError('');
    try {
      await loadAllReadingPages({ ...binding,
        filter: topic.key === 'all-proposals' ? { ...EMPTY_FILTER, event: 'Bid' }
          : { ...EMPTY_FILTER, topic: topic.key }, initialPage: preview,
        isCurrent: () => generation.current === current, onPage: setPreview });
    } catch { setError('Related events could not be loaded. Retry.'); }
    finally { loading.current = false; setBusy(false); }
  }
  React.useEffect(() => { void open(); return () => { generation.current += 1; }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const proposals = topic.key === 'all-proposals' || topic.key.startsWith('bids:');
  return h('aside', { className: styles.readingSidebar,
    'aria-label': `Related events: ${topic.label}`, tabIndex: -1,
    onKeyDown: event => { if (event.key === 'Escape') onClose(); } },
  h('header', { className: styles.proposalSidebarHeader }, h('h3', null, topic.label),
    h('button', { type: 'button', onClick: onClose, className: styles.accountTextButton }, 'Close')),
  busy && h('p', { role: 'status' }, 'Loading related events…'),
  error && h('button', { type: 'button', onClick: () => void open(), role: 'alert' }, error),
  proposals && preview && h(ProposalHistory, {
    rows: proposalHistoryRows(preview.groups, topic), styles, onJump }),
  !proposals && preview?.groups.map(group => h('section', { key: group.group_id },
    h('h4', null, readableDate(group.timing)),
    group.members.filter(member => topic.key === 'all-proposals'
      ? member.concept_id === 'bid.proposal'
      : group.topics.find(row => row.key === topic.key)?.occurrence_ids.includes(member.occurrence_id))
      .map(member => h('div', { key: member.occurrence_id },
      h('p', null, member.reading.lead),
      member.reading.bullets.length > 0 && h('ul', null, member.reading.bullets.map((text, i) =>
        h('li', { key: i }, text))))),
    h('a', { href: `#${encodeURIComponent(group.group_id)}`, onClick: event => {
      event.preventDefault(); onJump(group.group_id); } }, 'Jump to event'))));
}

function MeetingCard({ group, renderMember, styles }) {
  const meeting = group.members.find(member => member.concept_id === 'meeting.occurrence');
  const attendees = group.members.filter(member => member.concept_id === 'meeting.attendance');
  const actions = group.members.filter(member => member.concept_id === 'governance.decision');
  const discussions = group.members.filter(member => !['meeting.occurrence', 'meeting.attendance',
    'governance.decision'].includes(member.concept_id));
  function section(label, children) {
    return h('section', { className: styles.meetingSection, 'aria-label': label, key: label },
      h('h3', null, label), h('div', null, children));
  }
  return h(React.Fragment, null,
    h('header', { className: styles.meetingHeading },
      h('h2', { className: styles.meetingTitle },
        h('span', { className: styles.readingCategoryPill }, meeting.reading.heading)),
    attendees.length > 0 && h('div', { className: styles.meetingAttendees, 'aria-label': 'Attendees' },
      attendees.map(member => renderMember(member, h('span', {
        className: styles.readingPill, tabIndex: 0,
        title: member.attendance?.name || member.reading.participants.join(', ') },
      member.attendance?.role
        ? `${member.attendance.role}${/financial/i.test(member.attendance.role)
          && member.attendance.name ? ` (${member.attendance.name})` : ''}`
        : member.attendance?.name || member.reading.participants.join(', ')))))),
    renderMember(meeting, discussions.length === 0 && meeting.reading.lead
        && !/^(?:board\s+)?meeting\.?$/i.test(meeting.reading.lead)
        ? h('p', { className: styles.accountLead }, meeting.reading.lead) : null),
    discussions.length > 0 && section('Discussion', discussions.map(member => renderMember(member))),
    actions.length > 0 && section('Actions', actions.map(member => renderMember(member))));
}

function ReadingEventGroup({ group, styles, draft, readScope, detailLoader, evidenceLoader,
  onOpenInspection, loadComments, saveComment, onToken, onTopic }) {
  const [panel, setPanel] = React.useState(null);
  const [opened, setOpened] = React.useState(false);
  const panelId = `event-review-${group.group_id.split(':').at(-1)}`;
  const anchor = group.members.find(member => member.occurrence_id === group.group_id);
  function renderMember(member, summaryContent) {
    return h('article', { key: member.occurrence_id,
      id: member.occurrence_id === group.group_id ? undefined : member.occurrence_id,
      'data-occurrence-id': member.occurrence_id, className: styles.readingSummary },
    member.has_review_issue && h('p', { className: styles.accountMaterialNotice },
      'This proposal has an unresolved issue. Do not treat it as confirmed. ',
      h('button', { type: 'button', className: styles.accountTextButton,
        onClick: onOpenInspection }, 'See Inspection')),
    summaryContent !== undefined ? summaryContent
      : h(CompactReading, { reading: member.reading, styles,
        onToken: token => onToken(token, member, group) }),
    summaryContent !== null && h(ReadingProjection, {
      reading: { derived_values: member.reading.derived_values }, styles, embedded: true }));
  }
  return h('div', { id: group.group_id, className: styles.readingEvent, 'data-group-id': group.group_id },
    h('div', { className: styles.readingDate },
      h('p', null, readableDate(group.timing)),
      anchor?.reading.relative_time && h('p', { className: styles.accountNote }, anchor.reading.relative_time),
      h('div', { className: styles.dateControls, 'aria-label': 'Event review controls' },
        ['details', 'source', ...(loadComments && saveComment ? ['comments'] : [])].map(value => h('button', { key: value,
          type: 'button', className: styles.accountTextButton,
          'aria-label': `${value[0].toUpperCase() + value.slice(1)}: ${readableDate(group.timing)}, ${group.heading}`,
          'aria-expanded': panel === value, 'aria-controls': panelId,
          onClick: () => { setOpened(true); setPanel(current => current === value ? null : value); } },
        value[0].toUpperCase() + value.slice(1))))),
    h('section', { className: styles.readingGroup },
      group.members.some(member => member.concept_id === 'meeting.occurrence')
        ? h(MeetingCard, { group, renderMember, styles })
        : group.members.map(member => renderMember(member)),
      group.topics.length > 0 && h('div', { className: styles.readingTopics },
        group.topics.map(topic => h('button', { key: topic.key, type: 'button',
          className: styles.accountTextButton, onClick: () => onTopic(topic),
          'aria-label': `Open sidebar: ${topic.label}` }, `${topic.label} · ${topic.group_count}`))),
      opened && h('section', { id: panelId, hidden: panel === null,
        className: styles.eventReviewPanel, 'aria-label': 'Event review' },
        group.members.map((member, index) => h('section', { key: member.occurrence_id },
          h('h4', null, `${group.members.length > 1 ? `${index + 1}. ` : ''}${member.reading.topic || member.reading.heading}`),
          h(ChronologicalOccurrence, { occurrence: member, detailLoader, evidenceLoader,
            readScope, onOpenInspection, styles, draft, loadComments, saveComment,
            embedded: true, compact: true, summaryContent: null, controlledPanel: panel,
            includeAnchor: false }))))));
}

function ReadingDealAccount({ account, jobId, detailLoader, evidenceLoader, onOpenInspection,
  styles, displayMetadata, loadComments, saveComment, initialReadingPage = null }) {
  const [page, setPage] = React.useState(initialReadingPage);
  const [filter, setFilter] = React.useState(EMPTY_FILTER);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [activeTopic, setActiveTopic] = React.useState(null);
  const generation = React.useRef(0);
  const locatedFragment = React.useRef(null);
  const binding = { jobId, accountId: account.ordinary_chronological_account_id,
    snapshotId: account.analysis_snapshot_id, readScope: account.read_scope };
  async function load(nextFilter = filter, more = false, seed = page) {
    const current = ++generation.current;
    setBusy(true); setError('');
    try {
      await loadAllReadingPages({ ...binding, filter: nextFilter,
        initialPage: more ? seed : null,
        isCurrent: () => generation.current === current,
        onPage: next => setPage(next) });
    } catch { if (generation.current === current) setError('The reading page could not be loaded. Retry.'); }
    finally { if (generation.current === current) setBusy(false); }
  }
  React.useEffect(() => {
    locatedFragment.current = null;
    setFilter(EMPTY_FILTER); setPage(initialReadingPage); setActiveTopic(null);
    void load(EMPTY_FILTER, true, initialReadingPage);
    return () => { generation.current += 1; }; },
    [jobId, account.ordinary_chronological_account_id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    function locate() {
      const hash = window.location.hash;
      if (locatedFragment.current !== hash && scrollToReadingOccurrence(hash, document)) {
        locatedFragment.current = hash;
      }
    }
    locate();
    window.addEventListener('hashchange', locate);
    return () => window.removeEventListener('hashchange', locate);
  }, [page]);
  function change(key, value) {
    const next = { ...filter, [key]: value };
    setFilter(next); void load(next);
  }
  const identity = dealDisplay(displayMetadata, 'Deal account');
  const draft = account.coverage.qualification === 'UNQUALIFIED_DRAFT';
  const matchingFilter = page && ['bidder', 'event', 'topic'].every(key => page.filter[key] === filter[key]);
  const partial = account.coverage.source_scope?.whole_filing_complete === false
    || account.coverage.source_scope?.state === 'PARTIAL' || account.coverage.source_gaps_present
    || account.coverage.status !== 'COMPLETE';
  function selectToken(token, member) {
    if (token.kind === 'PARTY') change('bidder', token.text);
    else if (token.kind === 'VALUE') {
      const next = { ...EMPTY_FILTER, event: 'Bid' };
      setFilter(next); void load(next);
      setActiveTopic({ key: 'all-proposals', label: 'All proposals' });
    } else if (token.kind === 'CATEGORY') {
      const event = member.reading.tags.find(value => value !== 'Preliminary');
      if (event) change('event', event);
    }
  }
  function jump(occurrenceId) {
    locatedFragment.current = null;
    window.location.hash = encodeURIComponent(occurrenceId);
    if (!scrollToReadingOccurrence(window.location.hash, document)) {
      setFilter(EMPTY_FILTER); void load(EMPTY_FILTER);
    } else locatedFragment.current = window.location.hash;
  }
  if (!page) return h(ChronologicalDealAccount, { account, busy, error,
    onLoadMore: () => void load(EMPTY_FILTER), detailLoader, evidenceLoader, onOpenInspection,
    styles, displayMetadata, loadComments, saveComment });
  return h('main', { className: `${styles.account} ${styles.readingAccount}`, 'data-testid': 'grouped-deal-account' },
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Deal Storylines'), h('h1', null, identity.title),
      h('p', { className: styles.releaseIdentity }, draft ? 'Machine draft' : 'Reviewed account')),
    h('section', { className: styles.readingStatus, 'aria-label': 'Account status and scope' },
      h('p', null, draft ? 'These machine-proposed events have not been accepted as facts.'
        : 'This saved account contains accepted facts.'),
      partial && h('p', null, 'Source coverage is partial. A missing event does not prove it did not occur.'),
      page && h('p', null, `${page.total_groups} grouped events · ${page.total_records} saved records`)),
    h('section', { className: styles.readingFilters, 'aria-label': 'Filter all events' },
      h('label', null, 'Party', h('select', { value: filter.bidder, disabled: !page,
        onChange: event => change('bidder', event.target.value) },
        h('option', { value: '' }, 'All parties'), page?.filter_options.bidders.map(value =>
          h('option', { key: value, value }, value)))),
      h('label', null, 'Event', h('select', { value: filter.event, disabled: !page,
        onChange: event => change('event', event.target.value) },
        h('option', { value: '' }, 'All events'), page?.filter_options.events.map(value =>
          h('option', { key: value, value }, value === 'Bid' ? 'Proposals' : value)))),
      (filter.bidder || filter.event) && h('button', { type: 'button',
        onClick: () => { setFilter(EMPTY_FILTER); void load(EMPTY_FILTER); } }, 'Clear filters'),
      page && h('p', null, matchingFilter
        ? `${page.matching_groups} matching events across the saved account`
        : 'Updating filters. Previous results remain below.')),
    busy && h('p', { role: 'status' }, `Loading all events${page ? ` (${page.groups.length} of ${page.matching_groups})` : ''}…`),
    error && h('p', { role: 'alert' }, error, ' ', h('button', { type: 'button',
      onClick: () => void load(filter, Boolean(matchingFilter)) }, 'Retry')),
    h('div', { className: activeTopic ? styles.readingWorkspaceWithSidebar : styles.readingWorkspace },
      h('section', { className: styles.readingTimeline, 'aria-label': 'Chronological deal account',
        'aria-busy': busy }, page?.groups.map(group => h(ReadingEventGroup, {
          key: group.group_id, group, styles, draft, readScope: account.read_scope,
          detailLoader, evidenceLoader, onOpenInspection, loadComments, saveComment,
          onToken: selectToken, onTopic: setActiveTopic }))),
      activeTopic && h(RelatedHistory, { key: activeTopic.key, topic: activeTopic, binding,
        styles, onClose: () => setActiveTopic(null), onJump: jump })),
    page?.groups.length === 0 && h('p', null, 'No event matches these filters.'),
    page && !page.next_cursor && h('p', { className: styles.accountNote },
      `All ${page.matching_groups} matching events shown.`));
}

module.exports = { ReadingDealAccount, RelatedHistory, MeetingCard, ReadingEventGroup, scrollToReadingOccurrence };
