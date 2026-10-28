'use strict';

const React = require('react');
const { ChronologicalDealAccount, ChronologicalOccurrence, CompactReading, ReadingProjection, readableDate, dealDisplay,
  appendChronologicalOccurrencePage, activateRelatedHistoryPreview,
  deactivateRelatedHistoryPreview }
  = require('./ChronologicalDealAccount');
const { loadAllReadingPages, loadReadingPage }
  = require('../../lib/client/ordinary-reading-client');
const { ProposalHistory, proposalHistoryRows, isStructuralProposalIntroduction } = require('./ProposalHistory');
const { InspectionIssueDetail } = require('./InspectionIssueDetail');
const { OrdinaryLawyerTimeline } = require('./OrdinaryLawyerTimeline');
const h = React.createElement;
const EMPTY_FILTER = { bidder: '', event: '', topic: '' };
const MAX_HISTORY_PREVIEWS = 6;

function withHistoryPreview(current, key, preview) {
  return Object.fromEntries([...Object.entries(current).filter(([saved]) => saved !== key),
    [key, preview]].slice(-MAX_HISTORY_PREVIEWS));
}

function relatedTopic(member, group) {
  return group.topics.find(topic => topic.key.startsWith('bids:')
    && topic.occurrence_ids.includes(member.occurrence_id)) || null;
}

function relatedPreviewRows(page, topic) {
  if (!page) return [];
  return page.groups.flatMap(group => {
    const ids = new Set(group.topics.find(row => row.key === topic.key)?.occurrence_ids || []);
    return group.members.filter(member => ids.has(member.occurrence_id)).map(member => ({
      date: readableDate(group.timing), text: member.reading.lead || member.reading.heading,
      unresolved: member.has_review_issue === true, unknown: member.scope_unknown === true
    }));
  }).slice(0, 3);
}

function loadRelatedHistoryPreview(binding, topic, loader = loadReadingPage) {
  return loader({ ...binding,
    filter: topic.key === 'all-proposals' ? { ...EMPTY_FILTER, event: 'Bid' }
      : { ...EMPTY_FILTER, topic: topic.key }, cursor: null });
}

function relatedPreview(topic, group, savedPreview = null) {
  if (!topic) return null;
  const rows = relatedPreviewRows(savedPreview?.page, topic);
  return { label: topic.label, group_count: topic.group_count,
    unresolved: group.members.some(member => topic.occurrence_ids.includes(member.occurrence_id)
      && member.has_review_issue) || rows.some(row => row.unresolved), rows };
}

function RelatedHistoryTrigger({ topic, group, styles, onOpen, savedPreview, onPreview }) {
  const preview = relatedPreview(topic, group, savedPreview);
  const count = `${preview.group_count} saved event${preview.group_count === 1 ? '' : 's'}`;
  const warning = preview.unresolved ? ' Some items need review.' : '';
  const previewId = `related-history-${group.group_id.split(':').at(-1)}-${
    topic.key.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
  return h('button', { type: 'button', className: `${styles.accountTextButton} ${
    styles.readingHistoryTrigger}`, onClick: event => {
    deactivateRelatedHistoryPreview(event.currentTarget);
    onOpen(topic);
  },
  onMouseEnter: event => {
    activateRelatedHistoryPreview(event.currentTarget, 'hover');
    onPreview(topic);
  },
  onMouseLeave: event => {
    deactivateRelatedHistoryPreview(event.currentTarget, 'hover');
    event.currentTarget.removeAttribute('data-history-dismissed');
  },
  onFocus: event => {
    activateRelatedHistoryPreview(event.currentTarget, 'focus');
    onPreview(topic);
  },
  onBlur: event => deactivateRelatedHistoryPreview(event.currentTarget, 'focus'),
  onKeyDown: event => {
    if (event.key === 'Escape') {
      event.currentTarget.setAttribute('data-history-dismissed', 'true');
      event.currentTarget.blur();
    }
  },
  'aria-describedby': previewId,
  'aria-label': `Open sidebar: ${topic.label}. ${topic.label}, ${count}.${warning} Click to open and pin the full history sidebar.` },
  `${topic.label} · ${topic.group_count}`,
  h('span', { id: previewId, role: 'tooltip', className: styles.readingHistoryPreview },
    h('strong', null, `${topic.label} · ${count}`),
    preview.rows.length > 0 ? preview.rows.map((row, ordinal) => h('span', {
      key: ordinal, className: styles.readingHistoryRow }, h('time', null, row.date), ' ',
    row.unknown && 'Section not confirmed: ', row.unresolved && 'Unconfirmed: ', row.text))
      : h('span', null, savedPreview?.state === 'ERROR'
        ? 'Saved history could not be loaded. Focus again to retry.'
        : savedPreview?.state === 'LOADING' ? 'Loading saved history…'
          : 'Move here to load the saved history.'),
    warning && h('span', null, warning.trim())));
}

function backgroundDetailLoader(loader, binding, includedRecordIds) {
  const allowed = new Set(includedRecordIds || []);
  return async ({ occurrenceId, cursor = null }) => {
    if (!Array.isArray(includedRecordIds) || allowed.size !== includedRecordIds.length
      || cursor !== null) throw new Error('BACKGROUND_DETAIL_SCOPE_INVALID');
    let body = await loader({ occurrenceId, cursor: null });
    let page = body?.result;
    if (!page || page.ordinary_chronological_account_id !== binding.accountId
      || page.analysis_snapshot_id !== binding.snapshotId
      || JSON.stringify(page.read_scope) !== JSON.stringify(binding.readScope)
      || page.occurrence_id !== occurrenceId || page.cursor !== null || page.start_ordinal !== 0) {
      throw new Error('BACKGROUND_DETAIL_SCOPE_INVALID');
    }
    const cursors = new Set();
    while (page.next_cursor) {
      if (cursors.has(page.next_cursor)) throw new Error('BACKGROUND_DETAIL_SCOPE_INVALID');
      cursors.add(page.next_cursor);
      const next = await loader({ occurrenceId, cursor: page.next_cursor });
      page = appendChronologicalOccurrencePage(page, next.result);
    }
    const records = page.records.filter(record => allowed.has(record.record_id));
    if (records.length === 0) throw new Error('BACKGROUND_DETAIL_SCOPE_INVALID');
    return { ...body, result: { ...page, records, total_records: records.length } };
  };
}

function scrollToReadingOccurrence(hash, document) {
  let id;
  try { id = decodeURIComponent(hash.slice(1)); } catch { return false; }
  if (!/^occurrence:[a-f0-9]{64}$/.test(id)) return false;
  const target = document.getElementById(id);
  if (!target) return false;
  for (let ancestor = target.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.tagName === 'DETAILS') ancestor.open = true;
  }
  target.scrollIntoView({ block: 'center' });
  return true;
}

function RelatedHistory({ topic, binding, styles, onClose, onJump }) {
  const [preview, setPreview] = React.useState(topic.preview || null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const loading = React.useRef(false);
  const generation = React.useRef(0);
  async function open() {
    if (loading.current) return;
    const current = ++generation.current;
    loading.current = true; setBusy(true); setError('');
    try {
      const seededPreview = preview || await topic.previewPromise?.catch(() => null) || null;
      if (generation.current !== current) return;
      if (seededPreview) setPreview(seededPreview);
      await loadAllReadingPages({ ...binding,
        filter: topic.key === 'all-proposals' ? { ...EMPTY_FILTER, event: 'Bid' }
          : { ...EMPTY_FILTER, topic: topic.key }, initialPage: seededPreview,
        isCurrent: () => generation.current === current, onPage: setPreview });
    } catch {
      if (generation.current === current) setError('Related events could not be loaded. Retry.');
    } finally {
      loading.current = false;
      if (generation.current === current) setBusy(false);
    }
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
  function attendee(member) {
    const name = member.attendance?.name || member.reading.participants.join(', ');
    const role = member.attendance?.role;
    const label = role
      ? `${role}${/financial/i.test(role) && member.attendance?.name ? ` (${member.attendance.name})` : ''}`
      : name;
    return renderMember(member, h('span', { className: styles.readingPill,
      tabIndex: 0, title: name }, label));
  }
  const count = (number, singular) => `${number} ${singular}${number === 1 ? '' : 's'}`;
  const disclosureItems = [discussions.length && count(discussions.length, 'discussion')].filter(Boolean);
  const disclosureLabel = `Meeting details: ${disclosureItems.join(', ')
    .replace(/, ([^,]+)$/, ' and $1')}`;
  const hasDetail = disclosureItems.length > 0;
  return h(React.Fragment, null,
    h('header', { className: styles.meetingHeading },
      h('h2', { className: styles.meetingTitle },
        h('span', { className: styles.readingCategoryPill }, meeting.reading.heading)),
      attendees.length > 0 && h('div', { className: styles.meetingAttendees,
        role: 'group', 'aria-label': 'Attendees' }, attendees.map(attendee))),
    renderMember(meeting, discussions.length === 0 && meeting.reading.lead
        && !/^(?:board\s+)?meeting\.?$/i.test(meeting.reading.lead)
        ? h('p', { className: styles.accountLead }, meeting.reading.lead) : null),
    actions.length > 0 && section('Determinations', actions.map(member => renderMember(member))),
    hasDetail && h('details', { className: styles.meetingMore },
      h('summary', null, disclosureLabel),
      section('Discussion', discussions.map(member => renderMember(member)))));
}

function BidEconomics({ members, styles }) {
  if (members.length === 0) return null;
  return h('div', { className: styles.bidEconomics, role: 'group',
    'aria-label': 'Bid economics' }, members.map(member => {
    const calculation = member.reading.compact.calculation;
    return h('div', { className: styles.bidEconomicsItem, key: member.occurrence_id },
      h('span', { className: styles.bidEconomicValue },
        h('strong', null, calculation.kind === 'PREMIUM'
          ? 'Premium' : member.reading.heading), ' ', calculation.display),
      calculation.subject && h('small', null, calculation.subject),
      calculation.conditions?.length > 0 && h('ul', null,
        calculation.conditions.map((condition, index) => h('li', { key: index }, condition))));
  }));
}

function eventKind(group) {
  if (group.members.some(member => member.concept_id === 'meeting.occurrence')) return 'board';
  if (group.members.some(member => member.concept_id === 'bid.proposal')) return 'proposal';
  if (group.members.some(member => /\bNDA\b/i.test(member.reading?.heading || member.heading || ''))) return 'nda';
  return 'event';
}

function targetFirstNdaReading(reading) {
  if (!reading?.compact) return reading;
  const summary = reading.compact.sections.find(section => section.kind === 'SUMMARY');
  const category = summary?.tokens?.find(token => token.kind === 'CATEGORY');
  const parties = summary?.tokens?.filter(token => token.kind === 'PARTY') || [];
  const company = parties.find(token => token.role === 'COMPANY');
  const counterparties = parties.filter(token => token !== company);
  if (!category || !company || counterparties.length === 0) return reading;
  const partyTokens = [company, ...counterparties].flatMap((token, index) => [
    index > 0 && { kind: 'TEXT', text: '/' }, token
  ].filter(Boolean));
  return { ...reading, compact: { ...reading.compact,
    sections: reading.compact.sections.map(section => section === summary
      ? { ...section, tokens: [category, ...partyTokens] } : section) } };
}

function sourceLink(group, childId) {
  return group.summary_links?.find(link => link.child_occurrence_id === childId) || null;
}

function contactListReading(anchor, group) {
  const links = group.summary_links?.filter(link => link.anchor_occurrence_id === anchor.occurrence_id
    && link.basis === 'EXPLICIT_EACH_OF_CONTACT_LIST') || [];
  if (links.length === 0) return null;
  const ids = new Set([anchor.occurrence_id, ...links.map(link => link.child_occurrence_id)]);
  const members = group.members.filter(member => ids.has(member.occurrence_id));
  const participantLists = members.map(member => member.reading.participants || []);
  const common = new Set(participantLists[0]?.filter(name => participantLists
    .every(list => list.includes(name))) || []);
  if (common.size === 0) return null;
  const memberParties = participantLists.map(list => list.filter(name => !common.has(name)));
  if (memberParties.some(list => list.length !== 1)
    || new Set(memberParties.flat()).size !== members.length) return null;
  const parties = memberParties.flat().sort((left, right) => left.localeCompare(right, 'en', {
    numeric: true, sensitivity: 'base' }));
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const purposes = members.map((member, index) => String(member.reading.topic || '').replace(
    new RegExp(`^${escape(memberParties[index][0])}(?:'s|’s)\\s+`, 'i'), ''));
  if (!purposes[0] || !purposes.every(value => value === purposes[0])) return null;
  const partyTokens = parties.flatMap((party, index) => [
    index > 0 && { kind: 'TEXT', text: index === parties.length - 1 ? 'and' : ',' },
    { kind: 'PARTY', text: party, role: 'COUNTERPARTY' }
  ].filter(Boolean));
  const commonTokens = [...common].flatMap((party, index) => [
    index > 0 && { kind: 'TEXT', text: 'and' },
    { kind: 'PARTY', text: party, role: 'PARTICIPANT' }
  ].filter(Boolean));
  return { ...anchor.reading, compact: { ...anchor.reading.compact,
    sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Contact' }, ...commonTokens, { kind: 'TEXT', text: 'with' }, ...partyTokens,
    { kind: 'TEXT', text: 'about' }, { kind: 'DETAIL', text: purposes[0] }
  ] }, ...(anchor.reading.compact?.sections || []).filter(section => section.kind !== 'SUMMARY')] } };
}

function ReadingEventGroup({ group, styles, draft, readScope, detailLoader, evidenceLoader,
  inspectionLoader, onOpenInspection, loadComments, saveComment, onToken, onTopic,
  onPreviewTopic = () => {}, historyPreviews = {}, sourceContext = false,
  backgroundDisclosure = false, sourcePurposeLoader = null, sourcePurposeScopeKey = null }) {
  const [panel, setPanel] = React.useState(null);
  const [reviewOccurrenceId, setReviewOccurrenceId] = React.useState(null);
  const [issue, setIssue] = React.useState({ occurrenceId: null, state: 'idle', records: [] });
  const [opened, setOpened] = React.useState(false);
  const issueRequest = React.useRef(0);
  const panelId = `event-review-${group.group_id.split(':').at(-1)}`;
  const anchor = group.members.find(member => member.occurrence_id === group.group_id);
  const contactSummary = anchor && contactListReading(anchor, group);
  const kind = backgroundDisclosure ? 'adviser-background' : eventKind(group);
  const proposals = group.members.filter(member => member.concept_id === 'bid.proposal');
  const groupedCalculations = kind === 'proposal' && proposals.length === 1
    && proposals[0].occurrence_id === group.group_id
    ? group.members.filter(member => member.concept_id === 'process.consideration_calculation'
      && member.reading?.compact?.calculation) : [];
  const foldedCalculationIds = new Set(groupedCalculations.map(member => member.occurrence_id));
  async function openIssue(member) {
    const request = ++issueRequest.current;
    setOpened(true); setReviewOccurrenceId(member.occurrence_id); setPanel('issue');
    setIssue({ occurrenceId: member.occurrence_id, state: 'loading', records: [] });
    try {
      const result = await inspectionLoader({ occurrenceId: member.occurrence_id,
        expectedRecordCount: member.record_count });
      if (request !== issueRequest.current) return;
      if (result.occurrence_id !== member.occurrence_id) throw new Error('INSPECTION_SCOPE_INVALID');
      setIssue({ occurrenceId: member.occurrence_id, state: 'ready', records: result.records });
    } catch {
      if (request === issueRequest.current) setIssue({ occurrenceId: member.occurrence_id,
        state: 'error', records: [] });
    }
  }
  function openMemberDetails(member) {
    issueRequest.current += 1; setOpened(true);
    setIssue({ occurrenceId: null, state: 'idle', records: [] });
    setReviewOccurrenceId(member.occurrence_id); setPanel('details');
  }
  function renderMember(member, summaryContent) {
    const linked = sourceLink(group, member.occurrence_id);
    const linkedDuplicate = linked && ((contactSummary
      && linked.basis === 'EXPLICIT_EACH_OF_CONTACT_LIST')
      || ['EXACT_CONTACT_NEGOTIATION_DUPLICATE', 'EXACT_REVISED_PROPOSAL_RECORD']
        .includes(linked.basis));
    if (summaryContent === undefined && linkedDuplicate) summaryContent = null;
    if (summaryContent === undefined && contactSummary && member === anchor) {
      summaryContent = h(CompactReading, { reading: contactSummary, styles,
        onToken: token => onToken(token, member, group),
        previewForToken: token => token.kind === 'VALUE'
          ? relatedPreview(relatedTopic(member, group), group,
            historyPreviews[relatedTopic(member, group)?.key]) : null,
        onPreviewToken: () => {
          const topic = relatedTopic(member, group); if (topic) onPreviewTopic(topic);
        },
        previewIdPrefix: member.occurrence_id,
        onOpenDetails: () => openMemberDetails(member) });
    }
    const reading = kind === 'nda' ? targetFirstNdaReading(member.reading) : member.reading;
    return h('article', { key: member.occurrence_id,
      id: member.occurrence_id === group.group_id ? undefined : member.occurrence_id,
      'data-occurrence-id': member.occurrence_id, className: styles.readingSummary },
    member.has_review_issue && h('p', { className: styles.accountMaterialNotice },
      'Unconfirmed: unresolved issue. ',
      typeof inspectionLoader === 'function' && h('button', { type: 'button', className: styles.accountTextButton,
        'aria-controls': panelId,
        'aria-expanded': panel !== null && reviewOccurrenceId === member.occurrence_id,
        onClick: () => void openIssue(member) }, 'Review issue')),
    summaryContent !== undefined ? summaryContent
      : h(React.Fragment, null,
        h(CompactReading, { reading, styles,
          onToken: token => onToken(token, member, group),
          previewForToken: token => token.kind === 'VALUE'
            ? relatedPreview(relatedTopic(member, group), group,
              historyPreviews[relatedTopic(member, group)?.key]) : null,
          onPreviewToken: () => {
            const topic = relatedTopic(member, group); if (topic) onPreviewTopic(topic);
          },
          previewIdPrefix: member.occurrence_id,
          onOpenDetails: () => openMemberDetails(member) }),
        member === proposals[0] && h(BidEconomics, { members: groupedCalculations, styles })),
    summaryContent !== null && h(ReadingProjection, {
      reading: { derived_values: member.reading.derived_values }, styles, embedded: true }));
  }
  return h('div', { id: group.group_id, className: styles.readingEvent, 'data-group-id': group.group_id },
    h('div', { className: styles.readingDate },
      h('p', null, backgroundDisclosure ? 'Adviser background' : readableDate(group.timing)),
      anchor?.reading.relative_time
        && anchor.reading.relative_time.trim() !== readableDate(group.timing).trim()
        && h('p', { className: styles.accountNote }, anchor.reading.relative_time),
      h('div', { className: styles.dateControls, role: 'group', 'aria-label': 'Event review controls' },
        ['details', 'source', ...(loadComments && saveComment ? ['comments'] : [])].map(value => h('button', { key: value,
          type: 'button', className: styles.accountTextButton,
          'aria-label': `${value[0].toUpperCase() + value.slice(1)}: ${readableDate(group.timing)}, ${group.heading}`,
          'aria-expanded': reviewOccurrenceId === null && panel === value, 'aria-controls': panelId,
          onClick: () => { issueRequest.current += 1; setOpened(true); setReviewOccurrenceId(null);
            setPanel(current => reviewOccurrenceId === null && current === value ? null : value); } },
        value[0].toUpperCase() + value.slice(1))))),
    h('section', { className: styles.readingGroup, 'data-event-kind': kind },
      !backgroundDisclosure && h('i', { className: styles.timelineMarker, 'aria-hidden': true }),
      group.members.some(member => member.concept_id === 'meeting.occurrence')
        ? h(MeetingCard, { group, renderMember, styles })
        : group.members.map(member => renderMember(member,
          foldedCalculationIds.has(member.occurrence_id)
            || isStructuralProposalIntroduction(member, group.members) ? null : undefined)),
      group.topics.length > 0 && h('div', { className: styles.readingTopics },
        group.topics.map(topic => h(RelatedHistoryTrigger, { key: topic.key, topic, group,
          styles, onOpen: onTopic, savedPreview: historyPreviews[topic.key],
          onPreview: onPreviewTopic }))),
      opened && h('section', { id: panelId, hidden: panel === null,
        className: styles.eventReviewPanel, 'aria-label': 'Event review' },
        group.members.map((member, index) => {
          const activeMember = !reviewOccurrenceId || member.occurrence_id === reviewOccurrenceId;
          const memberPanel = activeMember ? panel === 'issue' ? 'comments' : panel : null;
          return h('section', { key: member.occurrence_id, hidden: !activeMember },
          h('h4', null, `${!reviewOccurrenceId && group.members.length > 1
            ? `${index + 1}. ` : ''}${member.reading.topic || member.reading.heading}`),
          issue.occurrenceId === member.occurrence_id && h('section', { className: styles.issueReview,
            'aria-label': 'Why this item needs review' },
          issue.state === 'loading' && h('p', { role: 'status' }, 'Loading the saved issue…'),
          issue.state === 'error' && h(React.Fragment, null,
            h('p', { role: 'alert' }, 'The saved issue could not be verified.'),
            h('button', { type: 'button', className: styles.accountTextButton,
              onClick: () => void openIssue(member) }, 'Retry issue')),
          issue.state === 'ready' && h(React.Fragment, null,
            h('h5', null, 'Why this needs review'),
            h('ul', null, issue.records.flatMap(record => record.reasons)
              .map((reason, ordinal) => h('li', { key: ordinal }, reason))),
            issue.records.filter(record => record.detail_state).map(record =>
              h(InspectionIssueDetail, { key: record.candidate_id, issue: record, styles }))),
          h('div', { className: styles.accountActions, 'aria-label': 'Review this item' },
            ['details', 'source', ...(loadComments && saveComment ? ['comments'] : [])]
              .map(value => h('button', { key: value, type: 'button',
                className: styles.accountTextButton,
                'aria-expanded': panel === value || value === 'comments' && panel === 'issue',
                onClick: () => setPanel(value) }, value[0].toUpperCase() + value.slice(1))))),
          h(ChronologicalOccurrence, { occurrence: member, detailLoader, evidenceLoader,
            readScope, onOpenInspection, styles, draft, loadComments, saveComment,
            embedded: true, compact: true, summaryContent: null, controlledPanel: memberPanel,
            includeAnchor: false, sourceContext, sourcePurposeLoader,
            sourcePurposeScopeKey }));
        }))));
}

function ReadingDealAccount({ account, jobId, detailLoader, evidenceLoader, onOpenInspection,
  inspectionLoader, styles, displayMetadata, loadComments, saveComment, initialReadingPage = null,
  backgroundTimeline = false, sourcePurposeLoader = null, sourcePurposeScopeKey = null,
  lawyerStyles = null }) {
  const backgroundAvailable = ['ANALYSIS_RUN', 'STORYLINE_RELEASE'].includes(account.scope_kind);
  const startsInBackground = backgroundAvailable && backgroundTimeline;
  const timelineScope = startsInBackground ? 'background' : null;
  const [page, setPage] = React.useState(startsInBackground ? null : initialReadingPage);
  const [filter, setFilter] = React.useState(EMPTY_FILTER);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [activeTopic, setActiveTopic] = React.useState(null);
  const [historyPreviews, setHistoryPreviews] = React.useState({});
  const generation = React.useRef(0);
  const previewGeneration = React.useRef(0);
  const previewRequests = React.useRef(new Map());
  const locatedFragment = React.useRef(null);
  const binding = { jobId, accountId: account.ordinary_chronological_account_id,
    snapshotId: account.analysis_snapshot_id, readScope: account.read_scope,
    ...(timelineScope ? { timelineScope } : {}) };
  const scopedDetails = timelineScope ? backgroundDetailLoader(detailLoader, binding,
    page?.timeline_scope?.included_record_ids) : detailLoader;
  const scopedInspection = timelineScope && inspectionLoader
    ? args => inspectionLoader({ ...args, includedRecordIds: page?.timeline_scope?.included_record_ids })
    : inspectionLoader;
  async function load(nextFilter = filter, more = false, seed = page, selectedScope = timelineScope) {
    const current = ++generation.current;
    setBusy(true); setError('');
    try {
      await loadAllReadingPages({ ...binding, filter: nextFilter, timelineScope: selectedScope,
        initialPage: more ? seed : null,
        isCurrent: () => generation.current === current,
        onPage: next => setPage(next) });
    } catch { if (generation.current === current) setError('The reading page could not be loaded. Retry.'); }
    finally { if (generation.current === current) setBusy(false); }
  }
  function previewTopic(topic) {
    if (previewRequests.current.has(topic.key)) return previewRequests.current.get(topic.key);
    const current = previewGeneration.current;
    setHistoryPreviews(value => withHistoryPreview(value, topic.key,
      { state: 'LOADING', page: null }));
    let tracked;
    tracked = loadRelatedHistoryPreview(binding, topic).then(preview => {
      if (previewGeneration.current === current) setHistoryPreviews(value => withHistoryPreview(
        value, topic.key, { state: 'READY', page: preview }));
      return preview;
    }, () => {
      if (previewRequests.current.get(topic.key) === tracked) {
        previewRequests.current.delete(topic.key);
      }
      if (previewGeneration.current === current) setHistoryPreviews(value => withHistoryPreview(
        value, topic.key, { state: 'ERROR', page: null }));
      return null;
    });
    previewRequests.current.set(topic.key, tracked);
    while (previewRequests.current.size > MAX_HISTORY_PREVIEWS) {
      previewRequests.current.delete(previewRequests.current.keys().next().value);
    }
    return tracked;
  }
  function openTopic(topic) {
    setActiveTopic({ ...topic,
      ...(historyPreviews[topic.key]?.state === 'READY'
        ? { preview: historyPreviews[topic.key].page } : {}),
      ...(previewRequests.current.has(topic.key)
        ? { previewPromise: previewRequests.current.get(topic.key) } : {}) });
  }
  React.useEffect(() => {
    previewGeneration.current += 1;
    previewRequests.current.clear();
    setHistoryPreviews({});
    locatedFragment.current = null;
    const selectedScope = startsInBackground ? 'background' : null;
    const seed = selectedScope ? null : initialReadingPage;
    setFilter(EMPTY_FILTER); setPage(seed); setActiveTopic(null);
    void load(EMPTY_FILTER, true, seed, selectedScope);
    return () => { generation.current += 1; previewGeneration.current += 1; }; },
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
  const adviserBackground = (page?.groups || []).filter(group => group.members.every(member =>
    member.concept_id === 'adviser.advice'
    && member.reading?.compact?.disclosure_kind === 'ADVISER_SCOPE'));
  const adviserBackgroundIds = new Set(adviserBackground.map(group => group.group_id));
  const eventGroups = page?.groups.filter(group => !adviserBackgroundIds.has(group.group_id));
  const draft = account.coverage.qualification === 'UNQUALIFIED_DRAFT';
  const matchingFilter = page && ['bidder', 'event', 'topic'].every(key => page.filter[key] === filter[key]);
  const partial = account.coverage.source_scope?.whole_filing_complete === false
    || account.coverage.source_scope?.state === 'PARTIAL' || account.coverage.source_gaps_present
    || account.coverage.status !== 'COMPLETE';
  function selectToken(token, member, group) {
    if (token.kind === 'PARTY') change('bidder', token.text);
    else if (token.kind === 'VALUE') {
      const next = { ...EMPTY_FILTER, event: 'Bid' };
      setFilter(next); void load(next);
      openTopic(relatedTopic(member, group)
        || { key: 'all-proposals', label: 'All proposals' });
    } else if (token.kind === 'CATEGORY') {
      const event = member.reading.tags.find(value => value !== 'Preliminary');
      if (event) change('event', event);
    }
  }
  function jump(occurrenceId) {
    locatedFragment.current = null;
    window.location.hash = encodeURIComponent(occurrenceId);
    if (!scrollToReadingOccurrence(window.location.hash, document)) {
      setFilter(EMPTY_FILTER); setPage(null);
      void load(EMPTY_FILTER, false, null, timelineScope);
    } else locatedFragment.current = window.location.hash;
  }
  function renderGroup(group, backgroundDisclosure = false) {
    return h(React.Fragment, { key: group.group_id },
      group.members.some(member => member.scope_unknown) && h('p', { className: styles.accountNote },
        'Section not confirmed. This event is retained for review.'),
      h(ReadingEventGroup, { group, styles, draft, readScope: account.read_scope,
        detailLoader: scopedDetails, evidenceLoader, inspectionLoader: scopedInspection,
        onOpenInspection, loadComments, saveComment,
        onToken: selectToken, onTopic: openTopic, onPreviewTopic: previewTopic,
        historyPreviews, backgroundDisclosure,
        sourceContext: timelineScope === 'background', sourcePurposeLoader,
        sourcePurposeScopeKey }));
  }
  if (!page && !backgroundAvailable) return h(ChronologicalDealAccount, { account, busy, error,
    onLoadMore: () => void load(EMPTY_FILTER), detailLoader, evidenceLoader, onOpenInspection,
    styles, displayMetadata, loadComments, saveComment, sourcePurposeLoader,
    sourcePurposeScopeKey });
  return h('main', { className: `${styles.account} ${styles.readingAccount}`, 'data-testid': 'grouped-deal-account' },
    !lawyerStyles && h('nav', { className: styles.timelineSkips, 'aria-label': 'Timeline shortcuts' },
      h('a', { href: '#deal-timeline' }, 'Skip to events'),
      h('a', { href: '#deal-timeline-end' }, 'Skip past events')),
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Deal Storylines'), h('h1', null, identity.title),
      !lawyerStyles && h('p', { className: styles.releaseIdentity }, draft ? 'Machine draft' : 'Reviewed account')),
    h(lawyerStyles ? 'details' : 'section', { className: styles.readingStatus, 'aria-label': 'Account status and scope' },
      lawyerStyles && h('summary', null, 'Source and review status'),
      h('p', null, draft ? lawyerStyles ? 'This draft has not been verified. Flagged items need review.'
        : 'These machine-proposed events have not been accepted as facts.'
        : 'This saved account contains accepted facts.'),
      partial && h('p', null, 'Source coverage is partial. A missing event does not prove it did not occur.'),
      timelineScope === 'background' && h('p', null,
        page?.timeline_scope
          ? 'Timeline from the Background section of the selected filing. Later disclosures are not included.'
          : 'Checking which saved events belong to the Background section.'),
      page?.timeline_scope && h('p', null,
        `${page.total_records} saved details. All deal views and search are limited to Background.`),
      page && !page.timeline_scope && h('p', null, `${page.total_records} saved details`)),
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
        ? page.next_cursor ? `${eventGroups.length} events loaded`
          : `${eventGroups.length} matching events in this view`
        : 'Updating filters. Previous results remain below.')),
    (busy || !page && !error) && h('p', { role: 'status' },
      `Loading ${timelineScope === 'background' ? 'Background' : 'all'} events${page ? ` (${page.groups.length} of ${page.matching_groups})` : ''}…`),
    error && h('p', { role: 'alert' }, error, ' ', h('button', { type: 'button',
      onClick: () => void load(filter, Boolean(matchingFilter)) }, 'Retry')),
    h('div', { className: activeTopic ? styles.readingWorkspaceWithSidebar : styles.readingWorkspace },
      h('section', { id: 'deal-timeline', tabIndex: -1, className: styles.readingTimeline, 'aria-label': 'Chronological deal account',
        'aria-busy': busy }, lawyerStyles && eventGroups
          ? h(OrdinaryLawyerTimeline, { groups: eventGroups, styles, cardStyles: lawyerStyles,
            draft, readScope: account.read_scope, detailLoader: scopedDetails, evidenceLoader,
            inspectionLoader: scopedInspection, onOpenInspection, loadComments, saveComment,
            onTopic: openTopic, onSelect: () => setActiveTopic(null), sourceContext: timelineScope === 'background',
            sourcePurposeLoader, sourcePurposeScopeKey })
          : eventGroups?.map(group => renderGroup(group))),
      activeTopic && h(RelatedHistory, { key: activeTopic.key, topic: activeTopic, binding,
        styles, onClose: () => setActiveTopic(null), onJump: jump })),
    eventGroups?.length === 0 && !page.next_cursor
      && h('p', null, 'No chronological event matches these filters.'),
    h('div', { id: 'deal-timeline-end', tabIndex: -1 },
      page && !page.next_cursor && h('p', { className: styles.accountNote },
        `All ${eventGroups.length} matching events shown.`),
      h('a', { href: '#deal-timeline', className: styles.timelineReturn }, 'Back to events')),
    adviserBackground.length > 0 && h('details', {
      className: styles.meetingMore, 'aria-label': 'Adviser background' },
      h('summary', null, `Adviser background (${adviserBackground.length})`),
      h('p', { className: styles.accountNote },
        'These disclosures describe adviser roles and scope, not separate events. They also remain in Advisers.'),
      adviserBackground.map(group => renderGroup(group, true))));
}

module.exports = { ReadingDealAccount, RelatedHistory, MeetingCard, ReadingEventGroup,
  loadRelatedHistoryPreview, relatedPreviewRows, scrollToReadingOccurrence,
  backgroundDetailLoader };
