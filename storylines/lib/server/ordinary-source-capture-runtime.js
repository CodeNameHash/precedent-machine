'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { createReleasedSharedSourceCore }
  = require('../storylines/released-shared-source-core');
const { createOrdinarySourcePackageJournal }
  = require('../storylines/ordinary-source-package-journal');
const { createSupabaseOrdinarySourceIntakeJobStore }
  = require('./ordinary-source-intake-job-store');
const { createSupabaseOrdinarySourcePackageJournalStore }
  = require('./ordinary-source-package-journal-store');
const { createSupabaseSharedSourceBodyStorage }
  = require('./shared-source-body-storage');
const { createSupabaseSharedSourceStore } = require('./shared-source-store');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');

const ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA
  = 'storylines-ordinary-source-capture-child-input/1.0.0';
const ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA
  = 'storylines-ordinary-source-capture-child-output/1.0.0';
const MAX_SOURCE_CAPTURE_MESSAGE_BYTES = 8192;
const MINIMUM_LEASE_MARGIN_MS = 30_000;
const INTAKE_ID = /^ordinary-source-intake:[a-f0-9]{64}$/;
const JOURNAL_ID = /^ordinary-source-package-journal:[a-f0-9]{64}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;

function failure(code) {
  return new Error(`ORDINARY_SOURCE_CAPTURE_CHILD_${code}`);
}
function exactObject(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
    });
}
function exactTime(value) {
  if (typeof value !== 'string') return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}
function closedStringArray(value) {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
    && Reflect.ownKeys(value).length === value.length + 1 && value.length === 1
    && Object.getOwnPropertyDescriptor(value, '0')?.enumerable === true
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, '0'), 'value')
    && typeof value[0] === 'string' && DIGEST.test(value[0]);
}

function assertOrdinarySourceCaptureChildInput(value) {
  const keys = ['schema', 'ordinary_source_intake_id', 'request_digest', 'host_id',
    'worker_id', 'claim_token', 'expected_version', 'capture_deadline_at'];
  if (!exactObject(value, keys)
    || value.schema !== ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA
    || typeof value.ordinary_source_intake_id !== 'string'
    || !INTAKE_ID.test(value.ordinary_source_intake_id)
    || typeof value.request_digest !== 'string' || !DIGEST.test(value.request_digest)
    || typeof value.host_id !== 'string' || !SAFE_NAME.test(value.host_id)
    || typeof value.worker_id !== 'string' || !SAFE_NAME.test(value.worker_id)
    || typeof value.claim_token !== 'string' || !UUID.test(value.claim_token)
    || value.expected_version !== 1
    || !exactTime(value.capture_deadline_at)) throw failure('INPUT_INVALID');
  return structuredClone(value);
}

function assertOrdinarySourceCaptureChildOutput(value, input) {
  const selectedInput = assertOrdinarySourceCaptureChildInput(input);
  const keys = ['schema', 'state', 'ordinary_source_intake_id', 'request_digest',
    'ordinary_source_package_journal_id', 'transaction_id', 'admission_set_id',
    'document_ids', 'package_digest', 'confirmation'];
  if (!exactObject(value, keys)
    || value.schema !== ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA
    || value.state !== 'ADMISSION_CONFIRMED'
    || value.ordinary_source_intake_id !== selectedInput.ordinary_source_intake_id
    || value.request_digest !== selectedInput.request_digest
    || typeof value.ordinary_source_package_journal_id !== 'string'
    || !JOURNAL_ID.test(value.ordinary_source_package_journal_id)
    || value.ordinary_source_package_journal_id !== contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: selectedInput.ordinary_source_intake_id
    })
    || typeof value.transaction_id !== 'string' || !DIGEST.test(value.transaction_id)
    || typeof value.admission_set_id !== 'string' || !DIGEST.test(value.admission_set_id)
    || !closedStringArray(value.document_ids)
    || typeof value.package_digest !== 'string' || !DIGEST.test(value.package_digest)
    || !exactObject(value.confirmation, ['basis', 'admission_set_id'])
    || value.confirmation.basis !== 'CORE_RETURN_AND_REGISTRY'
    || value.confirmation.admission_set_id !== value.admission_set_id) {
    throw failure('OUTPUT_INVALID');
  }
  return {
    schema: value.schema,
    state: value.state,
    ordinary_source_intake_id: value.ordinary_source_intake_id,
    request_digest: value.request_digest,
    ordinary_source_package_journal_id: value.ordinary_source_package_journal_id,
    transaction_id: value.transaction_id,
    admission_set_id: value.admission_set_id,
    document_ids: [value.document_ids[0]],
    package_digest: value.package_digest,
    confirmation: { basis: value.confirmation.basis,
      admission_set_id: value.confirmation.admission_set_id }
  };
}

function assertFreshJob(job, input, now) {
  const claim = job?.claim;
  if (job?.ordinary_source_intake_id !== input.ordinary_source_intake_id
    || job?.intake_request?.request_digest !== input.request_digest
    || job?.host_id !== input.host_id || job?.status !== 'FETCH_RESERVED'
    || job?.version !== input.expected_version || job?.updated_at !== claim?.claimed_at
    || claim?.host_id !== input.host_id || claim?.worker_id !== input.worker_id
    || claim?.claim_token !== input.claim_token
    || !exactTime(claim?.lease_expires_at)) throw failure('CLAIM_INVALID');
  const nowMs = Date.parse(now);
  const deadlineMs = Date.parse(input.capture_deadline_at);
  const leaseMs = Date.parse(claim.lease_expires_at);
  if (!exactTime(now) || nowMs >= deadlineMs || deadlineMs > leaseMs - MINIMUM_LEASE_MARGIN_MS) {
    throw failure('DEADLINE_INVALID');
  }
  return structuredClone(job);
}

function defaultDependencies(env) {
  const bodyStorage = createSupabaseSharedSourceBodyStorage({ env });
  const coreStore = createSupabaseSharedSourceStore({ env, bodyStorage });
  return { bodyStorage, coreStore };
}

async function runOrdinarySourceCapture({ input, env = process.env,
  clock = () => new Date().toISOString(), dependencies = {} } = {}) {
  const selected = assertOrdinarySourceCaptureChildInput(input);
  if (typeof clock !== 'function' || !dependencies || typeof dependencies !== 'object') {
    throw failure('CONFIG_INVALID');
  }
  try { loadOrdinaryAnalysisJobStoreConfig(env); }
  catch { throw failure('CONFIG_INVALID'); }
  const intakeStore = dependencies.intakeStore
    || createSupabaseOrdinarySourceIntakeJobStore({ env });
  if (!intakeStore || typeof intakeStore.findByClaimToken !== 'function') {
    throw failure('CONFIG_INVALID');
  }
  const findInput = { host_id: selected.host_id, worker_id: selected.worker_id,
    claim_token: selected.claim_token };
  let first;
  try { first = assertFreshJob(await intakeStore.findByClaimToken(findInput), selected, clock()); }
  catch (error) {
    if (error?.message?.startsWith('ORDINARY_SOURCE_CAPTURE_CHILD_')) throw error;
    throw failure('CLAIM_INVALID');
  }

  let bodyStorage = dependencies.bodyStorage;
  let coreStore = dependencies.coreStore;
  if (!bodyStorage || !coreStore) {
    const defaults = defaultDependencies(env);
    bodyStorage ||= defaults.bodyStorage;
    coreStore ||= defaults.coreStore;
  }
  const journalStore = dependencies.journalStore
    || createSupabaseOrdinarySourcePackageJournalStore({ env,
      intake_request: first.intake_request, requested_at: first.created_at,
      claim_token: selected.claim_token });
  const journalId = contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: selected.ordinary_source_intake_id
  });
  let saved;
  try { saved = await journalStore.get(journalId); }
  catch { throw failure('SAVED_STATE_UNCERTAIN'); }
  if (saved !== null) throw failure('RECOVERY_REQUIRED');
  const journal = dependencies.journal || createOrdinarySourcePackageJournal({
    core_store: coreStore, journal_store: journalStore, body_storage: bodyStorage,
    intake_request: first.intake_request, requested_at: first.created_at
  });

  const coreFactory = dependencies.coreFactory || createReleasedSharedSourceCore;
  if (typeof coreFactory !== 'function') throw failure('CONFIG_INVALID');
  let core;
  try { core = coreFactory({ store: journal.store }); }
  catch { throw failure('CORE_CONSTRUCTION_FAILED'); }
  let transactionId;
  try { transactionId = await core.registerTransaction(first.intake_request.binding.transaction_input); }
  catch { throw failure('CAPTURE_UNCERTAIN'); }

  let second;
  try { second = assertFreshJob(await intakeStore.findByClaimToken(findInput), selected, clock()); }
  catch { throw failure('CAPTURE_UNCERTAIN'); }
  if (!isDeepStrictEqual(first, second)) throw failure('CAPTURE_UNCERTAIN');

  let admissionSetId;
  try {
    admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
      sources: [{ sec_url: first.intake_request.public.source_url,
        source_role: first.intake_request.binding.source_role }] });
  } catch { throw failure('CAPTURE_UNCERTAIN'); }
  let confirmed;
  try { confirmed = await journal.confirmCoreResult({ admission_set_id: admissionSetId }); }
  catch { throw failure('CAPTURE_UNCERTAIN'); }
  const output = { schema: ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA,
    state: confirmed.state, ordinary_source_intake_id: selected.ordinary_source_intake_id,
    request_digest: selected.request_digest,
    ordinary_source_package_journal_id: confirmed.ordinary_source_package_journal_id,
    transaction_id: confirmed.transaction_id, admission_set_id: confirmed.admission_set_id,
    document_ids: confirmed.document_ids, package_digest: confirmed.package_digest,
    confirmation: confirmed.confirmation };
  if (output.ordinary_source_package_journal_id !== contentId('ordinary-source-package-journal', {
    ordinary_source_intake_id: selected.ordinary_source_intake_id
  })) throw failure('OUTPUT_INVALID');
  return assertOrdinarySourceCaptureChildOutput(output, selected);
}

module.exports = { ORDINARY_SOURCE_CAPTURE_CHILD_INPUT_SCHEMA,
  ORDINARY_SOURCE_CAPTURE_CHILD_OUTPUT_SCHEMA, MAX_SOURCE_CAPTURE_MESSAGE_BYTES,
  assertOrdinarySourceCaptureChildInput, assertOrdinarySourceCaptureChildOutput,
  runOrdinarySourceCapture };
