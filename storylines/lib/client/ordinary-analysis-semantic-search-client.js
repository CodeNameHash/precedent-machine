'use strict';

const { isDealPagePath } = require('./deal-page-path');

const AVAILABILITY_SCHEMA = 'storylines-ordinary-analysis-semantic-search-availability/1.0.0';
const QUERY_SCHEMA = 'storylines-ordinary-analysis-semantic-search-query/1.0.0';
const RESULT_SCHEMA = 'storylines-ordinary-analysis-semantic-search-result/1.0.0';
const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const JOB = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE = /^storyline-release:[a-f0-9]{64}$/;
const SNAPSHOT = /^analysis-snapshot:[a-f0-9]{64}$/;
const OCCURRENCE = /^occurrence:[a-f0-9]{64}$/;
const EVIDENCE = /^evidence-span:[a-f0-9]{64}$/;
const CURSOR = /^ordinary-analysis-semantic-search-cursor:[a-f0-9]{64}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const UNAVAILABLE_REASONS = new Set([
  'SEMANTIC_INDEX_NOT_CONFIGURED', 'RETRIEVAL_POLICY_NOT_QUALIFIED',
  'QUERY_ENCODING_NOT_CONFIGURED', 'QUERY_ENCODING_AUTHORITY_REQUIRED',
  'QUERY_ENCODING_BUDGET_EXHAUSTED', 'QUERY_ENCODING_FAILED', 'QUERY_VECTOR_INVALID',
  'RETRIEVAL_SCOPE_DRIFT', 'SOURCE_BINDING_DRIFT'
]);

function fail(code = 'RESPONSE_INVALID') {
  throw new Error(`ORDINARY_ANALYSIS_SEMANTIC_SEARCH_CLIENT_${code}`);
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function safeText(value, maximum) {
  return typeof value === 'string' && value.trim() === value && value.length > 0
    && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value);
}
function validLocator(locator, lane) {
  return exactKeys(locator, ['transaction_id', 'ordinary_analysis_job_id',
    'storyline_release_id']) && typeof locator.transaction_id === 'string'
    && /^[a-z0-9:-]{1,128}$/.test(locator.transaction_id)
    && JOB.test(locator.ordinary_analysis_job_id || '')
    && (lane === 'DRAFT' ? locator.storyline_release_id === null
      : RELEASE.test(locator.storyline_release_id || ''));
}
function validScope(scope) {
  return exactKeys(scope, ['scope_key', 'label', 'lane', 'result_locator'])
    && SCOPE.test(scope.scope_key || '') && safeText(scope.label, 160)
    && ['DRAFT', 'REVIEWED'].includes(scope.lane)
    && validLocator(scope.result_locator, scope.lane);
}
function validRetrievalScope(scope) {
  return exactKeys(scope, ['retrieval_scope_id', 'semantic_index_id', 'index_version',
    'encoder_identity_digest', 'scopes'])
    && /^semantic-retrieval-scope:[a-f0-9]{64}$/.test(scope.retrieval_scope_id || '')
    && /^ordinary-analysis-semantic-index:[a-f0-9]{64}$/.test(scope.semantic_index_id || '')
    && safeText(scope.index_version, 120) && SHA256.test(scope.encoder_identity_digest || '')
    && Array.isArray(scope.scopes) && scope.scopes.length > 0 && scope.scopes.length <= 10
    && scope.scopes.every(validScope)
    && new Set(scope.scopes.map(row => row.scope_key)).size === scope.scopes.length;
}
function validReasons(reasons, required) {
  return Array.isArray(reasons) && new Set(reasons).size === reasons.length
    && reasons.every(reason => UNAVAILABLE_REASONS.has(reason))
    && (!required || reasons.length > 0);
}
function decodeAvailability(value) {
  const ready = value?.state === 'READY';
  if (!exactKeys(value, ['schema', 'state', 'semantic_search_enabled', 'retrieval_scope',
    'unavailable_reasons']) || value.schema !== AVAILABILITY_SCHEMA
    || !['READY', 'UNAVAILABLE'].includes(value.state)
    || typeof value.semantic_search_enabled !== 'boolean'
    || !validReasons(value.unavailable_reasons, !ready)
    || (value.retrieval_scope !== null && !validRetrievalScope(value.retrieval_scope))
    || (ready && (value.semantic_search_enabled !== true || !value.retrieval_scope
      || value.unavailable_reasons.length !== 0))
    || (!ready && value.semantic_search_enabled !== false)) fail();
  return structuredClone(value);
}
function assertQuery(value) {
  if (!exactKeys(value, ['schema', 'scope_keys', 'text', 'cursor', 'limit'])
    || value.schema !== QUERY_SCHEMA || !Array.isArray(value.scope_keys)
    || value.scope_keys.length < 1 || value.scope_keys.length > 10
    || new Set(value.scope_keys).size !== value.scope_keys.length
    || value.scope_keys.some(key => !SCOPE.test(key || ''))
    || !safeText(value.text, 512) || value.text.length < 3
    || (value.cursor !== null && !CURSOR.test(value.cursor || ''))
    || !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 20) fail('QUERY_INVALID');
  return structuredClone(value);
}
function sourceUrl(row, locator) {
  if (!exactKeys(row.source_link, ['evidence_span_id', 'href'])
    || row.source_link.evidence_span_id !== row.evidence_span_id) return null;
  let source;
  try { source = new URL(row.source_link.href, 'http://semantic-search.local'); }
  catch { return null; }
  const keys = ['analysis_snapshot_id', 'evidence_span_id', 'job_id', 'occurrence_id',
    'record_id', 'source_context', ...(locator.storyline_release_id
      ? ['storyline_release_id'] : [])].sort();
  if (source.origin !== 'http://semantic-search.local'
    || source.pathname !== '/api/storylines/analysis-result' || source.hash
    || [...source.searchParams.keys()].sort().join('\0') !== keys.join('\0')
    || source.searchParams.get('job_id') !== locator.ordinary_analysis_job_id
    || source.searchParams.get('storyline_release_id') !== locator.storyline_release_id
    || source.searchParams.get('evidence_span_id') !== row.evidence_span_id
    || source.searchParams.get('source_context') !== '1'
    || !SNAPSHOT.test(source.searchParams.get('analysis_snapshot_id') || '')
    || source.searchParams.get('occurrence_id') !== row.occurrence_id
    || source.searchParams.get('record_id') !== row.record_id) return null;
  return source;
}
function validEventHref(row, locator) {
  let target;
  try { target = new URL(row.href, 'http://semantic-search.local'); }
  catch { return false; }
  const keys = ['job_id', ...(locator.storyline_release_id ? ['storyline_release_id'] : [])].sort();
  return target.origin === 'http://semantic-search.local'
    && isDealPagePath(target.pathname, locator.transaction_id)
    && [...target.searchParams.keys()].sort().join('\0') === keys.join('\0')
    && target.searchParams.get('job_id') === locator.ordinary_analysis_job_id
    && target.searchParams.get('storyline_release_id') === locator.storyline_release_id
    && target.hash === `#${encodeURIComponent(row.occurrence_id)}`;
}
function validRow(row, lane, scopes) {
  const scope = scopes.get(row?.scope_key);
  const locator = scope?.result_locator;
  return exactKeys(row, ['scope_key', 'deal_label', 'lane', 'eligible_for_precedent',
    'rank', 'match_label', 'passage', 'occurrence_id', 'record_id', 'evidence_span_id',
    'source_link', 'href']) && scope?.lane === lane && row.deal_label === scope.label
    && row.lane === lane && row.eligible_for_precedent === (lane === 'REVIEWED')
    && Number.isSafeInteger(row.rank) && row.rank > 0 && row.match_label === 'SIMILAR_WORDING'
    && safeText(row.passage, 32768) && OCCURRENCE.test(row.occurrence_id || '')
    && PUBLIC_ID.test(row.record_id || '') && EVIDENCE.test(row.evidence_span_id || '')
    && Boolean(sourceUrl(row, locator)) && validEventHref(row, locator);
}
function validBinding(binding, retrievalScope) {
  return exactKeys(binding, ['retrieval_scope_id', 'semantic_index_id', 'index_version',
    'retrieval_policy_id', 'encoder_identity_digest'])
    && binding.retrieval_scope_id === retrievalScope.retrieval_scope_id
    && binding.semantic_index_id === retrievalScope.semantic_index_id
    && binding.index_version === retrievalScope.index_version
    && PUBLIC_ID.test(binding.retrieval_policy_id || '')
    && binding.encoder_identity_digest === retrievalScope.encoder_identity_digest;
}
function integerOrNull(value) {
  return value === null || (Number.isSafeInteger(value) && value >= 0);
}
function decodeResult(value, expectedQuery, availabilityValue) {
  const query = assertQuery(expectedQuery);
  const availability = decodeAvailability(availabilityValue);
  const ready = value?.state === 'READY';
  const coverage = value?.coverage;
  const rows = [...(value?.lanes?.reviewed || []), ...(value?.lanes?.draft || [])];
  const retrievalScope = availability.retrieval_scope;
  const scopes = new Map(retrievalScope?.scopes.map(row => [row.scope_key, row]) || []);
  const unavailableScopes = value?.unavailable_scopes;
  if (!exactKeys(value, ['schema', 'state', 'query', 'query_encoding', 'index_binding',
    'coverage', 'lanes', 'next_cursor', 'unavailable_scopes', 'unavailable_reasons'])
    || value.schema !== RESULT_SCHEMA || !['READY', 'UNAVAILABLE'].includes(value.state)
    || JSON.stringify(value.query) !== JSON.stringify(query)
    || !exactKeys(value.lanes, ['reviewed', 'draft'])
    || !Array.isArray(value.lanes.reviewed) || !Array.isArray(value.lanes.draft)
    || !exactKeys(coverage, ['selected_scope_count', 'indexed_record_count',
      'indexed_passage_count', 'matched_passage_count', 'returned_match_count', 'complete'])
    || coverage.selected_scope_count !== query.scope_keys.length
    || !integerOrNull(coverage.indexed_record_count)
    || !integerOrNull(coverage.indexed_passage_count)
    || !integerOrNull(coverage.matched_passage_count)
    || !Number.isSafeInteger(coverage.returned_match_count)
    || coverage.returned_match_count < 0 || coverage.returned_match_count !== rows.length
    || !Array.isArray(unavailableScopes) || new Set(unavailableScopes).size !== unavailableScopes.length
    || unavailableScopes.some(key => !query.scope_keys.includes(key))
    || !validReasons(value.unavailable_reasons, !ready)) fail();
  if (ready) {
    if (availability.state !== 'READY' || !retrievalScope
      || query.scope_keys.some(key => !scopes.has(key))
      || !exactKeys(value.query_encoding, ['query_vector_id', 'text_sha256',
        'encoder_identity_digest', 'source'])
      || !/^ordinary-analysis-semantic-query-vector:[a-f0-9]{64}$/
        .test(value.query_encoding.query_vector_id || '')
      || !SHA256.test(value.query_encoding.text_sha256 || '')
      || value.query_encoding.encoder_identity_digest !== retrievalScope.encoder_identity_digest
      || !['CACHE', 'PROVIDER'].includes(value.query_encoding.source)
      || !validBinding(value.index_binding, retrievalScope)
      || coverage.complete !== true || unavailableScopes.length !== 0
      || value.unavailable_reasons.length !== 0
      || coverage.indexed_record_count === null || coverage.indexed_passage_count === null
      || coverage.matched_passage_count === null
      || coverage.indexed_record_count > coverage.indexed_passage_count
      || coverage.matched_passage_count > coverage.indexed_passage_count
      || coverage.returned_match_count > coverage.matched_passage_count
      || (value.next_cursor !== null && !CURSOR.test(value.next_cursor || ''))
      || value.lanes.reviewed.some(row => !validRow(row, 'REVIEWED', scopes))
      || value.lanes.draft.some(row => !validRow(row, 'DRAFT', scopes))) fail();
    const ranks = rows.map(row => row.rank);
    const identities = rows.map(row => `${row.scope_key}\0${row.record_id}\0${row.evidence_span_id}`);
    if (new Set(ranks).size !== ranks.length || new Set(identities).size !== identities.length
      || value.lanes.reviewed.some((row, index, lane) => index > 0 && row.rank <= lane[index - 1].rank)
      || value.lanes.draft.some((row, index, lane) => index > 0 && row.rank <= lane[index - 1].rank)) fail();
  } else if (value.query_encoding !== null
    || (value.index_binding !== null && (!retrievalScope
      || !validBinding(value.index_binding, retrievalScope)))
    || coverage.complete !== false || coverage.returned_match_count !== 0 || rows.length !== 0
    || value.next_cursor !== null || unavailableScopes.length === 0
    || unavailableScopes.length !== query.scope_keys.length
    || query.scope_keys.some(key => !unavailableScopes.includes(key))) fail();
  return structuredClone(value);
}
async function request(url, options, fetcher) {
  let response; let body;
  try { response = await fetcher(url, options); body = await response.json(); }
  catch { fail('UNAVAILABLE'); }
  if (!response.ok || response.status !== 200) fail('UNAVAILABLE');
  return body;
}
async function loadOrdinaryAnalysisSemanticSearchAvailability({ fetcher = fetch } = {}) {
  return decodeAvailability(await request('/api/storylines/analysis-semantic-search',
    { credentials: 'same-origin', cache: 'no-store' }, fetcher));
}
async function searchOrdinaryAnalysesSemantically({ query, availability, fetcher = fetch } = {}) {
  const selected = assertQuery(query);
  return decodeResult(await request('/api/storylines/analysis-semantic-search', { method: 'POST',
    credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(selected) }, fetcher), selected, availability);
}
async function loadOrdinarySemanticSearchEvidence({ row, availability, fetcher = fetch } = {}) {
  const available = decodeAvailability(availability);
  const scope = available.retrieval_scope?.scopes.find(value => value.scope_key === row?.scope_key);
  if (!scope || !validRow(row, row.lane, new Map([[scope.scope_key, scope]]))) {
    fail('EVIDENCE_NOT_VERIFIED');
  }
  const source = sourceUrl(row, scope.result_locator);
  const body = await request(`${source.pathname}${source.search}`, { credentials: 'same-origin',
    cache: 'no-store' }, fetcher);
  const result = body?.result;
  const releaseScope = scope.lane === 'REVIEWED';
  if (!exactKeys(body, ['status', 'ordinary_analysis_job_id', 'analysis_run_id',
    'analysis_snapshot_id', 'result']) || body.status !== 'ready'
    || body.ordinary_analysis_job_id !== scope.result_locator.ordinary_analysis_job_id
    || !/^analysis-run:[a-f0-9]{64}$/.test(body.analysis_run_id || '')
    || body.analysis_snapshot_id !== source.searchParams.get('analysis_snapshot_id')
    || !exactKeys(result, ['schema', 'read_scope', 'evidence_span_id', 'document_id',
      'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'context_start_byte',
      'context_end_byte', 'context_text']) || result.schema !== 'storylines-scoped-evidence/1.0.0'
    || !(releaseScope ? exactKeys(result.read_scope, ['storyline_release_id'])
      && result.read_scope.storyline_release_id === scope.result_locator.storyline_release_id
      : exactKeys(result.read_scope, ['analysis_run_id'])
      && result.read_scope.analysis_run_id === body.analysis_run_id)
    || result.evidence_span_id !== row.evidence_span_id
    || result.quotation !== row.passage || !/^[a-f0-9]{64}$/.test(result.document_id || '')
    || !/^source-unit:[a-f0-9]{64}$/.test(result.source_unit_id || '')
    || !Number.isSafeInteger(result.start_byte) || result.start_byte < 0
    || !Number.isSafeInteger(result.end_byte) || result.end_byte <= result.start_byte
    || !Number.isSafeInteger(result.context_start_byte) || result.context_start_byte < 0
    || !Number.isSafeInteger(result.context_end_byte) || result.context_end_byte < result.end_byte
    || result.context_start_byte > result.start_byte || typeof result.context_text !== 'string') {
    fail('EVIDENCE_NOT_VERIFIED');
  }
  return structuredClone(result);
}

function semanticSearchCoverage(result) {
  return {
    indexed_search_complete: result?.state === 'READY' && result.coverage?.complete === true,
    more_indexed_matches: result?.state === 'READY' && result.next_cursor != null,
    source_examination: 'NOT_ESTABLISHED'
  };
}

module.exports = { AVAILABILITY_SCHEMA, QUERY_SCHEMA, RESULT_SCHEMA,
  semanticSearchCoverage,
  decodeOrdinaryAnalysisSemanticSearchAvailability: decodeAvailability,
  decodeOrdinaryAnalysisSemanticSearchResult: decodeResult,
  loadOrdinaryAnalysisSemanticSearchAvailability, searchOrdinaryAnalysesSemantically,
  loadOrdinarySemanticSearchEvidence };
