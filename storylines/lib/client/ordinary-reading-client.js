'use strict';

const READING_BATCH_SCHEMA = 'storylines-reading-page-batch/1.0.0';
const MAX_READING_BATCH_PAGES = 6;
const MAX_READING_BATCH_RECORDS = 1000;
const MAX_READING_BATCH_BYTES = 1500000;

function validSummaryLinks(group) {
  if (group.summary_links === undefined) return true;
  const pairs = {
    EXPLICIT_EACH_OF_CONTACT_LIST: ['contact.event', 'contact.event'],
    EXACT_CONTACT_NEGOTIATION_DUPLICATE: ['contact.event', 'negotiation.event'],
    EXACT_PROPOSAL_CONSIDERATION_CALCULATION: ['bid.proposal',
      'process.consideration_calculation'],
    EXACT_REVISED_PROPOSAL_RECORD: ['bid.proposal', 'bid.change'],
    EXPLICIT_PROPOSAL_EXCLUSIVITY_TERM: ['bid.proposal', 'exclusivity.proposed_term_change']
  };
  const children = new Set();
  return Array.isArray(group.summary_links) && group.summary_links.every(link => {
    if (!link || Object.keys(link).sort().join(',') !== 'anchor_occurrence_id,basis,child_occurrence_id') return false;
    const pair = pairs[link.basis];
    if (!pair || children.has(link.child_occurrence_id)
      || link.anchor_occurrence_id === link.child_occurrence_id
      || !group.members.some(member => member.occurrence_id === link.anchor_occurrence_id && member.concept_id === pair[0])
      || !group.members.some(member => member.occurrence_id === link.child_occurrence_id && member.concept_id === pair[1])) return false;
    children.add(link.child_occurrence_id);
    return true;
  });
}

function decodeReadingPageBody(body, { jobId, accountId, snapshotId, readScope,
  filter = { bidder: '', event: '', topic: '' }, cursor = null,
  timelineScope = null }, transportPage) {
  const page = body?.result;
  const background = timelineScope === 'background';
  const scope = page?.timeline_scope;
  if (body?.job_id !== jobId
    || page?.schema !== (background
      ? 'storylines-reading-page/1.3.0' : 'storylines-reading-page/1.2.0')
    || page.ordinary_chronological_account_id !== accountId
    || page.analysis_snapshot_id !== snapshotId
    || JSON.stringify(page.read_scope) !== JSON.stringify(readScope)
    || ['bidder', 'event', 'topic'].some(key => page.filter?.[key] !== filter[key])
    || page.cursor !== cursor || !Array.isArray(page.groups)
    || !Number.isSafeInteger(page.start_ordinal) || page.start_ordinal < 0
    || !Number.isSafeInteger(page.matching_groups) || page.matching_groups < 0
    || !Number.isSafeInteger(page.total_groups) || page.total_groups < page.matching_groups
    || !Number.isSafeInteger(page.total_records) || page.total_records < 0
    || page.start_ordinal + page.groups.length > page.matching_groups
    || (background && (scope?.basis !== 'VERIFIED_BACKGROUND_RANGE'
      || !Array.isArray(scope.included_record_ids)
      || new Set(scope.included_record_ids).size !== scope.included_record_ids.length
      || scope.included_record_ids.length !== page.total_records
      || scope.included_record_ids.some(id => !/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/.test(id || ''))
      || scope.qualification !== 'SELECTED_BASE_FILING_ONLY'
      || scope.latest_disclosure_complete !== false
      || !Number.isSafeInteger(scope.outside_background_record_count)
      || scope.outside_background_record_count < 0
      || !Number.isSafeInteger(scope.unknown_scope_record_count)
      || scope.unknown_scope_record_count < 0
      || typeof scope.background_range?.range_id !== 'string'
      || !Number.isSafeInteger(scope.background_range?.start_byte)
      || !Number.isSafeInteger(scope.background_range?.end_byte)
      || !/^[a-f0-9]{64}$/.test(scope.background_range?.text_sha256 || '')
      || page.groups.some(group => group.members.some(member =>
        typeof member.scope_unknown !== 'boolean'))))
    || (!background && Object.hasOwn(page || {}, 'timeline_scope'))
    || (page.next_cursor === null) !== (page.start_ordinal + page.groups.length === page.matching_groups)
    || (page.next_cursor !== null && !/^reading-cursor:[a-f0-9]{64}$/.test(page.next_cursor))
    || !Array.isArray(page.filter_options?.bidders) || !Array.isArray(page.filter_options?.events)
    || page.groups.some(group => !/^occurrence:[a-f0-9]{64}$/.test(group.group_id)
      || !Array.isArray(group.members) || group.members.length < 1
      || group.members.some(member => !/^occurrence:[a-f0-9]{64}$/.test(member.occurrence_id)
        || typeof member.has_review_issue !== 'boolean'
        || typeof member.reading?.heading !== 'string' || !Array.isArray(member.reading?.bullets))
      || !validSummaryLinks(group)
      || !Array.isArray(group.topics)
      || new Set(group.topics.map(topic => topic?.key)).size !== group.topics.length
      || group.topics.some(topic => !topic || typeof topic !== 'object' || Array.isArray(topic)
        || Object.keys(topic).sort().join(',') !== 'group_count,key,label,occurrence_ids'
        || typeof topic.key !== 'string' || !topic.key || topic.key.length > 1000
        || typeof topic.label !== 'string' || !topic.label
        || !Number.isSafeInteger(topic.group_count) || topic.group_count < 2
        || topic.group_count > page.total_groups || !Array.isArray(topic.occurrence_ids)
        || topic.occurrence_ids.length === 0
        || new Set(topic.occurrence_ids).size !== topic.occurrence_ids.length
        || topic.occurrence_ids.some(id => !group.members.some(member => member.occurrence_id === id))))
    || (transportPage && new TextEncoder().encode(JSON.stringify(page)).byteLength > 250000)) {
    throw new Error('READING_PAGE_INVALID');
  }
  return page;
}
function decodeReadingPage(body, expected) {
  return decodeReadingPageBody(body, expected, true);
}
function decodeAssembledReadingPage(body, expected) {
  return decodeReadingPageBody(body, expected, false);
}
function readingBatchRecordCount(pages) {
  return pages.reduce((count, page) => count + page.groups.reduce(
    (pageCount, group) => pageCount + group.members.length, 0), 0);
}
function decodeReadingPageBatch(body, expected) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).sort().join(',') !== 'cursor,job_id,next_cursor,pages,schema'
    || body.schema !== READING_BATCH_SCHEMA || body.job_id !== expected.jobId
    || body.cursor !== (expected.cursor ?? null) || !Array.isArray(body.pages)
    || body.pages.length < 1 || body.pages.length > MAX_READING_BATCH_PAGES
    || new TextEncoder().encode(JSON.stringify(body)).byteLength > MAX_READING_BATCH_BYTES) {
    throw new Error('READING_PAGE_BATCH_INVALID');
  }
  const pages = [];
  let cursor = body.cursor;
  let prior = null;
  const groupIds = new Set();
  const occurrenceIds = new Set();
  const cursors = new Set([body.cursor]);
  try {
    for (const value of body.pages) {
      if (prior?.next_cursor === null) throw new Error('READING_PAGE_BATCH_INVALID');
      const page = decodeReadingPage({ job_id: body.job_id, result: value }, {
        ...expected, cursor });
      if (!prior && body.cursor === null && page.start_ordinal !== 0) {
        throw new Error('READING_PAGE_BATCH_INVALID');
      }
      if (prior && (prior.next_cursor !== page.cursor
        || page.start_ordinal !== prior.start_ordinal + prior.groups.length
        || prior.ordinary_chronological_account_id !== page.ordinary_chronological_account_id
        || prior.analysis_snapshot_id !== page.analysis_snapshot_id
        || prior.matching_groups !== page.matching_groups
        || prior.total_records !== page.total_records
        || JSON.stringify(prior.filter) !== JSON.stringify(page.filter)
        || JSON.stringify(prior.timeline_scope) !== JSON.stringify(page.timeline_scope))) {
        throw new Error('READING_PAGE_BATCH_INVALID');
      }
      for (const group of page.groups) {
        if (groupIds.has(group.group_id)) throw new Error('READING_PAGE_BATCH_INVALID');
        groupIds.add(group.group_id);
        for (const member of group.members) {
          if (occurrenceIds.has(member.occurrence_id)) {
            throw new Error('READING_PAGE_BATCH_INVALID');
          }
          occurrenceIds.add(member.occurrence_id);
        }
      }
      if (page.next_cursor !== null && cursors.has(page.next_cursor)) {
        throw new Error('READING_PAGE_BATCH_INVALID');
      }
      cursors.add(page.next_cursor);
      pages.push(page);
      prior = page;
      cursor = page.next_cursor;
    }
  } catch { throw new Error('READING_PAGE_BATCH_INVALID'); }
  if (readingBatchRecordCount(pages) > MAX_READING_BATCH_RECORDS
    || body.next_cursor !== pages.at(-1).next_cursor) {
    throw new Error('READING_PAGE_BATCH_INVALID');
  }
  return pages;
}
async function loadReadingPage({ jobId, accountId, snapshotId, readScope,
  filter = { bidder: '', event: '', topic: '' }, cursor = null,
  timelineScope = null, fetcher = fetch }) {
  const query = new URLSearchParams({ job_id: jobId,
    ...(readScope.storyline_release_id ? { storyline_release_id: readScope.storyline_release_id } : {}),
    ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value)),
    ...(timelineScope ? { timeline_scope: timelineScope } : {}),
    ...(cursor ? { cursor } : {}) });
  const response = await fetcher('/api/storylines/reading?' + query, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('READING_PAGE_UNAVAILABLE');
  return decodeReadingPage(await response.json(), { jobId, accountId, snapshotId, readScope,
    filter, cursor, timelineScope });
}
async function loadReadingPageBatch({ jobId, accountId, snapshotId, readScope,
  filter = { bidder: '', event: '', topic: '' }, cursor = null,
  timelineScope = null, fetcher = fetch }) {
  const query = new URLSearchParams({ job_id: jobId, batch: '1',
    ...(readScope.storyline_release_id ? { storyline_release_id: readScope.storyline_release_id } : {}),
    ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value)),
    ...(timelineScope ? { timeline_scope: timelineScope } : {}),
    ...(cursor ? { cursor } : {}) });
  const response = await fetcher('/api/storylines/reading?' + query, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('READING_PAGE_UNAVAILABLE');
  return decodeReadingPageBatch(await response.json(), { jobId, accountId, snapshotId,
    readScope, filter, cursor, timelineScope });
}
function appendReadingPage(current, next) {
  if (next.groups.length === 0 || current.next_cursor !== next.cursor || next.start_ordinal !== current.groups.length
    || current.ordinary_chronological_account_id !== next.ordinary_chronological_account_id
    || current.analysis_snapshot_id !== next.analysis_snapshot_id
    || current.matching_groups !== next.matching_groups
    || current.total_records !== next.total_records
    || JSON.stringify(current.filter) !== JSON.stringify(next.filter)
    || JSON.stringify(current.timeline_scope) !== JSON.stringify(next.timeline_scope)
    || next.groups.some(group => current.groups.some(prior => prior.group_id === group.group_id))) {
    throw new Error('READING_PAGE_INVALID');
  }
  return { ...next, cursor: null, start_ordinal: 0, groups: [...current.groups, ...next.groups] };
}
async function loadAllReadingPages({ initialPage = null, onPage = () => {},
  isCurrent = () => true, loader = loadReadingPage,
  batchLoader = loadReadingPageBatch, ...binding }) {
  if (!isCurrent()) return null;
  let page = initialPage;
  const seen = new Set();
  const useBatches = binding.timelineScope === 'background' && loader === loadReadingPage;
  if (useBatches) {
    let cursor = page?.next_cursor ?? null;
    while ((!page || page.next_cursor) && isCurrent()) {
      if (seen.has(cursor)) throw new Error('READING_PAGE_CURSOR_REPEATED');
      seen.add(cursor);
      const pages = await batchLoader({ ...binding, cursor });
      if (!isCurrent()) return null;
      for (const next of pages) {
        if (!isCurrent()) return null;
        page = page ? appendReadingPage(page, next) : next;
        onPage(page);
      }
      cursor = page.next_cursor;
    }
    return isCurrent() ? page : null;
  }
  if (!page) {
    page = await loader({ ...binding, cursor: null });
    if (!isCurrent()) return null;
    onPage(page);
  }
  while (page.next_cursor && isCurrent()) {
    if (seen.has(page.next_cursor)) throw new Error('READING_PAGE_CURSOR_REPEATED');
    seen.add(page.next_cursor);
    const next = await loader({ ...binding, cursor: page.next_cursor });
    if (!isCurrent()) return null;
    page = appendReadingPage(page, next);
    onPage(page);
  }
  return isCurrent() ? page : null;
}
module.exports = { loadReadingPage, loadReadingPageBatch, decodeReadingPage,
  decodeReadingPageBatch, decodeAssembledReadingPage, appendReadingPage,
  loadAllReadingPages, READING_BATCH_SCHEMA, MAX_READING_BATCH_PAGES,
  MAX_READING_BATCH_RECORDS, MAX_READING_BATCH_BYTES };
