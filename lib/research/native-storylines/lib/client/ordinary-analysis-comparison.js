'use strict';

const { isOrdinarySearchEvent }
  = require('../../../../../storylines/lib/storylines/ordinary-analysis-search-vocabulary');

const { loadOrdinaryEvidence } = require('../../../../../storylines/lib/client/ordinary-analysis-client');
const { COMPARISON_QUALIFICATION, comparisonMemberFields, comparisonMemberKey,
  validComparisonMemberIdentity, validSavedComparisonSource, savedComparisonHref }
  = require('../../../../../storylines/lib/storylines/ordinary-analysis-comparison-public');

const AVAILABILITY_SCHEMA = 'storylines-ordinary-analysis-comparison-availability/1.0.0';
const RESULT_SCHEMA = 'storylines-ordinary-analysis-comparison-result/1.0.0';
const RELEASE = /^storyline-release:[a-f0-9]{64}$/;
const CORPUS = /^corpus-scope:[a-f0-9]{64}$/;
const SEARCH_INDEX = /^ordinary-analysis-search-index:[a-f0-9]{64}$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const CONCEPT = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MISSING_INPUTS = Object.freeze(['CORPUS_READ_SCOPE', 'EXACT_ELIGIBLE_RELEASE_IDS',
  'ELIGIBLE_POSITIVE_FACTS', 'SEARCH_INDEX_VERSION', 'COMPARISON_UNIVERSE_VERSION']);
const LOCATION_KEYS = new Set(['comparison', 'set', 'deal', 'event']);
const HISTORY_MUTATION_VERSIONS = new WeakMap();

function fail(code = 'RESPONSE_INVALID') {
  throw new Error(`ORDINARY_ANALYSIS_COMPARISON_CLIENT_${code}`);
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function text(value, maximum = 4000) {
  return typeof value === 'string' && value.trim() === value && value.length > 0
    && value.length <= maximum && !/[\u0000-\u001f]/.test(value);
}
function validIdentity(value, keys) {
  return exactKeys(value, keys) && keys.every(key => text(value[key], 120));
}
function validRelease(row) {
  return exactKeys(row, ['scope_key', 'label', 'transaction_id',
    ...comparisonMemberFields(row), 'analysis_snapshot_id', 'storyline_release_id',
    'eligible_positive_fact_count'])
    && SCOPE.test(row.scope_key || '') && text(row.label, 160)
    && text(row.transaction_id, 128) && /^[a-z0-9:-]+$/.test(row.transaction_id)
    && validComparisonMemberIdentity(row)
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(row.analysis_snapshot_id || '')
    && RELEASE.test(row.storyline_release_id || '')
    && Number.isSafeInteger(row.eligible_positive_fact_count)
    && row.eligible_positive_fact_count >= 0;
}
function decodeOrdinaryAnalysisComparisonAvailability(value) {
  if (value?.state === 'INSUFFICIENT_ELIGIBLE_DEALS') {
    if (!exactKeys(value, ['schema', 'state', 'collection_id', 'comparison_enabled', 'corpus_read_scope',
      'comparison_universe', 'search_index', 'eligible_releases', 'missing_inputs'])
      || value.schema !== AVAILABILITY_SCHEMA || value.comparison_enabled !== false
      || value.corpus_read_scope !== null
      || !/^ordinary-analysis-release-collection:[a-f0-9]{64}$/.test(value.collection_id || '')
      || !validIdentity(value.comparison_universe, ['name', 'version'])
      || !exactKeys(value.search_index, ['search_index_id', 'version'])
      || !SEARCH_INDEX.test(value.search_index.search_index_id || '') || !text(value.search_index.version, 120)
      || !Array.isArray(value.eligible_releases) || value.eligible_releases.length !== 1
      || !value.eligible_releases[0]
      || !validReleaseCoverage(value.eligible_releases[0].release_coverage)
      || !validRelease(Object.fromEntries(Object.entries(value.eligible_releases[0])
        .filter(([key]) => key !== 'release_coverage')))
      || value.eligible_releases[0].member_kind !== 'SAVED_RELEASE'
      || value.eligible_releases[0].eligible_positive_fact_count < 1
      || JSON.stringify(value.missing_inputs) !== JSON.stringify(['SECOND_ELIGIBLE_DEAL'])) fail();
    return structuredClone(value);
  }
  const ready = value?.state === 'READY';
  if (!exactKeys(value, ['schema', 'state', 'comparison_enabled', 'corpus_read_scope',
    'comparison_universe', 'search_index', 'eligible_releases', 'missing_inputs'])
    || value.schema !== AVAILABILITY_SCHEMA
    || !['READY', 'CORPUS_READ_SCOPE_REQUIRED'].includes(value.state)
    || value.comparison_enabled !== ready || !Array.isArray(value.eligible_releases)
    || !Array.isArray(value.missing_inputs)
    || (ready ? !exactKeys(value.corpus_read_scope, ['corpus_scope_id'])
      || !CORPUS.test(value.corpus_read_scope.corpus_scope_id || '')
      || !validIdentity(value.comparison_universe, ['name', 'version'])
      || !exactKeys(value.search_index, ['search_index_id', 'version'])
      || !SEARCH_INDEX.test(value.search_index.search_index_id || '')
      || !text(value.search_index.version, 120)
      || value.eligible_releases.length < 2 || value.eligible_releases.some(row => !validRelease(row))
      || value.missing_inputs.length !== 0
      : value.corpus_read_scope !== null || value.comparison_universe !== null
        || value.search_index !== null || value.eligible_releases.length !== 0
        || JSON.stringify(value.missing_inputs) !== JSON.stringify(MISSING_INPUTS))) fail();
  if (ready && new Set(value.eligible_releases.map(comparisonMemberKey)).size
    !== value.eligible_releases.length) fail();
  for (const key of ['scope_key', 'transaction_id',
    'analysis_snapshot_id', 'storyline_release_id']) {
    if (ready && new Set(value.eligible_releases.map(row => row[key])).size
      !== value.eligible_releases.length) fail();
  }
  return structuredClone(value);
}
function assertConceptIds(conceptIds) {
  if (!Array.isArray(conceptIds) || conceptIds.length === 0
    || new Set(conceptIds).size !== conceptIds.length
    || conceptIds.some(value => !isOrdinarySearchEvent(value))) {
    fail('LOCATION_INVALID');
  }
  return new Set(conceptIds);
}
function assertSubmittedQuery(value, availability) {
  const verified = decodeOrdinaryAnalysisComparisonAvailability(availability);
  if (!verified.comparison_enabled || !exactKeys(value, ['schema', 'corpus_read_scope',
    'selected_storyline_release_ids', 'concept_id'])
    || value.schema !== 'storylines-ordinary-analysis-comparison-query/1.0.0'
    || JSON.stringify(value.corpus_read_scope) !== JSON.stringify(verified.corpus_read_scope)
    || !Array.isArray(value.selected_storyline_release_ids)
    || value.selected_storyline_release_ids.length < 2
    || value.selected_storyline_release_ids.length > verified.eligible_releases.length
    || new Set(value.selected_storyline_release_ids).size
      !== value.selected_storyline_release_ids.length
    || value.selected_storyline_release_ids.some(id => !verified.eligible_releases
      .some(row => row.storyline_release_id === id))
    || !isOrdinarySearchEvent(value.concept_id)) fail('QUERY_INVALID');
  return structuredClone(value);
}
function one(params, key) {
  const values = params.getAll(key);
  if (values.length !== 1) fail('LOCATION_INVALID');
  return values[0];
}
function ordinaryAnalysisComparisonHref(query, availability, conceptIds,
  pathname = '/research/storylines/compare') {
  const verified = assertSubmittedQuery(query, availability);
  if (!assertConceptIds(conceptIds).has(verified.concept_id)
    || typeof pathname !== 'string' || !pathname.startsWith('/')
    || pathname.includes('?') || pathname.includes('#')) fail('LOCATION_INVALID');
  const params = new URLSearchParams({ comparison: '1',
    set: verified.corpus_read_scope.corpus_scope_id });
  verified.selected_storyline_release_ids.forEach(id => params.append('deal', id));
  params.set('event', verified.concept_id);
  return `${pathname}?${params}`;
}
function decodeOrdinaryAnalysisComparisonLocation(search, availability, conceptIds) {
  const params = new URLSearchParams(search || '');
  if (!params.has('comparison')) {
    if ([...params.keys()].length !== 0) fail('LOCATION_INVALID');
    return null;
  }
  if ([...params.keys()].some(key => !LOCATION_KEYS.has(key))
    || one(params, 'comparison') !== '1') fail('LOCATION_INVALID');
  const selected = params.getAll('deal'); let query;
  try {
    query = assertSubmittedQuery({
      schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
      corpus_read_scope: { corpus_scope_id: one(params, 'set') },
      selected_storyline_release_ids: selected,
      concept_id: one(params, 'event')
    }, availability);
  } catch { fail('LOCATION_INVALID'); }
  if (!assertConceptIds(conceptIds).has(query.concept_id)) fail('LOCATION_INVALID');
  return query;
}
function historyStateForHref(state, href) {
  if (!state || typeof state !== 'object' || Array.isArray(state) || state.__N !== true) return state;
  if (typeof state.url !== 'string' || typeof state.as !== 'string'
    || !state.options || typeof state.options !== 'object' || Array.isArray(state.options)) {
    fail('LOCATION_INVALID');
  }
  return { ...state, url: href, as: href,
    options: { ...state.options, shallow: true, scroll: false } };
}
function historyMutationVersion(windowObject) {
  return HISTORY_MUTATION_VERSIONS.get(windowObject) || 0;
}
function recordHistoryMutation(windowObject) {
  HISTORY_MUTATION_VERSIONS.set(windowObject, historyMutationVersion(windowObject) + 1);
}
function replaceOrdinaryAnalysisComparisonLocation(query, availability, conceptIds,
  windowObject = window) {
  if (!windowObject?.history?.replaceState
    || typeof windowObject.location?.pathname !== 'string') fail('LOCATION_INVALID');
  const href = query === null ? windowObject.location.pathname
    : ordinaryAnalysisComparisonHref(query, availability, conceptIds,
      windowObject.location.pathname);
  windowObject.history.replaceState(historyStateForHref(windowObject.history.state, href), '', href);
  recordHistoryMutation(windowObject);
  return href;
}
function pushOrdinaryAnalysisComparisonLocation(query, availability, conceptIds,
  windowObject = window) {
  if (!windowObject?.history?.pushState
    || typeof windowObject.location?.pathname !== 'string') fail('LOCATION_INVALID');
  const href = ordinaryAnalysisComparisonHref(query, availability, conceptIds,
    windowObject.location.pathname);
  windowObject.history.pushState(historyStateForHref(windowObject.history.state, href), '', href);
  recordHistoryMutation(windowObject);
  return href;
}
function observeOrdinaryAnalysisComparisonLocation({ windowObject = window, availability,
  conceptIds, onChange, onInvalid }) {
  if (!windowObject?.addEventListener || !windowObject?.removeEventListener
    || typeof onChange !== 'function' || typeof onInvalid !== 'function') {
    fail('LOCATION_INVALID');
  }
  let lastSearch;
  let lastMutationVersion = historyMutationVersion(windowObject);
  const listener = () => {
    const search = windowObject.location.search || '';
    const mutationVersion = historyMutationVersion(windowObject);
    if (search === lastSearch && mutationVersion === lastMutationVersion) return;
    lastSearch = search; lastMutationVersion = mutationVersion;
    try { onChange(decodeOrdinaryAnalysisComparisonLocation(search, availability, conceptIds)); }
    catch (error) { onInvalid(error); }
  };
  const pageShow = event => { if (event?.persisted === true) listener(); };
  const pageHide = () => {
    lastSearch = undefined;
    lastMutationVersion = historyMutationVersion(windowObject);
  };
  windowObject.addEventListener('popstate', listener);
  windowObject.addEventListener('pageshow', pageShow);
  windowObject.addEventListener('pagehide', pageHide);
  return () => {
    windowObject.removeEventListener('popstate', listener);
    windowObject.removeEventListener('pageshow', pageShow);
    windowObject.removeEventListener('pagehide', pageHide);
  };
}
function validSource(link, release, fact) {
  if (release.member_kind === 'SAVED_RELEASE') return validSavedComparisonSource(link, release, fact);
  if (!exactKeys(link, ['evidence_span_id', 'href'])
    || !/^evidence-span:[a-f0-9]{64}$/.test(link.evidence_span_id || '')) return false;
  let url;
  try { url = new URL(link.href, 'http://comparison.local'); } catch { return false; }
  return url.origin === 'http://comparison.local'
    && url.pathname === '/api/storylines/analysis-result'
    && [...url.searchParams.keys()].sort().join('\0') === ['job_id', 'storyline_release_id',
      'evidence_span_id', 'source_context', 'analysis_snapshot_id', 'occurrence_id',
      'record_id'].sort().join('\0')
    && url.searchParams.get('job_id') === release.ordinary_analysis_job_id
    && url.searchParams.get('storyline_release_id') === release.storyline_release_id
    && url.searchParams.get('evidence_span_id') === link.evidence_span_id
    && url.searchParams.get('source_context') === '1'
    && url.searchParams.get('analysis_snapshot_id') === release.analysis_snapshot_id
    && url.searchParams.get('occurrence_id') === fact.occurrence_id
    && url.searchParams.get('record_id') === fact.record_id;
}
function validEvent(href, release, occurrenceId) {
  if (release.member_kind === 'SAVED_RELEASE') return href === savedComparisonHref(release, occurrenceId);
  let url;
  try { url = new URL(href, 'http://comparison.local'); } catch { return false; }
  return url.origin === 'http://comparison.local'
    && url.pathname === `/research/storylines/deals/${encodeURIComponent(release.transaction_id)}`
    && [...url.searchParams.keys()].sort().join('\0')
      === ['job_id', 'storyline_release_id'].sort().join('\0')
    && url.searchParams.get('job_id') === release.ordinary_analysis_job_id
    && url.searchParams.get('storyline_release_id') === release.storyline_release_id
    && url.hash === `#${encodeURIComponent(occurrenceId)}`;
}
function validFact(fact, release, conceptId) {
  return exactKeys(fact, ['record_id', 'occurrence_id', 'concept_id', 'date_state',
    'date', 'heading', 'lead', 'details', 'source_links', 'event_href'])
    && PUBLIC_ID.test(fact.record_id || '')
    && /^occurrence:[a-f0-9]{64}$/.test(fact.occurrence_id || '')
    && fact.concept_id === conceptId
    && ['EXACT_DATE', 'STATED_DATE_UNSORTED', 'RELATIVE_ONLY', 'UNSTATED']
      .includes(fact.date_state)
    && (fact.date === null || text(fact.date, 160)) && text(fact.heading, 240)
    && (fact.lead === null || text(fact.lead))
    && Array.isArray(fact.details) && fact.details.length <= 100
    && fact.details.every(item => text(item))
    && Array.isArray(fact.source_links) && fact.source_links.length > 0
    && fact.source_links.every(link => validSource(link, release, fact))
    && new Set(fact.source_links.map(link => link.evidence_span_id)).size
      === fact.source_links.length
    && validEvent(fact.event_href, release, fact.occurrence_id);
}
function validReleaseCoverage(value) {
  return exactKeys(value, ['status', 'source_gaps_present', 'qualification'])
    && ['NOT_RECORDED', 'NOT_RUN', 'PARTIAL', 'COMPLETE', 'FAILED'].includes(value.status)
    && typeof value.source_gaps_present === 'boolean'
    && value.qualification === 'REVIEWED_RELEASE';
}
function decodeResult(value, query, availability) {
  const available = decodeOrdinaryAnalysisComparisonAvailability(availability);
  const coverage = value?.coverage;
  const releases = new Map(available.eligible_releases
    .map(row => [row.storyline_release_id, row]));
  const eligibleCount = query?.selected_storyline_release_ids?.reduce((sum, id) =>
    sum + (releases.get(id)?.eligible_positive_fact_count || 0), 0);
  if (!exactKeys(value, ['schema', 'corpus_read_scope', 'comparison_universe',
    'search_index', 'concept_id', 'coverage', 'releases', 'qualification'])
    || value.schema !== RESULT_SCHEMA || !available.comparison_enabled
    || JSON.stringify(value.corpus_read_scope) !== JSON.stringify(query.corpus_read_scope)
    || JSON.stringify(value.comparison_universe) !== JSON.stringify(available.comparison_universe)
    || JSON.stringify(value.search_index) !== JSON.stringify(available.search_index)
    || value.concept_id !== query.concept_id || !CONCEPT.test(value.concept_id || '')
    || !exactKeys(coverage, ['selected_release_count', 'eligible_positive_fact_count',
      'matching_fact_count', 'complete']) || coverage.complete !== true
    || !Array.isArray(value.releases)
    || value.releases.length !== query.selected_storyline_release_ids.length
    || coverage.selected_release_count !== value.releases.length
    || value.qualification !== COMPARISON_QUALIFICATION
    || value.releases.some((row, index) => {
      const release = releases.get(query.selected_storyline_release_ids[index]);
      return !release || !exactKeys(row, ['storyline_release_id', 'scope_key', 'label',
        'transaction_id', 'release_coverage', 'state', 'matching_fact_count', 'facts'])
        || row.storyline_release_id !== release.storyline_release_id
        || row.scope_key !== release.scope_key || row.label !== release.label
        || row.transaction_id !== release.transaction_id
        || !validReleaseCoverage(row.release_coverage)
        || !['MATCHING_ELIGIBLE_POSITIVE_FACTS',
          'NO_MATCHING_ELIGIBLE_POSITIVE_FACT'].includes(row.state)
        || !Array.isArray(row.facts) || row.matching_fact_count !== row.facts.length
        || (row.facts.length > 0) !== (row.state === 'MATCHING_ELIGIBLE_POSITIVE_FACTS')
        || row.facts.some(fact => !validFact(fact, release, value.concept_id));
    })) fail();
  const allFacts = value.releases.flatMap(row => row.facts);
  if (![coverage.selected_release_count, coverage.eligible_positive_fact_count,
    coverage.matching_fact_count].every(item => Number.isSafeInteger(item) && item >= 0)
    || coverage.eligible_positive_fact_count !== eligibleCount
    || coverage.matching_fact_count !== allFacts.length
    || coverage.eligible_positive_fact_count < coverage.matching_fact_count
    || new Set(allFacts.map(fact => fact.record_id)).size !== allFacts.length) fail();
  return structuredClone(value);
}
async function request(url, options, fetcher) {
  let response; let body;
  try { response = await fetcher(url, options); body = await response.json(); }
  catch { fail('UNAVAILABLE'); }
  if (!response.ok || response.status !== 200) fail('UNAVAILABLE');
  return body;
}
async function loadOrdinaryAnalysisComparisonAvailability({ fetcher = fetch } = {}) {
  return decodeOrdinaryAnalysisComparisonAvailability(await request(
    '/api/storylines/analysis-comparison', { credentials: 'same-origin', cache: 'no-store' }, fetcher));
}
async function compareOrdinaryAnalyses({ query, availability, fetcher = fetch } = {}) {
  const verified = decodeOrdinaryAnalysisComparisonAvailability(availability);
  const submitted = assertSubmittedQuery(query, verified);
  const body = await request('/api/storylines/analysis-comparison', { method: 'POST',
    credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(submitted) }, fetcher);
  return decodeResult(body, submitted, verified);
}
async function loadOrdinaryComparisonEvidence({ release, fact, link, fetcher = fetch } = {}) {
  release = structuredClone(release); fact = structuredClone(fact); link = structuredClone(link);
  if (!validRelease(release) || !validFact(fact, release, fact?.concept_id)
    || !fact.source_links.some(row => row.evidence_span_id === link?.evidence_span_id
      && row.href === link?.href) || !validSource(link, release, fact)) fail();
  if (release.member_kind === 'SAVED_RELEASE') {
    const expected = fact.source_links.find(row => row.evidence_span_id === link.evidence_span_id);
    if (!sameJson(expected, link)) fail();
    const response = await request(link.href, { credentials: 'same-origin', cache: 'no-store' }, fetcher);
    if (!validSavedResponse(response, release, fact, ['record_id', 'evidence'])
      || response.record_id !== fact.record_id || !sameJson(response.evidence, link.evidence)) fail();
    return { schema: 'storylines-scoped-evidence/1.0.0',
      read_scope: { storyline_release_id: release.storyline_release_id }, ...response.evidence,
      context_start_byte: response.evidence.start_byte, context_end_byte: response.evidence.end_byte,
      context_text: response.evidence.quotation };
  }
  const url = new URL(link.href, 'http://comparison.local');
  return loadOrdinaryEvidence({ jobId: release.ordinary_analysis_job_id,
    readScope: { storyline_release_id: release.storyline_release_id },
    evidenceSpanId: link.evidence_span_id, sourceContext: true,
    analysisSnapshotId: url.searchParams.get('analysis_snapshot_id'),
    occurrenceId: fact.occurrence_id, recordId: fact.record_id, fetcher });
}

function sameJson(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}
function validSavedResponse(value, release, fact, extra) {
  return exactKeys(value, ['schema', 'member_id', 'storyline_release_id',
    'analysis_snapshot_id', 'occurrence_id', ...extra])
    && value.schema === 'storylines-saved-release-comparison-read/1.0.0'
    && value.member_id === release.saved_release_member_id
    && value.storyline_release_id === release.storyline_release_id
    && value.analysis_snapshot_id === release.analysis_snapshot_id
    && value.occurrence_id === fact.occurrence_id;
}
async function loadOrdinaryComparisonEvent({ release, fact, fetcher = fetch } = {}) {
  release = structuredClone(release); fact = structuredClone(fact);
  if (!validRelease(release) || release.member_kind !== 'SAVED_RELEASE'
    || !validFact(fact, release, fact?.concept_id)) fail();
  const response = await request(fact.event_href,
    { credentials: 'same-origin', cache: 'no-store' }, fetcher);
  if (!validSavedResponse(response, release, fact, ['facts'])
    || !Array.isArray(response.facts) || response.facts.length === 0
    || response.facts.length > release.eligible_positive_fact_count
    || response.facts.some(row => !CONCEPT.test(row?.concept_id || '')
      || !validFact(row, release, row.concept_id) || row.occurrence_id !== fact.occurrence_id)
    || new Set(response.facts.map(row => row.record_id)).size !== response.facts.length
    || !response.facts.some(row => sameJson(row, fact))) fail();
  return structuredClone(response);
}

module.exports = { decodeOrdinaryAnalysisComparisonAvailability,
  loadOrdinaryAnalysisComparisonAvailability, compareOrdinaryAnalyses,
  loadOrdinaryComparisonEvidence, loadOrdinaryComparisonEvent,
  decodeOrdinaryAnalysisComparisonResult: decodeResult,
  decodeOrdinaryAnalysisComparisonLocation, observeOrdinaryAnalysisComparisonLocation,
  ordinaryAnalysisComparisonHref, pushOrdinaryAnalysisComparisonLocation,
  replaceOrdinaryAnalysisComparisonLocation };
