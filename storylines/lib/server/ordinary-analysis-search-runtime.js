'use strict';

const { createClient } = require('@supabase/supabase-js');
const { projectOrdinaryChronologicalAccount }
  = require('../client/ordinary-chronological-account');
const { assertOrdinaryAnalysisSearchQuery, searchOrdinaryAnalysis }
  = require('../storylines/ordinary-analysis-search');
const { loadOrdinaryAnalysisJobStoreConfig, createSupabaseOrdinaryAnalysisJobStore }
  = require('./ordinary-analysis-job-store');
const { createOrdinaryAnalysisServingReadRuntime }
  = require('./ordinary-analysis-serving-read-runtime');
const { createOrdinaryAnalysisResultRuntime }
  = require('./ordinary-analysis-result-runtime');

const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const RECORD_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const BACKGROUND_SCOPE_VERSION = 'storylines-ordinary-background-record-scope/1.0.0';
const { readBackgroundLawyerRecordIds } = require('./ordinary-background-lawyer-records');
const { readOrdinaryBackgroundRecordScope } = require('./ordinary-background-scope-reader');

const CATALOGUE = Object.freeze([
  Object.freeze({ scope_key: 'metsera-pfizer-draft',
    label: 'Metsera / Pfizer, saved draft', lane: 'DRAFT',
    transaction_id: '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a',
    ordinary_analysis_job_id: 'ordinary-analysis-job:a47edae33312d1bec3acd8967fb149d01b70c26af65d403dcc66b37e0ff79ada',
    selection_key: 'metsera-phase2-concept-fit-2.1-six-candidate-96k-v1',
    source_bundle_id: 'local-source-bundle:f4fc47c666b0666eb76b2b9122edb7c71b3f82059bf0b37f9ad2c723fb6c0aba',
    analysis_run_id: 'analysis-run:b456cf959e092deb345f08b5999005b91ac899e6358487c7f90a069abd47d569',
    analysis_snapshot_id: 'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348',
    candidate_source_audit_id: 'candidate-source-audit:d8cd064d1f070c9705b9db4e359d7bcad7da3e2e3fa4d612ec4c781ab278f73a',
    storyline_release_id: null }),
  Object.freeze({ scope_key: 'secureworks-sophos-reviewed',
    label: 'SecureWorks / Sophos, reviewed', lane: 'REVIEWED',
    transaction_id: 'ff042ff69423e017686ef6fa9503e72dcf17c32a03fd93ce01dd9e1d8a9ac14c',
    ordinary_analysis_job_id: 'ordinary-analysis-job:11c2f5c678917284e2fa9f6655c178e7169fbf23af68ce5dd0f2246f37b95fc4',
    selection_key: 'secureworks-ready-six-96k-v13',
    source_bundle_id: 'local-source-bundle:af69050bd28f8a24b98709793c58579e53aa22266837245e8130fe4335910fb5',
    analysis_run_id: 'analysis-run:1b94a630a4c0accdca59c92a1a82a56fcb67e4ed5db55cbc3f54c8e6705706fb',
    analysis_snapshot_id: 'analysis-snapshot:d84611f30a07f757028dcb60976819ee0d235c86726f80fbe0f085df9e7d02a0',
    candidate_source_audit_id: 'candidate-source-audit:516b0ef195334516f17f54f2cbdc8c9fd45038e592b69f0844ed10b4ad6b5e13',
    storyline_release_id: 'storyline-release:93c1bdffd74247ae2d2a21e4d54ac22a72779189042b7d59b62287ea2dda50fa' })
]);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SEARCH_RUNTIME_${code}`); }
function same(value, expected) { return value === expected; }
function validJob(job, entry) {
  return job && job.ordinary_analysis_job_id === entry.ordinary_analysis_job_id
    && job.status === 'READY'
    && same(job.request?.public?.selection_key, entry.selection_key)
    && same(job.request?.binding?.source_bundle_id, entry.source_bundle_id)
    && same(job.outcome?.analysis_run_id, entry.analysis_run_id)
    && same(job.outcome?.analysis_snapshot_id, entry.analysis_snapshot_id)
    && same(job.outcome?.candidate_source_audit_id, entry.candidate_source_audit_id);
}
function validEnvelope(value, entry) {
  return value?.state === 'READY'
    && value.ordinary_analysis_job_id === entry.ordinary_analysis_job_id
    && value.analysis_run_id === entry.analysis_run_id
    && value.analysis_snapshot_id === entry.analysis_snapshot_id
    && value.result?.analysis_snapshot_id === entry.analysis_snapshot_id
    && value.result?.status === 'ready'
    && value.result?.transaction_id === entry.transaction_id
    && value.result?.read_scope?.[entry.lane === 'DRAFT'
      ? 'analysis_run_id' : 'storyline_release_id'] === (entry.lane === 'DRAFT'
      ? entry.analysis_run_id : entry.storyline_release_id);
}

function validBackgroundScope(value, entry) {
  const result = value?.result;
  const groups = [result?.background_candidate_ids,
    result?.outside_background_candidate_ids, result?.unknown_scope_candidate_ids];
  const counts = result?.candidate_counts;
  if (value?.state !== 'READY'
    || value.ordinary_analysis_job_id !== entry.ordinary_analysis_job_id
    || value.analysis_run_id !== entry.analysis_run_id
    || value.analysis_snapshot_id !== entry.analysis_snapshot_id
    || result?.contract_version !== BACKGROUND_SCOPE_VERSION
    || result.analysis_run_id !== entry.analysis_run_id
    || result.analysis_snapshot_id !== entry.analysis_snapshot_id
    || result.transaction_id !== entry.transaction_id
    || groups.some(group => !Array.isArray(group)
      || group.some(id => !CANDIDATE_ID.test(id || '')))
    || !counts || !groups.every(group => new Set(group).size === group.length)) return false;
  const all = groups.flat();
  return new Set(all).size === all.length
    && Number.isSafeInteger(counts.all)
    && Number.isSafeInteger(counts.background)
    && Number.isSafeInteger(counts.outside_background)
    && Number.isSafeInteger(counts.unknown_scope)
    && counts.background === groups[0].length
    && counts.outside_background === groups[1].length
    && counts.unknown_scope === groups[2].length
    && counts.all === all.length;
}

function backgroundRecordIds(entry, result, backgroundScope) {
  const candidates = new Set(backgroundScope.background_candidate_ids);
  const classified = new Set([
    ...backgroundScope.background_candidate_ids,
    ...backgroundScope.outside_background_candidate_ids,
    ...backgroundScope.unknown_scope_candidate_ids
  ]);
  const sourceCandidateIds = entry.lane === 'DRAFT'
    ? result.proposals.map(row => row.candidate_id)
    : [
      ...result.facts.map(row => row.candidate_id),
      ...(result.lawyer_authored_facts || [])
        .map(row => row.reclassified_source?.candidate_id).filter(Boolean)
    ];
  if (sourceCandidateIds.some(id => !classified.has(id))) fail('BACKGROUND_SCOPE_INVALID');
  const ids = entry.lane === 'DRAFT'
    ? result.proposals.filter(row => candidates.has(row.candidate_id))
      .map(row => row.candidate_id)
    : [
      ...result.facts.filter(row => candidates.has(row.candidate_id))
        .map(row => row.revision_id),
      ...(result.lawyer_authored_facts || [])
        .filter(row => candidates.has(row.reclassified_source?.candidate_id))
        .map(row => row.lawyer_fact_id)
    ];
  if (new Set(ids).size !== ids.length || ids.some(id => !RECORD_ID.test(id || ''))) {
    fail('BACKGROUND_SCOPE_INVALID');
  }
  return ids;
}

function recordReferenceBindings(entry, result, backgroundRecordIds) {
  if (entry.lane !== 'REVIEWED') return [];
  const included = new Set(backgroundRecordIds);
  const bindings = result.facts.filter(row => included.has(row.revision_id))
    .map(row => ({ candidate_id: row.candidate_id, record_id: row.revision_id }));
  if (bindings.some(row => !CANDIDATE_ID.test(row.candidate_id || '')
    || !RECORD_ID.test(row.record_id || ''))
    || new Set(bindings.map(row => row.candidate_id)).size !== bindings.length
    || new Set(bindings.map(row => row.record_id)).size !== bindings.length) {
    fail('BACKGROUND_SCOPE_INVALID');
  }
  return bindings;
}

function createDefaults(env) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const client = createClient(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return { jobStore: createSupabaseOrdinaryAnalysisJobStore({ client }),
    draftReader: createOrdinaryAnalysisServingReadRuntime({ env }),
    reviewedReader: createOrdinaryAnalysisResultRuntime({ env }) };
}

function createOrdinaryAnalysisSearchRuntime(options = {}) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const env = options.env || process.env;
  const defaults = options.jobStore ? null : createDefaults(env);
  const catalogue = options.catalogue || CATALOGUE;
  const jobStore = options.jobStore || defaults.jobStore;
  const draftReader = options.draftReader || defaults.draftReader;
  const reviewedReader = options.reviewedReader || defaults.reviewedReader;
  if (!Array.isArray(catalogue) || catalogue.length === 0
    || typeof jobStore?.readJob !== 'function'
    || typeof draftReader?.readDraft !== 'function'
    || typeof reviewedReader?.read !== 'function'
    || typeof reviewedReader?.readBackgroundRecordScope !== 'function') fail('CONFIG_INVALID');
  const byKey = new Map(catalogue.map(entry => [entry.scope_key, entry]));
  if (byKey.size !== catalogue.length) fail('CONFIG_INVALID');

  async function load(entry, query) {
    const job = await jobStore.readJob(entry.ordinary_analysis_job_id);
    if (!validJob(job, entry)) fail('BINDING_INVALID');
    const envelope = entry.lane === 'DRAFT'
      ? await draftReader.readDraft({ job_id: entry.ordinary_analysis_job_id })
      : await reviewedReader.read({ job_id: entry.ordinary_analysis_job_id,
        storyline_release_id: entry.storyline_release_id });
    if (!validEnvelope(envelope, entry)) fail('RESULT_INVALID');
    let account;
    try { account = projectOrdinaryChronologicalAccount(envelope.result); }
    catch { fail('RESULT_INVALID'); }
    let background;
    try {
      background = await readOrdinaryBackgroundRecordScope({ serving: entry.lane === 'DRAFT' ? draftReader : null,
        result: async () => reviewedReader, jobId: entry.ordinary_analysis_job_id
      });
    } catch { fail('BACKGROUND_SCOPE_INVALID'); }
    if (!validBackgroundScope(background, entry)) fail('BACKGROUND_SCOPE_INVALID');
    const addedIds = await readBackgroundLawyerRecordIds({ runtime: reviewedReader,
      jobId: entry.ordinary_analysis_job_id, projection: envelope.result, backgroundScope: background.result });
    const includedRecordIds = [...backgroundRecordIds(entry, envelope.result, background.result),
      ...addedIds];
    const needsProposalBindings = query.schema === 'storylines-ordinary-analysis-search-query/1.2.0'
      && [...account.dated_occurrences, ...account.uncertain_occurrences].some(occurrence =>
        occurrence.records.some(record => includedRecordIds.includes(record.record_id)
          && Object.hasOwn(record.value, 'proposal_response_category')
          && record.value.related_event_references?.some(reference =>
            reference.kind === 'SOURCE_ANCHOR' && reference.concept_id === 'bid.proposal')));
    let proposalBindings;
    if (needsProposalBindings) {
      if (typeof draftReader.readProposalReferenceBindings !== 'function') fail('PROPOSAL_BINDING_INVALID');
      const bound = await draftReader.readProposalReferenceBindings({ job_id: entry.ordinary_analysis_job_id });
      if (bound?.state !== 'READY' || bound.ordinary_analysis_job_id !== entry.ordinary_analysis_job_id
        || bound.analysis_run_id !== entry.analysis_run_id
        || bound.analysis_snapshot_id !== entry.analysis_snapshot_id
        || bound.result?.analysis_snapshot_id !== entry.analysis_snapshot_id
        || !Array.isArray(bound.result.bindings)) fail('PROPOSAL_BINDING_INVALID');
      proposalBindings = bound.result.bindings;
    }
    return { scope_key: entry.scope_key, label: entry.label, lane: entry.lane,
      ordinary_analysis_job_id: entry.ordinary_analysis_job_id,
      storyline_release_id: entry.storyline_release_id,
      background_record_ids: includedRecordIds,
      ...(proposalBindings ? { proposal_source_bindings: proposalBindings } : {}),
      ...(entry.lane === 'REVIEWED' ? { record_reference_bindings:
        recordReferenceBindings(entry, envelope.result, includedRecordIds) } : {}), account };
  }

  return Object.freeze({
    listScopes() { return catalogue.map(({ scope_key, label, lane, transaction_id,
      ordinary_analysis_job_id, storyline_release_id }) => ({ scope_key, label, lane,
      result_locator: { transaction_id, ordinary_analysis_job_id, storyline_release_id } })); },
    async search(query) {
      let verified;
      try { verified = assertOrdinaryAnalysisSearchQuery(query); }
      catch { fail('QUERY_INVALID'); }
      const selected = verified.scope_keys.map(key => byKey.get(key));
      if (selected.some(entry => !entry)) fail('QUERY_INVALID');
      return searchOrdinaryAnalysis({ scopes: await Promise.all(selected.map(entry => load(entry, verified))),
        query: verified });
    }
  });
}

module.exports = { CATALOGUE, createOrdinaryAnalysisSearchRuntime };
