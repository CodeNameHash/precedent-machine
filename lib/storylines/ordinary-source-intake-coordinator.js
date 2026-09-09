'use strict';

const { isDeepStrictEqual } = require('node:util');
const { createOrdinarySourceIntakeRequest } = require('./ordinary-source-intake-request');
const { assertOrdinarySourceIntakePublicRequest }
  = require('./ordinary-source-intake-public-request');
const { contentId } = require('./phase0-analysis');
const { createOrdinarySourceIntakeJob, assertOrdinarySourceIntakeJob }
  = require('./ordinary-source-intake-job');

const INTAKE_ID = /^ordinary-source-intake:[a-f0-9]{64}$/;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;

function failure(code) {
  return new Error(`ORDINARY_SOURCE_INTAKE_COORDINATOR_${code}`);
}

function publicIntake(job) {
  return {
    ordinary_source_intake_id: job.ordinary_source_intake_id,
    source_selection_key: job.intake_request.public.source_selection_key,
    source_url: job.intake_request.public.source_url,
    ...(Object.hasOwn(job.intake_request.public, 'selection_revision')
      ? { selection_revision: job.intake_request.public.selection_revision } : {}),
    status: job.status,
    version: job.version,
    created_at: job.created_at,
    updated_at: job.updated_at,
    outcome: structuredClone(job.outcome),
    ...(job.status === 'ANALYSIS_ENQUEUED' ? { analysis_job_id: job.analysis_job_id } : {})
  };
}

function createOrdinarySourceIntakeCoordinator({ store, catalogue, host_id: hostId,
  clock = () => new Date().toISOString() } = {}) {
  if (!store || typeof store.ensureJob !== 'function' || typeof store.readJob !== 'function'
    || !catalogue || typeof catalogue.resolve !== 'function'
    || typeof hostId !== 'string' || !SAFE_NAME.test(hostId)
    || typeof clock !== 'function') throw failure('CONFIG_INVALID');

  function validateStored(value, id, request) {
    let saved;
    try {
      assertOrdinarySourceIntakeJob(value);
      saved = structuredClone(value);
      assertOrdinarySourceIntakeJob(saved);
    } catch { throw failure('STORED_JOB_INVALID'); }
    if (saved.ordinary_source_intake_id !== id || saved.host_id !== hostId
      || (request && !isDeepStrictEqual(saved.intake_request, request))) {
      throw failure('STORED_JOB_BINDING_MISMATCH');
    }
    return saved;
  }

  return Object.freeze({
    async enqueue(request) {
      try { assertOrdinarySourceIntakePublicRequest(request); }
      catch { throw failure('REQUEST_INVALID'); }
      const intakeId = contentId('ordinary-source-intake', { request_nonce: request.request_nonce });
      const existing = await store.readJob(intakeId);
      if (existing !== null) {
        const saved = validateStored(existing, intakeId);
        if (!isDeepStrictEqual(saved.intake_request.public, request)) throw failure('REQUEST_REBOUND');
        return publicIntake(saved);
      }
      if (!Object.hasOwn(request, 'selection_revision')) throw failure('SELECTION_REVISION_REQUIRED');
      const intakeRequest = createOrdinarySourceIntakeRequest({ request, catalogue });
      const job = createOrdinarySourceIntakeJob({ intake_request: intakeRequest,
        host_id: hostId, clock });
      const saved = validateStored(await store.ensureJob(job), job.ordinary_source_intake_id,
        job.intake_request);
      return publicIntake(saved);
    },
    async read(intakeId) {
      if (typeof intakeId !== 'string' || !INTAKE_ID.test(intakeId)) throw failure('ID_INVALID');
      const saved = await store.readJob(intakeId);
      return saved === null ? null : publicIntake(validateStored(saved, intakeId));
    }
  });
}

module.exports = { createOrdinarySourceIntakeCoordinator };
