'use strict';

const { contentId } = require('./phase0-analysis');
const { COMPARISON_QUALIFICATION, comparisonMemberFields, validComparisonMemberIdentity,
  comparisonMemberKey, savedComparisonHref, validSavedComparisonSource }
  = require('./ordinary-analysis-comparison-public');
const { isOrdinarySearchEvent } = require('./ordinary-analysis-search-vocabulary');

const CORPUS_SCHEMA = 'storylines-ordinary-analysis-corpus-scope/1.0.0';
const INDEX_SCHEMA = 'storylines-ordinary-analysis-comparison-index/1.0.0';
const PACKAGE_SCHEMA = 'storylines-ordinary-analysis-comparison-package/1.0.0';
const QUERY_SCHEMA = 'storylines-ordinary-analysis-comparison-query/1.0.0';
const RESULT_SCHEMA = 'storylines-ordinary-analysis-comparison-result/1.0.0';
const COLLECTION_SCHEMA = 'storylines-ordinary-analysis-release-collection/1.0.0';
const SCOPE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const CONCEPT = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const CORPUS_ID = /^corpus-scope:[a-f0-9]{64}$/;
const SEARCH_INDEX_ID = /^ordinary-analysis-search-index:[a-f0-9]{64}$/;
const PACKAGE_ID = /^ordinary-analysis-comparison-package:[a-f0-9]{64}$/;

function fail(code = 'INPUT_INVALID') {
  throw new Error(`ORDINARY_ANALYSIS_COMPARISON_${code}`);
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
function text(value, maximum) {
  return typeof value === 'string' && value.trim() === value && value.length > 0
    && value.length <= maximum && !/[\u0000-\u001f]/.test(value);
}
function validIdentity(value, keys) {
  return exactKeys(value, keys) && keys.every(key => text(value[key], 120));
}
function validMember(member) {
  return exactKeys(member, ['scope_key', 'label', 'transaction_id',
    ...comparisonMemberFields(member), 'analysis_snapshot_id', 'storyline_release_id',
    'eligible_positive_fact_ids'])
    && SCOPE.test(member.scope_key || '') && text(member.label, 160)
    && text(member.transaction_id, 128) && /^[a-z0-9:-]+$/.test(member.transaction_id)
    && validComparisonMemberIdentity(member)
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(member.analysis_snapshot_id || '')
    && RELEASE_ID.test(member.storyline_release_id || '')
    && Array.isArray(member.eligible_positive_fact_ids)
    && member.eligible_positive_fact_ids.length > 0
    && new Set(member.eligible_positive_fact_ids).size === member.eligible_positive_fact_ids.length
    && member.eligible_positive_fact_ids.every(id => PUBLIC_ID.test(id || ''));
}
function corpusBody(value) {
  return { schema: CORPUS_SCHEMA, comparison_universe: clone(value.comparison_universe),
    search_index: clone(value.search_index), eligible_releases: clone(value.eligible_releases) };
}
function validateCorpusBody(value) {
  if (!exactKeys(value, ['comparison_universe', 'search_index', 'eligible_releases'])
    || !validIdentity(value.comparison_universe, ['name', 'version'])
    || !exactKeys(value.search_index, ['search_index_id', 'version'])
    || !SEARCH_INDEX_ID.test(value.search_index.search_index_id || '')
    || !text(value.search_index.version, 120)
    || !Array.isArray(value.eligible_releases) || value.eligible_releases.length < 2
    || value.eligible_releases.length > 50 || value.eligible_releases.some(row => !validMember(row))) fail();
  if (new Set(value.eligible_releases.map(comparisonMemberKey)).size !== value.eligible_releases.length) fail();
  for (const field of ['scope_key', 'transaction_id',
    'analysis_snapshot_id', 'storyline_release_id']) {
    if (new Set(value.eligible_releases.map(row => row[field])).size
      !== value.eligible_releases.length) fail();
  }
  const factIds = value.eligible_releases.flatMap(row => row.eligible_positive_fact_ids);
  if (new Set(factIds).size !== factIds.length) fail();
}
function createOrdinaryAnalysisCorpusScope(value) {
  validateCorpusBody(value);
  const body = corpusBody(value);
  return deepFreeze({ ...body, corpus_scope_id: contentId('corpus-scope', body) });
}
function assertCorpusScope(value) {
  if (!exactKeys(value, ['schema', 'corpus_scope_id', 'comparison_universe',
    'search_index', 'eligible_releases']) || value.schema !== CORPUS_SCHEMA
    || !CORPUS_ID.test(value.corpus_scope_id || '')) fail();
  const input = { comparison_universe: value.comparison_universe,
    search_index: value.search_index, eligible_releases: value.eligible_releases };
  const rebuilt = createOrdinaryAnalysisCorpusScope(input);
  if (rebuilt.corpus_scope_id !== value.corpus_scope_id) fail('CORPUS_SCOPE_INVALID');
  return rebuilt;
}
function assertQuery(value) {
  if (!exactKeys(value, ['schema', 'corpus_read_scope',
    'selected_storyline_release_ids', 'concept_id']) || value.schema !== QUERY_SCHEMA
    || !exactKeys(value.corpus_read_scope, ['corpus_scope_id'])
    || !CORPUS_ID.test(value.corpus_read_scope.corpus_scope_id || '')
    || !Array.isArray(value.selected_storyline_release_ids)
    || value.selected_storyline_release_ids.length < 2
    || value.selected_storyline_release_ids.length > 50
    || new Set(value.selected_storyline_release_ids).size
      !== value.selected_storyline_release_ids.length
    || value.selected_storyline_release_ids.some(id => !RELEASE_ID.test(id || ''))
    || !isOrdinarySearchEvent(value.concept_id)) fail('QUERY_INVALID');
  return clone(value);
}
function validSourceLink(link, member, fact) {
  if (member.member_kind === 'SAVED_RELEASE') return validSavedComparisonSource(link, member, fact);
  if (!exactKeys(link, ['evidence_span_id', 'href'])
    || !/^evidence-span:[a-f0-9]{64}$/.test(link.evidence_span_id || '')) return false;
  let url;
  try { url = new URL(link.href, 'http://comparison.local'); } catch { return false; }
  const keys = ['job_id', 'storyline_release_id', 'evidence_span_id', 'source_context',
    'analysis_snapshot_id', 'occurrence_id', 'record_id'].sort();
  return url.origin === 'http://comparison.local' && !url.hash
    && url.pathname === '/api/storylines/analysis-result'
    && [...url.searchParams.keys()].sort().join('\0') === keys.join('\0')
    && url.searchParams.get('job_id') === member.ordinary_analysis_job_id
    && url.searchParams.get('storyline_release_id') === member.storyline_release_id
    && url.searchParams.get('evidence_span_id') === link.evidence_span_id
    && url.searchParams.get('source_context') === '1'
    && url.searchParams.get('analysis_snapshot_id') === member.analysis_snapshot_id
    && url.searchParams.get('occurrence_id') === fact.occurrence_id
    && url.searchParams.get('record_id') === fact.record_id;
}
function validEventHref(href, member, occurrenceId) {
  if (member.member_kind === 'SAVED_RELEASE') return href === savedComparisonHref(member, occurrenceId);
  let url;
  try { url = new URL(href, 'http://comparison.local'); } catch { return false; }
  return url.origin === 'http://comparison.local'
    && url.pathname === `/storylines/deals/${encodeURIComponent(member.transaction_id)}`
    && [...url.searchParams.keys()].sort().join('\0')
      === ['job_id', 'storyline_release_id'].sort().join('\0')
    && url.searchParams.get('job_id') === member.ordinary_analysis_job_id
    && url.searchParams.get('storyline_release_id') === member.storyline_release_id
    && url.hash === `#${encodeURIComponent(occurrenceId)}`;
}
function validFact(fact, member) {
  return exactKeys(fact, ['record_id', 'occurrence_id', 'concept_id', 'date_state',
    'date', 'heading', 'lead', 'details', 'source_links', 'event_href'])
    && PUBLIC_ID.test(fact.record_id || '')
    && /^occurrence:[a-f0-9]{64}$/.test(fact.occurrence_id || '')
    && CONCEPT.test(fact.concept_id || '')
    && ['EXACT_DATE', 'STATED_DATE_UNSORTED', 'RELATIVE_ONLY', 'UNSTATED']
      .includes(fact.date_state)
    && (fact.date === null || text(fact.date, 160)) && text(fact.heading, 240)
    && (fact.lead === null || text(fact.lead, 4000))
    && Array.isArray(fact.details) && fact.details.length <= 100
    && fact.details.every(item => text(item, 4000))
    && Array.isArray(fact.source_links) && fact.source_links.length > 0
    && fact.source_links.every(link => validSourceLink(link, member, fact))
    && new Set(fact.source_links.map(link => link.evidence_span_id)).size
      === fact.source_links.length
    && validEventHref(fact.event_href, member, fact.occurrence_id);
}
function validReleaseCoverage(value) {
  return exactKeys(value, ['status', 'source_gaps_present', 'qualification'])
    && ['NOT_RECORDED', 'NOT_RUN', 'PARTIAL', 'COMPLETE', 'FAILED'].includes(value.status)
    && typeof value.source_gaps_present === 'boolean'
    && value.qualification === 'REVIEWED_RELEASE';
}
function validateRelease(value, member) {
  if (!exactKeys(value, ['storyline_release_id', 'scope_key', 'label',
    'transaction_id', ...comparisonMemberFields(member), 'analysis_snapshot_id',
    'release_coverage', 'facts'])
    || value.storyline_release_id !== member.storyline_release_id
    || value.scope_key !== member.scope_key || value.label !== member.label
    || value.transaction_id !== member.transaction_id
    || !validComparisonMemberIdentity(value)
    || comparisonMemberKey(value) !== comparisonMemberKey(member)
    || value.analysis_snapshot_id !== member.analysis_snapshot_id
    || !validReleaseCoverage(value.release_coverage)
    || !Array.isArray(value.facts)
    || value.facts.some(fact => !validFact(fact, member))) fail();
  const actual = value.facts.map(fact => fact.record_id).sort();
  const expected = [...member.eligible_positive_fact_ids].sort();
  if (new Set(actual).size !== actual.length
    || JSON.stringify(actual) !== JSON.stringify(expected)) fail();
}
function buildIndex({ version, releases } = {}, minimum = 2) {
  if (!text(version, 120) || !Array.isArray(releases) || releases.length < minimum
    || releases.length > 50) fail();
  for (const release of releases) {
    if (!exactKeys(release, ['storyline_release_id', 'scope_key', 'label',
      'transaction_id', ...comparisonMemberFields(release), 'analysis_snapshot_id',
      'release_coverage', 'facts'])
      || !SCOPE.test(release.scope_key || '') || !text(release.label, 160)
      || !text(release.transaction_id, 128) || !/^[a-z0-9:-]+$/.test(release.transaction_id)
      || !validComparisonMemberIdentity(release)
      || !/^analysis-snapshot:[a-f0-9]{64}$/.test(release.analysis_snapshot_id || '')
      || !validReleaseCoverage(release.release_coverage)
      || !RELEASE_ID.test(release.storyline_release_id || '') || !Array.isArray(release.facts)
      || release.facts.length === 0
      || release.facts.some(fact => !validFact(fact, release))
      || new Set(release.facts.map(fact => fact.record_id)).size !== release.facts.length) fail();
  }
  if (new Set(releases.map(comparisonMemberKey)).size !== releases.length) fail();
  for (const field of ['scope_key', 'transaction_id',
    'analysis_snapshot_id', 'storyline_release_id']) {
    if (new Set(releases.map(row => row[field])).size !== releases.length) fail();
  }
  const factIds = releases.flatMap(row => row.facts.map(fact => fact.record_id));
  if (new Set(factIds).size !== factIds.length) fail();
  const canonicalReleases = releases.map(release => ({ ...clone(release),
    facts: clone(release.facts).sort((left, right) => left.record_id.localeCompare(right.record_id)) }))
    .sort((left, right) => left.storyline_release_id.localeCompare(right.storyline_release_id));
  const body = { schema: INDEX_SCHEMA, version, releases: canonicalReleases };
  return deepFreeze({ ...body,
    search_index_id: contentId('ordinary-analysis-search-index', body) });
}
function createOrdinaryAnalysisComparisonIndex(input) {
  return buildIndex(input);
}

function createOrdinaryAnalysisReleaseCollection({ name, version, search_index_version,
  releases } = {}) {
  if (!validIdentity({ name, version }, ['name', 'version'])) fail('COLLECTION_INVALID');
  const index = buildIndex({ version: search_index_version, releases }, 1);
  const body = { schema: COLLECTION_SCHEMA, name, version, search_index: index };
  return deepFreeze({ ...body,
    collection_id: contentId('ordinary-analysis-release-collection', body) });
}

function assertOrdinaryAnalysisReleaseCollection(value, expectedCollectionId) {
  if (!exactKeys(value, ['schema', 'name', 'version', 'search_index', 'collection_id'])
    || value.schema !== COLLECTION_SCHEMA) fail('COLLECTION_INVALID');
  const rebuilt = createOrdinaryAnalysisReleaseCollection({ name: value.name,
    version: value.version, search_index_version: value.search_index?.version,
    releases: value.search_index?.releases });
  if (contentId('collection-check', rebuilt) !== contentId('collection-check', value)) {
    fail('COLLECTION_INVALID');
  }
  if (expectedCollectionId !== undefined && rebuilt.collection_id !== expectedCollectionId) {
    fail('COLLECTION_VERSION_MISMATCH');
  }
  return rebuilt;
}

function prepareOrdinaryAnalysisCollectionComparison({ collection, collection_id } = {}) {
  if (typeof collection_id !== 'string') fail('COLLECTION_VERSION_REQUIRED');
  const saved = assertOrdinaryAnalysisReleaseCollection(collection, collection_id);
  const releases = saved.search_index.releases;
  if (releases.length < 2) return deepFreeze({ collection_id,
    state: 'INSUFFICIENT_ELIGIBLE_DEALS', eligible_deal_count: releases.length,
    comparison_enabled: false, comparison_package: null });
  const corpus = createOrdinaryAnalysisCorpusScope({
    comparison_universe: { name: saved.name, version: saved.version },
    search_index: { search_index_id: saved.search_index.search_index_id,
      version: saved.search_index.version },
    eligible_releases: releases.map(({ release_coverage, facts, ...member }) => ({
      ...member, eligible_positive_fact_ids: facts.map(fact => fact.record_id) })) });
  return deepFreeze({ collection_id, state: 'READY', eligible_deal_count: releases.length,
    comparison_enabled: true, comparison_package: createOrdinaryAnalysisComparisonPackage({
      corpus_scope: corpus, search_index: saved.search_index }) });
}
function assertComparisonIndex(value) {
  if (!exactKeys(value, ['schema', 'version', 'releases', 'search_index_id'])
    || value.schema !== INDEX_SCHEMA || !SEARCH_INDEX_ID.test(value.search_index_id || '')) fail();
  const rebuilt = createOrdinaryAnalysisComparisonIndex({ version: value.version,
    releases: value.releases });
  if (rebuilt.search_index_id !== value.search_index_id) fail('SEARCH_INDEX_INVALID');
  return rebuilt;
}
function createOrdinaryAnalysisComparisonPackage({ corpus_scope: corpusScope,
  search_index: searchIndex } = {}) {
  const corpus = assertCorpusScope(corpusScope);
  const index = assertComparisonIndex(searchIndex);
  if (corpus.search_index.search_index_id !== index.search_index_id
    || corpus.search_index.version !== index.version
    || corpus.eligible_releases.length !== index.releases.length) fail('SEARCH_INDEX_MISMATCH');
  const indexReleases = new Map(index.releases.map(row => [row.storyline_release_id, row]));
  for (const member of corpus.eligible_releases) {
    const release = indexReleases.get(member.storyline_release_id);
    if (!release || release.scope_key !== member.scope_key || release.label !== member.label
      || release.transaction_id !== member.transaction_id
      || comparisonMemberKey(release) !== comparisonMemberKey(member)
      || release.analysis_snapshot_id !== member.analysis_snapshot_id
      || !sameIds(release.facts.map(fact => fact.record_id),
        member.eligible_positive_fact_ids)) fail('SEARCH_INDEX_MISMATCH');
  }
  const body = { schema: PACKAGE_SCHEMA, corpus_scope: clone(corpus),
    search_index: clone(index) };
  return deepFreeze({ ...body,
    comparison_package_id: contentId('ordinary-analysis-comparison-package', body) });
}
function sameIds(left, right) {
  return left.length === right.length
    && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}
function assertComparisonPackage(value) {
  if (!exactKeys(value, ['schema', 'corpus_scope', 'search_index',
    'comparison_package_id']) || value.schema !== PACKAGE_SCHEMA
    || !PACKAGE_ID.test(value.comparison_package_id || '')) fail();
  const rebuilt = createOrdinaryAnalysisComparisonPackage({
    corpus_scope: value.corpus_scope, search_index: value.search_index });
  if (rebuilt.comparison_package_id !== value.comparison_package_id) {
    fail('COMPARISON_PACKAGE_INVALID');
  }
  return rebuilt;
}
function compareOrdinaryAnalysisReleasedFacts({ comparison_package: comparisonPackage,
  query, releases } = {}) {
  const comparison = assertComparisonPackage(comparisonPackage);
  const corpus = comparison.corpus_scope;
  const selected = assertQuery(query);
  if (selected.corpus_read_scope.corpus_scope_id !== corpus.corpus_scope_id) {
    fail('CORPUS_SCOPE_MISMATCH');
  }
  const members = new Map(corpus.eligible_releases.map(row => [row.storyline_release_id, row]));
  if (selected.selected_storyline_release_ids.some(id => !members.has(id))
    || !Array.isArray(releases) || releases.length !== selected.selected_storyline_release_ids.length) {
    fail('QUERY_INVALID');
  }
  const byRelease = new Map(releases.map(row => [row?.storyline_release_id, row]));
  if (byRelease.size !== releases.length
    || selected.selected_storyline_release_ids.some(id => !byRelease.has(id))) fail();
  const rebuiltIndex = createOrdinaryAnalysisComparisonIndex({
    version: comparison.search_index.version, releases });
  const selectedIndex = comparison.search_index.releases.filter(row =>
    selected.selected_storyline_release_ids.includes(row.storyline_release_id));
  const expectedSelectedIndex = createOrdinaryAnalysisComparisonIndex({
    version: comparison.search_index.version, releases: selectedIndex });
  if (rebuiltIndex.search_index_id !== expectedSelectedIndex.search_index_id) {
    fail('SEARCH_INDEX_MISMATCH');
  }
  const rows = selected.selected_storyline_release_ids.map(releaseId => {
    const member = members.get(releaseId); const release = byRelease.get(releaseId);
    validateRelease(release, member);
    const facts = release.facts.filter(fact => fact.concept_id === selected.concept_id)
      .sort((left, right) => (left.date || '').localeCompare(right.date || '')
        || left.occurrence_id.localeCompare(right.occurrence_id)
        || left.record_id.localeCompare(right.record_id));
    return { storyline_release_id: releaseId, scope_key: member.scope_key,
      label: member.label, transaction_id: member.transaction_id,
      release_coverage: clone(release.release_coverage),
      state: facts.length > 0 ? 'MATCHING_ELIGIBLE_POSITIVE_FACTS'
        : 'NO_MATCHING_ELIGIBLE_POSITIVE_FACT', matching_fact_count: facts.length,
      facts: clone(facts) };
  });
  const eligibleCount = selected.selected_storyline_release_ids.reduce((sum, releaseId) =>
    sum + members.get(releaseId).eligible_positive_fact_ids.length, 0);
  return deepFreeze({ schema: RESULT_SCHEMA,
    corpus_read_scope: clone(selected.corpus_read_scope),
    comparison_universe: clone(corpus.comparison_universe),
    search_index: clone(corpus.search_index), concept_id: selected.concept_id,
    coverage: { selected_release_count: rows.length,
      eligible_positive_fact_count: eligibleCount,
      matching_fact_count: rows.reduce((sum, row) => sum + row.matching_fact_count, 0),
      complete: true }, releases: rows,
    qualification: COMPARISON_QUALIFICATION });
}

module.exports = { CORPUS_SCHEMA, INDEX_SCHEMA, PACKAGE_SCHEMA, QUERY_SCHEMA, RESULT_SCHEMA,
  COLLECTION_SCHEMA, createOrdinaryAnalysisReleaseCollection,
  assertOrdinaryAnalysisReleaseCollection, prepareOrdinaryAnalysisCollectionComparison,
  createOrdinaryAnalysisCorpusScope, assertOrdinaryAnalysisCorpusScope: assertCorpusScope,
  createOrdinaryAnalysisComparisonIndex,
  assertOrdinaryAnalysisComparisonIndex: assertComparisonIndex,
  createOrdinaryAnalysisComparisonPackage,
  assertOrdinaryAnalysisComparisonPackage: assertComparisonPackage,
  assertOrdinaryAnalysisComparisonQuery: assertQuery, compareOrdinaryAnalysisReleasedFacts };
