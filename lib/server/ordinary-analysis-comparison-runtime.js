'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { projectReadingRecord } = require('../storylines/ordinary-reading-presentation');
const { assertOrdinaryAnalysisComparisonPackage, assertOrdinaryAnalysisComparisonQuery,
  compareOrdinaryAnalysisReleasedFacts }
  = require('../storylines/ordinary-analysis-comparison');
const { readBackgroundLawyerRecordIds } = require('./ordinary-background-lawyer-records');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');

const AVAILABILITY_SCHEMA = 'storylines-ordinary-analysis-comparison-availability/1.0.0';
const BACKGROUND_SCHEMA = 'storylines-ordinary-background-record-scope/1.0.0';
const MISSING_INPUTS = Object.freeze(['CORPUS_READ_SCOPE', 'EXACT_ELIGIBLE_RELEASE_IDS',
  'ELIGIBLE_POSITIVE_FACTS', 'SEARCH_INDEX_VERSION', 'COMPARISON_UNIVERSE_VERSION']);
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
const COMPARISON_PACKAGE_RELATIVE_PATH
  = 'server-data/ordinary-analysis-comparison/comparison-package.json';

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
  { rootDirectory = process.cwd() } = {}) {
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
  const resultReader = options.resultReader || (corpus
    ? createOrdinaryAnalysisResultRuntime({ env: options.env || process.env }) : null);
  if (corpus && (typeof resultReader?.read !== 'function'
    || typeof resultReader?.readBackgroundRecordScope !== 'function')) fail('CONFIG_INVALID');

  function getAvailability() {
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
        ordinary_analysis_job_id: member.ordinary_analysis_job_id,
        analysis_snapshot_id: member.analysis_snapshot_id,
        storyline_release_id: member.storyline_release_id,
        eligible_positive_fact_count: member.eligible_positive_fact_ids.length
      })), missing_inputs: [] };
  }

  async function loadRelease(member) {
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
  loadOrdinaryAnalysisComparisonPackage, createOrdinaryAnalysisComparisonRuntime };
