'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadOrdinaryAnalysisSearchCatalogue, searchOrdinaryAnalyses, loadOrdinarySearchEvidence }
  = require('../lib/client/ordinary-analysis-search-client');

const query = { schema: 'storylines-ordinary-analysis-search-query/1.0.0',
  scope_keys: ['metsera-pfizer-draft'], bidder: null, event: null, date_from: null,
  date_to: null, cursor: null, limit: 20 };
const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const occurrenceId = `occurrence:${'b'.repeat(64)}`;
const evidenceId = `evidence-span:${'c'.repeat(64)}`;
const resultLocator = { transaction_id: 'transaction-test', ordinary_analysis_job_id: jobId,
  storyline_release_id: null };
const row = { scope_key: 'metsera-pfizer-draft', deal_label: 'Metsera / Pfizer, saved draft',
  lane: 'DRAFT', eligible_for_precedent: false, occurrence_id: occurrenceId,
  unresolved_issue: false,
  event_types: ['bid.proposal'], date_state: 'EXACT_DATE', date: '2025-09-08',
  heading: 'Proposal', lead: 'A proposal was made.', bidders: ['Pfizer'],
  source_links: [{ evidence_span_id: evidenceId,
    href: `/api/storylines/analysis-result?job_id=${encodeURIComponent(jobId)}&evidence_span_id=${encodeURIComponent(evidenceId)}` }],
  href: `/storylines/deals/transaction-test?job_id=${encodeURIComponent(jobId)}#${encodeURIComponent(occurrenceId)}` };

test('client loads the saved-deal catalogue and posts a search query', async () => {
  const calls = [];
  const catalogue = { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0',
    scopes: [{ scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft',
      lane: 'DRAFT', result_locator: resultLocator }] };
  const result = { schema: 'storylines-ordinary-analysis-search-result/1.0.0', query,
    coverage: { selected_scope_count: 1, examined_occurrence_count: 0,
      matched_occurrence_count: 0, excluded_unknown_date_count: 0, complete: true },
    lanes: { reviewed: [], draft: [] }, next_cursor: null };
  const fetcher = async (url, options) => { calls.push([url, options]); return {
    ok: true, status: 200, json: async () => options ? result : catalogue }; };
  assert.deepEqual(await loadOrdinaryAnalysisSearchCatalogue({ fetcher }), catalogue);
  assert.deepEqual(await searchOrdinaryAnalyses({ query, catalogue, fetcher }), result);
  assert.equal(calls[1][1].method, 'POST');
  assert.equal(calls[1][1].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[1][1].body), query);
});

test('client rejects malformed or failed responses', async () => {
  await assert.rejects(loadOrdinaryAnalysisSearchCatalogue({ fetcher: async () => ({
    ok: true, status: 200, json: async () => ({ scopes: [] }) }) }),
  /ORDINARY_ANALYSIS_SEARCH_CLIENT_RESPONSE_INVALID/);
  await assert.rejects(searchOrdinaryAnalyses({ query, catalogue: { schema:
    'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes: [{
      scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft', lane: 'DRAFT',
      result_locator: resultLocator }] }, fetcher: async () => ({
    ok: false, status: 503, json: async () => ({ error: 'analysis_search_unavailable' }) }) }),
  /ORDINARY_ANALYSIS_SEARCH_CLIENT_UNAVAILABLE/);
});

test('client binds every row and link to the submitted query', async () => {
  const catalogue = { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0',
    scopes: [{ scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft',
      lane: 'DRAFT', result_locator: resultLocator }] };
  const value = { schema: 'storylines-ordinary-analysis-search-result/1.0.0', query,
    coverage: { selected_scope_count: 1, examined_occurrence_count: 1,
      matched_occurrence_count: 1, excluded_unknown_date_count: 0, complete: true },
    lanes: { reviewed: [], draft: [row] }, next_cursor: null };
  const run = body => searchOrdinaryAnalyses({ query, catalogue, fetcher: async () => ({
    ok: true, status: 200, json: async () => body }) });
  assert.deepEqual(await run(value), value);
  for (const mutate of [
    body => { body.query.bidder = 'Other bidder'; },
    body => { body.lanes.draft[0].scope_key = 'unselected-deal'; },
    body => { body.lanes.draft.push(structuredClone(body.lanes.draft[0])); },
    body => { body.lanes.draft[0].href = '/storylines/deals/other?job_id=bad'; },
    body => { body.lanes.draft[0].source_links[0].href =
      `/api/storylines/analysis-result?job_id=${encodeURIComponent(`ordinary-analysis-job:${'d'.repeat(64)}`)}&evidence_span_id=${encodeURIComponent(evidenceId)}`; }
    , body => {
      const rebound = `ordinary-analysis-job:${'d'.repeat(64)}`;
      body.lanes.draft[0].href = `/storylines/deals/other-transaction?job_id=${encodeURIComponent(rebound)}#${encodeURIComponent(occurrenceId)}`;
      body.lanes.draft[0].source_links[0].href = `/api/storylines/analysis-result?job_id=${encodeURIComponent(rebound)}&evidence_span_id=${encodeURIComponent(evidenceId)}`;
    }
  ]) {
    const changed = structuredClone(value); mutate(changed);
    await assert.rejects(run(changed), /ORDINARY_ANALYSIS_SEARCH_CLIENT_RESPONSE_INVALID/);
  }
});

test('topic-search response retains exact Board wording and refuses extra or rebound details', async () => {
  const selected = { ...query, schema: 'storylines-ordinary-analysis-search-query/1.1.0',
    text: 'unless', topic: 'PROPOSAL_RESPONSE' };
  const proposalOccurrenceId = `occurrence:${'f'.repeat(64)}`;
  const proposalEvidenceId = `evidence-span:${'f'.repeat(64)}`;
  const proposalRecordId = `candidate:${'f'.repeat(64)}`;
  const proposalSource = { evidence_span_id: proposalEvidenceId,
    href: '/api/storylines/analysis-result?' + new URLSearchParams({ job_id: jobId,
      evidence_span_id: proposalEvidenceId, source_context: '1',
      analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
      occurrence_id: proposalOccurrenceId, record_id: proposalRecordId }) };
  const catalogue = { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes: [{
    scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft', lane: 'DRAFT',
    result_locator: resultLocator }] };
  const result = { schema: 'storylines-ordinary-analysis-search-result/1.1.0', query: selected,
    coverage: { selected_scope_count: 1, examined_occurrence_count: 1,
      matched_occurrence_count: 1, excluded_unknown_date_count: 0, complete: true },
    lanes: { reviewed: [], draft: [{ ...row, event_types: ['governance.decision'],
      source_links: [{ evidence_span_id: evidenceId,
        href: row.source_links[0].href + '&' + new URLSearchParams({ source_context: '1',
          analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
          occurrence_id: occurrenceId, record_id: `candidate:${'e'.repeat(64)}` }) }],
      evidence_scope: { analysis_run_id: `analysis-run:${'a'.repeat(64)}` },
      match_explanation: 'Text match only.', decision_details: [{ label: 'Conditions',
        text: 'Unless the proposal materially improves.' }], referenced_proposals: [{
        occurrence_id: proposalOccurrenceId, heading: 'Non-binding proposal',
        lead: 'Party 1 proposed to acquire the target for $21.13 per share.',
        unresolved_issue: true, date_state: 'EXACT_DATE', date: '2025-01-23',
        source_link: proposalSource }] }] },
    next_cursor: null };
  const read = body => searchOrdinaryAnalyses({ query: selected, catalogue, fetcher: async () => ({
    ok: true, status: 200, json: async () => body }) });
  const decoded = await read(result);
  assert.deepEqual(decoded, result);
  const responseQuery = { ...selected, schema: 'storylines-ordinary-analysis-search-query/1.2.0',
    response_category: 'CONDITIONAL_REFUSAL' };
  const responseResult = structuredClone(result);
  responseResult.schema = 'storylines-ordinary-analysis-search-result/1.2.0';
  responseResult.query = responseQuery;
  const decision = responseResult.lanes.draft[0];
  decision.proposal_responses = [{ record_id: `candidate:${'e'.repeat(64)}`,
    concept_id: 'governance.decision',
    revision_id: `revision:${'e'.repeat(64)}`, category: 'CONDITIONAL_REFUSAL',
    stated_reason: 'The price was insufficient.', action: 'Proceed unless improved.',
    conditions: ['Unless materially improved.'], source_links: structuredClone(decision.source_links),
    referenced_proposals: structuredClone(decision.referenced_proposals) }];
  const readResponse = body => searchOrdinaryAnalyses({ query: responseQuery, catalogue,
    fetcher: async () => ({ ok: true, status: 200, json: async () => body }) });
  assert.deepEqual(await readResponse(responseResult), responseResult);
  const mixed = structuredClone(responseResult);
  mixed.lanes.draft[0].event_types.push('process.material_event');
  assert.deepEqual(await readResponse(mixed), mixed);
  mixed.lanes.draft[0].proposal_responses[0].concept_id = 'process.material_event';
  await assert.rejects(readResponse(mixed), /RESPONSE_INVALID/);
  for (const mutate of [
    value => { delete value.concept_id; },
    value => { value.concept_id = 'contact.event'; },
    value => { value.category = 'OUTRIGHT_REJECTION'; },
    value => { value.category = null; },
    value => { value.referenced_proposals = []; },
    value => { value.record_id = `candidate:${'f'.repeat(64)}`; },
    value => { value.revision_id = 'wrong'; },
    value => { value.source_links = []; },
    value => { value.stated_reason = {}; },
    value => { value.conditions = 'Unless improved.'; },
    value => { value.source_links[0].href += '&private=1'; }
  ]) {
    const altered = structuredClone(responseResult);
    mutate(altered.lanes.draft[0].proposal_responses[0]);
    await assert.rejects(readResponse(altered), /RESPONSE_INVALID/);
  }
  const proposal = decoded.lanes.draft[0].referenced_proposals[0];
  const proposalRow = { ...decoded.lanes.draft[0], occurrence_id: proposal.occurrence_id,
    source_links: [proposal.source_link] };
  const proposalEvidence = { schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: proposalRow.evidence_scope, evidence_span_id: proposalEvidenceId,
    document_id: 'f'.repeat(64), source_unit_id: `source-unit:${'e'.repeat(64)}`,
    start_byte: 0, end_byte: 15, quotation: 'Proposal source',
    context_start_byte: 0, context_end_byte: 15, context_text: 'Proposal source' };
  const opened = await loadOrdinarySearchEvidence({ row: proposalRow,
    link: proposal.source_link, fetcher: async url => {
      assert.equal(url, proposal.source_link.href);
      return { ok: true, status: 200, json: async () => ({ status: 'ready',
        ordinary_analysis_job_id: jobId,
        analysis_run_id: proposalRow.evidence_scope.analysis_run_id,
        analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
        result: proposalEvidence }) };
    } });
  assert.deepEqual(opened, proposalEvidence);
  for (const mutate of [value => { value.query.text = 'rejected'; },
    value => { value.lanes.draft[0].decision_details[0].label = 'Confirmed rejection'; },
    value => { value.lanes.draft[0].decision_details[0].private_raw = 'forbidden'; },
    value => { value.lanes.draft[0].evidence_scope = { storyline_release_id: 'foreign' }; },
    value => { value.lanes.draft[0].source_links[0].href += '&record_id=duplicate'; },
    value => { value.lanes.draft[0].source_links[0].href = value.lanes.draft[0].source_links[0].href
      .replace(encodeURIComponent(occurrenceId), encodeURIComponent(proposalOccurrenceId)); },
    value => { value.lanes.draft[0].referenced_proposals[0].classification = 'REJECTION'; },
    value => { value.lanes.draft[0].referenced_proposals[0].unresolved_issue = 'yes'; },
    value => { value.lanes.draft[0].referenced_proposals[0].source_link.evidence_span_id = evidenceId; },
    value => { value.lanes.draft[0].referenced_proposals[0].source_link.href = value.lanes.draft[0]
      .referenced_proposals[0].source_link.href.replace(`analysis-snapshot%3A${'d'.repeat(64)}`,
        `analysis-snapshot%3A${'c'.repeat(64)}`); },
    value => { value.lanes.draft[0].referenced_proposals[0].source_link.href = value.lanes.draft[0]
      .referenced_proposals[0].source_link.href.replace(encodeURIComponent(proposalOccurrenceId),
        encodeURIComponent(occurrenceId)); },
    value => { value.lanes.draft[0].referenced_proposals[0].source_link.href = value.lanes.draft[0]
      .referenced_proposals[0].source_link.href.replace(encodeURIComponent(jobId),
        encodeURIComponent(`ordinary-analysis-job:${'f'.repeat(64)}`)); }]) {
    const altered = structuredClone(result); mutate(altered);
    await assert.rejects(read(altered), /RESPONSE_INVALID/);
  }
});

test('search context transport retains the record binding and refuses rebound or partial links', async () => {
  const snapshotId = `analysis-snapshot:${'d'.repeat(64)}`;
  const recordId = `candidate:${'e'.repeat(64)}`;
  const link = { evidence_span_id: evidenceId,
    href: '/api/storylines/analysis-result?' + new URLSearchParams({ job_id: jobId,
      evidence_span_id: evidenceId, source_context: '1', analysis_snapshot_id: snapshotId,
      occurrence_id: occurrenceId, record_id: recordId }) };
  const scopedRow = { ...row, source_links: [link],
    evidence_scope: { analysis_run_id: `analysis-run:${'a'.repeat(64)}` } };
  const evidence = { schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: scopedRow.evidence_scope, evidence_span_id: evidenceId,
    document_id: 'f'.repeat(64), source_unit_id: `source-unit:${'a'.repeat(64)}`,
    start_byte: 7, end_byte: 12, quotation: 'quote', context_start_byte: 0,
    context_end_byte: 18, context_text: 'Before quote after' };
  let calls = 0;
  const fetcher = async url => {
    calls += 1;
    assert.equal(url, link.href);
    return { ok: true, status: 200, json: async () => ({ status: 'ready',
      ordinary_analysis_job_id: jobId, analysis_run_id: scopedRow.evidence_scope.analysis_run_id,
      analysis_snapshot_id: snapshotId, result: evidence }) };
  };
  assert.deepEqual(await loadOrdinarySearchEvidence({ row: scopedRow, link, fetcher }), evidence);
  assert.equal(calls, 1);
  for (const edit of [
    params => params.set('occurrence_id', `occurrence:${'f'.repeat(64)}`),
    params => params.set('job_id', `ordinary-analysis-job:${'f'.repeat(64)}`),
    params => params.delete('record_id'),
    params => params.set('source_context', 'all'),
    params => params.append('record_id', recordId)
  ]) {
    const source = new URL(link.href, 'http://search.local'); edit(source.searchParams);
    const altered = { ...link, href: source.pathname + source.search };
    await assert.rejects(loadOrdinarySearchEvidence({ row: { ...scopedRow, source_links: [altered] },
      link: altered, fetcher }), /RESPONSE_INVALID/);
  }
  assert.equal(calls, 1);
});
