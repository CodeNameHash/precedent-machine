'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisCorpusScope, createOrdinaryAnalysisComparisonIndex,
  createOrdinaryAnalysisComparisonPackage, compareOrdinaryAnalysisReleasedFacts,
  createOrdinaryAnalysisReleaseCollection, assertOrdinaryAnalysisReleaseCollection,
  prepareOrdinaryAnalysisCollectionComparison }
  = require('../lib/storylines/ordinary-analysis-comparison');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;

function member(key, character, factIds) {
  return { scope_key: key, label: `${key} reviewed`, transaction_id: `transaction:${key}`,
    ordinary_analysis_job_id: id('ordinary-analysis-job', character),
    analysis_snapshot_id: id('analysis-snapshot', character),
    storyline_release_id: id('storyline-release', character),
    eligible_positive_fact_ids: factIds };
}

function scope() {
  const members = [member('deal-one', '1', [id('revision', '3')]),
    member('deal-two', '2', [id('revision', '4')])];
  const releases = [released(members[0], '5', 'governance.decision'),
    released(members[1], '6', 'bid.proposal')];
  const index = createOrdinaryAnalysisComparisonIndex({
    version: '2026-09-12.1', releases });
  const corpus = createOrdinaryAnalysisCorpusScope({
    comparison_universe: { name: 'Five reviewed deals', version: '2026-09-12.1' },
    search_index: { search_index_id: index.search_index_id, version: index.version },
    eligible_releases: members });
  return { corpus, index, comparisonPackage: createOrdinaryAnalysisComparisonPackage({
    corpus_scope: corpus, search_index: index }), releases };
}

function released(memberRow, character, conceptId) {
  return { storyline_release_id: memberRow.storyline_release_id,
    scope_key: memberRow.scope_key, label: memberRow.label,
    transaction_id: memberRow.transaction_id,
    ordinary_analysis_job_id: memberRow.ordinary_analysis_job_id,
    analysis_snapshot_id: memberRow.analysis_snapshot_id,
    release_coverage: { status: 'COMPLETE', source_gaps_present: false,
      qualification: 'REVIEWED_RELEASE' },
    facts: memberRow.eligible_positive_fact_ids.map(recordId => ({ record_id: recordId,
      occurrence_id: id('occurrence', character), concept_id: conceptId,
      date_state: 'EXACT_DATE', date: '2025-01-02', heading: 'Board decision',
      lead: 'The Board approved the proposal.',
      details: conceptId === 'governance.decision' ? ['Only if price improves.'] : [],
      source_links: [{ evidence_span_id: id('evidence-span', character),
        href: `/api/storylines/analysis-result?job_id=${encodeURIComponent(
          memberRow.ordinary_analysis_job_id)}&storyline_release_id=${encodeURIComponent(
          memberRow.storyline_release_id)}&evidence_span_id=${encodeURIComponent(
          id('evidence-span', character))}&source_context=1&analysis_snapshot_id=${encodeURIComponent(
          memberRow.analysis_snapshot_id)}&occurrence_id=${encodeURIComponent(
          id('occurrence', character))}&record_id=${encodeURIComponent(recordId)}` }],
      event_href: `/storylines/deals/${encodeURIComponent(memberRow.transaction_id)}?job_id=${encodeURIComponent(
        memberRow.ordinary_analysis_job_id)}&storyline_release_id=${encodeURIComponent(
        memberRow.storyline_release_id)}#${encodeURIComponent(id('occurrence', character))}` })) };
}

test('one eligible deal can be named and versioned but cannot enable comparison', () => {
  const { releases } = scope();
  const collection = createOrdinaryAnalysisReleaseCollection({ name: 'Reviewed deals',
    version: '1', search_index_version: '1', releases: releases.slice(0, 1) });
  assert.equal(Object.isFrozen(collection.search_index.releases[0].facts), true);
  assert.deepEqual(prepareOrdinaryAnalysisCollectionComparison({ collection,
    collection_id: collection.collection_id }), { collection_id: collection.collection_id,
    state: 'INSUFFICIENT_ELIGIBLE_DEALS', eligible_deal_count: 1,
    comparison_enabled: false, comparison_package: null });
  assert.throws(() => createOrdinaryAnalysisComparisonIndex({ version: '1',
    releases: releases.slice(0, 1) }), /INPUT_INVALID/);
  assert.throws(() => prepareOrdinaryAnalysisCollectionComparison({ collection }),
    /COLLECTION_VERSION_REQUIRED/);
  for (const mutate of [value => { value.name = 'Other'; },
    value => { value.search_index.version = '2'; },
    value => { value.search_index.releases[0].facts[0].lead = 'Changed'; },
    value => { value.search_index.releases[0].analysis_snapshot_id = id('analysis-snapshot', 'f'); }]) {
    const changed = structuredClone(collection); mutate(changed);
    assert.throws(() => assertOrdinaryAnalysisReleaseCollection(changed), /ORDINARY_ANALYSIS_COMPARISON_/);
  }
  const successor = createOrdinaryAnalysisReleaseCollection({ name: collection.name,
    version: '2', search_index_version: '2', releases });
  assert.throws(() => prepareOrdinaryAnalysisCollectionComparison({ collection: successor,
    collection_id: collection.collection_id }), /COLLECTION_VERSION_MISMATCH/);
  const ready = prepareOrdinaryAnalysisCollectionComparison({ collection: successor,
    collection_id: successor.collection_id });
  assert.equal(ready.comparison_enabled, true);
  assert.equal(ready.comparison_package.corpus_scope.eligible_releases.length, 2);
  for (const invalid of [[...releases, releases[0]],
    [{ ...releases[0], facts: [] }],
    [{ ...releases[0], ordinary_analysis_job_id: null }]]) {
    assert.throws(() => createOrdinaryAnalysisReleaseCollection({ name: 'Reviewed deals',
      version: '1', search_index_version: '1', releases: invalid }), /INPUT_INVALID/);
  }
});

test('creates one immutable CorpusReadScope from exact release, universe and index identities', () => {
  const { corpus: value, index, comparisonPackage } = scope();
  assert.match(value.corpus_scope_id, /^corpus-scope:[a-f0-9]{64}$/);
  assert.equal(value.schema, 'storylines-ordinary-analysis-corpus-scope/1.0.0');
  assert.deepEqual(value.comparison_universe,
    { name: 'Five reviewed deals', version: '2026-09-12.1' });
  assert.equal(value.eligible_releases.length, 2);
  assert.equal(Object.isFrozen(value), true);
  assert.equal(createOrdinaryAnalysisCorpusScope({
    comparison_universe: value.comparison_universe, search_index: value.search_index,
    eligible_releases: value.eligible_releases }).corpus_scope_id, value.corpus_scope_id);
  assert.equal(index.search_index_id, value.search_index.search_index_id);
  assert.match(comparisonPackage.comparison_package_id,
    /^ordinary-analysis-comparison-package:[a-f0-9]{64}$/);
  const changedIndex = structuredClone(index);
  changedIndex.releases[0].facts[0].lead = 'Changed indexed wording.';
  assert.throws(() => createOrdinaryAnalysisComparisonPackage({ corpus_scope: value,
    search_index: changedIndex }), /ORDINARY_ANALYSIS_COMPARISON_SEARCH_INDEX_INVALID/);
});

test('compares only exact eligible positive facts and retains exact sources and event return links', () => {
  const { corpus, comparisonPackage, releases } = scope();
  const result = compareOrdinaryAnalysisReleasedFacts({ comparison_package: comparisonPackage,
    query: { schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
      corpus_read_scope: { corpus_scope_id: corpus.corpus_scope_id },
      selected_storyline_release_ids: corpus.eligible_releases.map(row => row.storyline_release_id),
      concept_id: 'governance.decision' },
    releases });
  assert.equal(result.schema, 'storylines-ordinary-analysis-comparison-result/1.0.0');
  assert.deepEqual(result.corpus_read_scope, { corpus_scope_id: corpus.corpus_scope_id });
  assert.deepEqual(result.comparison_universe, corpus.comparison_universe);
  assert.deepEqual(result.search_index, corpus.search_index);
  assert.equal(result.coverage.complete, true);
  assert.equal(result.coverage.eligible_positive_fact_count, 2);
  assert.equal(result.coverage.matching_fact_count, 1);
  assert.equal(result.releases[0].state, 'MATCHING_ELIGIBLE_POSITIVE_FACTS');
  assert.equal(result.releases[1].state, 'NO_MATCHING_ELIGIBLE_POSITIVE_FACT');
  assert.match(result.releases[0].facts[0].source_links[0].href, /source_context=1/);
  assert.match(result.releases[0].facts[0].event_href, /^\/storylines\/deals\//);
  assert.deepEqual(result.releases[0].facts[0].details, ['Only if price improves.']);
  assert.match(result.qualification, /No match does not mean the event did not happen/);
  assert.match(result.qualification, /does not show whether a feature is common or unusual/);
  assert.doesNotMatch(JSON.stringify({ ...result, qualification: null }),
    /typical|unusual|relative_claim|ABSENT/);
});

test('fails closed on rebound scopes, release membership and fact identity', () => {
  const { corpus, comparisonPackage, releases } = scope();
  const query = { schema: 'storylines-ordinary-analysis-comparison-query/1.0.0',
    corpus_read_scope: { corpus_scope_id: corpus.corpus_scope_id },
    selected_storyline_release_ids: corpus.eligible_releases.map(row => row.storyline_release_id),
    concept_id: 'governance.decision' };
  const [first, second] = releases;
  for (const changed of [
    { ...query, concept_id: 'invented.semantic' },
    { ...query, corpus_read_scope: { corpus_scope_id: id('corpus-scope', 'f') } },
    { ...query, selected_storyline_release_ids: [query.selected_storyline_release_ids[0]] },
    { ...query, selected_storyline_release_ids: [...query.selected_storyline_release_ids,
      id('storyline-release', 'f')] }
  ]) assert.throws(() => compareOrdinaryAnalysisReleasedFacts({
    comparison_package: comparisonPackage,
    query: changed, releases: [first, second] }), /ORDINARY_ANALYSIS_COMPARISON_/);
  const rebound = structuredClone(first);
  rebound.facts[0].record_id = id('revision', 'f');
  assert.throws(() => compareOrdinaryAnalysisReleasedFacts({
    comparison_package: comparisonPackage,
    query, releases: [rebound, second] }), /ORDINARY_ANALYSIS_COMPARISON_INPUT_INVALID/);
  const reboundSnapshot = structuredClone(first);
  reboundSnapshot.analysis_snapshot_id = id('analysis-snapshot', 'f');
  assert.throws(() => compareOrdinaryAnalysisReleasedFacts({
    comparison_package: comparisonPackage, query,
    releases: [reboundSnapshot, second] }), /ORDINARY_ANALYSIS_COMPARISON_INPUT_INVALID/);
  assert.throws(() => createOrdinaryAnalysisCorpusScope({
    comparison_universe: corpus.comparison_universe, search_index: corpus.search_index,
    eligible_releases: [{ ...corpus.eligible_releases[0], eligible_positive_fact_ids: [] },
      corpus.eligible_releases[1]] }), /ORDINARY_ANALYSIS_COMPARISON_INPUT_INVALID/);
});
