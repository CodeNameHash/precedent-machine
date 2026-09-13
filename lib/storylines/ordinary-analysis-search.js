'use strict';

const { contentId } = require('./phase0-analysis');
const { projectReadingRecord } = require('./ordinary-reading-presentation');
const { isOrdinarySearchEvent } = require('./ordinary-analysis-search-vocabulary');

const QUERY_SCHEMA = 'storylines-ordinary-analysis-search-query/1.0.0';
const TOPIC_QUERY_SCHEMA = 'storylines-ordinary-analysis-search-query/1.1.0';
const RESULT_SCHEMA = 'storylines-ordinary-analysis-search-result/1.0.0';
const TOPIC_RESULT_SCHEMA = 'storylines-ordinary-analysis-search-result/1.1.0';
const RESPONSE_QUERY_SCHEMA = 'storylines-ordinary-analysis-search-query/1.2.0';
const RESPONSE_RESULT_SCHEMA = 'storylines-ordinary-analysis-search-result/1.2.0';
const RESPONSE_CATEGORIES = ['OUTRIGHT_REJECTION', 'CONDITIONAL_REFUSAL', 'CONCERN_WITHOUT_REJECTION'];
const ACCOUNT_SCHEMA = 'storylines-ordinary-chronological-account/1.0.0';
const CURSOR = /^ordinary-analysis-search-cursor:[a-f0-9]{64}$/;
const SAFE_SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const CONCEPT = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;

function fail(code = 'INPUT_INVALID') {
  throw new Error(`ORDINARY_ANALYSIS_SEARCH_${code}`);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function mentionsExactPartyName(text, name) {
  if (typeof text !== 'string' || typeof name !== 'string' || !name) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`, 'iu')
    .test(text);
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function canonicalDate(value) {
  if (value === null) return true;
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}
function assertOrdinaryAnalysisSearchQuery(value) {
  const responses = value?.schema === RESPONSE_QUERY_SCHEMA;
  const topics = responses || value?.schema === TOPIC_QUERY_SCHEMA;
  const keys = ['schema', 'scope_keys', 'bidder', 'event', 'date_from', 'date_to',
    'cursor', 'limit', ...(topics ? ['text', 'topic'] : []), ...(responses ? ['response_category'] : [])];
  if (!exactKeys(value, keys) || ![QUERY_SCHEMA, TOPIC_QUERY_SCHEMA, RESPONSE_QUERY_SCHEMA].includes(value.schema)
    || !Array.isArray(value.scope_keys) || value.scope_keys.length === 0
    || value.scope_keys.length > 10 || new Set(value.scope_keys).size !== value.scope_keys.length
    || value.scope_keys.some(key => typeof key !== 'string' || !SAFE_SCOPE.test(key))
    || (value.bidder !== null && (typeof value.bidder !== 'string'
      || !value.bidder.trim() || value.bidder.length > 120))
    || (value.event !== null && !isOrdinarySearchEvent(value.event))
    || (topics && (!['PROPOSAL_RESPONSE', null].includes(value.topic)
      || (value.text !== null && (typeof value.text !== 'string' || !value.text.trim()
        || value.text.length > 200 || /[\u0000-\u001f]/.test(value.text)))))
    || (responses && ![null, ...RESPONSE_CATEGORIES].includes(value.response_category))
    || !canonicalDate(value.date_from) || !canonicalDate(value.date_to)
    || (value.date_from && value.date_to && value.date_from > value.date_to)
    || (value.cursor !== null && (typeof value.cursor !== 'string' || !CURSOR.test(value.cursor)))
    || !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 50) fail('QUERY_INVALID');
  return clone(value);
}
function cursorFor(query, offset, scopeBinding) {
  const base = { ...query, cursor: null };
  return contentId('ordinary-analysis-search-cursor', { query: base, offset,
    scope_version: 'BACKGROUND_ONLY/1.0.0', scopeBinding });
}
function validateScope(scope) {
  const bindingKey = scope?.record_reference_bindings === undefined
    ? [] : ['record_reference_bindings'];
  const sourceBindingKey = scope?.proposal_source_bindings === undefined
    ? [] : ['proposal_source_bindings'];
  if (!exactKeys(scope, ['scope_key', 'label', 'lane', 'ordinary_analysis_job_id',
    'storyline_release_id', 'background_record_ids', 'account', ...bindingKey, ...sourceBindingKey])
    || !SAFE_SCOPE.test(scope.scope_key || '')
    || typeof scope.label !== 'string' || !scope.label.trim()
    || !['DRAFT', 'REVIEWED'].includes(scope.lane)
    || !ID.test(scope.ordinary_analysis_job_id || '')
    || (scope.lane === 'DRAFT' ? scope.storyline_release_id !== null
      : !/^storyline-release:[a-f0-9]{64}$/.test(scope.storyline_release_id || ''))
    || scope.account?.schema !== ACCOUNT_SCHEMA
    || scope.account.scope_kind !== (scope.lane === 'DRAFT' ? 'ANALYSIS_RUN' : 'STORYLINE_RELEASE')
    || !Array.isArray(scope.account.dated_occurrences)
    || !Array.isArray(scope.account.uncertain_occurrences)
    || scope.account.occurrence_count !== scope.account.dated_occurrences.length
      + scope.account.uncertain_occurrences.length
    || !Array.isArray(scope.background_record_ids)
    || new Set(scope.background_record_ids).size !== scope.background_record_ids.length
    || scope.background_record_ids.some(id => !ID.test(id || ''))
    || (scope.record_reference_bindings !== undefined
      && (!Array.isArray(scope.record_reference_bindings)
        || scope.record_reference_bindings.some(row => !exactKeys(row,
          ['candidate_id', 'record_id']) || !/^candidate:[a-f0-9]{64}$/.test(row.candidate_id || '')
          || !ID.test(row.record_id || ''))
        || new Set(scope.record_reference_bindings.map(row => row.candidate_id)).size
          !== scope.record_reference_bindings.length
        || new Set(scope.record_reference_bindings.map(row => row.record_id)).size
          !== scope.record_reference_bindings.length))) fail();
  if (scope.proposal_source_bindings !== undefined
    && (!Array.isArray(scope.proposal_source_bindings)
      || scope.proposal_source_bindings.some(row => !exactKeys(row,
        ['candidate_id', 'document_id', 'source_unit_id', 'evidence_span_id'])
        || !/^candidate:[a-f0-9]{64}$/.test(row.candidate_id || '')
        || !/^[a-f0-9]{64}$/.test(row.document_id || '')
        || !/^source-unit:[a-f0-9]{64}$/.test(row.source_unit_id || '')
        || !/^evidence-span:[a-f0-9]{64}$/.test(row.evidence_span_id || ''))
      || new Set(scope.proposal_source_bindings.map(row => row.candidate_id)).size
        !== scope.proposal_source_bindings.length)) fail();
  const accountRecordIds = new Set([
    ...scope.account.dated_occurrences,
    ...scope.account.uncertain_occurrences
  ].flatMap(occurrence => occurrence.records || []).map(record => record.record_id));
  if (scope.background_record_ids.some(id => !accountRecordIds.has(id))
    || scope.record_reference_bindings?.some(row =>
      !scope.background_record_ids.includes(row.record_id))) fail();
}
function strings(value, found = []) {
  if (typeof value === 'string') found.push(value);
  else if (Array.isArray(value)) value.forEach(item => strings(item, found));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => strings(item, found));
  return found;
}
function sourceLinkFor(scope, occurrenceId, recordId, evidenceSpanId, sourceContext) {
  return { evidence_span_id: evidenceSpanId,
    href: `/api/storylines/analysis-result?${new URLSearchParams({
      job_id: scope.ordinary_analysis_job_id,
      ...(scope.storyline_release_id ? { storyline_release_id: scope.storyline_release_id } : {}),
      evidence_span_id: evidenceSpanId,
      ...(sourceContext ? { source_context: '1',
        analysis_snapshot_id: scope.account.analysis_snapshot_id,
        occurrence_id: occurrenceId, record_id: recordId } : {})
    }).toString()}` };
}
function linkedProposalFor(reference, scope, recordIndex, anchors = false) {
  if (reference?.concept_id !== 'bid.proposal') return null;
  let candidateId;
  if (reference.kind === 'CANDIDATE') {
    if (!/^candidate:[a-f0-9]{64}$/.test(reference.candidate_id || '')
      || !/^evidence-span:[a-f0-9]{64}$/.test(reference.evidence_span_id || '')) fail();
    candidateId = reference.candidate_id;
  } else if (anchors && reference.kind === 'SOURCE_ANCHOR') {
    if (!exactKeys(reference, ['kind', 'concept_id', 'document_id', 'source_unit_id', 'evidence_span_id'])
      || !/^[a-f0-9]{64}$/.test(reference.document_id || '')
      || !/^source-unit:[a-f0-9]{64}$/.test(reference.source_unit_id || '')
      || !/^evidence-span:[a-f0-9]{64}$/.test(reference.evidence_span_id || '')) fail();
    const matches = (scope.proposal_source_bindings || []).filter(binding =>
      binding.document_id === reference.document_id && binding.source_unit_id === reference.source_unit_id
      && binding.evidence_span_id === reference.evidence_span_id);
    if (matches.length !== 1) return null;
    candidateId = matches[0].candidate_id;
  } else return null;
  const linked = recordIndex.get(candidateId);
  if (!linked) return null;
  if (linked.record.concept_id !== 'bid.proposal'
    || !linked.record.evidence_span_ids.includes(reference.evidence_span_id)) fail();
  return linked;
}
function referencedProposalsFor(scope, occurrence, recordIndex, responseConcepts = false) {
  const found = new Map();
  for (const decision of occurrence.records.filter(record => record.concept_id === 'governance.decision'
    || (responseConcepts && record.concept_id === 'process.material_event'))) {
    const references = decision.value.related_event_references;
    if (references === undefined) continue;
    if (!Array.isArray(references)) fail();
    for (const reference of references) {
      const linked = linkedProposalFor(reference, scope, recordIndex, responseConcepts);
      if (!linked) continue;
      const prior = found.get(linked.record.record_id);
      if (prior && prior.source_link.evidence_span_id !== reference.evidence_span_id) fail();
      if (prior) continue;
      const reading = projectReadingRecord(linked.record);
      found.set(linked.record.record_id, {
        occurrence_id: linked.occurrence.occurrence_id,
        heading: reading.heading, lead: reading.lead,
        unresolved_issue: scope.lane === 'DRAFT'
          && linked.occurrence.records.some(record => record.exception_state === 'FLAGGED'),
        date_state: linked.occurrence.timing.state,
        date: linked.occurrence.timing.label || null,
        source_link: sourceLinkFor(scope, linked.occurrence.occurrence_id,
          linked.record.record_id, reference.evidence_span_id, true)
      });
    }
  }
  return [...found.values()];
}
function proposalResponsesFor(scope, occurrence, recordIndex) {
  return occurrence.records.filter(record => ['governance.decision', 'process.material_event']
    .includes(record.concept_id)
    && (Object.hasOwn(record.value, 'proposal_response_category')
      || Object.hasOwn(record.value, 'proposal_response_stated_reason'))).map(record => {
    const value = record.value;
    const action = record.concept_id === 'governance.decision' ? value.decision_action : value.description;
    if (!Object.hasOwn(value, 'proposal_response_category')
      || !Object.hasOwn(value, 'proposal_response_stated_reason')
      || ![null, ...RESPONSE_CATEGORIES].includes(value.proposal_response_category)
      || (record.concept_id === 'process.material_event'
        && ![null, 'CONCERN_WITHOUT_REJECTION'].includes(value.proposal_response_category))
      || (value.proposal_response_stated_reason !== null
        && (typeof value.proposal_response_stated_reason !== 'string'
          || !value.proposal_response_stated_reason.trim()))
      || (action !== null && (typeof action !== 'string' || !action.trim()))
      || !Array.isArray(value.conditions) || value.conditions.some(item => typeof item !== 'string')
      || !ID.test(record.record_id || '')
      || !/^(?:revision|reviewed-revision|lawyer-authored-revision):[a-f0-9]{64}$/
        .test(record.selected_revision_id || '')) fail();
    const proposals = referencedProposalsFor(scope, { ...occurrence, records: [record] }, recordIndex, true);
    const bidders = [...new Set(value.related_event_references.flatMap(reference =>
      strings(linkedProposalFor(reference, scope, recordIndex, true)?.record.value.bidder)))];
    return { record_id: record.record_id, revision_id: record.selected_revision_id,
      concept_id: record.concept_id,
      category: proposals.length > 0 ? value.proposal_response_category : null,
      stated_reason: value.proposal_response_stated_reason,
      action, conditions: [...value.conditions], bidders,
      source_links: record.evidence_span_ids.map(evidenceSpanId => sourceLinkFor(scope,
        occurrence.occurrence_id, record.record_id, evidenceSpanId, true)),
      referenced_proposals: proposals };
  });
}
function matchesProposalResponse(response, query) {
  if (response.category !== query.response_category) return false;
  const bidder = query.bidder?.trim().toLocaleLowerCase('en-US');
  if (bidder && !response.bidders.some(value => value.toLocaleLowerCase('en-US').includes(bidder))) {
    return false;
  }
  const text = strings([response.action, response.stated_reason, response.conditions])
    .join(' ').toLocaleLowerCase('en-US');
  return (query.text?.trim().toLocaleLowerCase('en-US').split(/\s+/) || [])
    .every(word => text.includes(word));
}
function rowFor(scope, occurrence, knownBidders, sourceContext, recordIndex, responses, event) {
  if (!ID.test(occurrence?.occurrence_id || '') || !Array.isArray(occurrence.records)
    || occurrence.records.length === 0 || !occurrence.timing
    || typeof occurrence.timing.state !== 'string') fail();
  const projected = occurrence.records.map(record => ({ record,
    reading: projectReadingRecord(record) }));
  const concepts = [...new Set(occurrence.records.map(record => record.concept_id))];
  const explicitBidders = [...new Set(occurrence.records.flatMap(record => {
    const value = record.value?.bidder;
    return Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  }))];
  const displayRecords = event === null ? projected
    : projected.filter(row => row.record.concept_id === event);
  const displayed = displayRecords[0] || projected[0];
  const evidenceRecords = displayRecords.length > 0 ? displayRecords : projected;
  const evidence = [...new Set(evidenceRecords.flatMap(row => row.record.evidence_span_ids || []))];
  if (concepts.some(value => typeof value !== 'string' || !CONCEPT.test(value))
    || !displayed?.reading || typeof displayed.reading.heading !== 'string'
    || (displayed.reading.lead !== null && typeof displayed.reading.lead !== 'string')
    || evidence.some(value => !/^evidence-span:[a-f0-9]{64}$/.test(value))) fail();
  const searchText = strings(occurrence.records.map(record => record.value)).join(' ');
  const decisionDetails = occurrence.records.filter(record => record.concept_id === 'governance.decision')
    .flatMap(record => [['Decision maker', record.value.decision_body],
      ['Board action', record.value.decision_action], ['Subject and stated context', record.value.subject],
      ['Conditions', record.value.conditions], ['Qualifications', record.value.qualifications]]
      .flatMap(([label, value]) => strings(value).map(text => ({ label, text }))));
  const proposalResponse = occurrence.records.some(record => record.concept_id === 'governance.decision'
    && /\b(?:proposal|proposals|bid|bids|offer|offers)\b/i.test(strings([
      record.value.decision_action, record.value.subject, record.value.conditions]).join(' ')));
  const proposalResponses = responses ? proposalResponsesFor(scope, occurrence, recordIndex) : [];
  const bidders = [...new Set([...explicitBidders, ...knownBidders.filter(value =>
    mentionsExactPartyName(searchText, value))])];
  const resultQuery = new URLSearchParams({ job_id: scope.ordinary_analysis_job_id });
  if (scope.storyline_release_id) resultQuery.set('storyline_release_id', scope.storyline_release_id);
  const href = `/storylines/deals/${encodeURIComponent(scope.account.transaction_id)}?${
    resultQuery.toString()}#${encodeURIComponent(occurrence.occurrence_id)}`;
  const sourceLinks = evidence.map(evidenceSpanId => sourceLinkFor(scope,
    occurrence.occurrence_id, evidenceRecords.find(row =>
      row.record.evidence_span_ids.includes(evidenceSpanId)).record.record_id,
  evidenceSpanId, sourceContext));
  return { scope_key: scope.scope_key, deal_label: scope.label, lane: scope.lane,
    eligible_for_precedent: scope.lane === 'REVIEWED', occurrence_id: occurrence.occurrence_id,
    unresolved_issue: scope.lane === 'DRAFT'
      && occurrence.records.some(record => record.exception_state === 'FLAGGED'),
    event_types: concepts, date_state: occurrence.timing.state,
    date: occurrence.timing.label || null, date_sort_key: occurrence.timing.sort_key || null,
    heading: displayed.reading.heading, lead: displayed.reading.lead, bidders,
    search_text: searchText, decision_details: decisionDetails,
    referenced_proposals: referencedProposalsFor(scope, occurrence, recordIndex, responses),
    evidence_scope: scope.account.read_scope,
    proposal_response: proposalResponse || proposalResponses.some(row => row.category || row.stated_reason),
    proposal_responses: proposalResponses, source_links: sourceLinks, href };
}
function publicRow(row, query) {
  const { search_text: omitted, date_sort_key: omittedDate,
    decision_details: details, evidence_scope: evidenceScope,
    referenced_proposals: referencedProposals,
    proposal_responses: proposalResponses,
    proposal_response: omittedResponse, ...result } = row;
  if (query.schema === QUERY_SCHEMA) return result;
  const text = query.text?.trim() || null;
  return { ...result, decision_details: details, referenced_proposals: referencedProposals,
    ...(query.schema === RESPONSE_QUERY_SCHEMA ? { proposal_responses: proposalResponses
      .filter(row => !query.response_category || matchesProposalResponse(row, query))
      .map(({ bidders: omittedBidders, ...response }) => response) } : {}),
    evidence_scope: evidenceScope,
    match_explanation: [query.response_category
      ? 'Matches the saved response category, not a classification inferred from matching words.'
      : query.topic === 'PROPOSAL_RESPONSE'
      && proposalResponses.some(response => response.category || response.stated_reason)
      ? 'The saved record contains a proposal response or stated concern. This does not by itself establish rejection.'
      : query.topic === 'PROPOSAL_RESPONSE'
      ? 'Saved Board-decision wording mentions a proposal, bid or offer. This does not establish rejection.' : null,
    text ? `${query.response_category ? 'The same response action, reason or conditions contain'
      : 'Saved detail contains'} all these search words: ${text}. This is a text match, not a legal classification.` : null]
      .filter(Boolean).join(' ') || 'Matches the selected saved-event filters.' };
}

function searchOrdinaryAnalysis({ scopes, query }) {
  const selected = assertOrdinaryAnalysisSearchQuery(query);
  if (!Array.isArray(scopes)) fail();
  scopes.forEach(validateScope);
  const scopeBinding = scopes.map(scope => ({ scope_key: scope.scope_key,
    job_id: scope.ordinary_analysis_job_id, read_scope: scope.account.read_scope,
    snapshot_id: scope.account.analysis_snapshot_id,
    included_record_ids: [...scope.background_record_ids].sort(),
    ...(scope.proposal_source_bindings ? { proposal_source_bindings: [...scope.proposal_source_bindings]
      .sort((left, right) => left.candidate_id.localeCompare(right.candidate_id)) } : {}),
    record_reference_bindings: [...(scope.record_reference_bindings || [])]
      .sort((left, right) => left.candidate_id.localeCompare(right.candidate_id)) }))
    .sort((left, right) => left.scope_key.localeCompare(right.scope_key));
  if (new Set(scopes.map(scope => scope.scope_key)).size !== scopes.length
    || scopes.length !== selected.scope_keys.length
    || selected.scope_keys.some(key => !scopes.some(scope => scope.scope_key === key))) fail();
  const bidder = selected.bidder?.trim().toLocaleLowerCase('en-US') || null;
  const words = selected.text?.trim().toLocaleLowerCase('en-US').split(/\s+/) || [];
  let unknownExcluded = 0;
  const allRows = scopes.flatMap(scope => {
    const allowed = new Set(scope.background_record_ids);
    const occurrences = [...scope.account.dated_occurrences, ...scope.account.uncertain_occurrences]
      .map(occurrence => ({ ...occurrence,
        records: occurrence.records.filter(record => allowed.has(record.record_id)) }))
      .filter(occurrence => occurrence.records.length > 0);
    const knownBidders = [...new Set(occurrences.flatMap(occurrence => occurrence.records)
      .filter(record => record.concept_id === 'bid.proposal')
      .flatMap(record => Array.isArray(record.value?.bidder) ? record.value.bidder
        : typeof record.value?.bidder === 'string' ? [record.value.bidder] : []))];
    const recordIndex = new Map();
    for (const occurrence of occurrences) for (const record of occurrence.records) {
      if (recordIndex.has(record.record_id)) fail();
      recordIndex.set(record.record_id, { occurrence, record });
    }
    for (const binding of scope.record_reference_bindings || []) {
      const linked = recordIndex.get(binding.record_id);
      if (!linked || recordIndex.has(binding.candidate_id)) fail();
      recordIndex.set(binding.candidate_id, linked);
    }
    return occurrences.map(occurrence => rowFor(scope, occurrence, knownBidders,
      selected.schema !== QUERY_SCHEMA, recordIndex, selected.schema === RESPONSE_QUERY_SCHEMA,
      selected.event));
  });
  const matched = allRows.filter(row => {
    if (selected.response_category && !row.proposal_responses.some(response =>
      matchesProposalResponse(response, selected))) return false;
    if (selected.topic === 'PROPOSAL_RESPONSE' && !row.proposal_response) return false;
    if (!selected.response_category
      && words.some(word => !row.search_text.toLocaleLowerCase('en-US').includes(word))) return false;
    if (selected.event && !row.event_types.includes(selected.event)) return false;
    if (!selected.response_category && bidder
      && !row.bidders.some(value => value.toLocaleLowerCase('en-US').includes(bidder))) {
      return false;
    }
    const dateFiltered = selected.date_from !== null || selected.date_to !== null;
    if (dateFiltered && row.date_state !== 'EXACT_DATE') { unknownExcluded += 1; return false; }
    if (selected.date_from && row.date_sort_key < selected.date_from) return false;
    if (selected.date_to && row.date_sort_key > selected.date_to) return false;
    return true;
  }).sort((left, right) => {
    if (left.date_sort_key && right.date_sort_key) {
      const order = right.date_sort_key.localeCompare(left.date_sort_key);
      if (order) return order;
    } else if (left.date_sort_key) return -1;
    else if (right.date_sort_key) return 1;
    return left.deal_label.localeCompare(right.deal_label)
      || left.occurrence_id.localeCompare(right.occurrence_id);
  });
  const offsets = [];
  for (let offset = selected.limit; offset < matched.length; offset += selected.limit) {
    offsets.push(offset);
  }
  let offset = 0;
  if (selected.cursor !== null) {
    offset = offsets.find(value => cursorFor(selected, value, scopeBinding) === selected.cursor) || -1;
    if (offset < 0) fail('QUERY_INVALID');
  }
  const page = matched.slice(offset, offset + selected.limit).map(row => publicRow(row, selected));
  const nextOffset = offset + page.length;
  return { schema: selected.schema === RESPONSE_QUERY_SCHEMA ? RESPONSE_RESULT_SCHEMA
    : selected.schema === TOPIC_QUERY_SCHEMA ? TOPIC_RESULT_SCHEMA : RESULT_SCHEMA, query: selected,
    coverage: { selected_scope_count: scopes.length,
      examined_occurrence_count: allRows.length, matched_occurrence_count: matched.length,
      excluded_unknown_date_count: unknownExcluded, complete: true },
    lanes: { reviewed: page.filter(row => row.lane === 'REVIEWED'),
      draft: page.filter(row => row.lane === 'DRAFT') },
    next_cursor: nextOffset < matched.length ? cursorFor(selected, nextOffset, scopeBinding) : null };
}

module.exports = { QUERY_SCHEMA, RESULT_SCHEMA, assertOrdinaryAnalysisSearchQuery,
  mentionsExactPartyName, searchOrdinaryAnalysis };
