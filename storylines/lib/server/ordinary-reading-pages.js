'use strict';

const { createHash } = require('node:crypto');
const { projectReadingRecord } = require('../storylines/ordinary-reading-presentation');
const { selectOrdinaryChronologicalAccountPage } = require('./ordinary-chronological-account-pages');
const { projectOrdinaryEventAccount } = require('../storylines/ordinary-event-account');
const { lawyerCardForRecords } = require('../storylines/ordinary-lawyer-card');
const { isStructuralProposalIntroduction } = require('../storylines/ordinary-proposal-introduction');

const SCHEMA = 'storylines-reading-page/1.2.0';
const BACKGROUND_SCHEMA = 'storylines-reading-page/1.3.0';
const PAGE_SIZE = 12;
function references(value, found = []) {
  if (!value || typeof value !== 'object') return found;
  if (['CANDIDATE', 'SOURCE_ANCHOR'].includes(value.kind)) { found.push(value); return found; }
  Object.values(value).forEach(child => references(child, found));
  return found;
}
function subjectKey(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function occursOutsideMeeting(value) {
  return /\b(?:before|after|following)\s+(?:(?:the|that|this)\s+)?(?:(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(?:[1-9]|[12]\d|3[01]),\s+\d{4}|\d{4}-\d{2}-\d{2})\s+)?(?:board\s+)?meeting\b/i
    .test(value?.relative_time || '');
}
function occurrenceSummary(occurrence, companyName, unknownCandidateIds = null) {
  const first = occurrence.records[0];
  const readings = occurrence.records.map(record => projectReadingRecord(record, { companyName }));
  const reading = readings[0];
  const qualifiers = occurrence.records.flatMap(record =>
    projectOrdinaryEventAccount(record.concept_id, record.value).qualifiers || []);
  return { occurrence_id: occurrence.occurrence_id, timing: occurrence.timing,
    ...(unknownCandidateIds ? { scope_unknown: occurrence.records
      .some(record => unknownCandidateIds.has(record.record_id)) } : {}),
    concept_id: first.concept_id, heading: reading.heading, lead: reading.lead, reading,
    attendance: first.concept_id === 'meeting.attendance' ? {
      name: first.value.attendee_name, role: first.value.attendee_role } : null,
    qualifiers: [...new Map(qualifiers.map(row => [JSON.stringify(row), row])).values()],
    record_count: occurrence.records.length, evidence_count: new Set(occurrence.records
      .flatMap(record => record.evidence_span_ids)).size,
    later_revision_count: occurrence.records.reduce((count, record) =>
      count + record.later_revisions.length, 0),
    review_states: [...new Set(occurrence.records.map(record => record.review_state))],
    has_review_issue: occurrence.records.some(record => record.exception_state === 'FLAGGED'),
    summary_requires_details: occurrence.records.length > 1,
    participants: [...new Set(readings.flatMap(row => row.participants))] };
}
function readingGroups(account, acceptedFacts = [], meetingAnchors = [], sourceLinks = [], unknownCandidateIds = null) {
  const occurrences = [...account.dated_occurrences, ...account.uncertain_occurrences];
  const byCandidate = new Map();
  const byEvidence = new Map();
  occurrences.forEach(occurrence => occurrence.records.forEach(record => {
    byCandidate.set(record.record_id, occurrence);
    for (const id of record.evidence_span_ids) {
      const key = record.concept_id + ':' + id;
      byEvidence.set(key, [...(byEvidence.get(key) || []), occurrence]);
    }
  }));
  const acceptedRevisions = new Map();
  const selectedRevisions = new Set();
  for (const fact of acceptedFacts) {
    const occurrence = byCandidate.get(fact.revision_id);
    if (account.scope_kind !== 'STORYLINE_RELEASE'
      || !/^candidate:[a-f0-9]{64}$/.test(fact.candidate_id || '')
      || acceptedRevisions.has(fact.candidate_id) || selectedRevisions.has(fact.revision_id)
      || !occurrence?.records.some(record => record.record_kind === 'REVIEWED_FACT'
        && record.record_id === fact.revision_id && record.occurrence_id === fact.occurrence_id
        && record.concept_id === fact.concept_id)) {
      throw new Error('READING_REFERENCE_MAPPING_INVALID');
    }
    acceptedRevisions.set(fact.candidate_id, fact.revision_id);
    selectedRevisions.add(fact.revision_id);
  }
  function resolve(ref) {
    if (ref.kind === 'CANDIDATE') {
      const recordId = acceptedRevisions.get(ref.candidate_id) || ref.candidate_id;
      const occurrence = byCandidate.get(recordId);
      return occurrence?.records.some(record => record.record_id === recordId
        && record.concept_id === ref.concept_id
        && record.evidence_span_ids.includes(ref.evidence_span_id)) ? occurrence : null;
    }
    const matches = [...new Set(byEvidence.get(ref.concept_id + ':' + ref.evidence_span_id) || [])];
    return matches.length === 1 ? matches[0] : null;
  }
  const parent = new Map(occurrences.map(row => [row.occurrence_id, row.occurrence_id]));
  for (const occurrence of occurrences) {
    const record = occurrence.records[0];
    const value = record.value;
    const meetingChild = !occursOutsideMeeting(value) && (record.concept_id === 'meeting.attendance'
      || Object.hasOwn(value, 'meeting_reference')
      || ['governance.decision', 'process.material_event', 'adviser.advice'].includes(record.concept_id));
    const bidCondition = record.concept_id === 'negotiation.event'
      && /(?:condition to|condition of|proposal required)/i.test(value.disclosed_position || '');
    const candidates = references(value).filter(ref => meetingChild
      ? ref.concept_id === 'meeting.occurrence' : bidCondition && ref.concept_id === 'bid.proposal')
      .map(resolve).filter(Boolean).filter(row => row.occurrence_id !== occurrence.occurrence_id
        && (occurrence.timing.state !== 'EXACT_DATE'
          || row.timing.sort_key === occurrence.timing.sort_key));
    const targets = [...new Set(candidates.map(row => row.occurrence_id))];
    if (targets.length === 1) parent.set(occurrence.occurrence_id, targets[0]);
  }
  const anchored = new Set();
  for (const link of meetingAnchors) {
    const child = byCandidate.get(link.child_candidate_id);
    const meeting = byCandidate.get(link.meeting_candidate_id);
    if (account.scope_kind !== 'ANALYSIS_RUN' || !child || !meeting
      || anchored.has(link.child_occurrence_id)
      || child.occurrence_id !== link.child_occurrence_id
      || meeting.occurrence_id !== link.meeting_occurrence_id
      || child.occurrence_id === meeting.occurrence_id
      || !child.records.some(record => record.record_id === link.child_candidate_id
        && !occursOutsideMeeting(record.value)
        && ['meeting.attendance', 'adviser.engagement', 'adviser.advice', 'contact.event',
          'governance.decision', 'process.material_event', 'process.consideration_calculation',
          'negotiation.event'].includes(record.concept_id)
        && record.evidence_span_ids.includes(link.child_evidence_span_id))
      || !meeting.records.some(record => record.record_id === link.meeting_candidate_id
        && record.concept_id === 'meeting.occurrence'
        && record.evidence_span_ids.includes(link.meeting_evidence_span_id))
      || meeting.timing.state !== 'EXACT_DATE'
      || (child.timing.state === 'EXACT_DATE' && child.timing.sort_key !== meeting.timing.sort_key)
      || ![child.occurrence_id, meeting.occurrence_id].includes(parent.get(child.occurrence_id))) {
      throw new Error('READING_MEETING_ANCHOR_INVALID');
    }
    anchored.add(link.child_occurrence_id);
    parent.set(child.occurrence_id, meeting.occurrence_id);
  }
  const sourcePairs = {
    EXPLICIT_EACH_OF_CONTACT_LIST: ['contact.event', 'contact.event'],
    EXACT_CONTACT_NEGOTIATION_DUPLICATE: ['contact.event', 'negotiation.event'],
    EXACT_PROPOSAL_CONSIDERATION_CALCULATION: ['bid.proposal',
      'process.consideration_calculation'],
    EXACT_REVISED_PROPOSAL_RECORD: ['bid.proposal', 'bid.change'],
    EXPLICIT_PROPOSAL_EXCLUSIVITY_TERM: ['bid.proposal', 'exclusivity.proposed_term_change']
  };
  for (const link of sourceLinks) {
    const child = byCandidate.get(link.child_candidate_id);
    const anchor = byCandidate.get(link.anchor_candidate_id);
    const pair = sourcePairs[link.basis];
    if (account.scope_kind !== 'ANALYSIS_RUN' || !child || !anchor || !pair
      || anchored.has(link.child_occurrence_id)
      || child.occurrence_id !== link.child_occurrence_id
      || anchor.occurrence_id !== link.anchor_occurrence_id
      || child.occurrence_id === anchor.occurrence_id
      || pair[0] !== link.anchor_concept_id || pair[1] !== link.child_concept_id
      || link.anchor_evidence_span_id !== link.child_evidence_span_id
      || !child.records.some(record => record.record_id === link.child_candidate_id
        && record.concept_id === pair[1] && record.evidence_span_ids.includes(link.child_evidence_span_id))
      || !anchor.records.some(record => record.record_id === link.anchor_candidate_id
        && record.concept_id === pair[0] && record.evidence_span_ids.includes(link.anchor_evidence_span_id))
      || (!(child.timing.state === anchor.timing.state
        && child.timing.sort_key === anchor.timing.sort_key)
        && !(link.basis === 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION'
          && anchor.timing.state === 'EXACT_DATE' && child.timing.state === 'UNSTATED'
          && child.timing.sort_key === null))
      || ![child.occurrence_id, anchor.occurrence_id].includes(parent.get(child.occurrence_id))) {
      throw new Error('READING_SOURCE_LINK_INVALID');
    }
    anchored.add(link.child_occurrence_id);
    parent.set(child.occurrence_id, anchor.occurrence_id);
  }
  // A plural, unpriced introduction can contain priced alternatives, not a replacement bid.
  for (const introduction of occurrences) {
    const first = introduction.records[0];
    if (first.concept_id !== 'bid.proposal' || first.value.consideration
      || !/proposals\b/i.test(first.value.source_binding_characterisation || '')) continue;
    for (const child of occurrences) {
      const record = child.records[0];
      if (record.concept_id === 'bid.proposal' && record.value.consideration
        && record.value.bidder === first.value.bidder
        && child.timing.sort_key && child.timing.sort_key === introduction.timing.sort_key
        && record.evidence_span_ids.some(id => first.evidence_span_ids.includes(id))) {
        parent.set(child.occurrence_id, introduction.occurrence_id);
      }
    }
  }
  for (const childId of anchored) {
    const chain = new Set();
    let current = childId;
    while (parent.get(current) !== current) {
      if (chain.has(current)) throw new Error('READING_SOURCE_LINK_INVALID');
      chain.add(current);
      current = parent.get(current);
    }
  }
  const groups = new Map();
  const companyNames = [...new Set(occurrences.flatMap(row => row.records)
    .filter(record => record.concept_id === 'bid.proposal' && typeof record.value.target === 'string')
    .map(record => record.value.target))];
  const companyName = companyNames.length === 1 ? companyNames[0] : null;
  const summaries = new Map(occurrences.map(row => [row.occurrence_id,
    occurrenceSummary(row, companyName, unknownCandidateIds)]));
  for (const occurrence of occurrences) {
    let anchorId = parent.get(occurrence.occurrence_id);
    const seen = new Set([occurrence.occurrence_id]);
    while (parent.get(anchorId) !== anchorId && !seen.has(anchorId)) {
      seen.add(anchorId); anchorId = parent.get(anchorId);
    }
    if (parent.get(anchorId) !== anchorId) anchorId = occurrence.occurrence_id;
    if (!groups.has(anchorId)) {
      const anchor = summaries.get(anchorId);
      groups.set(anchorId, { group_id: anchorId, heading: anchor.heading,
        timing: anchor.timing, members: [], tags: [], participants: [], topics: [] });
    }
    const group = groups.get(anchorId);
    group.members.push(summaries.get(occurrence.occurrence_id));
    group.tags.push(...summaries.get(occurrence.occurrence_id).reading.tags);
    group.participants.push(...summaries.get(occurrence.occurrence_id).participants);
  }
  const bidOwners = [...new Set(occurrences.flatMap(row => row.records)
    .filter(row => row.concept_id === 'bid.proposal').map(row => row.value.bidder).filter(Boolean))];
  function bidderMentions(text) {
    return bidOwners.filter(bidder => new RegExp('(^|[^a-z0-9])' + bidder.replace(/[.*+?^${}()|[\]\\]/g,
      '\\$&') + '([^a-z0-9]|$)', 'i').test(text));
  }
  const topics = new Map();
  const result = [...groups.values()];
  for (const group of result) {
    group.tags = [...new Set(group.tags)];
    group.participants = [...new Set(group.participants)];
    const records = group.members.flatMap(member => occurrences.find(row =>
      row.occurrence_id === member.occurrence_id).records);
    const displayRecords = group.members.filter(member =>
      !isStructuralProposalIntroduction(member, group.members)).flatMap(member =>
      occurrences.find(row => row.occurrence_id === member.occurrence_id).records);
    group.lawyer_card = lawyerCardForRecords(displayRecords, {
      ...(companyName ? { companyName } : {}), heading: group.heading });
    group.bidders = [...new Set([...group.participants,
      ...group.members.flatMap(member => member.reading.compact?.parties?.map(party => party.text) || []),
      ...records.flatMap(record => bidderMentions(JSON.stringify(record.value)))])];
    for (const record of records) {
      const value = record.value;
      const keys = [];
      if (record.concept_id === 'bid.proposal' && value.bidder) {
        keys.push({ key: 'bids:' + value.bidder, label: value.bidder + ' proposals' });
      }
      const subject = String(value.subject || '');
      const issueText = [subject, value.disclosed_position, value.disclosed_substance,
        value.decision_action].filter(Boolean).join(' ');
      const mentioned = bidderMentions(issueText);
      const owner = value.position_owner || (mentioned.length === 1 ? mentioned[0] : null);
      if (/cvr/i.test(issueText) && /efforts/i.test(issueText) && owner) {
        keys.push({ key: 'cvr-efforts:' + owner,
          label: owner + ': efforts to achieve CVR payments' });
      } else if (subject && value.position_owner) keys.push({
        key: subjectKey(value.position_owner + ':' + subject), label: subject });
      for (const topic of keys) {
        if (!topics.has(topic.key)) topics.set(topic.key, { ...topic, group_ids: [], occurrence_ids: [] });
        topics.get(topic.key).group_ids.push(group.group_id);
        topics.get(topic.key).occurrence_ids.push(record.occurrence_id);
        group.topics.push(topic.key);
      }
    }
    group.topics = [...new Set(group.topics)];
  }
  const linked = [...topics.values()].map(topic => ({ ...topic,
    group_ids: [...new Set(topic.group_ids)], occurrence_ids: [...new Set(topic.occurrence_ids)] }))
    .filter(topic => topic.group_ids.length > 1);
  for (const group of result) {
    const memberIds = new Set(group.members.map(member => member.occurrence_id));
    if (sourceLinks.length) group.summary_links = sourceLinks
      .filter(link => memberIds.has(link.anchor_occurrence_id) && memberIds.has(link.child_occurrence_id))
      .map(link => ({ basis: link.basis, anchor_occurrence_id: link.anchor_occurrence_id,
        child_occurrence_id: link.child_occurrence_id }));
    group.topics = linked.filter(topic => group.topics.includes(topic.key)).map(topic => ({
      key: topic.key, label: topic.label, group_count: topic.group_ids.length,
      occurrence_ids: topic.occurrence_ids.filter(id => memberIds.has(id))
    }));
  }
  return result;
}
function backgroundTimelineAccount(account, scope, acceptedFacts = [], lawyerFacts = [], backgroundLawyerIds = []) {
  if (scope === null) return { account, timelineScope: null };
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)
    || !['ANALYSIS_RUN', 'STORYLINE_RELEASE'].includes(account.scope_kind)
    || scope.contract_version !== 'storylines-ordinary-background-record-scope/1.0.0'
    || !['background_candidate_ids', 'outside_background_candidate_ids',
      'unknown_scope_candidate_ids'].every(key => Array.isArray(scope[key]))) {
    throw new Error('READING_BACKGROUND_SCOPE_INVALID');
  }
  const allIds = [...scope.background_candidate_ids,
    ...scope.outside_background_candidate_ids, ...scope.unknown_scope_candidate_ids];
  const backgroundIds = new Set(scope.background_candidate_ids);
  const included = new Set(account.scope_kind === 'ANALYSIS_RUN' ? backgroundIds : []);
  if (scope.analysis_snapshot_id !== account.analysis_snapshot_id
    || (account.scope_kind === 'ANALYSIS_RUN' && scope.analysis_run_id !== account.read_scope?.analysis_run_id)
    || scope.transaction_id !== account.transaction_id
    || new Set(allIds).size !== allIds.length
    || scope.candidate_counts?.all !== allIds.length
    || scope.candidate_counts.background !== scope.background_candidate_ids.length
    || scope.candidate_counts.outside_background !== scope.outside_background_candidate_ids.length
    || scope.candidate_counts.unknown_scope !== scope.unknown_scope_candidate_ids.length
    || scope.disclosure_chain_state !== 'SELECTED_BASE_FILING_ONLY'
    || scope.latest_disclosure_complete !== false || scope.whole_filing_complete !== false) {
    throw new Error('READING_BACKGROUND_SCOPE_INVALID');
  }
  const selectedOccurrences = rows => rows.map(occurrence => ({ ...occurrence,
    records: occurrence.records.filter(record => included.has(record.record_id)) }))
    .filter(occurrence => occurrence.records.length > 0);
  const records = [...account.dated_occurrences, ...account.uncertain_occurrences]
    .flatMap(occurrence => occurrence.records);
  if (account.scope_kind === 'ANALYSIS_RUN' && records.some(record => !allIds.includes(record.record_id))) {
    throw new Error('READING_BACKGROUND_SCOPE_INVALID');
  }
  if (account.scope_kind === 'STORYLINE_RELEASE') {
    const mappedIds = new Set();
    for (const fact of [...acceptedFacts, ...lawyerFacts]) {
      const recordId = fact.lawyer_fact_id || fact.revision_id;
      const candidateId = fact.lawyer_fact_id ? fact.reclassified_source?.candidate_id : fact.candidate_id;
      if (mappedIds.has(recordId) || !records.some(record => record.record_id === recordId
        && record.occurrence_id === fact.occurrence_id && record.concept_id === fact.concept_id)) {
        throw new Error('READING_BACKGROUND_SCOPE_INVALID');
      }
      mappedIds.add(recordId);
      if (backgroundIds.has(candidateId) || (fact.lawyer_fact_id
        && backgroundLawyerIds.includes(recordId))) included.add(recordId);
    }
  }
  const selectedAccount = { ...account,
    dated_occurrences: selectedOccurrences(account.dated_occurrences),
    uncertain_occurrences: selectedOccurrences(account.uncertain_occurrences) };
  selectedAccount.record_count = [...selectedAccount.dated_occurrences,
    ...selectedAccount.uncertain_occurrences].reduce((count, row) => count + row.records.length, 0);
  selectedAccount.occurrence_count = selectedAccount.dated_occurrences.length
    + selectedAccount.uncertain_occurrences.length;
  return { account: selectedAccount, timelineScope: {
    basis: 'VERIFIED_BACKGROUND_RANGE',
    included_record_ids: [...selectedAccount.dated_occurrences, ...selectedAccount.uncertain_occurrences]
      .flatMap(row => row.records.map(record => record.record_id)),
    background_range: Object.fromEntries(['range_id', 'start_byte', 'end_byte', 'text_sha256']
      .map(key => [key, scope.background_range[key]])),
    outside_background_record_count: scope.outside_background_candidate_ids.length,
    unknown_scope_record_count: scope.unknown_scope_candidate_ids.length,
    qualification: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false } };
}
function selectReadingPage(account, { bidder = '', event = '', cursor = null, topic = '' } = {}, acceptedFacts = [], meetingAnchors = [], sourceLinks = [], backgroundScope = null, lawyerFacts = [], backgroundLawyerIds = []) {
  const accountId = selectOrdinaryChronologicalAccountPage(account).ordinary_chronological_account_id;
  const selected = backgroundTimelineAccount(account, backgroundScope, acceptedFacts, lawyerFacts, backgroundLawyerIds);
  const visibleIds = new Set([...selected.account.dated_occurrences, ...selected.account.uncertain_occurrences]
    .map(row => row.occurrence_id));
  const anchors = backgroundScope ? meetingAnchors.filter(link => visibleIds.has(link.child_occurrence_id)
    && visibleIds.has(link.meeting_occurrence_id)) : meetingAnchors;
  const links = backgroundScope ? sourceLinks.filter(link => visibleIds.has(link.child_occurrence_id)
    && visibleIds.has(link.anchor_occurrence_id)) : sourceLinks;
  const selectedFacts = backgroundScope ? acceptedFacts.filter(fact => visibleIds.has(fact.occurrence_id)
    && [...selected.account.dated_occurrences, ...selected.account.uncertain_occurrences]
      .some(row => row.records.some(record => record.record_id === fact.revision_id))) : acceptedFacts;
  const all = readingGroups(selected.account, selectedFacts, anchors, links, backgroundScope
    ? new Set(backgroundScope.unknown_scope_candidate_ids) : null);
  const filter = { bidder, event, topic };
  const rows = all.filter(group => (!bidder || group.bidders.includes(bidder))
    && (!event || group.tags.includes(event)) && (!topic || group.topics.some(row => row.key === topic)));
  const cursorAt = ordinal => 'reading-cursor:' + createHash('sha256').update(JSON.stringify({
    accountId, filter, ordinal, version: selected.timelineScope ? BACKGROUND_SCHEMA : SCHEMA,
    ...(meetingAnchors.length || sourceLinks.length ? { meetingAnchors, sourceLinks } : {}),
    ...(selected.timelineScope ? { timelineScope: selected.timelineScope,
      includedCandidateIds: backgroundScope.background_candidate_ids } : {}) })).digest('hex');
  const start = cursor === null ? 0 : rows.findIndex((_row, index) => cursorAt(index) === cursor);
  if (start < 0 || (cursor !== null && start === 0)) throw new Error('READING_CURSOR_INVALID');
  let end = Math.min(rows.length, start + (cursor === null ? PAGE_SIZE : 100));
  const body = () => ({ schema: selected.timelineScope ? BACKGROUND_SCHEMA : SCHEMA,
    ordinary_chronological_account_id: accountId,
    analysis_snapshot_id: account.analysis_snapshot_id, transaction_id: account.transaction_id,
    read_scope: account.read_scope, coverage: account.coverage, filter,
    ...(selected.timelineScope ? { timeline_scope: selected.timelineScope } : {}),
    filter_options: { bidders: [...new Set(all.flatMap(group => group.bidders))].sort(),
      events: [...new Set(all.flatMap(group => group.tags))].sort() },
    total_groups: all.length, matching_groups: rows.length,
    total_records: selected.account.record_count,
    start_ordinal: start, cursor, next_cursor: end < rows.length ? cursorAt(end) : null,
    groups: rows.slice(start, end) });
  while (end > start + 1 && Buffer.byteLength(JSON.stringify(body())) > 225000) end -= 1;
  const page = body();
  if (Buffer.byteLength(JSON.stringify(page)) > 250000) throw new Error('READING_PAGE_TOO_LARGE');
  return page;
}

module.exports = { readingGroups, selectReadingPage, SCHEMA };
