'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { loadOrdinaryAnalysisJobStoreConfig, createSupabaseOrdinaryAnalysisJobStore }
  = require('./ordinary-analysis-job-store');
const { composeOrdinaryAnalysisWorkerCatalogues,
  createOrdinaryAnalysisWorkerExecutionCatalogue } = require('./ordinary-analysis-worker-runtime');
const { createOrdinaryAnalysisSelectionCatalogue } = require('./ordinary-analysis-job-runtime');
const { createSupabaseOrdinaryAnalysisResultStorage } = require('./ordinary-analysis-result-storage');
const { createOrdinaryAnalysisResultDelivery } = require('./ordinary-analysis-result-delivery');
const { prepareOrdinaryAnalysisResultPackage } = require('./ordinary-analysis-result-package');
const { resolveOrdinaryAnalysisResultCacheDirectory } = require('./ordinary-analysis-result-runtime');
const { createSupabaseOrdinaryAnalysisServingAttachmentStore }
  = require('./ordinary-analysis-serving-attachment-store');
const { createOrdinaryAnalysisServingPublisher }
  = require('./ordinary-analysis-serving-publisher');

function fail(code) { return new Error(`ORDINARY_ANALYSIS_RESULT_PUBLISHER_${code}`); }

function privateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || path.resolve(directory) !== directory) throw fail('DIRECTORY_INVALID');
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o777) !== 0o700
    || fs.realpathSync(directory) !== directory) throw fail('DIRECTORY_INVALID');
  return directory;
}

function createOrdinaryAnalysisResultPublisher({ env = process.env,
  clientFactory = createClient, storageClientFactory = clientFactory,
  deliveryFactory = createOrdinaryAnalysisResultDelivery,
  additionalSelectionCatalogue, additionalExecutionCatalogue } = {}) {
  if (typeof window !== 'undefined') throw fail('SERVER_ONLY');
  if (typeof clientFactory !== 'function' || typeof storageClientFactory !== 'function') {
    throw fail('CLIENT_INVALID');
  }
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const cacheDirectory = resolveOrdinaryAnalysisResultCacheDirectory(env);
  let catalogue = createOrdinaryAnalysisWorkerExecutionCatalogue(
    env.STORYLINES_ANALYSIS_WORKER_EXECUTIONS_JSON, { hostId: env.STORYLINES_ANALYSIS_WORKER_HOST_ID });
  let selectionCatalogue = createOrdinaryAnalysisSelectionCatalogue(
    env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  const hasAdditional = additionalSelectionCatalogue !== undefined
    || additionalExecutionCatalogue !== undefined;
  if (hasAdditional) {
    if (additionalSelectionCatalogue === undefined || additionalExecutionCatalogue === undefined) {
      throw fail('BINDING_MISMATCH');
    }
    try {
      ({ selectionCatalogue, executionCatalogue: catalogue }
        = composeOrdinaryAnalysisWorkerCatalogues({
          staticSelectionCatalogue: selectionCatalogue, staticExecutionCatalogue: catalogue,
          dynamicSelectionCatalogue: additionalSelectionCatalogue,
          dynamicExecutionCatalogue: additionalExecutionCatalogue
        }));
    } catch { throw fail('BINDING_MISMATCH'); }
  }
  catalogue.assertSelectionCatalogue(selectionCatalogue);
  const client = clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const jobs = createSupabaseOrdinaryAnalysisJobStore({ client });
  const storage = createSupabaseOrdinaryAnalysisResultStorage({ env,
    clientFactory: storageClientFactory });
  const delivery = deliveryFactory({ storage, cacheDirectory });
  if (!delivery || typeof delivery.publish !== 'function'
    || typeof delivery.open !== 'function') throw fail('DELIVERY_INVALID');
  const attachmentStore = createSupabaseOrdinaryAnalysisServingAttachmentStore({ client });
  const servingPublisher = createOrdinaryAnalysisServingPublisher({ delivery, storage,
    attachmentStore });

  return Object.freeze({
    async publish(jobId) {
      if (typeof jobId !== 'string' || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(jobId)) {
        throw fail('JOB_ID_INVALID');
      }
      const job = await jobs.readJob(jobId);
      if (job === null) throw fail('JOB_NOT_FOUND');
      assertOrdinaryAnalysisJob(job);
      if (job.ordinary_analysis_job_id !== jobId) throw fail('JOB_MISMATCH');
      if (job.status !== 'READY') throw fail('JOB_NOT_READY');
      const selected = job.request.public.selection_key;
      const execution = catalogue.resolve(selected);
      if (!execution || !isDeepStrictEqual(catalogue.bindingFor(selected), job.request.binding)) {
        throw fail('BINDING_MISMATCH');
      }
      privateDirectory(cacheDirectory);
      const temporary = fs.mkdtempSync(path.join(cacheDirectory, 'ordinary-publish-'));
      const identity = fs.lstatSync(temporary);
      try {
        const directory = path.join(temporary, 'package');
        const profiles = { extractionProfile: execution.extraction_profile,
          sourceAuditProfile: execution.source_audit_profile };
        const receipt = await prepareOrdinaryAnalysisResultPackage({ job,
          sourceDirectory: execution.directory, outputDirectory: directory, ...profiles });
        await delivery.publish({ job, directory, receipt, ...profiles });
        await servingPublisher.publish({ job, receipt, ...profiles });
        return { state: 'DELIVERED', ordinary_analysis_job_id: jobId, job_version: job.version,
          receipt_id: receipt.receipt_id, analysis_run_id: job.outcome.analysis_run_id,
          analysis_snapshot_id: job.outcome.analysis_snapshot_id,
          candidate_source_audit_id: job.outcome.candidate_source_audit_id };
      } finally {
        let current;
        try { current = fs.lstatSync(temporary); } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        if (current) {
          if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev
            || current.ino !== identity.ino || (current.mode & 0o777) !== 0o700) {
            throw fail('TEMPORARY_DIRECTORY_REPLACED');
          }
          fs.rmSync(temporary, { recursive: true, force: true });
        }
      }
    }
  });
}

module.exports = { createOrdinaryAnalysisResultPublisher };
