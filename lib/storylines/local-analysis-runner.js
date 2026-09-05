const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { contentId } = require('./phase0-analysis');
const { loadLocalSourceBundle } = require('./local-source-bundle');
const { createFilePhase1AStore, createPhase1AAnalysis } = require('./phase1a-analysis');

async function runLocalStorylineAnalysis({ directory, extractionProfile, provider, maxModelCalls = Infinity,
  signal, onProgress = () => {} } = {}) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('LOCAL_RUN_ABSOLUTE_DIRECTORY_REQUIRED');
  if (!extractionProfile || extractionProfile.mode !== 'ordered-section-v1') throw new Error('LOCAL_RUN_ORDERED_PROFILE_REQUIRED');
  if (!provider || typeof provider.complete !== 'function') throw new Error('LOCAL_RUN_PROVIDER_REQUIRED');
  if (maxModelCalls !== Infinity && (!Number.isSafeInteger(maxModelCalls) || maxModelCalls < 1)) {
    throw new Error('LOCAL_RUN_CALL_LIMIT_INVALID');
  }
  if (typeof onProgress !== 'function') throw new Error('LOCAL_RUN_PROGRESS_CALLBACK_INVALID');
  const lockPath = path.join(directory, 'local-analysis.lock');
  const lockId = crypto.randomUUID();
  let lock;
  try {
    lock = fs.openSync(lockPath, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('LOCAL_RUN_LOCK_EXISTS');
    throw error;
  }
  let startedCalls = 0;
  const initialLiveCalls = Number.isSafeInteger(provider.liveCallCount) ? provider.liveCallCount : null;
  const initialReplays = Number.isSafeInteger(provider.replayCallCount) ? provider.replayCallCount : null;
  function report(progress) {
    try {
      Promise.resolve(onProgress(progress)).catch(() => {});
    } catch {
      // A display failure must not discard a model response or cause another call.
    }
  }
  try {
    fs.writeFileSync(lock, JSON.stringify({ lock_id: lockId, pid: process.pid }));
    fs.closeSync(lock);
    lock = null;
    const { bundle, sourceCore } = loadLocalSourceBundle({ directory });
    const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
    const boundedProvider = {
      ...provider,
      async complete(request) {
        if (signal?.aborted || startedCalls >= maxModelCalls) throw new Error('LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
        startedCalls += 1;
        report({ stage: 'provider-request-started', request_number: startedCalls,
          purpose: request.purpose, source_unit_id: request.source_unit?.source_unit_id || null,
          sequence_index: request.sequence_index ?? null });
        const response = await provider.complete(request);
        report({ stage: 'provider-request-completed', request_number: startedCalls, purpose: request.purpose });
        return response;
      }
    };
    const analysis = createPhase1AAnalysis({ sourceCore, store, provider: boundedProvider, extractionProfile });
    const started = await analysis.startStorylineAnalysis({
      transaction_id: bundle.transaction_id,
      admission_set_id: bundle.admission_set_id,
      extraction_profile_id: extractionProfile.profile_id,
      idempotency_key: contentId('local-analysis-input', { source_bundle_id: bundle.bundle_id, extraction_profile: extractionProfile }),
      source_bundle_id: bundle.bundle_id,
      ordered_section: bundle.ordered_section
    });
    const current = store.getRun(started.analysis_run_id);
    if (current.status === 'running') throw new Error('LOCAL_RUN_INTERRUPTED_PROCESS_REQUIRES_RECOVERY');
    const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    const run = store.getRun(started.analysis_run_id);
    return {
      ...completed,
      analysis_run_id: started.analysis_run_id,
      source_bundle_id: bundle.bundle_id,
      provider_requests_started: startedCalls,
      live_calls: initialLiveCalls == null ? null : provider.liveCallCount - initialLiveCalls,
      replayed_calls: initialReplays == null ? null : provider.replayCallCount - initialReplays,
      completed_source_units: run.completed_source_unit_ids.length,
      total_source_units: bundle.ordered_section.source_unit_ids.length,
      paused: run.failure?.message === 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL'
        || (signal?.aborted && run.failure?.message === 'CODEX_CLI_ABORTED'),
      interrupted_call_requires_recovery: Boolean(signal?.aborted && run.failure?.message === 'CODEX_CLI_ABORTED'),
      failure: run.failure,
      metrics: run.metrics
    };
  } finally {
    if (lock != null) {
      try { fs.closeSync(lock); } catch {}
    }
    try {
      const stat = fs.lstatSync(lockPath);
      if (stat.isFile() && stat.size < 1024) {
        const owner = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        if (owner.lock_id === lockId) fs.unlinkSync(lockPath);
      }
    } catch {
      report({ stage: 'lock-cleanup-incomplete', code: 'LOCAL_RUN_LOCK_OWNERSHIP_UNVERIFIED' });
    }
  }
}

module.exports = { runLocalStorylineAnalysis };
