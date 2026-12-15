'use strict';

const { isDeepStrictEqual } = require('node:util');
const { assertOrdinaryNarrativeGenerationJob }
  = require('../storylines/ordinary-narrative-generation-job');

const TABLE = 'storyline_narrative_generation_jobs';
const JOB = /^ordinary-narrative-generation-job:[a-f0-9]{64}$/;
const ORDINARY = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE = /^storyline-release:[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function fail(code, cause) {
  const error = new Error(`ORDINARY_NARRATIVE_GENERATION_STORE_${code}`);
  if (cause) error.cause = cause;
  throw error;
}
function result(value, label) {
  if (!value || typeof value !== 'object' || value.error) fail(`${label}_FAILED`, value?.error);
  return value.data;
}
function canonical(value, label) {
  try { assertOrdinaryNarrativeGenerationJob(value); }
  catch (error) { fail(`${label}_RESULT_INVALID`, error); }
  return structuredClone(value);
}
function createSupabaseOrdinaryNarrativeGenerationJobStore({ client } = {}) {
  if (!client || typeof client.rpc !== 'function' || typeof client.from !== 'function') {
    fail('CONFIG_INVALID');
  }
  async function save(nextState, expectedVersion, claimToken, label) {
    let response;
    try {
      response = await client.rpc('storyline_save_narrative_generation_job', {
        p_job_id: nextState.narrative_generation_job_id,
        p_expected_version: expectedVersion, p_next_state: nextState,
        p_claim_token: claimToken });
    } catch (error) { fail(`${label}_FAILED`, error); }
    const data = result(response, label);
    return data === null ? null : canonical(data, label);
  }
  async function get(jobId) {
    if (!JOB.test(jobId || '')) fail('GET_INPUT_INVALID');
    let response;
    try { response = await client.from(TABLE).select('state').eq('narrative_generation_job_id', jobId).maybeSingle(); }
    catch (error) { fail('GET_FAILED', error); }
    const data = result(response, 'GET');
    return data === null ? null : canonical(data.state, 'GET');
  }
  return Object.freeze({
    async create(job) {
      canonical(job, 'CREATE');
      if (job.status !== 'QUEUED' || job.version !== 0) fail('CREATE_INPUT_INVALID');
      try { return await save(job, null, null, 'CREATE'); }
      catch (error) {
        if (error.message !== 'ORDINARY_NARRATIVE_GENERATION_STORE_CREATE_FAILED') throw error;
        const recovered = await get(job.narrative_generation_job_id);
        if (recovered && isDeepStrictEqual(recovered.request, job.request)) return recovered;
        throw error;
      }
    },
    get,
    async listClaimable({ hostId, limit = 25 } = {}) {
      if (typeof hostId !== 'string' || !hostId || !Number.isSafeInteger(limit)
        || limit < 1 || limit > 100) fail('LIST_INPUT_INVALID');
      let response;
      try { response = await client.rpc('storyline_list_claimable_narrative_generation_jobs', {
        p_host_id: hostId, p_limit: limit }); }
      catch (error) { fail('LIST_FAILED', error); }
      const data = result(response, 'LIST');
      if (!Array.isArray(data) || data.length > limit) fail('LIST_RESULT_INVALID');
      return data.map(row => canonical(row, 'LIST'));
    },
    async listForOrdinaryJob({ ordinaryAnalysisJobId, limit = 10 } = {}) {
      if (!ORDINARY.test(ordinaryAnalysisJobId || '') || !Number.isSafeInteger(limit)
        || limit < 1 || limit > 50) fail('LIST_ORDINARY_INPUT_INVALID');
      let response;
      try { response = await client.from(TABLE).select('state')
        .eq('ordinary_analysis_job_id', ordinaryAnalysisJobId)
        .order('state->>updated_at', { ascending: false }).limit(limit); }
      catch (error) { fail('LIST_ORDINARY_FAILED', error); }
      const data = result(response, 'LIST_ORDINARY');
      if (!Array.isArray(data) || data.length > limit) fail('LIST_ORDINARY_RESULT_INVALID');
      return data.map(row => canonical(row.state, 'LIST_ORDINARY'));
    },
    async latestForRelease({ ordinaryAnalysisJobId, storylineReleaseId } = {}) {
      if (!ORDINARY.test(ordinaryAnalysisJobId || '') || !RELEASE.test(storylineReleaseId || '')) {
        fail('LATEST_INPUT_INVALID');
      }
      let response;
      try { response = await client.from(TABLE).select('state')
        .eq('ordinary_analysis_job_id', ordinaryAnalysisJobId)
        .eq('state->request->>storyline_release_id', storylineReleaseId)
        .order('state->>updated_at', { ascending: false }).limit(1).maybeSingle(); }
      catch (error) { fail('LATEST_FAILED', error); }
      const data = result(response, 'LATEST');
      return data === null ? null : canonical(data.state, 'LATEST');
    },
    async compareAndSwap({ jobId, expectedVersion, nextState, claimToken = null } = {}) {
      if (!JOB.test(jobId || '') || !Number.isSafeInteger(expectedVersion)
        || expectedVersion < 0 || (claimToken !== null && !UUID.test(claimToken))) {
        fail('COMPARE_AND_SWAP_INPUT_INVALID');
      }
      canonical(nextState, 'COMPARE_AND_SWAP');
      if (nextState.narrative_generation_job_id !== jobId
        || nextState.version !== expectedVersion + 1) fail('COMPARE_AND_SWAP_INPUT_INVALID');
      return save(nextState, expectedVersion, claimToken, 'COMPARE_AND_SWAP');
    }
  });
}

module.exports = { createSupabaseOrdinaryNarrativeGenerationJobStore };
