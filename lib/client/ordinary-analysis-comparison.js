'use strict';

const { loadOrdinaryEvidence } = require('./ordinary-analysis-client');
const { COMPARISON_QUALIFICATION }
  = require('../storylines/ordinary-analysis-comparison-public');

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
    'ordinary_analysis_job_id', 'analysis_snapshot_id', 'storyline_release_id',
    'eligible_positive_fact_count'])
    && SCOPE.test(row.scope_key || '') && text(row.label, 160)
    && text(row.transaction_id, 128) && /^[a-z0-9:-]+$/.test(row.transaction_id)
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(row.ordinary_analysis_job_id || '')
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(row.analysis_snapshot_id || '')
    && RELEASE.test(row.storyline_release_id || '')
    && Number.isSafeInteger(row.eligible_positive_fact_count)
    && row.eligible_positive_fact_count >= 0;
}
function decodeOrdinaryAnalysisComparisonAvailability(value) {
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
  for (const key of ['scope_key', 'transaction_id', 'ordinary_analysis_job_id',
    'analysis_snapshot_id', 'storyline_release_id']) {
    if (ready && new Set(value.eligible_releases.map(row => row[key])).size
      !== value.eligible_releases.length) fail();
  }
  return structuredClone(value);
}
function validSource(link, release, fact) {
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
  let url;
  try { url = new URL(href, 'http://comparison.local'); } catch { return false; }
  return url.origin === 'http://comparison.local'
    && url.pathname === `/storylines/deals/${encodeURIComponent(release.transaction_id)}`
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
  if (!verified.comparison_enabled || !exactKeys(query, ['schema', 'corpus_read_scope',
    'selected_storyline_release_ids', 'concept_id'])
    || query.schema !== 'storylines-ordinary-analysis-comparison-query/1.0.0'
    || JSON.stringify(query.corpus_read_scope) !== JSON.stringify(verified.corpus_read_scope)
    || !Array.isArray(query.selected_storyline_release_ids)
    || query.selected_storyline_release_ids.length < 2
    || new Set(query.selected_storyline_release_ids).size
      !== query.selected_storyline_release_ids.length
    || query.selected_storyline_release_ids.some(id => !verified.eligible_releases
      .some(row => row.storyline_release_id === id))
    || !CONCEPT.test(query.concept_id || '')) fail('QUERY_INVALID');
  const body = await request('/api/storylines/analysis-comparison', { method: 'POST',
    credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query) }, fetcher);
  return decodeResult(body, query, verified);
}
async function loadOrdinaryComparisonEvidence({ release, fact, link, fetcher = fetch } = {}) {
  if (!validRelease(release) || !validFact(fact, release, fact?.concept_id)
    || !fact.source_links.some(row => row.evidence_span_id === link?.evidence_span_id
      && row.href === link?.href) || !validSource(link, release, fact)) fail();
  const url = new URL(link.href, 'http://comparison.local');
  return loadOrdinaryEvidence({ jobId: release.ordinary_analysis_job_id,
    readScope: { storyline_release_id: release.storyline_release_id },
    evidenceSpanId: link.evidence_span_id, sourceContext: true,
    analysisSnapshotId: url.searchParams.get('analysis_snapshot_id'),
    occurrenceId: fact.occurrence_id, recordId: fact.record_id, fetcher });
}

module.exports = { decodeOrdinaryAnalysisComparisonAvailability,
  loadOrdinaryAnalysisComparisonAvailability, compareOrdinaryAnalyses,
  loadOrdinaryComparisonEvidence, decodeOrdinaryAnalysisComparisonResult: decodeResult };
