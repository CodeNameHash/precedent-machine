'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { projectReadingRecord } = require('../storylines/ordinary-reading-presentation');
const { assertOrdinaryAnalysisComparisonPackage, assertOrdinaryAnalysisComparisonQuery,
  compareOrdinaryAnalysisReleasedFacts, assertOrdinaryAnalysisReleaseCollection,
  prepareOrdinaryAnalysisCollectionComparison }
  = require('../storylines/ordinary-analysis-comparison');
const { readBackgroundLawyerRecordIds } = require('./ordinary-background-lawyer-records');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');
const { comparisonMemberFields } = require('../storylines/ordinary-analysis-comparison-public');
const { prepareSavedReleaseComparisonMember, projectSavedReleaseComparisonMember }
  = require('./saved-release-comparison-member');

const AVAILABILITY_SCHEMA = 'storylines-ordinary-analysis-comparison-availability/1.0.0';
const BACKGROUND_SCHEMA = 'storylines-ordinary-background-record-scope/1.0.0';
const MISSING_INPUTS = Object.freeze(['CORPUS_READ_SCOPE', 'EXACT_ELIGIBLE_RELEASE_IDS',
  'ELIGIBLE_POSITIVE_FACTS', 'SEARCH_INDEX_VERSION', 'COMPARISON_UNIVERSE_VERSION']);
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
const COMPARISON_PACKAGE_RELATIVE_PATH
  = 'server-data/ordinary-analysis-comparison/comparison-package.json';
const COMPARISON_COLLECTION_RELATIVE_PATH
  = 'server-data/ordinary-analysis-comparison/release-collection.json';

function fail(code) {
  throw new Error(`ORDINARY_ANALYSIS_COMPARISON_RUNTIME_${code}`);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function sameSet(left, right) {
  return left.length === right.length
    && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}
function validBackground(envelope, member, value) {
  const result = value?.result;
  const groups = [result?.background_candidate_ids,
    result?.outside_background_candidate_ids, result?.unknown_scope_candidate_ids];
  const counts = result?.candidate_counts;
  if (value?.state !== 'READY'
    || value.ordinary_analysis_job_id !== member.ordinary_analysis_job_id
    || value.analysis_run_id !== envelope.analysis_run_id
    || value.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result?.contract_version !== BACKGROUND_SCHEMA
    || result.analysis_run_id !== envelope.analysis_run_id
    || result.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result.transaction_id !== member.transaction_id
    || groups.some(group => !Array.isArray(group)
      || group.some(id => !CANDIDATE_ID.test(id || '')))
    || groups.some(group => new Set(group).size !== group.length)
    || new Set(groups.flat()).size !== groups.flat().length
    || !counts || !Number.isSafeInteger(counts.all)
    || !Number.isSafeInteger(counts.background)
    || !Number.isSafeInteger(counts.outside_background)
    || !Number.isSafeInteger(counts.unknown_scope)
    || counts.background !== groups[0].length
    || counts.outside_background !== groups[1].length
    || counts.unknown_scope !== groups[2].length
    || counts.all !== groups.flat().length) fail('BACKGROUND_SCOPE_INVALID');
  return result;
}

function loadOrdinaryAnalysisComparisonPackage(env = process.env,
  { rootDirectory = require('../root').storylinesRoot() } = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const configuredDigest = env.STORYLINES_COMPARISON_PACKAGE_SHA256;
  if (configuredDigest === undefined
    && env.STORYLINES_COMPARISON_PACKAGE_PATH === undefined) return null;
  if (env.STORYLINES_COMPARISON_PACKAGE_PATH !== undefined
    || typeof rootDirectory !== 'string' || !path.isAbsolute(rootDirectory)
    || typeof configuredDigest !== 'string' || !/^[a-f0-9]{64}$/.test(configuredDigest)) {
    fail('CONFIG_INVALID');
  }
  const configuredPath = path.join(rootDirectory, COMPARISON_PACKAGE_RELATIVE_PATH);
  let stat; let bytes;
  try {
    stat = fs.lstatSync(configuredPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1
      || stat.size > MAX_PACKAGE_BYTES) fail('CONFIG_INVALID');
    bytes = fs.readFileSync(configuredPath);
  } catch (error) {
    if (/^ORDINARY_ANALYSIS_COMPARISON_RUNTIME_/.test(error.message || '')) throw error;
    fail('CONFIG_INVALID');
  }
  if (bytes.length !== stat.size || bytes.length > MAX_PACKAGE_BYTES
    || crypto.createHash('sha256').update(bytes).digest('hex') !== configuredDigest) {
    fail('CONFIG_INVALID');
  }
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); }
  catch { fail('CONFIG_INVALID'); }
  try { return assertOrdinaryAnalysisComparisonPackage(value); }
  catch { fail('CONFIG_INVALID'); }
}

function loadOrdinaryAnalysisComparisonCollection(env = process.env,
  { rootDirectory = require('../root').storylinesRoot() } = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const digest = env.STORYLINES_COMPARISON_COLLECTION_SHA256;
  if (digest === undefined && env.STORYLINES_COMPARISON_COLLECTION_PATH === undefined) return null;
  if (env.STORYLINES_COMPARISON_COLLECTION_PATH !== undefined
    || env.STORYLINES_COMPARISON_PACKAGE_SHA256 !== undefined
    || env.STORYLINES_COMPARISON_PACKAGE_PATH !== undefined
    || typeof rootDirectory !== 'string' || !path.isAbsolute(rootDirectory)
    || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) fail('CONFIG_INVALID');
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
  function confined(base, relative, directory = false) {
    if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)
      || relative.includes('\\') || relative.includes('\0')) fail('CONFIG_INVALID');
    const parts = relative.split('/');
    if (parts.some(part => !part || part === '.' || part === '..')) fail('CONFIG_INVALID');
    let current = base;
    for (let index = 0; index < parts.length; index += 1) {
      current = path.join(current, parts[index]);
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || (index < parts.length - 1 || directory
        ? !stat.isDirectory() : !stat.isFile())) fail('CONFIG_INVALID');
    }
    return current;
  }
  try {
    const root = fs.realpathSync(rootDirectory);
    const file = confined(root, COMPARISON_COLLECTION_RELATIVE_PATH);
    const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let bytes;
    try {
      const stat = fs.fstatSync(descriptor);
      if (!stat.isFile() || stat.size < 1 || stat.size > MAX_PACKAGE_BYTES) fail('CONFIG_INVALID');
      bytes = fs.readFileSync(descriptor);
      if (bytes.length !== stat.size) fail('CONFIG_INVALID');
    } finally { fs.closeSync(descriptor); }
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== digest) fail('CONFIG_INVALID');
    const value = JSON.parse(bytes.toString('utf8'));
    if (!exact(value, ['schema', 'collection_id', 'release_collection', 'saved_release_members'])
      || value.schema !== 'storylines-ordinary-analysis-comparison-collection-config/1.0.0'
      || typeof value.collection_id !== 'string' || !Array.isArray(value.saved_release_members)
      || value.saved_release_members.length !== 1) fail('CONFIG_INVALID');
    const collection = assertOrdinaryAnalysisReleaseCollection(value.release_collection, value.collection_id);
    if (collection.search_index.releases.length !== 1
      || collection.search_index.releases[0].member_kind !== 'SAVED_RELEASE') fail('CONFIG_INVALID');
    const savedReleaseMembers = value.saved_release_members.map(row => {
      if (!exact(row, ['member_id', 'configuration'])
        || row.member_id !== collection.search_index.releases[0].saved_release_member_id
        || !exact(row.configuration, ['directory', 'workspace_file', 'scope_key', 'label', 'binding'])) {
        fail('CONFIG_INVALID');
      }
      const base = path.dirname(file);
      const directory = confined(base, row.configuration.directory, true);
      confined(directory, 'local-source-bundle.json');
      return { member_id: row.member_id, configuration: { ...row.configuration, directory,
        workspace_file: confined(base, row.configuration.workspace_file) } };
    });
    return { releaseCollection: collection, collectionId: value.collection_id, savedReleaseMembers };
  } catch { fail('CONFIG_INVALID'); }
}
function envelopeResult(envelope, member) {
  const result = envelope?.result;
  if (envelope?.state !== 'READY'
    || envelope.ordinary_analysis_job_id !== member.ordinary_analysis_job_id
    || !/^analysis-run:[a-f0-9]{64}$/.test(envelope.analysis_run_id || '')
    || !/^analysis-snapshot:[a-f0-9]{64}$/.test(envelope.analysis_snapshot_id || '')
    || result?.scope_kind !== 'STORYLINE_RELEASE' || result.status !== 'ready'
    || result.transaction_id !== member.transaction_id
    || envelope.analysis_snapshot_id !== member.analysis_snapshot_id
    || result.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || result.read_scope?.storyline_release_id !== member.storyline_release_id
    || !Array.isArray(result.facts) || !Array.isArray(result.proposals)
    || result.proposals.length !== 0) fail('BINDING_INVALID');
  return result;
}
function factualBackgroundIds(result, background, addedIds) {
  const included = new Set(background.background_candidate_ids);
  const classified = new Set([...background.background_candidate_ids,
    ...background.outside_background_candidate_ids, ...background.unknown_scope_candidate_ids]);
  const sourceCandidates = [...result.facts.map(row => row.candidate_id),
    ...(result.lawyer_authored_facts || [])
      .map(row => row.reclassified_source?.candidate_id).filter(Boolean)];
  if (sourceCandidates.some(id => !classified.has(id))) fail('BACKGROUND_SCOPE_INVALID');
  const ids = [...result.facts.filter(row => included.has(row.candidate_id))
    .map(row => row.revision_id),
  ...(result.lawyer_authored_facts || [])
    .filter(row => included.has(row.reclassified_source?.candidate_id))
    .map(row => row.lawyer_fact_id), ...addedIds];
  if (new Set(ids).size !== ids.length
    || ids.some(id => !/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/.test(id || ''))) {
    fail('BACKGROUND_SCOPE_INVALID');
  }
  return ids;
}
function sourceLink(member, snapshotId, occurrenceId, recordId, evidenceSpanId) {
  return { evidence_span_id: evidenceSpanId,
    href: `/api/storylines/analysis-result?${new URLSearchParams({
      job_id: member.ordinary_analysis_job_id,
      storyline_release_id: member.storyline_release_id,
      evidence_span_id: evidenceSpanId, source_context: '1',
      analysis_snapshot_id: snapshotId, occurrence_id: occurrenceId,
      record_id: recordId
    }).toString()}` };
}
function eventHref(member, occurrenceId) {
  return `/storylines/deals/${encodeURIComponent(member.transaction_id)}?${
    new URLSearchParams({ job_id: member.ordinary_analysis_job_id,
      storyline_release_id: member.storyline_release_id }).toString()}#${
    encodeURIComponent(occurrenceId)}`;
}

function createOrdinaryAnalysisComparisonRuntime(options = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const comparison = options.comparisonPackage === null
      || options.comparisonPackage === undefined
    ? null : assertOrdinaryAnalysisComparisonPackage(options.comparisonPackage);
  const corpus = comparison?.corpus_scope || null;
  const collection = options.releaseCollection === undefined ? null
    : assertOrdinaryAnalysisReleaseCollection(options.releaseCollection, options.collectionId);
  if (collection && (comparison || typeof options.collectionId !== 'string'
    || prepareOrdinaryAnalysisCollectionComparison({ collection, collection_id: options.collectionId }).state
      !== 'INSUFFICIENT_ELIGIBLE_DEALS'
    || collection.search_index.releases.some(row => row.member_kind !== 'SAVED_RELEASE'))) fail('CONFIG_INVALID');
  const hasJobs = corpus?.eligible_releases.some(row => row.member_kind !== 'SAVED_RELEASE');
  const resultReader = options.resultReader || (hasJobs
    ? createOrdinaryAnalysisResultRuntime({ env: options.env || process.env }) : null);
  if (hasJobs && (typeof resultReader?.read !== 'function'
    || typeof resultReader?.readBackgroundRecordScope !== 'function')) fail('CONFIG_INVALID');
  const savedConfigurations = new Map();
  for (const row of options.savedReleaseMembers || []) {
    if (!row || Object.keys(row).sort().join(',') !== 'configuration,member_id'
      || !/^saved-release-comparison-member:[a-f0-9]{64}$/.test(row.member_id || '')
      || savedConfigurations.has(row.member_id)) fail('CONFIG_INVALID');
    savedConfigurations.set(row.member_id, structuredClone(row.configuration));
  }
  if (corpus?.eligible_releases.some(row => row.member_kind === 'SAVED_RELEASE'
    && !savedConfigurations.has(row.saved_release_member_id))) fail('CONFIG_INVALID');
  if (collection?.search_index.releases.some(row => !savedConfigurations.has(row.saved_release_member_id))) {
    fail('CONFIG_INVALID');
  }

  function getAvailability() {
    if (collection) return collectionAvailability();
    if (!corpus) return { schema: AVAILABILITY_SCHEMA,
      state: 'CORPUS_READ_SCOPE_REQUIRED', comparison_enabled: false,
      corpus_read_scope: null, comparison_universe: null, search_index: null,
      eligible_releases: [], missing_inputs: [...MISSING_INPUTS] };
    return { schema: AVAILABILITY_SCHEMA, state: 'READY', comparison_enabled: true,
      corpus_read_scope: { corpus_scope_id: corpus.corpus_scope_id },
      comparison_universe: clone(corpus.comparison_universe),
      search_index: clone(corpus.search_index),
      eligible_releases: corpus.eligible_releases.map(member => ({
        scope_key: member.scope_key, label: member.label,
        transaction_id: member.transaction_id,
        ...Object.fromEntries(comparisonMemberFields(member).map(key => [key, member[key]])),
        analysis_snapshot_id: member.analysis_snapshot_id,
        storyline_release_id: member.storyline_release_id,
        eligible_positive_fact_count: member.eligible_positive_fact_ids.length
      })), missing_inputs: [] };
  }

  async function collectionAvailability() {
    const indexed = collection.search_index.releases[0];
    const member = { ...indexed, eligible_positive_fact_ids: indexed.facts.map(row => row.record_id) };
    const release = await loadRelease(member);
    const ordered = { ...release, facts: [...release.facts]
      .sort((left, right) => left.record_id.localeCompare(right.record_id)) };
    if (!isDeepStrictEqual(ordered, indexed)) fail('BINDING_INVALID');
    return { schema: AVAILABILITY_SCHEMA, state: 'INSUFFICIENT_ELIGIBLE_DEALS',
      collection_id: collection.collection_id, comparison_enabled: false, corpus_read_scope: null,
      comparison_universe: { name: collection.name, version: collection.version },
      search_index: { search_index_id: collection.search_index.search_index_id,
        version: collection.search_index.version },
      eligible_releases: [{ scope_key: indexed.scope_key, label: indexed.label,
        transaction_id: indexed.transaction_id,
        ...Object.fromEntries(comparisonMemberFields(indexed).map(key => [key, indexed[key]])),
        analysis_snapshot_id: indexed.analysis_snapshot_id, storyline_release_id: indexed.storyline_release_id,
        eligible_positive_fact_count: indexed.facts.length, release_coverage: clone(indexed.release_coverage) }],
      missing_inputs: ['SECOND_ELIGIBLE_DEAL'] };
  }

  async function loadRelease(member) {
    if (member.member_kind === 'SAVED_RELEASE') {
      const configuration = savedConfigurations.get(member.saved_release_member_id);
      if (!configuration) fail('NOT_AVAILABLE');
      const prepared = await prepareSavedReleaseComparisonMember(configuration);
      if (prepared.member_id !== member.saved_release_member_id
        || !sameSet(prepared.eligible_positive_fact_ids, member.eligible_positive_fact_ids)) {
        fail('BINDING_INVALID');
      }
      return projectSavedReleaseComparisonMember(prepared);
    }
    let envelope;
    try { envelope = await resultReader.read({ job_id: member.ordinary_analysis_job_id,
      storyline_release_id: member.storyline_release_id }); }
    catch { fail('READ_FAILED'); }
    const result = envelopeResult(envelope, member);
    let backgroundEnvelope;
    try { backgroundEnvelope = await resultReader.readBackgroundRecordScope({
      job_id: member.ordinary_analysis_job_id }); }
    catch { fail('READ_FAILED'); }
    const background = validBackground(envelope, member, backgroundEnvelope);
    let account; let addedIds;
    try {
      account = projectOrdinaryChronologicalAccount(result);
      addedIds = await readBackgroundLawyerRecordIds({ runtime: resultReader,
        jobId: member.ordinary_analysis_job_id, projection: result, backgroundScope: background });
    } catch { fail('BINDING_INVALID'); }
    const actualIds = factualBackgroundIds(result, background, addedIds);
    if (!sameSet(actualIds, member.eligible_positive_fact_ids)) fail('BINDING_INVALID');
    const allowed = new Set(actualIds);
    const facts = [...account.dated_occurrences, ...account.uncertain_occurrences]
      .flatMap(occurrence => occurrence.records.filter(record => allowed.has(record.record_id))
        .map(record => {
          const reading = projectReadingRecord(record);
          return { record_id: record.record_id, occurrence_id: occurrence.occurrence_id,
            concept_id: record.concept_id, date_state: occurrence.timing.state,
            date: occurrence.timing.label || null, heading: reading.heading,
            lead: reading.lead, details: reading.bullets,
            source_links: record.evidence_span_ids.map(evidenceSpanId => sourceLink(member,
              account.analysis_snapshot_id, occurrence.occurrence_id,
              record.record_id, evidenceSpanId)),
            event_href: eventHref(member, occurrence.occurrence_id) };
        }));
    if (!sameSet(facts.map(row => row.record_id), actualIds)) fail('BINDING_INVALID');
    return { storyline_release_id: member.storyline_release_id,
      scope_key: member.scope_key, label: member.label,
      transaction_id: member.transaction_id,
      ordinary_analysis_job_id: member.ordinary_analysis_job_id,
      analysis_snapshot_id: member.analysis_snapshot_id,
      release_coverage: { status: account.coverage.status,
        source_gaps_present: account.coverage.source_gaps_present,
        qualification: account.coverage.qualification }, facts };
  }

  return Object.freeze({ getAvailability,
    async readSaved(input) {
      const evidence = input?.mode === 'evidence';
      const keys = ['mode', 'member', 'release', 'snapshot', 'occurrence',
        ...(evidence ? ['record', 'evidence'] : [])].sort();
      if (!corpus || !input || Object.keys(input).sort().join(',') !== keys.join(',')
        || !['event', 'evidence'].includes(input.mode)
        || Object.values(input).some(value => typeof value !== 'string')) fail('QUERY_INVALID');
      const member = corpus.eligible_releases.find(row => row.member_kind === 'SAVED_RELEASE'
        && row.saved_release_member_id === input.member
        && row.storyline_release_id === input.release && row.analysis_snapshot_id === input.snapshot);
      if (!member) fail('QUERY_INVALID');
      const release = await loadRelease(member);
      const indexed = comparison.search_index.releases.find(row => row.storyline_release_id === input.release);
      const ordered = { ...release, facts: [...release.facts]
        .sort((left, right) => left.record_id.localeCompare(right.record_id)) };
      if (!isDeepStrictEqual(ordered, indexed)) fail('BINDING_INVALID');
      const facts = release.facts.filter(row => row.occurrence_id === input.occurrence);
      if (!facts.length) fail('QUERY_INVALID');
      const selected = evidence && facts.find(row => row.record_id === input.record)
        ?.source_links.find(row => row.evidence_span_id === input.evidence)?.evidence;
      if (evidence && !selected) fail('QUERY_INVALID');
      return { schema: 'storylines-saved-release-comparison-read/1.0.0',
        member_id: input.member, storyline_release_id: input.release,
        analysis_snapshot_id: input.snapshot, occurrence_id: input.occurrence,
        ...(evidence ? { record_id: input.record, evidence: clone(selected) }
          : { facts: clone(facts) }) };
    },
    async compare(input) {
      if (!corpus) fail('NOT_AVAILABLE');
      let query;
      try { query = assertOrdinaryAnalysisComparisonQuery(input); }
      catch { fail('QUERY_INVALID'); }
      if (query.corpus_read_scope.corpus_scope_id !== corpus.corpus_scope_id) {
        fail('QUERY_INVALID');
      }
      const members = new Map(corpus.eligible_releases
        .map(member => [member.storyline_release_id, member]));
      if (query.selected_storyline_release_ids.some(id => !members.has(id))) fail('QUERY_INVALID');
      const releases = await Promise.all(query.selected_storyline_release_ids
        .map(id => loadRelease(members.get(id))));
      try {
        return compareOrdinaryAnalysisReleasedFacts({
          comparison_package: comparison, query, releases });
      }
      catch { fail('BINDING_INVALID'); }
    } });
}

module.exports = { AVAILABILITY_SCHEMA, MISSING_INPUTS, COMPARISON_PACKAGE_RELATIVE_PATH,
  COMPARISON_COLLECTION_RELATIVE_PATH, loadOrdinaryAnalysisComparisonCollection,
  loadOrdinaryAnalysisComparisonPackage, createOrdinaryAnalysisComparisonRuntime };
