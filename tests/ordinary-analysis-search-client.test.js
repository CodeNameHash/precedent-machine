'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadOrdinaryAnalysisSearchCatalogue, searchOrdinaryAnalyses }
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
