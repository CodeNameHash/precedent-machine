'use strict';

const React = require('react');
const { LawyerEventBody } = require('./LawyerEventBody');
const { ChronologicalOccurrence, CompactReading, readableDate } = require('./ChronologicalDealAccount');
const { isStructuralProposalIntroduction } = require('../../lib/storylines/ordinary-proposal-introduction');
const { InspectionIssueDetail } = require('./InspectionIssueDetail');
const h = React.createElement;

function detailSection(member) {
  if (member.concept_id === 'meeting.attendance') return 'Attendance';
  if (member.concept_id === 'governance.decision') return 'Decisions and directions';
  if (['adviser.advice', 'adviser.opinion'].includes(member.concept_id)) return 'Advice and opinions';
  if (member.concept_id === 'bid.proposal') return 'Proposal terms';
  return member.reading?.heading || member.heading || 'Event details';
}

function SavedIssue({ member, loader, styles }) {
  const [result, setResult] = React.useState(null);
  const [error, setError] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let active = true;
    setResult(null); setError(false);
    Promise.resolve().then(() => loader({ occurrenceId: member.occurrence_id,
      expectedRecordCount: member.record_count })).then(value => {
      if (value?.occurrence_id !== member.occurrence_id || !Array.isArray(value.records)) {
        throw Error('INSPECTION_SCOPE_INVALID');
      }
      if (active) setResult(value);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [member.occurrence_id, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return h('p', { role: 'alert' }, 'The saved issue could not be loaded. ',
    h('button', { type: 'button', onClick: () => setAttempt(value => value + 1) }, 'Retry'));
  if (!result) return h('p', { role: 'status' }, 'Loading the saved issue…');
  return h('section', { 'aria-label': 'Why this item needs review' },
    result.records.map(record => h('div', { key: record.candidate_id },
      h('ul', null, (record.reasons || []).map((reason, index) => h('li', { key: index }, reason))),
      record.detail_state && h(InspectionIssueDetail, { issue: record, styles }))));
}

function OrdinaryLawyerTimeline({ groups, styles, cardStyles: s, draft, readScope,
  detailLoader, evidenceLoader, inspectionLoader, onOpenInspection, loadComments, saveComment,
  onTopic, onSelect, sourceContext, sourcePurposeLoader, sourcePurposeScopeKey }) {
  const [selected, setSelected] = React.useState(null);
  const [visited, setVisited] = React.useState([]);
  const [tab, setTab] = React.useState('details');
  const [expanded, setExpanded] = React.useState({});
  const trigger = React.useRef(null);
  const panel = React.useRef(null);
  const panelId = 'saved-lawyer-event-panel';
  const selectedGroup = visited.find(group => group.group_id === selected);
  function open(group, event) {
    onSelect?.();
    trigger.current = event?.currentTarget || null;
    setVisited(current => current.some(row => row.group_id === group.group_id) ? current : [...current, group]);
    setSelected(group.group_id); setTab('details');
  }
  function close() {
    setSelected(null);
    trigger.current?.focus();
  }
  React.useEffect(() => { if (selected) panel.current?.focus(); }, [selected]);
  React.useEffect(() => {
    if (selected && !groups.some(group => group.group_id === selected)) setSelected(null);
  }, [groups, selected]);
  return h('div', { className: s.workspace, 'data-panel': Boolean(selected) },
    h('div', { className: s.timeline }, groups.map(group => {
      const flagged = group.members.some(member => member.has_review_issue);
      const uncertain = group.members.some(member => member.scope_unknown);
      const anchor = group.members.find(member => member.occurrence_id === group.group_id) || group.members[0];
      const bodyId = 'saved-lawyer-card-' + group.group_id.split(':').at(-1);
      return h('div', { className: s.eventRow, key: group.group_id, id: group.group_id,
        'data-group-id': group.group_id },
        h('div', { className: s.date }, h('time', null, readableDate(group.timing)),
          anchor?.reading?.relative_time && anchor.reading.relative_time !== readableDate(group.timing)
            && h('small', null, anchor.reading.relative_time)),
        h('article', { className: s.card, role: 'button', tabIndex: 0,
          'data-event-kind': group.lawyer_card?.kind || 'event',
          'aria-label': `Open event: ${readableDate(group.timing)}, ${group.heading}`,
          'aria-describedby': bodyId,
          'aria-expanded': selected === group.group_id, 'aria-controls': panelId,
          onClick: event => open(group, event), onKeyDown: event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(group, event); }
          } },
          group.members.filter(member => member.occurrence_id !== group.group_id).map(member =>
            h('span', { key: member.occurrence_id, id: member.occurrence_id })),
          h('div', { id: bodyId }, group.lawyer_card ? h(LawyerEventBody, { card: group.lawyer_card, styles: s })
            : h('div', { className: s.fallback }, h('strong', null, group.heading),
              group.members.filter(member => !isStructuralProposalIntroduction(member, group.members))
                .map(member => h(CompactReading, { key: member.occurrence_id, reading: member.reading, styles })))),
          h('footer', { className: s.cardFooter },
            h('span', null, uncertain ? 'Section not confirmed' : flagged ? 'Needs review' : ''),
            h('span', null, 'Open event →'))));
    })),
    visited.length > 0 && h('aside', { id: panelId, ref: panel, tabIndex: -1, hidden: !selected,
      className: s.panel, 'aria-label': 'Saved event details',
      onKeyDown: event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } } },
      h('header', { className: s.panelHeader },
        h('div', null, h('small', null, selectedGroup && readableDate(selectedGroup.timing)),
          h('h2', null, selectedGroup?.heading)),
        h('button', { type: 'button', onClick: close }, 'Close')),
      h('nav', { className: s.tabs, 'aria-label': 'Event information' },
        ['details', 'source', ...(loadComments && saveComment ? ['comments'] : []),
          ...(selectedGroup?.members.some(member => member.has_review_issue) ? ['issues'] : [])]
          .map(value => h('button', { key: value, type: 'button', 'aria-pressed': tab === value,
            onClick: () => setTab(value) }, value[0].toUpperCase() + value.slice(1)))),
      tab === 'comments' && selectedGroup?.members.length > 1 && h('p', { className: s.note },
        'Comments stay with each original saved item. Open the item you want to comment on.'),
      selectedGroup?.topics?.length > 0 && h('div', { className: s.related },
        selectedGroup.topics.map(topic => h('button', { type: 'button', key: topic.key,
          onClick: () => { close(); onTopic(topic); } }, topic.label))),
      visited.map(group => h('section', { key: group.group_id, hidden: selected !== group.group_id },
        group.members.map((member, index) => {
          const active = selected === group.group_id;
          const key = member.occurrence_id;
          const isExpanded = Object.hasOwn(expanded, key) ? expanded[key] : index === 0;
          return h('details', { key, className: s.member, open: isExpanded,
            onToggle: event => { const value = event.currentTarget.open;
              setExpanded(current => current[key] === value ? current : { ...current, [key]: value }); } },
            h('summary', null, h('small', null, detailSection(member)),
              h('strong', null, member.reading?.topic || member.reading?.heading || member.heading),
              member.has_review_issue && h('span', null, 'Needs review')),
            active && isExpanded && tab === 'issues' && (member.has_review_issue
              ? typeof inspectionLoader === 'function' ? h(SavedIssue, { member, loader: inspectionLoader, styles })
                : h('p', null, 'Issue details are unavailable in this view.')
              : h('p', null, 'No saved issue is flagged for this item.')),
            h(ChronologicalOccurrence, { occurrence: member, detailLoader, evidenceLoader,
              readScope, onOpenInspection, styles, draft, loadComments, saveComment,
              embedded: true, compact: true, summaryContent: null,
              controlledPanel: active && isExpanded && tab !== 'issues' ? tab : null,
              includeAnchor: false, sourceContext, sourcePurposeLoader, sourcePurposeScopeKey }));
        })))));
}

module.exports = { OrdinaryLawyerTimeline, detailSection };
