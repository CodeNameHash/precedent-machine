'use strict';

const { isDeepStrictEqual } = require('node:util');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { ordinaryAnalysisProfileIdentity } = require('../storylines/ordinary-analysis-worker');
const { DISCLOSURE_PROCESS_PROFILE } = require('../storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../storylines/phase1c-candidate-source-audit');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RESULT_IDS = ['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id'];
function fail() { return new Error('ORDINARY_ANALYSIS_SERVICE_RECONCILIATION_FAILED'); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}

function createOrdinaryAnalysisServiceReconciler({ store, hostId, delivery, publisher } = {}) {
  if (typeof window !== 'undefined' || !store || !delivery || !publisher
    || ['listHostJobs', 'readJob'].some(method => typeof store[method] !== 'function')
    || typeof delivery.open !== 'function' || typeof publisher.publish !== 'function'
    || typeof hostId !== 'string' || !/^[a-z0-9][a-z0-9._/-]{0,127}$/i.test(hostId)) throw fail();
  let cursor = null;
  let completed = false;
  let busy = false;
  function result(state, id = null) { return { state, ordinary_analysis_job_id: id }; }
  function validJob(job, status) {
    assertOrdinaryAnalysisJob(job);
    if (job.status !== status || job.request.binding.host_id !== hostId) throw fail();
    return job;
  }
  async function page(status, after, limit) {
    const value = await store.listHostJobs({ host_id: hostId, status, after_job_id: after, limit });
    if (!exactKeys(value, ['jobs', 'next_after_job_id']) || !Array.isArray(value.jobs)
      || value.jobs.length > limit) throw fail();
    let previous = after;
    for (const job of value.jobs) {
      validJob(job, status);
      if (previous !== null && job.ordinary_analysis_job_id <= previous) throw fail();
      previous = job.ordinary_analysis_job_id;
    }
    if (value.next_after_job_id !== null && (value.jobs.length !== limit
      || value.next_after_job_id !== previous || !JOB_ID.test(previous))) throw fail();
    return structuredClone(value);
  }
  async function blockers(session, signal) {
    if (signal?.aborted) return result('STOPPED');
    const recovered = await session.recoverExpiredHostClaim();
    if (recovered !== null) {
      if (!recovered || recovered.status !== 'RECOVERY_REQUIRED'
        || typeof recovered.ordinary_analysis_job_id !== 'string'
        || !JOB_ID.test(recovered.ordinary_analysis_job_id)) throw fail();
      return result('BLOCKED', recovered.ordinary_analysis_job_id);
    }
    for (const status of ['RUNNING', 'RECOVERY_REQUIRED']) {
      if (signal?.aborted) return result('STOPPED');
      const found = await page(status, null, 1);
      if (found.jobs.length) return result('BLOCKED', found.jobs[0].ordinary_analysis_job_id);
    }
    return null;
  }
  async function deliver(job) {
    const latest = await store.readJob(job.ordinary_analysis_job_id);
    validJob(latest, 'READY');
    if (!isDeepStrictEqual(job, latest)) throw fail();
    const extractionProfile = DISCLOSURE_PROCESS_PROFILE;
    const sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
    if (!isDeepStrictEqual(job.request.binding.extraction_profile_identity,
      ordinaryAnalysisProfileIdentity(extractionProfile))
      || !isDeepStrictEqual(job.request.binding.source_audit_profile_identity,
        ordinaryAnalysisProfileIdentity(sourceAuditProfile))) throw fail();
    const opened = await delivery.open({ job, extractionProfile, sourceAuditProfile });
    if (opened !== null) {
      if (!opened || typeof opened.release !== 'function') throw fail();
      try {
        if (RESULT_IDS.some(key => opened[key] !== job.outcome[key])) throw fail();
      } finally { await opened.release(); }
      return;
    }
    const published = await publisher.publish(job.ordinary_analysis_job_id);
    if (!exactKeys(published, ['state', 'ordinary_analysis_job_id', 'job_version', 'receipt_id', ...RESULT_IDS])
      || published.state !== 'DELIVERED'
      || published.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
      || published.job_version !== job.version
      || typeof published.receipt_id !== 'string'
      || !/^ordinary-analysis-result-package-receipt:[a-f0-9]{64}$/.test(published.receipt_id)
      || RESULT_IDS.some(key => published[key] !== job.outcome[key])) throw fail();
  }
  return Object.freeze({
    async reconcile({ session, signal } = {}) {
      if (busy || !session || typeof session.inspect !== 'function'
        || typeof session.recoverExpiredHostClaim !== 'function') throw fail();
      busy = true;
      try {
        if (session.inspect().phase !== null) throw fail();
        const blocked = await blockers(session, signal);
        if (blocked) return blocked;
        if (completed) return result('CLEAR');
        for (let count = 0; count < 4; count += 1) {
          if (signal?.aborted) return result('STOPPED');
          const found = await page('READY', cursor, 25);
          for (const job of found.jobs) {
            if (signal?.aborted) return result('STOPPED');
            await deliver(job);
            cursor = job.ordinary_analysis_job_id;
          }
          if (found.next_after_job_id === null) {
            completed = true;
            return await blockers(session, signal) || result('CLEAR');
          }
          cursor = found.next_after_job_id;
        }
        return result('MORE');
      } catch { throw fail(); }
      finally { busy = false; }
    }
  });
}

module.exports = { createOrdinaryAnalysisServiceReconciler };
