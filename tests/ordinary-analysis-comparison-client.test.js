'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { decodeOrdinaryAnalysisComparisonAvailability,
  compareOrdinaryAnalyses, loadOrdinaryComparisonEvidence }
  = require('../lib/client/ordinary-analysis-comparison');
const { COMPARISON_QUALIFICATION }
  = require('../lib/storylines/ordinary-analysis-comparison-public');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const release = { scope_key: 'deal-one', label: 'Deal One reviewed',
  transaction_id: 'transaction:one', ordinary_analysis_job_id: id('ordinary-analysis-job', '1'),
  analysis_snapshot_id: id('analysis-snapshot', '6'),
  storyline_release_id: id('storyline-release', '1'), eligible_positive_fact_count: 1 };
const availability = { schema: 'storylines-ordinary-analysis-comparison-availability/1.0.0',
  state: 'READY', comparison_enabled: true,
  corpus_read_scope: { corpus_scope_id: id('corpus-scope', '2') },
  comparison_universe: { name: 'Two deals', version: '1.0.0' },
  search_index: { search_index_id: id('ordinary-analysis-search-index', '3'),
    version: '1.0.0' }, eligible_releases: [release,
    { ...release, scope_key: 'deal-two', label: 'Deal Two reviewed',
      transaction_id: 'transaction:two',
      ordinary_analysis_job_id: id('ordinary-analysis-job', '4'),
      analysis_snapshot_id: id('analysis-snapshot', '7'),
      storyline_release_id: id('storyline-release', '4') }], missing_inputs: [] };
const query = { schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
  corpus_read_scope: availability.corpus_read_scope,
  selected_storyline_release_ids: availability.eligible_releases
    .map(row => row.storyline_release_id), concept_id: 'governance.decision' };
const source = { evidence_span_id: id('evidence-span', '5'),
  href: `/api/storylines/analysis-result?${new URLSearchParams({
    job_id: release.ordinary_analysis_job_id,
    storyline_release_id: release.storyline_release_id,
    evidence_span_id: id('evidence-span', '5'), source_context: '1',
    analysis_snapshot_id: id('analysis-snapshot', '6'),
    occurrence_id: id('occurrence', '7'), record_id: id('revision', '8') }).toString()}` };
const fact = { record_id: id('revision', '8'), occurrence_id: id('occurrence', '7'),
  concept_id: 'governance.decision', date_state: 'EXACT_DATE', date: '2025-01-02',
  heading: 'Board decision', lead: 'The Board approved the proposal.',
  details: ['Only if price improves.'],
  source_links: [source], event_href: `/storylines/deals/${encodeURIComponent(
    release.transaction_id)}?${new URLSearchParams({ job_id: release.ordinary_analysis_job_id,
    storyline_release_id: release.storyline_release_id }).toString()}#${encodeURIComponent(
    id('occurrence', '7'))}` };
const result = { schema: 'storylines-ordinary-analysis-comparison-result/1.0.0',
  corpus_read_scope: availability.corpus_read_scope,
  comparison_universe: availability.comparison_universe,
  search_index: availability.search_index, concept_id: query.concept_id,
  coverage: { selected_release_count: 2, eligible_positive_fact_count: 2,
    matching_fact_count: 1, complete: true }, releases: [
    { storyline_release_id: release.storyline_release_id, scope_key: release.scope_key,
      label: release.label, transaction_id: release.transaction_id,
      release_coverage: { status: 'COMPLETE', source_gaps_present: false,
        qualification: 'REVIEWED_RELEASE' },
      state: 'MATCHING_ELIGIBLE_POSITIVE_FACTS', matching_fact_count: 1, facts: [fact] },
    { storyline_release_id: availability.eligible_releases[1].storyline_release_id,
      scope_key: 'deal-two', label: 'Deal Two reviewed', transaction_id: 'transaction:two',
      release_coverage: { status: 'COMPLETE', source_gaps_present: false,
        qualification: 'REVIEWED_RELEASE' },
      state: 'NO_MATCHING_ELIGIBLE_POSITIVE_FACT', matching_fact_count: 0, facts: [] }
  ], qualification: COMPARISON_QUALIFICATION };

test('decodes the exact immutable availability contract', () => {
  assert.deepEqual(decodeOrdinaryAnalysisComparisonAvailability(availability), availability);
  for (const changed of [{ ...availability, comparison_enabled: false },
    { ...availability, eligible_releases: [release, release] },
    { ...availability, search_index: { ...availability.search_index, extra: true } }]) {
    assert.throws(() => decodeOrdinaryAnalysisComparisonAvailability(changed),
      /ORDINARY_ANALYSIS_COMPARISON_CLIENT_RESPONSE_INVALID/);
  }
});

test('posts one exact query and rejects a result rebound to another corpus', async () => {
  const calls = [];
  const found = await compareOrdinaryAnalyses({ query, availability,
    fetcher: async (url, options) => { calls.push([url, options]);
      return { ok: true, status: 200, json: async () => structuredClone(result) }; } });
  assert.deepEqual(found, result);
  assert.deepEqual(found.releases[0].facts[0].details, ['Only if price improves.']);
  assert.equal(calls[0][0], '/api/storylines/analysis-comparison');
  assert.equal(calls[0][1].body, JSON.stringify(query));
  await assert.rejects(compareOrdinaryAnalyses({ query, availability,
    fetcher: async () => ({ ok: true, status: 200, json: async () => ({ ...result,
      corpus_read_scope: { corpus_scope_id: id('corpus-scope', 'f') } }) }) }),
  /ORDINARY_ANALYSIS_COMPARISON_CLIENT_RESPONSE_INVALID/);
  await assert.rejects(compareOrdinaryAnalyses({ query, availability,
    fetcher: async () => ({ ok: true, status: 200, json: async () => ({ ...result,
      qualification: 'No match proves absence.' }) }) }),
  /ORDINARY_ANALYSIS_COMPARISON_CLIENT_RESPONSE_INVALID/);
  const droppedCondition = structuredClone(result);
  delete droppedCondition.releases[0].facts[0].details;
  await assert.rejects(compareOrdinaryAnalyses({ query, availability,
    fetcher: async () => ({ ok: true, status: 200,
      json: async () => droppedCondition }) }),
  /ORDINARY_ANALYSIS_COMPARISON_CLIENT_RESPONSE_INVALID/);
});

test('opens exact source context using the selected release and fact identities', async () => {
  let call;
  const evidence = { schema: 'storylines-scoped-evidence/1.0.0',
    read_scope: { storyline_release_id: release.storyline_release_id },
    evidence_span_id: source.evidence_span_id, document_id: '1'.repeat(64),
    source_unit_id: id('source-unit', '2'), start_byte: 1, end_byte: 2,
    quotation: 'x', context_start_byte: 0, context_end_byte: 3,
    context_text: ' x ' };
  await assert.rejects(loadOrdinaryComparisonEvidence({ release, fact,
    link: { ...source, evidence_span_id: id('evidence-span', 'f') },
    fetcher: async () => { throw new Error('must not fetch'); } }),
  /ORDINARY_ANALYSIS_COMPARISON_CLIENT_RESPONSE_INVALID/);
  const reboundSnapshot = { ...release, analysis_snapshot_id: id('analysis-snapshot', 'f') };
  await assert.rejects(loadOrdinaryComparisonEvidence({ release: reboundSnapshot,
    fact, link: source, fetcher: async () => { throw new Error('must not fetch'); } }),
  /ORDINARY_ANALYSIS_COMPARISON_CLIENT_RESPONSE_INVALID/);
  await loadOrdinaryComparisonEvidence({ release, fact, link: source,
    fetcher: async (url, options) => { call = [url, options];
      return { ok: true, status: 200, json: async () => ({ status: 'ready',
        ordinary_analysis_job_id: release.ordinary_analysis_job_id,
        analysis_run_id: id('analysis-run', '4'),
        analysis_snapshot_id: id('analysis-snapshot', '6'), result: evidence }) }; } });
  assert.match(call[0], /source_context=1/);
  assert.match(call[0], new RegExp(encodeURIComponent(fact.record_id)));
});
