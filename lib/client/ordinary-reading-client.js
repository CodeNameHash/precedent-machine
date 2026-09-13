'use strict';

function decodeReadingPageBody(body, { jobId, accountId, snapshotId, readScope,
  filter = { bidder: '', event: '', topic: '' }, cursor = null }, transportPage) {
  const page = body?.result;
  if (body?.job_id !== jobId || page?.schema !== 'storylines-reading-page/1.2.0'
    || page.ordinary_chronological_account_id !== accountId
    || page.analysis_snapshot_id !== snapshotId
    || JSON.stringify(page.read_scope) !== JSON.stringify(readScope)
    || ['bidder', 'event', 'topic'].some(key => page.filter?.[key] !== filter[key])
    || page.cursor !== cursor || !Array.isArray(page.groups)
    || !Number.isSafeInteger(page.start_ordinal) || page.start_ordinal < 0
    || !Number.isSafeInteger(page.matching_groups) || page.matching_groups < 0
    || !Number.isSafeInteger(page.total_groups) || page.total_groups < page.matching_groups
    || page.start_ordinal + page.groups.length > page.matching_groups
    || (page.next_cursor === null) !== (page.start_ordinal + page.groups.length === page.matching_groups)
    || (page.next_cursor !== null && !/^reading-cursor:[a-f0-9]{64}$/.test(page.next_cursor))
    || !Array.isArray(page.filter_options?.bidders) || !Array.isArray(page.filter_options?.events)
    || page.groups.some(group => !/^occurrence:[a-f0-9]{64}$/.test(group.group_id)
      || !Array.isArray(group.members) || group.members.length < 1
      || group.members.some(member => !/^occurrence:[a-f0-9]{64}$/.test(member.occurrence_id)
        || typeof member.has_review_issue !== 'boolean'
        || typeof member.reading?.heading !== 'string' || !Array.isArray(member.reading?.bullets))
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
async function loadReadingPage({ jobId, accountId, snapshotId, readScope,
  filter = { bidder: '', event: '', topic: '' }, cursor = null, fetcher = fetch }) {
  const query = new URLSearchParams({ job_id: jobId,
    ...(readScope.storyline_release_id ? { storyline_release_id: readScope.storyline_release_id } : {}),
    ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value)),
    ...(cursor ? { cursor } : {}) });
  const response = await fetcher('/api/storylines/reading?' + query, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('READING_PAGE_UNAVAILABLE');
  return decodeReadingPage(await response.json(), { jobId, accountId, snapshotId, readScope,
    filter, cursor });
}
function appendReadingPage(current, next) {
  if (next.groups.length === 0 || current.next_cursor !== next.cursor || next.start_ordinal !== current.groups.length
    || current.ordinary_chronological_account_id !== next.ordinary_chronological_account_id
    || current.analysis_snapshot_id !== next.analysis_snapshot_id
    || current.matching_groups !== next.matching_groups
    || JSON.stringify(current.filter) !== JSON.stringify(next.filter)
    || next.groups.some(group => current.groups.some(prior => prior.group_id === group.group_id))) {
    throw new Error('READING_PAGE_INVALID');
  }
  return { ...next, cursor: null, start_ordinal: 0, groups: [...current.groups, ...next.groups] };
}
async function loadAllReadingPages({ initialPage = null, onPage = () => {},
  isCurrent = () => true, loader = loadReadingPage, ...binding }) {
  if (!isCurrent()) return null;
  let page = initialPage;
  const seen = new Set();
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
module.exports = { loadReadingPage, decodeReadingPage, decodeAssembledReadingPage,
  appendReadingPage, loadAllReadingPages };
