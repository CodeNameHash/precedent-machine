'use strict';

const { createHash } = require('node:crypto');
const { projectReadingRecord } = require('../storylines/ordinary-reading-presentation');
const { selectOrdinaryChronologicalAccountPage } = require('./ordinary-chronological-account-pages');
const { projectOrdinaryEventAccount } = require('../storylines/ordinary-event-account');

const SCHEMA = 'storylines-reading-page/1.2.0';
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
function occurrenceSummary(occurrence, companyName) {
  const first = occurrence.records[0];
  const readings = occurrence.records.map(record => projectReadingRecord(record, { companyName }));
  const reading = readings[0];
  const qualifiers = occurrence.records.flatMap(record =>
    projectOrdinaryEventAccount(record.concept_id, record.value).qualifiers || []);
  return { occurrence_id: occurrence.occurrence_id, timing: occurrence.timing,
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
function readingGroups(account, acceptedFacts = []) {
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
    const afterMeeting = /(?:after|following)\s+(?:the\s+)?meeting/i.test(value.relative_time || '');
    const meetingChild = !afterMeeting && (record.concept_id === 'meeting.attendance'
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
  const groups = new Map();
  const companyNames = [...new Set(occurrences.flatMap(row => row.records)
    .filter(record => record.concept_id === 'bid.proposal' && typeof record.value.target === 'string')
    .map(record => record.value.target))];
  const companyName = companyNames.length === 1 ? companyNames[0] : null;
  const summaries = new Map(occurrences.map(row => [row.occurrence_id, occurrenceSummary(row, companyName)]));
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
    group.topics = linked.filter(topic => group.topics.includes(topic.key)).map(topic => ({
      key: topic.key, label: topic.label, group_count: topic.group_ids.length,
      occurrence_ids: topic.occurrence_ids.filter(id => memberIds.has(id))
    }));
  }
  return result;
}
function selectReadingPage(account, { bidder = '', event = '', cursor = null, topic = '' } = {}, acceptedFacts = []) {
  const accountId = selectOrdinaryChronologicalAccountPage(account).ordinary_chronological_account_id;
  const all = readingGroups(account, acceptedFacts);
  const filter = { bidder, event, topic };
  const rows = all.filter(group => (!bidder || group.bidders.includes(bidder))
    && (!event || group.tags.includes(event)) && (!topic || group.topics.some(row => row.key === topic)));
  const cursorAt = ordinal => 'reading-cursor:' + createHash('sha256').update(JSON.stringify({
    accountId, filter, ordinal, version: SCHEMA })).digest('hex');
  const start = cursor === null ? 0 : rows.findIndex((_row, index) => cursorAt(index) === cursor);
  if (start < 0 || (cursor !== null && start === 0)) throw new Error('READING_CURSOR_INVALID');
  let end = Math.min(rows.length, start + (cursor === null ? PAGE_SIZE : 100));
  const body = () => ({ schema: SCHEMA, ordinary_chronological_account_id: accountId,
    analysis_snapshot_id: account.analysis_snapshot_id, transaction_id: account.transaction_id,
    read_scope: account.read_scope, coverage: account.coverage, filter,
    filter_options: { bidders: [...new Set(all.flatMap(group => group.bidders))].sort(),
      events: [...new Set(all.flatMap(group => group.tags))].sort() },
    total_groups: all.length, matching_groups: rows.length, total_records: account.record_count,
    start_ordinal: start, cursor, next_cursor: end < rows.length ? cursorAt(end) : null,
    groups: rows.slice(start, end) });
  while (end > start + 1 && Buffer.byteLength(JSON.stringify(body())) > 225000) end -= 1;
  const page = body();
  if (Buffer.byteLength(JSON.stringify(page)) > 250000) throw new Error('READING_PAGE_TOO_LARGE');
  return page;
}

module.exports = { readingGroups, selectReadingPage, SCHEMA };
