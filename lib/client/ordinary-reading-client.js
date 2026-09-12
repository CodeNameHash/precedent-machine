'use strict';

function decodeReadingPage(body, { jobId, accountId, snapshotId, readScope,
  filter = { bidder: '', event: '', topic: '' }, cursor = null }) {
  const page = body?.result;
  if (body?.job_id !== jobId || page?.schema !== 'storylines-reading-page/1.0.0'
    || page.ordinary_chronological_account_id !== accountId
    || page.analysis_snapshot_id !== snapshotId
    || JSON.stringify(page.read_scope) !== JSON.stringify(readScope)
    || ['bidder', 'event', 'topic'].some(key => page.filter?.[key] !== filter[key])
    || page.cursor !== cursor || !Array.isArray(page.groups)
    || !Number.isSafeInteger(page.start_ordinal) || page.start_ordinal < 0
    || !Number.isSafeInteger(page.matching_groups) || page.matching_groups < 0
    || page.start_ordinal + page.groups.length > page.matching_groups
    || (page.next_cursor === null) !== (page.start_ordinal + page.groups.length === page.matching_groups)
    || (page.next_cursor !== null && !/^reading-cursor:[a-f0-9]{64}$/.test(page.next_cursor))
    || !Array.isArray(page.filter_options?.bidders) || !Array.isArray(page.filter_options?.events)
    || page.groups.some(group => !/^occurrence:[a-f0-9]{64}$/.test(group.group_id)
      || !Array.isArray(group.members) || group.members.length < 1
      || group.members.some(member => !/^occurrence:[a-f0-9]{64}$/.test(member.occurrence_id)
        || typeof member.reading?.heading !== 'string' || !Array.isArray(member.reading?.bullets)))
    || new TextEncoder().encode(JSON.stringify(page)).byteLength > 250000) {
    throw new Error('READING_PAGE_INVALID');
  }
  return page;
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
  if (current.next_cursor !== next.cursor || next.start_ordinal !== current.groups.length
    || current.ordinary_chronological_account_id !== next.ordinary_chronological_account_id
    || current.analysis_snapshot_id !== next.analysis_snapshot_id
    || current.matching_groups !== next.matching_groups
    || JSON.stringify(current.filter) !== JSON.stringify(next.filter)
    || next.groups.some(group => current.groups.some(prior => prior.group_id === group.group_id))) {
    throw new Error('READING_PAGE_INVALID');
  }
  return { ...next, cursor: null, start_ordinal: 0, groups: [...current.groups, ...next.groups] };
}
module.exports = { loadReadingPage, decodeReadingPage, appendReadingPage };
