'use strict';

const {
  assembleAgreementDraft,
  buildAgreementSectionDraft,
  LONG_SECTION_SPLIT,
  splitForAttempt,
  validateAgreementDraft,
} = require('./agreement-draft');
const { isWorkerStopError } = require('./worker-stop');
const { attemptProgress, isWorkerStopRequested, prepareResumption } = require('./attempt-resume');
const { requestProfileFor } = require('./product-model-config');
const { substantiveSections } = require('./source-context');
const tableShapesV3 = require('../../contracts/product/table-shapes.v3.json');

// Prompt bundle V9 (plan Phase 5B.8) asks the extractor for a coded
// conclusions readout against the table shapes. The bundle is recorded on
// the run at submission; the runner hands the shapes to every section of a
// V9 run and nothing to earlier bundles, so their prompts stay byte-identical.
// (Metsera V9 run c4c90c61, 2026-09-13: the first sections went out as V8
// because nothing passed the shapes through.)
const CONCLUSIONS_PROMPT_BUNDLE = 'PRODUCT_LAYERED_COMPONENTS/V9';
function tableShapesForRun(run) {
  return run?.prompt_bundle_version === CONCLUSIONS_PROMPT_BUNDLE ? tableShapesV3 : null;
}

class AgreementAnalysisRunnerError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'AgreementAnalysisRunnerError';
    this.code = code;
  }
}

// A renewal that the store refuses as stale (the lease is held by another
// attempt or has already expired) loses the section at once. Any other
// renewal failure (a dropped connection, a transient database error) is
// retried at the next tick for as long as the lease still has time: Metsera
// generation 5, 5.01 (the interim operating covenants, extracted in parts
// over a quarter of an hour) lost its lease on one failed renewal, the
// heartbeat stopped, and the section was recorded as SECTION_LEASE_EXPIRED
// twenty minutes later while the worker was still working on it.
const STALE_LEASE = /stale section attempt|\b40001\b/i;
function isStaleLeaseError(error) {
  return STALE_LEASE.test(String(error?.message || '')) || String(error?.code || '') === '40001';
}

// A renewal that does not answer within renewTimeoutMs counts as a
// transient failure (Metsera generation 6: 2.02 lost its lease on all
// three attempts with one renewal recorded per attempt, the later ticks
// queued behind a request that never returned), so the next tick renews
// on its own request. Every renewal outcome goes to `log` when given.
const RENEW_TIMEOUT_MS = 60000;
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: no answer in ${ms} ms`)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function withSectionLeaseHeartbeat({
  runId, store, claim, workerId, leaseSeconds, action, commit, now = Date.now, log = null, renewTimeoutMs = RENEW_TIMEOUT_MS,
}) {
  if (typeof store.renewSectionLease !== 'function') throw new TypeError('section lease renewal is required');
  if (typeof commit !== 'function') throw new TypeError('section commit is required');
  let stopped = false;
  let lost = null;
  let lastRenewedAt = now();
  const intervalMs = Math.max(100, Math.floor(leaseSeconds * 1000 / 3));
  const note = (event, detail) => { if (typeof log === 'function') log({ event, run_id: runId, node_id: claim.node_id, worker_id: workerId, ...detail }); };
  const renew = () => withTimeout(store.renewSectionLease({
    runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, leaseSeconds,
  }), renewTimeoutMs, 'section lease renewal');
  const ticks = [];
  const timer = setInterval(() => {
    const started = now();
    const tick = renew().then(() => {
      if (stopped) return;
      lastRenewedAt = now();
      note('LEASE_RENEWED', { after_ms: lastRenewedAt - started });
    }).catch((error) => {
      if (stopped) return;
      const expired = now() - lastRenewedAt >= leaseSeconds * 1000;
      note(isStaleLeaseError(error) ? 'LEASE_STALE' : (expired ? 'LEASE_EXPIRED' : 'LEASE_RENEWAL_FAILED'), { after_ms: now() - started, error: String(error?.message || error) });
      if (!isStaleLeaseError(error) && !expired) return;
      lost = error;
      stopped = true;
      clearInterval(timer);
    });
    ticks.push(tick);
  }, intervalMs);
  const pending = { then: (resolve, reject) => Promise.allSettled(ticks).then(resolve, reject) };
  try {
    const result = await action();
    stopped = true;
    clearInterval(timer);
    await pending;
    if (lost) throw new AgreementAnalysisRunnerError('SECTION_LEASE_LOST', `${runId}:${claim.node_id}`);
    try {
      await renew();
    } catch (error) {
      note('LEASE_LOST_AT_COMMIT', { error: String(error?.message || error) });
      throw new AgreementAnalysisRunnerError('SECTION_LEASE_LOST', `${runId}:${claim.node_id}`);
    }
    return commit(result);
  } catch (error) {
    stopped = true;
    clearInterval(timer);
    await pending;
    if (lost) throw new AgreementAnalysisRunnerError('SECTION_LEASE_LOST', `${runId}:${claim.node_id}`);
    throw error;
  }
}

// A section's failure is recorded on its row and written to the log; when
// the record itself is refused it is tried once more without the model
// calls (they were recorded as they happened) and the refusal is logged
// too. Metsera generation 6, 2026-09-14: three split sections (2.02, 3.09,
// 3.11) ended five minutes into extraction with no model call and no
// failure on the row, the worker moved on, and nothing said why.
async function recordSectionFailure({ store, runId, claim, workerId, error, modelCalls, log }) {
  const note = (event, detail) => { if (typeof log === 'function') log({ event, run_id: runId, node_id: claim.node_id, worker_id: workerId, ...detail }); };
  note('SECTION_FAILED', { error: String(error?.message || error), code: error?.code || null, model_calls: modelCalls.length });
  for (const calls of [modelCalls, []]) {
    try {
      await store.failSection({
        runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, error, modelCalls: calls,
      });
      return;
    } catch (recordError) {
      note('SECTION_FAILURE_RECORD_FAILED', { error: String(recordError?.message || recordError), with_model_calls: calls.length });
    }
  }
}

// Work package D3 (plan finding (142)): an attempt the worker ends on a
// stop request (a signal, the sandbox session's end) is handed back, not
// failed: the row returns to PENDING with the attempt refunded and the
// reason, the calls done and the parts done on its history; the calls it
// recorded stay for the next attempt to reuse. The record is tried once
// more without the parts when the store refuses it, and logged either way.
async function releaseStoppedAttempt({ store, runId, claim, workerId, error, modelCalls, log }) {
  const note = (event, detail) => { if (typeof log === 'function') log({ event, run_id: runId, node_id: claim.node_id, worker_id: workerId, ...detail }); };
  const progress = attemptProgress(modelCalls);
  const partsTotal = progress.parts_total ?? (error && error.extraction_part ? error.extraction_part.of ?? null : null);
  const reason = { code: 'WORKER_STOPPED', message: String(error?.message || error), ...progress, parts_total: partsTotal };
  note('ATTEMPT_RELEASED', reason);
  if (typeof store.releaseSection !== 'function') return recordSectionFailure({ store, runId, claim, workerId, error, modelCalls, log });
  try {
    await store.releaseSection({ runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, reason });
  } catch (releaseError) {
    note('ATTEMPT_RELEASE_FAILED', { error: String(releaseError?.message || releaseError) });
  }
  return null;
}

// The model an attempt runs on: the provider's, answering from the store
// the calls an interrupted earlier attempt completed (attempt-resume.js).
async function attemptModel({ store, runId, claim, model, stopRequested, log }) {
  const resumption = await prepareResumption({ store, runId, claim, model, stopRequested });
  if (resumption.resumable > 0 && typeof log === 'function') {
    log({ event: 'ATTEMPT_RESUMABLE', run_id: runId, node_id: claim.node_id, reusable_calls: resumption.resumable });
  }
  return resumption.model;
}

function noteReused(log, runId, claim, model) {
  if (typeof log === 'function' && model.reused && model.reused.length > 0) {
    log({ event: 'CALLS_REUSED', run_id: runId, node_id: claim.node_id, reused: model.reused });
  }
}

// Work package 37 (plan finding (250), Apogee 88d4032a and 34847358): the
// draft finalisation failed three times on the preview database ("canceling
// statement due to statement timeout", an "upstream request timeout") before
// a later attempt held, each failure stranding the run as FAILED until an
// operator spent the retry route. The finalise is idempotent in the
// database (product_phase2_finalize_saved_run returns the stored draft on a
// second call with the same identity and payload hash), so the worker
// retries a transient failure itself before it reports one: a load or write
// that timed out, a connection error or a 5xx. A deterministic failure (an
// identity mismatch, a component or totals mismatch) is not retried.
const FINALIZATION_ATTEMPTS = 3;
const FINALIZATION_BACKOFF_MS = 2000;
const FINALIZATION_TRANSIENT = /(?:upstream request timeout|statement timeout|canceling statement|timeout|timed out|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket hang up|fetch failed|network|connection (?:reset|refused|closed)|\b(?:502|503|504)\b)/i;

function isRetryableFinalizationError(error) {
  if (!error) return false;
  const message = `${typeof error.code === 'string' ? error.code : ''} ${error.message || error}`;
  return FINALIZATION_TRANSIENT.test(message);
}

// Exported for the test: the retry decision is the whole rule.
async function finalizeWithRetries({ attempt, runId, log = null, attempts = FINALIZATION_ATTEMPTS, delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  let lastError = null;
  for (let index = 1; index <= attempts; index += 1) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
      if (index >= attempts || !isRetryableFinalizationError(error)) break;
      if (typeof log === 'function') {
        log({ event: 'FINALIZATION_RETRY', run_id: runId, attempt: index, next_in_ms: FINALIZATION_BACKOFF_MS * index, error: String(error?.message || error).slice(0, 200) });
      }
      await delay(FINALIZATION_BACKOFF_MS * index);
    }
  }
  throw lastError;
}

async function finalizeCompletedAnalysis({ runId, store, context, substantive, legalSchema, log = null }) {
  try {
    await finalizeWithRetries({
      runId,
      log,
      attempt: async () => {
        const results = await store.loadCompletedSectionResults(runId);
        if (results.length !== substantive.size) {
          throw new AgreementAnalysisRunnerError('SECTION_RESULTS_INCOMPLETE', `${results.length}/${substantive.size} substantive sections persisted`);
        }
        const draft = assembleAgreementDraft({
          sourceDocument: context.sourceDocument,
          agreementStructure: context.agreementStructure,
          legalSchema,
          results,
        });
        validateAgreementDraft(draft, {
          sourceDocument: context.sourceDocument,
          agreementStructure: context.agreementStructure,
          legalSchema,
        });
        await store.finalizeDraft({ runId, draft });
      },
    });
    // Work package 38 (plan finding (251)): a finalise can follow a retry of
    // a FAILED run, whose facts changed, so a preview projection stored
    // before it is stale from the draft that exists now; the next view
    // rebuilds it once. Best effort: the run is READY either way.
    if (typeof store.markPreviewReadModelStale === 'function') {
      try { await store.markPreviewReadModelStale(runId); } catch { /* the live read still answers */ }
    }
  } catch (error) {
    try {
      if (typeof store.failRun === 'function') {
        await store.failRun({ runId, stage: 'DRAFT_FINALIZATION', error });
      }
    } catch {}
    // The run may end here after a retry re-ran sections, so a preview
    // projection stored before this attempt is stale whatever the run's
    // final status (the review of 2026-10-25, finding 9). Best effort: the
    // failure itself is what the caller is told about.
    if (typeof store.markPreviewReadModelStale === 'function') {
      try { await store.markPreviewReadModelStale(runId); } catch { /* the live read still answers */ }
    }
    throw error;
  }
}

async function runAgreementDraftAnalysis({
  runId, store, legalSchema, model, workerId = 'product-phase2', leaseSeconds = 300, log = null, stopRequested = () => false,
  // Work package 40 (the second review, finding 3): the reply read is inside
  // the runner, after a finalisation that has committed, so a caller that
  // needs to tell a read failure from an advance failure (the run route's
  // retry answer) is told when it starts.
  onReplyRead = null,
}) {
  if (!store || typeof store.claimNextSection !== 'function' || typeof store.commitSection !== 'function') {
    throw new TypeError('a Phase 2 store is required');
  }
  const context = await store.getRunContext(runId);
  const substantive = new Map(substantiveSections(context.agreementStructure).map((node) => [node.node_id, node]));
  for (;;) {
    const claim = await store.claimNextSection({ runId, workerId, leaseSeconds });
    if (!claim) break;
    const attemptModelCalls = [];
    try {
      const node = substantive.get(claim.node_id);
      if (!node) {
        await store.completeSection({
          runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token,
          costMicrousd: 0, inputTokens: 0, outputTokens: 0,
        });
        continue;
      }
      const sectionModel = await attemptModel({ store, runId, claim, model, stopRequested, log });
      await withSectionLeaseHeartbeat({
        runId, store, claim, workerId, leaseSeconds, log,
        action: () => buildAgreementSectionDraft({
          sourceDocument: context.sourceDocument,
          agreementStructure: context.agreementStructure,
          legalSchema,
          model: sectionModel,
          node,
          attemptToken: claim.attempt_token,
          tableShapes: tableShapesForRun(context.run),
          // Work package E1: the run's request profile (lib/product/
          // product-model-config.js requestProfileFor) decides how the
          // requests are written and the answers read, for every section.
          requestProfile: requestProfileFor(context.run?.model_config),
          // Work package 15: smaller parts after an attempt ran past the
          // output cap (the claim carries the section's error_history).
          longSectionSplit: splitForAttempt(LONG_SECTION_SPLIT, claim),
          onModelCall: async (call) => {
            attemptModelCalls.push(call);
            if (typeof store.recordModelCall === 'function') {
              await store.recordModelCall({
                runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, call,
              });
            }
          },
        }),
        commit: (result) => store.commitSection({
          runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, result,
        }),
      });
      noteReused(log, runId, claim, sectionModel);
    } catch (error) {
      if (isWorkerStopRequested(error)) {
        await releaseStoppedAttempt({ store, runId, claim, workerId, error, modelCalls: attemptModelCalls, log });
        throw error;
      }
      await recordSectionFailure({ store, runId, claim, workerId, error, modelCalls: attemptModelCalls, log });
      throw error;
    }
  }
  const progress = await store.getProgress(runId);
  if (progress.completed !== progress.total) {
    throw new AgreementAnalysisRunnerError('RUN_INCOMPLETE', `${progress.completed}/${progress.total} section work items complete`);
  }
  await finalizeCompletedAnalysis({ runId, store, context, substantive, legalSchema, log });
  if (typeof onReplyRead === 'function') onReplyRead();
  return store.getAgreementAnalysis(runId);
}

async function advanceAgreementDraftAnalysis({
  runId, store, legalSchema, model, workerId = 'product-phase3', leaseSeconds = 300, log = null, stopRequested = () => false,
  onReplyRead = null, finishOnce = (finish) => finish(), workerContext,
}) {
  const context = await store.getRunContext(runId, workerContext);
  const substantive = new Map(substantiveSections(context.agreementStructure).map((node) => [node.node_id, node]));
  for (;;) {
    const claim = await store.claimNextSection({ runId, workerId, leaseSeconds });
    if (!claim) break;
    const node = substantive.get(claim.node_id);
    const attemptModelCalls = [];
    try {
      if (!node) {
        await store.completeSection({ runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token });
        continue;
      }
      const sectionModel = await attemptModel({ store, runId, claim, model, stopRequested, log });
      await withSectionLeaseHeartbeat({
        runId, store, claim, workerId, leaseSeconds, log,
        action: () => buildAgreementSectionDraft({
          sourceDocument: context.sourceDocument, agreementStructure: context.agreementStructure,
          legalSchema, model: sectionModel, node, attemptToken: claim.attempt_token,
          tableShapes: tableShapesForRun(context.run),
          // Work package E1: the run's request profile (lib/product/
          // product-model-config.js requestProfileFor) decides how the
          // requests are written and the answers read, for every section.
          requestProfile: requestProfileFor(context.run?.model_config),
          // Work package 15: smaller parts after an attempt ran past the
          // output cap (the claim carries the section's error_history).
          longSectionSplit: splitForAttempt(LONG_SECTION_SPLIT, claim),
          onModelCall: async (call) => {
            attemptModelCalls.push(call);
            if (typeof store.recordModelCall === 'function') {
              await store.recordModelCall({
                runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, call,
              });
            }
          },
        }),
        commit: (result) => store.commitSection({
          runId, nodeId: claim.node_id, workerId, attemptToken: claim.attempt_token, result,
        }),
      });
      noteReused(log, runId, claim, sectionModel);
      break;
    } catch (error) {
      // A stop the worker asked for between calls (work package D3): the
      // attempt is handed back whole and the error leaves the loop so the
      // worker exits with the reason; a plain wake resumes the section on
      // the calls it had completed.
      if (isWorkerStopRequested(error)) {
        await releaseStoppedAttempt({ store, runId, claim, workerId, error, modelCalls: attemptModelCalls, log });
        throw error;
      }
      await recordSectionFailure({ store, runId, claim, workerId, error, modelCalls: attemptModelCalls, log });
      // A usage limit or a refused API configuration is the account's, not
      // the section's: the one attempt is recorded (the section FAILED with
      // its reason, the run PARTIAL, both claimable again by a plain wake)
      // and the error leaves this loop so the worker stops with the reason
      // instead of claiming the section again until its attempts are spent
      // (work package 11b, plan finding (73)).
      if (isWorkerStopError(error)) throw error;
      return store.getAgreementAnalysis(runId);
    }
  }
  const progress = await store.getProgress(runId);
  if (progress.completed !== progress.total) {
    if (typeof onReplyRead === 'function') onReplyRead();
    return store.getAgreementAnalysis(runId);
  }
  return finishOnce(async () => {
    await finalizeCompletedAnalysis({ runId, store, context, substantive, legalSchema, log });
    if (typeof onReplyRead === 'function') onReplyRead();
    return store.getAgreementAnalysis(runId);
  });
}

module.exports = {
  isStaleLeaseError,
  releaseStoppedAttempt,
  AgreementAnalysisRunnerError, CONCLUSIONS_PROMPT_BUNDLE, advanceAgreementDraftAnalysis, runAgreementDraftAnalysis,
  tableShapesForRun, withSectionLeaseHeartbeat,
  FINALIZATION_ATTEMPTS, finalizeWithRetries, isRetryableFinalizationError,
};
