'use strict';

const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const CURSOR = /^ordinary-analysis-search-cursor:[a-f0-9]{64}$/;
const OCCURRENCE = /^occurrence:[a-f0-9]{64}$/;
const EVIDENCE = /^evidence-span:[a-f0-9]{64}$/;
const SNAPSHOT = /^analysis-snapshot:[a-f0-9]{64}$/;
const RECORD = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const RESPONSE_CATEGORIES = ['OUTRIGHT_REJECTION', 'CONDITIONAL_REFUSAL', 'CONCERN_WITHOUT_REJECTION'];

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SEARCH_CLIENT_${code}`); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function sourceLink(link, { jobId, releaseId, occurrenceId, topics }) {
  if (!exactKeys(link, ['evidence_span_id', 'href'])
    || !EVIDENCE.test(link.evidence_span_id || '')) return null;
  let source;
  try { source = new URL(link.href, 'http://search.local'); } catch { return null; }
  const contextual = source.searchParams.has('source_context');
  const expected = ['evidence_span_id', 'job_id',
    ...(releaseId ? ['storyline_release_id'] : []),
    ...(contextual ? ['source_context', 'analysis_snapshot_id', 'occurrence_id', 'record_id'] : [])].sort();
  if (source.origin !== 'http://search.local' || source.hash
    || source.pathname !== '/api/storylines/analysis-result'
    || [...source.searchParams.keys()].sort().join('\0') !== expected.join('\0')
    || source.searchParams.get('job_id') !== jobId
    || source.searchParams.get('evidence_span_id') !== link.evidence_span_id
    || source.searchParams.get('storyline_release_id') !== releaseId
    || (contextual && (!topics || source.searchParams.get('source_context') !== '1'
      || !SNAPSHOT.test(source.searchParams.get('analysis_snapshot_id') || '')
      || source.searchParams.get('occurrence_id') !== occurrenceId
      || !RECORD.test(source.searchParams.get('record_id') || '')))) return null;
  return source;
}
function validScope(row) {
  const locator = row?.result_locator;
  return exactKeys(row, ['scope_key', 'label', 'lane', 'result_locator'])
    && SCOPE.test(row.scope_key || '')
    && typeof row.label === 'string' && row.label.trim()
    && ['DRAFT', 'REVIEWED'].includes(row.lane)
    && exactKeys(locator, ['transaction_id', 'ordinary_analysis_job_id',
      'storyline_release_id'])
    && typeof locator.transaction_id === 'string' && /^[a-z0-9:-]{1,128}$/.test(locator.transaction_id)
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(locator.ordinary_analysis_job_id || '')
    && (row.lane === 'DRAFT' ? locator.storyline_release_id === null
      : /^storyline-release:[a-f0-9]{64}$/.test(locator.storyline_release_id || ''));
}
function validReferencedProposal(proposal, jobId, releaseId, snapshotId, lane) {
  if (!exactKeys(proposal, ['occurrence_id', 'heading', 'lead', 'unresolved_issue',
    'date_state', 'date', 'source_link'])
    || !OCCURRENCE.test(proposal.occurrence_id || '')
    || typeof proposal.heading !== 'string' || !proposal.heading.trim()
    || (proposal.lead !== null && (typeof proposal.lead !== 'string' || !proposal.lead.trim()))
    || typeof proposal.unresolved_issue !== 'boolean'
    || (lane === 'REVIEWED' && proposal.unresolved_issue)
    || !['EXACT_DATE', 'STATED_DATE_UNSORTED', 'RELATIVE_ONLY', 'UNSTATED']
      .includes(proposal.date_state)
    || (proposal.date !== null && typeof proposal.date !== 'string')) return false;
  const source = sourceLink(proposal.source_link, { jobId, releaseId,
    occurrenceId: proposal.occurrence_id, topics: true });
  return source?.searchParams.get('source_context') === '1'
    && source.searchParams.get('analysis_snapshot_id') === snapshotId;
}
function validProposalResponse(response, row, jobId, releaseId, snapshotId, category) {
  if (!exactKeys(response, ['record_id', 'revision_id', 'concept_id', 'category', 'stated_reason',
    'action', 'conditions', 'source_links', 'referenced_proposals'])
    || !RECORD.test(response.record_id || '')
    || !/^(?:revision|reviewed-revision|lawyer-authored-revision):[a-f0-9]{64}$/
      .test(response.revision_id || '')
    || ![null, ...RESPONSE_CATEGORIES].includes(response.category)
    || !['governance.decision', 'process.material_event'].includes(response.concept_id)
    || !row.event_types.includes(response.concept_id)
    || (response.concept_id === 'process.material_event'
      && ![null, 'CONCERN_WITHOUT_REJECTION'].includes(response.category))
    || (category && response.category !== category)
    || (response.stated_reason !== null && (typeof response.stated_reason !== 'string'
      || !response.stated_reason.trim()))
    || (response.action !== null && (typeof response.action !== 'string' || !response.action.trim()))
    || !Array.isArray(response.conditions) || response.conditions.some(item => typeof item !== 'string')
    || !Array.isArray(response.source_links) || response.source_links.length === 0
    || new Set(response.source_links.map(link => link.evidence_span_id)).size !== response.source_links.length
    || !Array.isArray(response.referenced_proposals)
    || (response.category !== null && response.referenced_proposals.length === 0)) return false;
  return response.source_links.every(link => {
    const source = sourceLink(link, { jobId, releaseId, occurrenceId: row.occurrence_id, topics: true });
    return source?.searchParams.get('record_id') === response.record_id
      && source.searchParams.get('analysis_snapshot_id') === snapshotId
      && source.searchParams.get('source_context') === '1'
      && row.source_links.some(saved => saved.evidence_span_id === link.evidence_span_id);
  }) && response.referenced_proposals.every(proposal =>
    validReferencedProposal(proposal, jobId, releaseId, snapshotId, row.lane)
      && row.referenced_proposals.some(saved => JSON.stringify(saved) === JSON.stringify(proposal)))
    && new Set(response.referenced_proposals.map(proposal => proposal.source_link.href)).size
      === response.referenced_proposals.length;
}
function validRow(row, lane, selectedScopes, locators, topics = false, responses = false, category = null) {
  if (!exactKeys(row, ['scope_key', 'deal_label', 'lane', 'eligible_for_precedent',
    'occurrence_id', 'unresolved_issue', 'event_types', 'date_state', 'date', 'heading', 'lead', 'bidders',
    'source_links', 'href', ...(topics ? ['decision_details', 'referenced_proposals',
      'match_explanation', 'evidence_scope'] : []), ...(responses ? ['proposal_responses'] : [])])
    || (topics && (typeof row.match_explanation !== 'string' || !row.match_explanation
      || !Array.isArray(row.decision_details) || row.decision_details.some(detail =>
        !exactKeys(detail, ['label', 'text']) || !['Decision maker', 'Board action',
          'Subject and stated context', 'Conditions', 'Qualifications'].includes(detail.label)
        || typeof detail.text !== 'string')
      || !Array.isArray(row.referenced_proposals) || row.referenced_proposals.length > 20))
    || row.lane !== lane || row.eligible_for_precedent !== (lane === 'REVIEWED')
    || typeof row.unresolved_issue !== 'boolean'
    || (lane === 'REVIEWED' && row.unresolved_issue)
    || !selectedScopes.has(row.scope_key) || typeof row.deal_label !== 'string'
    || !OCCURRENCE.test(row.occurrence_id || '')
    || !Array.isArray(row.event_types) || row.event_types.length === 0
    || !row.event_types.every(value => typeof value === 'string')
    || !['EXACT_DATE', 'STATED_DATE_UNSORTED', 'RELATIVE_ONLY', 'UNSTATED'].includes(row.date_state)
    || (row.date !== null && typeof row.date !== 'string')
    || typeof row.heading !== 'string' || (row.lead !== null && typeof row.lead !== 'string')
    || !Array.isArray(row.bidders) || !row.bidders.every(value => typeof value === 'string')
    || !Array.isArray(row.source_links)) return false;
  let target;
  try { target = new URL(row.href, 'http://search.local'); } catch { return false; }
  const targetKeys = [...target.searchParams.keys()].sort();
  const expectedTargetKeys = ['job_id', ...(lane === 'REVIEWED' ? ['storyline_release_id'] : [])].sort();
  const jobId = target.searchParams.get('job_id');
  const releaseId = target.searchParams.get('storyline_release_id');
  const locator = locators.get(row.scope_key);
  if (topics && (lane === 'REVIEWED'
    ? !exactKeys(row.evidence_scope, ['storyline_release_id'])
      || row.evidence_scope.storyline_release_id !== locator?.storyline_release_id
    : !exactKeys(row.evidence_scope, ['analysis_run_id'])
      || !/^analysis-run:[a-f0-9]{64}$/.test(row.evidence_scope.analysis_run_id || ''))) return false;
  if (!locator || target.origin !== 'http://search.local'
    || target.pathname !== `/research/storylines/deals/${encodeURIComponent(locator.transaction_id)}`
    || targetKeys.join('\0') !== expectedTargetKeys.join('\0')
    || jobId !== locator.ordinary_analysis_job_id
    || releaseId !== locator.storyline_release_id
    || target.hash !== `#${encodeURIComponent(row.occurrence_id)}`) return false;
  const sources = row.source_links.map(link => sourceLink(link,
    { jobId, releaseId, occurrenceId: row.occurrence_id, topics }));
  if (sources.some(source => !source)) return false;
  const snapshotIds = new Set(sources.filter(source => source.searchParams.has('source_context'))
    .map(source => source.searchParams.get('analysis_snapshot_id')));
  if (topics && (snapshotIds.size !== 1 || sources.some(source =>
    source.searchParams.get('source_context') !== '1'))) return false;
  const snapshotId = topics ? [...snapshotIds][0] : null;
  if (topics && (row.referenced_proposals.some(proposal =>
    !validReferencedProposal(proposal, jobId, releaseId, snapshotId, lane))
    || new Set(row.referenced_proposals.map(proposal => `${proposal.occurrence_id}\0${
      proposal.source_link.evidence_span_id}`)).size !== row.referenced_proposals.length)) return false;
  if (responses && (!Array.isArray(row.proposal_responses)
    || (category && row.proposal_responses.length === 0)
    || (row.proposal_responses.length > 0 && !row.event_types.some(concept =>
      ['governance.decision', 'process.material_event'].includes(concept)))
    || row.proposal_responses.some(response =>
      !validProposalResponse(response, row, jobId, releaseId, snapshotId, category))
    || new Set(row.proposal_responses.map(response => response.record_id)).size
      !== row.proposal_responses.length)) return false;
  return true;
}
function decodeCatalogue(value) {
  if (!exactKeys(value, ['schema', 'scopes'])
    || value.schema !== 'storylines-ordinary-analysis-search-catalogue/1.0.0'
    || !Array.isArray(value.scopes) || value.scopes.length === 0
    || value.scopes.some(row => !validScope(row))
    || new Set(value.scopes.map(row => row.scope_key)).size !== value.scopes.length) {
    fail('RESPONSE_INVALID');
  }
  return structuredClone(value);
}
function decodeResult(value, expectedQuery = null, catalogue = null) {
  const responses = expectedQuery?.schema === 'storylines-ordinary-analysis-search-query/1.2.0';
  const topics = responses || expectedQuery?.schema === 'storylines-ordinary-analysis-search-query/1.1.0';
  const coverage = value?.coverage;
  const selectedScopes = new Set(expectedQuery?.scope_keys || []);
  const locators = new Map(catalogue?.scopes?.map(row => [row.scope_key, row.result_locator]) || []);
  const rows = [...(value?.lanes?.reviewed || []), ...(value?.lanes?.draft || [])];
  if (!exactKeys(value, ['schema', 'query', 'coverage', 'lanes', 'next_cursor'])
    || (responses && ![null, ...RESPONSE_CATEGORIES].includes(expectedQuery.response_category))
    || value.schema !== (responses ? 'storylines-ordinary-analysis-search-result/1.2.0'
      : topics ? 'storylines-ordinary-analysis-search-result/1.1.0'
      : 'storylines-ordinary-analysis-search-result/1.0.0')
    || !expectedQuery || !catalogue || JSON.stringify(value.query) !== JSON.stringify(expectedQuery)
    || !exactKeys(coverage, ['selected_scope_count', 'examined_occurrence_count',
      'matched_occurrence_count', 'excluded_unknown_date_count', 'complete'])
    || !['selected_scope_count', 'examined_occurrence_count', 'matched_occurrence_count',
      'excluded_unknown_date_count'].every(key => Number.isSafeInteger(coverage[key])
        && coverage[key] >= 0) || coverage.complete !== true
    || !exactKeys(value.lanes, ['reviewed', 'draft'])
    || !Array.isArray(value.lanes.reviewed) || !Array.isArray(value.lanes.draft)
    || coverage.selected_scope_count !== selectedScopes.size
    || coverage.examined_occurrence_count < coverage.matched_occurrence_count
    || coverage.matched_occurrence_count < rows.length
    || coverage.excluded_unknown_date_count > coverage.examined_occurrence_count
    || selectedScopes.size !== expectedQuery.scope_keys.length
    || [...selectedScopes].some(key => !locators.has(key))
    || value.lanes.reviewed.some(row => !validRow(row, 'REVIEWED', selectedScopes, locators,
      topics, responses, expectedQuery.response_category))
    || value.lanes.draft.some(row => !validRow(row, 'DRAFT', selectedScopes, locators,
      topics, responses, expectedQuery.response_category))
    || new Set(rows.map(row => `${row.scope_key}\0${row.occurrence_id}`)).size !== rows.length
    || (value.next_cursor !== null && !CURSOR.test(value.next_cursor || ''))) {
    fail('RESPONSE_INVALID');
  }
  return structuredClone(value);
}
async function request(url, options, fetcher) {
  let response; let body;
  try { response = await fetcher(url, options); body = await response.json(); }
  catch { fail('UNAVAILABLE'); }
  if (!response.ok || response.status !== 200) fail('UNAVAILABLE');
  return body;
}
async function loadOrdinaryAnalysisSearchCatalogue({ fetcher = fetch } = {}) {
  return decodeCatalogue(await request('/api/storylines/analysis-search', undefined, fetcher));
}
async function searchOrdinaryAnalyses({ query, catalogue, fetcher = fetch } = {}) {
  return decodeResult(await request('/api/storylines/analysis-search', { method: 'POST',
    credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query) }, fetcher), query, catalogue);
}

async function loadOrdinarySearchEvidence({ row, link, fetcher = fetch }) {
  const target = new URL(row.href, 'http://search.local');
  const jobId = target.searchParams.get('job_id');
  const releaseId = row.evidence_scope?.storyline_release_id || null;
  if (!row.source_links.some(saved => saved.href === link.href
    && saved.evidence_span_id === link.evidence_span_id)) fail('RESPONSE_INVALID');
  const source = sourceLink(link, { jobId, releaseId,
    occurrenceId: row.occurrence_id, topics: true });
  if (!source) fail('RESPONSE_INVALID');
  const { loadOrdinaryEvidence } = require('../../../../../storylines/lib/client/ordinary-analysis-client');
  return loadOrdinaryEvidence({ jobId, readScope: row.evidence_scope,
    evidenceSpanId: link.evidence_span_id, fetcher,
    ...(source.searchParams.get('source_context') === '1' ? { sourceContext: true,
      analysisSnapshotId: source.searchParams.get('analysis_snapshot_id'),
      occurrenceId: row.occurrence_id, recordId: source.searchParams.get('record_id') } : {}) });
}

module.exports = { loadOrdinaryAnalysisSearchCatalogue, searchOrdinaryAnalyses,
  loadOrdinarySearchEvidence,
  decodeOrdinaryAnalysisSearchResult: decodeResult };
