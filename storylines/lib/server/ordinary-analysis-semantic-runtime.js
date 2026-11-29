'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { AVAILABILITY_SCHEMA, RESULT_SCHEMA, UNAVAILABLE_REASONS,
  assertSemanticPackage, assertSemanticQuery, searchSemanticPackage }
  = require('../storylines/ordinary-analysis-semantic-search');
const { assertSemanticEmbeddingAuthority,
  createOpenAISemanticEmbeddingProvider }
  = require('./ordinary-analysis-semantic-embedding-provider');
const { createClient } = require('@supabase/supabase-js');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { createSupabaseSemanticEmbeddingJournal } = require('./ordinary-analysis-semantic-journal');
const { readBackgroundLawyerRecordIds } = require('./ordinary-background-lawyer-records');
const { createOrdinaryAnalysisServingReadRuntime }
  = require('./ordinary-analysis-serving-read-runtime');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');

const PACKAGE_RELATIVE_PATH = 'server-data/ordinary-analysis-semantic/semantic-package.json';
const AUTHORITY_RELATIVE_PATH = 'server-data/ordinary-analysis-semantic/query-authority.json';
const MAX_PACKAGE_BYTES = 32 * 1024 * 1024;
const MAX_AUTHORITY_BYTES = 64 * 1024;

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SEMANTIC_RUNTIME_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function sameSet(left, right) {
  return left.length === right.length
    && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}
function loadPinnedJson({ rootDirectory, relativePath, configuredDigest, maximum, assertValue }) {
  if (typeof rootDirectory !== 'string' || !path.isAbsolute(rootDirectory)
    || typeof configuredDigest !== 'string' || !/^[a-f0-9]{64}$/.test(configuredDigest)) fail('CONFIG_INVALID');
  const filePath = path.join(rootDirectory, relativePath);
  let bytes; let stat;
  try {
    stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maximum) fail('CONFIG_INVALID');
    bytes = fs.readFileSync(filePath);
  } catch (error) {
    if (/^ORDINARY_ANALYSIS_SEMANTIC_RUNTIME_/.test(error.message || '')) throw error;
    fail('CONFIG_INVALID');
  }
  if (bytes.length !== stat.size || digest(bytes) !== configuredDigest) fail('CONFIG_INVALID');
  try { return assertValue(JSON.parse(bytes.toString('utf8'))); }
  catch { fail('CONFIG_INVALID'); }
}
function loadOrdinaryAnalysisSemanticPackage(env = process.env,
  { rootDirectory = require('../root').storylinesRoot() } = {}) {
  if (env.STORYLINES_SEMANTIC_PACKAGE_SHA256 === undefined) return null;
  if (env.STORYLINES_SEMANTIC_PACKAGE_PATH !== undefined) fail('CONFIG_INVALID');
  return loadPinnedJson({ rootDirectory, relativePath: PACKAGE_RELATIVE_PATH,
    configuredDigest: env.STORYLINES_SEMANTIC_PACKAGE_SHA256, maximum: MAX_PACKAGE_BYTES,
    assertValue: assertSemanticPackage });
}
function loadSemanticQueryAuthority(env = process.env,
  { rootDirectory = require('../root').storylinesRoot() } = {}) {
  if (env.STORYLINES_SEMANTIC_QUERY_AUTHORITY_SHA256 === undefined) return null;
  if (env.STORYLINES_SEMANTIC_QUERY_AUTHORITY_PATH !== undefined) fail('CONFIG_INVALID');
  return loadPinnedJson({ rootDirectory, relativePath: AUTHORITY_RELATIVE_PATH,
    configuredDigest: env.STORYLINES_SEMANTIC_QUERY_AUTHORITY_SHA256,
    maximum: MAX_AUTHORITY_BYTES, assertValue: assertSemanticEmbeddingAuthority });
}
function validEnvelope(envelope, member) {
  const result = envelope?.result;
  return envelope?.state === 'READY'
    && envelope.ordinary_analysis_job_id === member.ordinary_analysis_job_id
    && envelope.analysis_run_id === member.analysis_run_id
    && envelope.analysis_snapshot_id === member.analysis_snapshot_id
    && result?.analysis_snapshot_id === member.analysis_snapshot_id
    && result.analysis_run_id === member.analysis_run_id
    && result.transaction_id === member.transaction_id
    && result.status === 'ready'
    && result.read_scope?.[member.lane === 'DRAFT' ? 'analysis_run_id' : 'storyline_release_id']
      === (member.lane === 'DRAFT' ? member.analysis_run_id : member.storyline_release_id);
}
function validBackground(envelope, member) {
  const value = envelope?.result;
  const groups = [value?.background_candidate_ids,
    value?.outside_background_candidate_ids, value?.unknown_scope_candidate_ids];
  return envelope?.state === 'READY'
    && envelope.ordinary_analysis_job_id === member.ordinary_analysis_job_id
    && envelope.analysis_run_id === member.analysis_run_id
    && envelope.analysis_snapshot_id === member.analysis_snapshot_id
    && value?.ordinary_background_record_scope_id === member.ordinary_background_record_scope_id
    && value.analysis_run_id === member.analysis_run_id
    && value.analysis_snapshot_id === member.analysis_snapshot_id
    && value.transaction_id === member.transaction_id
    && groups.every(rows => Array.isArray(rows) && new Set(rows).size === rows.length)
    && new Set(groups.flat()).size === groups.flat().length;
}
function createSavedSemanticScopeVerifier({ draftReader, reviewedReader } = {}) {
  if (typeof draftReader?.readDraft !== 'function'
    || typeof draftReader?.readBackgroundRecordScope !== 'function'
    || typeof draftReader?.readSourceContext !== 'function'
    || typeof reviewedReader?.read !== 'function'
    || typeof reviewedReader?.readBackgroundRecordScope !== 'function'
    || typeof reviewedReader?.readSourceContext !== 'function') fail('CONFIG_INVALID');
  return Object.freeze({
    async verifyMember(member, entries) {
      const reader = member.lane === 'DRAFT' ? draftReader : reviewedReader;
      const envelope = member.lane === 'DRAFT'
        ? await reader.readDraft({ job_id: member.ordinary_analysis_job_id })
        : await reader.read({ job_id: member.ordinary_analysis_job_id,
          storyline_release_id: member.storyline_release_id });
      if (!validEnvelope(envelope, member)) fail('RETRIEVAL_SCOPE_DRIFT');
      const backgroundEnvelope = await reader.readBackgroundRecordScope({
        job_id: member.ordinary_analysis_job_id });
      if (!validBackground(backgroundEnvelope, member)) fail('RETRIEVAL_SCOPE_DRIFT');
      const background = backgroundEnvelope.result;
      const candidates = new Set(background.background_candidate_ids);
      let recordIds;
      if (member.lane === 'DRAFT') {
        recordIds = envelope.result.proposals.filter(row => candidates.has(row.candidate_id))
          .map(row => row.candidate_id);
      } else {
        const added = await readBackgroundLawyerRecordIds({ runtime: reviewedReader,
          jobId: member.ordinary_analysis_job_id, projection: envelope.result,
          backgroundScope: background });
        recordIds = [...envelope.result.facts.filter(row => candidates.has(row.candidate_id))
          .map(row => row.revision_id),
        ...(envelope.result.lawyer_authored_facts || [])
          .filter(row => candidates.has(row.reclassified_source?.candidate_id))
          .map(row => row.lawyer_fact_id), ...added];
      }
      if (!sameSet(recordIds, member.background_record_ids)) fail('RETRIEVAL_SCOPE_DRIFT');
      let account;
      try { account = projectOrdinaryChronologicalAccount(envelope.result); }
      catch { fail('RETRIEVAL_SCOPE_DRIFT'); }
      const records = [...account.dated_occurrences, ...account.uncertain_occurrences]
        .flatMap(occurrence => occurrence.records.map(record => ({ occurrence, record })))
        .filter(({ record }) => member.background_record_ids.includes(record.record_id));
      if (!sameSet(records.map(({ record }) => record.record_id), member.background_record_ids)) {
        fail('RETRIEVAL_SCOPE_DRIFT');
      }
      const expected = records.flatMap(({ occurrence, record }) => record.evidence_span_ids
        .map(evidenceSpanId => `${record.record_id}\0${evidenceSpanId}\0${occurrence.occurrence_id}`));
      const actual = entries.map(row => `${row.record_id}\0${row.evidence_span_id}\0${row.occurrence_id}`);
      if (!sameSet(expected, actual)) fail('RETRIEVAL_SCOPE_DRIFT');
      return true;
    },
    async verifyEvidence(member, row) {
      const reader = member.lane === 'DRAFT' ? draftReader : reviewedReader;
      const result = await reader.readSourceContext({ job_id: member.ordinary_analysis_job_id,
        analysis_snapshot_id: member.analysis_snapshot_id, occurrence_id: row.occurrence_id,
        record_id: row.record_id, evidence_span_id: row.evidence_span_id,
        ...(member.storyline_release_id
          ? { storyline_release_id: member.storyline_release_id } : {}) });
      const value = result?.result;
      if (result?.state !== 'READY'
        || result.ordinary_analysis_job_id !== member.ordinary_analysis_job_id
        || result.analysis_run_id !== member.analysis_run_id
        || result.analysis_snapshot_id !== member.analysis_snapshot_id
        || value?.document_id !== row.document_id || value.source_unit_id !== row.source_unit_id
        || value.evidence_span_id !== row.evidence_span_id
        || value.start_byte !== row.start_byte || value.end_byte !== row.end_byte
        || value.quotation !== row.quotation
        || digest(Buffer.from(value.quotation || '', 'utf8')) !== row.quotation_sha256) {
        fail('SOURCE_BINDING_DRIFT');
      }
      return true;
    }
  });
}
function unavailable({ semanticPackage, query = null, reasons, scopes = [] }) {
  const binding = semanticPackage ? {
    retrieval_scope_id: semanticPackage.retrieval_scope.retrieval_scope_id,
    semantic_index_id: semanticPackage.semantic_index.semantic_index_id,
    index_version: semanticPackage.semantic_index.version,
    retrieval_policy_id: semanticPackage.semantic_index.retrieval_policy.retrieval_policy_id,
    encoder_identity_digest: semanticPackage.retrieval_scope.encoder.encoder_identity_digest
  } : null;
  return { schema: RESULT_SCHEMA, state: 'UNAVAILABLE', query, query_encoding: null,
    index_binding: binding,
    coverage: { selected_scope_count: query?.scope_keys?.length || 0,
      indexed_record_count: null, indexed_passage_count: null,
      matched_passage_count: null, returned_match_count: 0, complete: false },
    lanes: { reviewed: [], draft: [] }, next_cursor: null,
    unavailable_scopes: [...scopes], unavailable_reasons: [...reasons] };
}
function createOrdinaryAnalysisSemanticRuntime(options = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const semanticPackage = options.semanticPackage == null
    ? null : assertSemanticPackage(options.semanticPackage);
  const scopeVerifier = options.scopeVerifier || (semanticPackage
    ? createSavedSemanticScopeVerifier({
      draftReader: options.draftReader || createOrdinaryAnalysisServingReadRuntime({ env: options.env }),
      reviewedReader: options.reviewedReader || createOrdinaryAnalysisResultRuntime({ env: options.env })
    }) : null);
  const queryEncoder = options.queryEncoder || null;
  const memberByKey = new Map((semanticPackage?.retrieval_scope.members || [])
    .map(member => [member.scope_key, member]));
  function getAvailability() {
    if (!semanticPackage) return { schema: AVAILABILITY_SCHEMA, state: 'UNAVAILABLE',
      semantic_search_enabled: false, retrieval_scope: null,
      unavailable_reasons: ['SEMANTIC_INDEX_NOT_CONFIGURED'] };
    return { schema: AVAILABILITY_SCHEMA, state: 'READY', semantic_search_enabled: true,
      retrieval_scope: { retrieval_scope_id: semanticPackage.retrieval_scope.retrieval_scope_id,
        semantic_index_id: semanticPackage.semantic_index.semantic_index_id,
        index_version: semanticPackage.semantic_index.version,
        encoder_identity_digest: semanticPackage.retrieval_scope.encoder.encoder_identity_digest,
        scopes: semanticPackage.retrieval_scope.members.map(member => ({ scope_key: member.scope_key,
          label: member.label, lane: member.lane, result_locator: {
            transaction_id: member.transaction_id,
            ordinary_analysis_job_id: member.ordinary_analysis_job_id,
            storyline_release_id: member.storyline_release_id } })) }, unavailable_reasons: [] };
  }
  async function search(input) {
    let query;
    try { query = assertSemanticQuery(input); } catch { fail('QUERY_INVALID'); }
    if (!semanticPackage) return unavailable({ semanticPackage, query,
      reasons: ['SEMANTIC_INDEX_NOT_CONFIGURED'] });
    if (query.scope_keys.some(key => !memberByKey.has(key))) fail('QUERY_INVALID');
    const selected = query.scope_keys.map(key => memberByKey.get(key));
    const entriesByScope = new Map(selected.map(member => [member.scope_key,
      semanticPackage.semantic_index.entries.filter(row => row.scope_key === member.scope_key)]));
    const failedScopes = [];
    for (const member of selected) {
      try { await scopeVerifier.verifyMember(member, entriesByScope.get(member.scope_key)); }
      catch { failedScopes.push(member.scope_key); }
    }
    if (failedScopes.length) return unavailable({ semanticPackage, query,
      reasons: ['RETRIEVAL_SCOPE_DRIFT'], scopes: failedScopes });
    let queryVector = semanticPackage.cached_query_vectors.find(row => row.text === query.text);
    let source = 'CACHE';
    if (!queryVector) {
      if (typeof queryEncoder?.encode !== 'function') return unavailable({ semanticPackage, query,
        reasons: ['QUERY_ENCODING_NOT_CONFIGURED'] });
      try {
        [queryVector] = await queryEncoder.encode([query.text], { purpose: 'QUERY_ENCODING' });
        source = 'PROVIDER';
      } catch (error) {
        const message = error.message || '';
        const reason = /_AUTHORITY_REQUIRED$/.test(message) ? 'QUERY_ENCODING_AUTHORITY_REQUIRED'
          : /_BUDGET_EXHAUSTED$/.test(message) ? 'QUERY_ENCODING_BUDGET_EXHAUSTED'
            : 'QUERY_ENCODING_FAILED';
        return unavailable({ semanticPackage, query, reasons: [reason] });
      }
    }
    let result;
    try { result = searchSemanticPackage({ semantic_package: semanticPackage,
      query, query_vector: queryVector, query_vector_source: source }); }
    catch { return unavailable({ semanticPackage, query, reasons: ['QUERY_VECTOR_INVALID'] }); }
    const returned = [...result.lanes.reviewed, ...result.lanes.draft];
    const entries = new Map(semanticPackage.semantic_index.entries.map(row => [
      `${row.scope_key}\0${row.record_id}\0${row.evidence_span_id}`, row]));
    const sourceFailures = [];
    for (const row of returned) {
      const entry = entries.get(`${row.scope_key}\0${row.record_id}\0${row.evidence_span_id}`);
      try { await scopeVerifier.verifyEvidence(memberByKey.get(row.scope_key), entry); }
      catch { sourceFailures.push(row.scope_key); }
    }
    if (sourceFailures.length) return unavailable({ semanticPackage, query,
      reasons: ['SOURCE_BINDING_DRIFT'], scopes: [...new Set(sourceFailures)] });
    return result;
  }
  return Object.freeze({ getAvailability, search });
}
function createDefaultOrdinaryAnalysisSemanticRuntime({ env = process.env,
  rootDirectory = require('../root').storylinesRoot(), fetchImpl = globalThis.fetch } = {}) {
  const semanticPackage = loadOrdinaryAnalysisSemanticPackage(env, { rootDirectory });
  if (!semanticPackage) return createOrdinaryAnalysisSemanticRuntime({ semanticPackage: null });
  const authority = loadSemanticQueryAuthority(env, { rootDirectory });
  let queryEncoder = null;
  if (authority) {
    if (authority.purpose !== 'QUERY_ENCODING'
      || JSON.stringify(authority.encoder) !== JSON.stringify(semanticPackage.retrieval_scope.encoder)
      || authority.package_name !== semanticPackage.semantic_index.semantic_index_id
      || authority.package_version !== semanticPackage.semantic_index.version
      || typeof env.OPENAI_API_KEY !== 'string' || !env.OPENAI_API_KEY
      || env.STORYLINES_SEMANTIC_RESERVATION_JOURNAL_PATH !== undefined) fail('CONFIG_INVALID');
    const config = loadOrdinaryAnalysisJobStoreConfig(env);
    const client = createClient(config.url, config.serviceKey,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    queryEncoder = createOpenAISemanticEmbeddingProvider({ encoder: authority.encoder, authority,
      apiKey: env.OPENAI_API_KEY, fetchImpl,
      journal: createSupabaseSemanticEmbeddingJournal({ client }) });
  }
  return createOrdinaryAnalysisSemanticRuntime({ env, semanticPackage, queryEncoder });
}

module.exports = { PACKAGE_RELATIVE_PATH, AUTHORITY_RELATIVE_PATH,
  loadOrdinaryAnalysisSemanticPackage, loadSemanticQueryAuthority,
  createSavedSemanticScopeVerifier, createOrdinaryAnalysisSemanticRuntime,
  createDefaultOrdinaryAnalysisSemanticRuntime, UNAVAILABLE_REASONS };
