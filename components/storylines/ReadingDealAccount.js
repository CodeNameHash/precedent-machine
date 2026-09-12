'use strict';

const React = require('react');
const { ChronologicalDealAccount, ChronologicalOccurrence, readableDate, dealDisplay }
  = require('./ChronologicalDealAccount');
const { loadReadingPage, appendReadingPage } = require('../../lib/client/ordinary-reading-client');
const h = React.createElement;
const EMPTY_FILTER = { bidder: '', event: '', topic: '' };

function RelatedHistory({ topic, binding, styles }) {
  const [preview, setPreview] = React.useState(null);
  const [visible, setVisible] = React.useState(false);
  const [pinned, setPinned] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const loading = React.useRef(false);
  async function open(more = false) {
    setVisible(true);
    if (loading.current || (!more && preview)) return;
    loading.current = true; setBusy(true); setError('');
    try {
      const next = await loadReadingPage({ ...binding,
        filter: { ...EMPTY_FILTER, topic: topic.key }, cursor: more ? preview.next_cursor : null });
      setPreview(more ? appendReadingPage(preview, next) : next);
    } catch { setError('Related events could not be loaded. Retry.'); }
    finally { loading.current = false; setBusy(false); }
  }
  return h('span', { className: styles.readingTopic,
    onBlur: event => { if (!pinned && !event.currentTarget.contains(event.relatedTarget)) setVisible(false); },
    onMouseLeave: () => { if (!pinned) setVisible(false); } },
  h('button', { type: 'button', className: styles.accountTextButton,
    onMouseEnter: () => void open(), onFocus: () => void open(),
    onClick: () => { setPinned(true); void open(); }, 'aria-expanded': visible,
    'aria-label': `Related events: ${topic.label}` }, `${topic.label} · ${topic.group_ids.length}`),
  visible && h('aside', { className: pinned ? styles.readingSidebar : styles.readingPopover,
    'aria-label': `Related events: ${topic.label}`, tabIndex: -1,
    onKeyDown: event => { if (event.key === 'Escape') { setPinned(false); setVisible(false); } } },
  h('button', { type: 'button', onClick: () => { setPinned(false); setVisible(false); },
    className: styles.accountTextButton }, 'Close'),
  h('h3', null, topic.label),
  h('p', { className: styles.accountNote },
    'Related saved disclosures. This does not establish that an issue was resolved.'),
  busy && h('p', { role: 'status' }, 'Loading related events…'),
  error && h('button', { type: 'button', onClick: () => void open(), role: 'alert' }, error),
  preview?.groups.map(group => h('section', { key: group.group_id },
    h('h4', null, readableDate(group.timing)),
    group.members.filter(member => topic.occurrence_ids.includes(member.occurrence_id))
      .map(member => h('div', { key: member.occurrence_id },
      h('p', null, member.reading.lead),
      member.reading.bullets.length > 0 && h('ul', null, member.reading.bullets.map((text, i) =>
        h('li', { key: i }, text))))))),
  preview?.next_cursor && h('button', { type: 'button', disabled: busy,
    onClick: () => void open(true) }, 'Load earlier or later events')));
}

function ReadingDealAccount({ account, jobId, detailLoader, evidenceLoader, onOpenInspection,
  styles, displayMetadata, loadComments, saveComment, initialReadingPage = null }) {
  const [page, setPage] = React.useState(initialReadingPage);
  const [filter, setFilter] = React.useState(EMPTY_FILTER);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  const binding = { jobId, accountId: account.ordinary_chronological_account_id,
    snapshotId: account.analysis_snapshot_id, readScope: account.read_scope };
  async function load(nextFilter = filter, more = false) {
    const current = ++generation.current;
    setBusy(true); setError('');
    try {
      const next = await loadReadingPage({ ...binding, filter: nextFilter,
        cursor: more ? page.next_cursor : null });
      if (generation.current !== current) return;
      setPage(more ? appendReadingPage(page, next) : next);
    } catch { if (generation.current === current) setError('The reading page could not be loaded. Retry.'); }
    finally { if (generation.current === current) setBusy(false); }
  }
  React.useEffect(() => { if (!initialReadingPage) void load(EMPTY_FILTER); return () => { generation.current += 1; }; },
    [jobId, account.ordinary_chronological_account_id]); // eslint-disable-line react-hooks/exhaustive-deps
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
  if (!page) return h(ChronologicalDealAccount, { account, busy, error,
    onLoadMore: () => void load(EMPTY_FILTER), detailLoader, evidenceLoader, onOpenInspection,
    styles, displayMetadata, loadComments, saveComment });
  return h('main', { className: styles.account, 'data-testid': 'grouped-deal-account' },
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Deal Storylines'), h('h1', null, identity.title),
      h('p', { className: styles.releaseIdentity }, draft ? 'Machine draft' : 'Reviewed account')),
    h('section', { className: styles.readingStatus, 'aria-label': 'Account status and scope' },
      h('p', null, draft ? 'These machine-proposed events have not been accepted as facts.'
        : 'This saved account contains accepted facts.'),
      partial && h('p', null, 'Source coverage is partial. A missing event does not prove it did not occur.'),
      page && h('p', null, `${page.total_groups} grouped events · ${page.total_records} saved records`)),
    h('section', { className: styles.readingFilters, 'aria-label': 'Filter all events' },
      h('label', null, 'Bidder', h('select', { value: filter.bidder, disabled: !page,
        onChange: event => change('bidder', event.target.value) },
        h('option', { value: '' }, 'All bidders'), page?.filter_options.bidders.map(value =>
          h('option', { key: value, value }, value)))),
      h('label', null, 'Event', h('select', { value: filter.event, disabled: !page,
        onChange: event => change('event', event.target.value) },
        h('option', { value: '' }, 'All events'), page?.filter_options.events.map(value =>
          h('option', { key: value, value }, value)))),
      (filter.bidder || filter.event) && h('button', { type: 'button',
        onClick: () => { setFilter(EMPTY_FILTER); void load(EMPTY_FILTER); } }, 'Clear filters'),
      page && h('p', null, matchingFilter
        ? `${page.matching_groups} matching events across the saved account`
        : 'Updating filters. Previous results remain below.')),
    busy && h('p', { role: 'status' }, 'Loading events…'),
    error && h('p', { role: 'alert' }, error, ' ', h('button', { type: 'button',
      onClick: () => void load(filter) }, 'Retry')),
    h('section', { className: styles.readingTimeline, 'aria-label': 'Chronological deal account',
      'aria-busy': busy }, page?.groups.map(group => h('div', { key: group.group_id,
      className: styles.readingEvent, 'data-group-id': group.group_id },
    h('div', { className: styles.readingDate }, h('p', null, readableDate(group.timing)),
      group.members.find(member => member.occurrence_id === group.group_id)?.reading.relative_time
        && h('p', { className: styles.accountNote }, group.members.find(member =>
          member.occurrence_id === group.group_id).reading.relative_time)),
    h('details', { className: styles.readingGroup, open: true },
      h('summary', null, group.heading,
        h('span', { className: styles.readingTags }, group.tags.map(tag =>
          h('span', { key: tag }, tag)))),
      group.members.length > 1 && h('p', { className: styles.accountNote },
        'Related records from this event. Comments remain attached to each original item.'),
      group.members.map(member => h(ChronologicalOccurrence, { key: member.occurrence_id,
        occurrence: member, detailLoader, evidenceLoader, readScope: account.read_scope,
        onOpenInspection, styles, draft, loadComments, saveComment, embedded: true })),
      group.topics.length > 0 && h('div', { className: styles.readingTopics },
        h('p', { className: styles.accountNote }, 'Related events: hover to preview, click to keep open.'),
        group.topics.map(topic => h(RelatedHistory, { key: topic.key, topic, binding, styles }))))))),
    page?.groups.length === 0 && h('p', null, 'No event matches these filters.'),
    page?.next_cursor && h('div', { className: styles.accountPageEnd },
      h('p', null, `Showing ${page.groups.length} of ${page.matching_groups} matching events.`),
      h('button', { type: 'button', className: styles.loadButton, disabled: busy,
        onClick: () => void load(filter, true) }, 'Load next events')));
}

module.exports = { ReadingDealAccount, RelatedHistory };
