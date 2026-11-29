'use strict';

const { isDeepStrictEqual } = require('node:util');
const { assertOrdinaryAnalysisJob, createOrdinaryAnalysisJob }
  = require('../storylines/ordinary-analysis-job');
const { assertOrdinarySourceIntakeJob }
  = require('../storylines/ordinary-source-intake-job');
const { prepareOrdinarySourceBundle }
  = require('../storylines/ordinary-source-bundle-preparer');
const { contentId } = require('../storylines/phase0-analysis');
const { createSharedSourceRecordCodec }
  = require('../storylines/shared-source-record-codec');

const JOURNAL_ID = /^ordinary-source-package-journal:[a-f0-9]{64}$/;
const SELECTION_KEY = /^intake\/[a-f0-9]{64}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const PREPARATION_UNSUPPORTED = new Set([
  'ORDINARY_SOURCE_BUNDLE_PREPARER_SOURCE_GAPS',
  'ORDINARY_SOURCE_BUNDLE_PREPARER_STRUCTURAL_PROFILE_UNSUPPORTED',
  'ORDINARY_SOURCE_EXECUTION_REGISTRY_PROMPT_SOURCE_UNSUPPORTED'
]);

function failure(code, cause) {
  const error = new Error(`ORDINARY_SOURCE_INTAKE_COMPLETION_${code}`);
  if (cause !== undefined) error.cause = cause;
  return error;
}

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function exactObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Reflect.ownKeys(value).length !== keys.length) return false;
  return keys.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
  });
}

function dataProperty(value, key) {
  if (!value || typeof value !== 'object') return false;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function timestamp(clock) {
  let value;
  try { value = clock(); } catch { throw failure('CLOCK_INVALID'); }
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))
    || new Date(value).toISOString() !== value) throw failure('CLOCK_INVALID');
  return value;
}

function resultFor(job, selectionKey = null) {
  return Object.freeze({ ordinary_source_intake_id: job.ordinary_source_intake_id,
    status: job.status, analysis_job_id: job.analysis_job_id || null,
    selection_key: selectionKey, outcome: clone(job.outcome) });
}

function sameIntakeIdentity(left, right) {
  return left.ordinary_source_intake_id === right.ordinary_source_intake_id
    && left.host_id === right.host_id && left.created_at === right.created_at
    && isDeepStrictEqual(left.intake_request, right.intake_request)
    && isDeepStrictEqual(left.claim, right.claim);
}

function assertCurrentJob(supplied, current) {
  try { assertOrdinarySourceIntakeJob(current); } catch (error) {
    throw failure('CURRENT_JOB_INVALID', error);
  }
  if (!sameIntakeIdentity(supplied, current) || current.version < supplied.version) {
    throw failure('BINDING_DRIFT');
  }
  return clone(current);
}

function createOrdinarySourceIntakeCompletion({ intakeStore, analysisStore, executionRegistry,
  sourceContextFactory, clock = () => new Date().toISOString(),
  prepareBundle = prepareOrdinarySourceBundle } = {}) {
  if (!intakeStore || typeof intakeStore.readJob !== 'function'
    || typeof intakeStore.finish !== 'function'
    || !analysisStore || typeof analysisStore.ensureJob !== 'function'
    || typeof analysisStore.readJob !== 'function'
    || !executionRegistry || typeof executionRegistry.install !== 'function'
    || typeof executionRegistry.resolve !== 'function'
    || typeof sourceContextFactory !== 'function' || typeof clock !== 'function'
    || typeof prepareBundle !== 'function') throw failure('CONFIG_INVALID');

  async function reread(supplied) {
    let current;
    try { current = await intakeStore.readJob(supplied.ordinary_source_intake_id); }
    catch (error) { throw failure('INTAKE_READ_FAILED', error); }
    if (current === null) throw failure('INTAKE_MISSING');
    return assertCurrentJob(supplied, current);
  }

  async function finish(current, status, outcome, analysisJobId = null,
    updatedAt = timestamp(clock)) {
    const input = { ordinary_source_intake_id: current.ordinary_source_intake_id,
      claim_token: current.claim.claim_token, expected_version: current.version,
      status, outcome: clone(outcome), analysis_job_id: analysisJobId, updated_at: updatedAt };
    let saved;
    try { saved = await intakeStore.finish(input); }
    catch (original) {
      try { saved = await intakeStore.readJob(current.ordinary_source_intake_id); }
      catch { throw failure('INTAKE_FINISH_UNCERTAIN', original); }
    }
    try { assertOrdinarySourceIntakeJob(saved); } catch {
      throw failure('INTAKE_FINISH_UNCERTAIN');
    }
    if (!sameIntakeIdentity(current, saved) || saved.status !== status
      || saved.version !== current.version + 1 || saved.updated_at !== updatedAt
      || !isDeepStrictEqual(saved.outcome, outcome)
      || (saved.analysis_job_id || null) !== analysisJobId) {
      throw failure('INTAKE_FINISH_UNCERTAIN');
    }
    return clone(saved);
  }

  async function recover(current, code) {
    if (current.status === 'RECOVERY_REQUIRED') return current;
    if (current.status !== 'FETCH_RESERVED') throw failure('STATE_INVALID');
    return finish(current, 'RECOVERY_REQUIRED', { code }, null);
  }

  async function ensureLeaseState(current) {
    if (current.status !== 'FETCH_RESERVED') return current;
    const now = timestamp(clock);
    if (Date.parse(now) < Date.parse(current.claim.lease_expires_at)) return current;
    return finish(current, 'RECOVERY_REQUIRED',
      { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' }, null, now);
  }

  async function terminal(current, status, outcome, analysisJobId = null) {
    const updatedAt = timestamp(clock);
    let selected = current;
    if (selected.status === 'FETCH_RESERVED'
      && Date.parse(updatedAt) >= Date.parse(selected.claim.lease_expires_at)) {
      selected = await finish(selected, 'RECOVERY_REQUIRED',
        { code: 'ORDINARY_SOURCE_INTAKE_LEASE_EXPIRED' }, null, updatedAt);
      return finish(selected, status, outcome, analysisJobId);
    }
    return finish(selected, status, outcome, analysisJobId, updatedAt);
  }

  function expectedJournalId(job) {
    return contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: job.ordinary_source_intake_id
    });
  }

  function checkJournalSummary(value, expectedId, confirmed = false) {
    if (!exactObject(value, ['ordinary_source_package_journal_id', 'state', 'version',
      'transaction_id', 'admission_set_id', 'document_ids', 'package_digest', 'confirmation'])) {
      throw failure('SAVED_PACKAGE_INVALID');
    }
    const documentIds = value.document_ids;
    const documentDescriptor = Array.isArray(documentIds)
      ? Object.getOwnPropertyDescriptor(documentIds, '0') : null;
    const confirmation = value.confirmation;
    if (value.ordinary_source_package_journal_id !== expectedId
      || !JOURNAL_ID.test(value.ordinary_source_package_journal_id)
      || !['PACKAGE_SAVED', 'ADMISSION_CONFIRMED'].includes(value.state)
      || value.version !== (value.state === 'ADMISSION_CONFIRMED' ? 1 : 0)
      || typeof value.transaction_id !== 'string' || !DIGEST.test(value.transaction_id)
      || typeof value.admission_set_id !== 'string' || !DIGEST.test(value.admission_set_id)
      || typeof value.package_digest !== 'string' || !DIGEST.test(value.package_digest)
      || !Array.isArray(documentIds) || Object.getPrototypeOf(documentIds) !== Array.prototype
      || Reflect.ownKeys(documentIds).length !== 2 || documentIds.length !== 1
      || !documentDescriptor?.enumerable || !Object.hasOwn(documentDescriptor, 'value')
      || typeof documentDescriptor.value !== 'string' || !DIGEST.test(documentDescriptor.value)
      || (value.state === 'PACKAGE_SAVED' && confirmation !== null)
      || (value.state === 'ADMISSION_CONFIRMED'
        && (!exactObject(confirmation, ['basis', 'admission_set_id'])
          || !['CORE_RETURN_AND_REGISTRY', 'SAVED_PACKAGE_REGISTRY_REPLAY']
            .includes(confirmation.basis)
          || confirmation.admission_set_id !== value.admission_set_id))
      || (confirmed && value.state !== 'ADMISSION_CONFIRMED')) {
      throw failure('SAVED_PACKAGE_INVALID');
    }
    return value;
  }

  function sameJournalPackage(left, right) {
    return left.transaction_id === right.transaction_id
      && left.admission_set_id === right.admission_set_id
      && left.package_digest === right.package_digest
      && isDeepStrictEqual(left.document_ids, right.document_ids);
  }

  function checkFullRecord(value, summary) {
    let record;
    try { record = createSharedSourceRecordCodec().cloneRecord(value); }
    catch { throw failure('SAVED_PACKAGE_INVALID'); }
    if (!['transaction_id', 'admission_set_id', 'document_ids', 'package_digest']
      .every(key => dataProperty(record, key)) || !sameJournalPackage(record, summary)) {
      throw failure('SAVED_PACKAGE_INVALID');
    }
    return record;
  }

  function preparedBundleMatches(value, summary) {
    return value && typeof value === 'object' && !Array.isArray(value)
      && dataProperty(value, 'transaction_id') && dataProperty(value, 'admission_set_id')
      && dataProperty(value, 'package_document')
      && value.package_document && typeof value.package_document === 'object'
      && !Array.isArray(value.package_document)
      && dataProperty(value.package_document, 'document_id')
      && value.transaction_id === summary.transaction_id
      && value.admission_set_id === summary.admission_set_id
      && value.package_document.document_id === summary.document_ids[0];
  }

  function checkSourceContext(value) {
    if (!exactObject(value, ['journal', 'journalStore', 'coreStore'])
      || !value.journal || typeof value.journal.readState !== 'function'
      || typeof value.journal.replaySavedPackage !== 'function'
      || !value.journalStore || typeof value.journalStore.get !== 'function'
      || !value.coreStore || typeof value.coreStore !== 'object') {
      throw failure('SOURCE_CONTEXT_INVALID');
    }
    return value;
  }

  async function recoveryForError(current, error) {
    if (PREPARATION_UNSUPPORTED.has(error?.message)) {
      return terminal(current, 'SOURCE_UNSUPPORTED',
        { code: 'ORDINARY_SOURCE_INTAKE_SOURCE_UNSUPPORTED' });
    }
    if (/BINDING_(DRIFT|MISMATCH)/.test(error?.message || '')) {
      return terminal(current, 'FAILED',
        { code: 'ORDINARY_SOURCE_INTAKE_BINDING_DRIFT' });
    }
    return recover(current, 'ORDINARY_SOURCE_INTAKE_SAVED_STATE_UNCERTAIN');
  }

  async function readAnalysis(job, expectedRequest) {
    let saved;
    try { saved = await analysisStore.readJob(job.ordinary_analysis_job_id); }
    catch (error) { throw failure('ANALYSIS_READ_FAILED', error); }
    if (saved === null) throw failure('ANALYSIS_ENQUEUE_UNCERTAIN');
    try { assertOrdinaryAnalysisJob(saved); } catch (error) {
      throw failure('ANALYSIS_BINDING_DRIFT', error);
    }
    if (saved.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
      || !isDeepStrictEqual(saved.request, expectedRequest)) throw failure('ANALYSIS_BINDING_DRIFT');
    return clone(saved);
  }

  async function ensureAnalysis(job) {
    let saved;
    try { saved = await analysisStore.ensureJob(job); }
    catch { return readAnalysis(job, job.request); }
    try { assertOrdinaryAnalysisJob(saved); } catch (error) {
      throw failure('ANALYSIS_BINDING_DRIFT', error);
    }
    if (saved.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
      || !isDeepStrictEqual(saved.request, job.request)) throw failure('ANALYSIS_BINDING_DRIFT');
    return clone(saved);
  }

  async function existingTerminal(current) {
    if (current.status !== 'ANALYSIS_ENQUEUED') return resultFor(current);
    const digest = current.ordinary_source_intake_id.split(':')[1];
    const selectionKey = `intake/${digest}`;
    const selected = executionRegistry.resolve(selectionKey);
    let analysis;
    try { analysis = await analysisStore.readJob(current.analysis_job_id); }
    catch (error) { throw failure('ANALYSIS_READ_FAILED', error); }
    try { assertOrdinaryAnalysisJob(analysis); } catch (error) {
      throw failure('ANALYSIS_BINDING_DRIFT', error);
    }
    if (!selected || analysis.ordinary_analysis_job_id !== current.analysis_job_id
      || analysis.request.public.selection_key !== selectionKey
      || analysis.request.public.request_nonce !== current.intake_request.public.request_nonce
      || !isDeepStrictEqual(selected.binding, analysis.request.binding)) {
      throw failure('BINDING_DRIFT');
    }
    return resultFor(current, selectionKey);
  }

  async function completeSaved(suppliedJob) {
    let supplied;
    try { assertOrdinarySourceIntakeJob(suppliedJob); supplied = clone(suppliedJob); }
    catch (error) { throw failure('INPUT_INVALID', error); }
    if (supplied.status === 'QUEUED' || supplied.claim === null) throw failure('INPUT_INVALID');
    let current = await reread(supplied);
    if (!['FETCH_RESERVED', 'RECOVERY_REQUIRED'].includes(current.status)) {
      return existingTerminal(current);
    }
    current = await ensureLeaseState(current);

    let context;
    try {
      context = checkSourceContext(await sourceContextFactory({ intake_job: clone(current),
        intake_request: clone(current.intake_request), requested_at: current.created_at,
        claim: clone(current.claim) }));
    } catch (error) {
      return resultFor(await recoveryForError(current, error));
    }
    const journalId = expectedJournalId(current);
    let savedState;
    try { savedState = await context.journal.readState(); }
    catch (error) { return resultFor(await recoveryForError(current, error)); }
    if (savedState === null) {
      return resultFor(await recover(current, 'ORDINARY_SOURCE_INTAKE_FETCH_UNCERTAIN'));
    }
    try { checkJournalSummary(savedState, journalId); }
    catch (error) { return resultFor(await recoveryForError(current, error)); }

    current = await ensureLeaseState(current);
    let confirmed;
    let fullRecord;
    let prepared;
    try {
      confirmed = checkJournalSummary(await context.journal.replaySavedPackage(), journalId, true);
      if (!sameJournalPackage(savedState, confirmed)) throw failure('SAVED_PACKAGE_INVALID');
      fullRecord = checkFullRecord(await context.journalStore.get(journalId), confirmed);
      if (fullRecord == null) throw failure('SAVED_PACKAGE_INVALID');
      prepared = await prepareBundle({ intake_request: clone(current.intake_request),
        requested_at: current.created_at, journal_record: fullRecord,
        core_store: context.coreStore });
      if (!exactObject(prepared, ['bundle', 'scope'])
        || prepared.scope?.status !== 'SOURCE_SCOPE_SATISFIED'
        || !preparedBundleMatches(prepared.bundle, confirmed)) {
        throw failure('SAVED_PACKAGE_INVALID');
      }
    } catch (error) { return resultFor(await recoveryForError(current, error)); }
    if (confirmed.ordinary_source_package_journal_id !== journalId) {
      return resultFor(await recoveryForError(current, failure('BINDING_DRIFT')));
    }

    current = await ensureLeaseState(current);
    let installed;
    let selected;
    try {
      installed = executionRegistry.install({ intake_request: clone(current.intake_request),
        source_package_journal_id: journalId, source_bundle: prepared.bundle });
      const expectedSelectionKey = `intake/${current.ordinary_source_intake_id.split(':')[1]}`;
      if (!exactObject(installed, ['selection_key', 'binding'])
        || !SELECTION_KEY.test(installed.selection_key)
        || installed.selection_key !== expectedSelectionKey
        || installed.binding?.host_id !== current.host_id) throw failure('BINDING_DRIFT');
      selected = executionRegistry.resolve(installed.selection_key);
      if (!selected || !isDeepStrictEqual(selected.binding, installed.binding)) {
        throw failure('BINDING_DRIFT');
      }
    } catch (error) { return resultFor(await recoveryForError(current, error)); }

    current = await ensureLeaseState(current);
    let analysis;
    try {
      const analysisJob = createOrdinaryAnalysisJob({ request: {
        selection_key: installed.selection_key,
        request_nonce: current.intake_request.public.request_nonce
      }, catalogue: { resolve: key => key === installed.selection_key
        ? clone(installed.binding) : null }, clock: () => timestamp(clock) });
      analysis = await ensureAnalysis(analysisJob);
    } catch (error) { return resultFor(await recoveryForError(current, error)); }

    const completed = await terminal(current, 'ANALYSIS_ENQUEUED', null,
      analysis.ordinary_analysis_job_id);
    return resultFor(completed, installed.selection_key);
  }

  return Object.freeze({ completeSaved });
}

module.exports = { createOrdinarySourceIntakeCompletion };
