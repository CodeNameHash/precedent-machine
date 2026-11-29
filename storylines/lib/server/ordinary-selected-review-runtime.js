'use strict';

const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { createClient } = require('@supabase/supabase-js');
const { prepareSelectedReviewBatch } = require('../storylines/ordinary-selected-review-batch');
const { JOB_SCHEMA_V1_1, REQUEST_SCHEMA_V1_1, JOB_SCHEMA_V1_4, REQUEST_SCHEMA_V1_4, JOB_SCHEMA_V1_5, REQUEST_SCHEMA_V1_5, JOB_SCHEMA_V1_6, REQUEST_SCHEMA_V1_6, JOB_SCHEMA_V1_7, REQUEST_SCHEMA_V1_7, JOB_SCHEMA_V1_8, REQUEST_SCHEMA_V1_8, JOB_SCHEMA_V1_9, REQUEST_SCHEMA_V1_9, JOB_SCHEMA_V1_10, REQUEST_SCHEMA_V1_10,
  assertOrdinaryAnalysisJob }
  = require('../storylines/ordinary-analysis-job');
const { createReviewWorkflow } = require('../storylines/phase1b-review');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createSupabasePhase1BStore } = require('./phase1b-review-store');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { withOrdinaryFieldOriginReview } = require('./ordinary-field-origin-review');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { createOrdinaryAnalysisResultDelivery } = require('./ordinary-analysis-result-delivery');
const { createOrdinaryAnalysisVerifiedPackageAccess }
  = require('./ordinary-analysis-verified-package');
const { readOrdinaryBackgroundExaminationSource }
  = require('./ordinary-background-examination-source');
const { createSupabaseOrdinaryNegativeDisclosureJobStore }
  = require('./ordinary-negative-disclosure-job-store');
const { assertOrdinaryNegativeDisclosureReceipt }
  = require('./ordinary-negative-disclosure-receipt');
const { createOrdinaryNegativeDisclosureJob, createOrdinaryNegativeDisclosureRetryJob,
  EXPECTED_AUDIT_PROFILE_IDENTITY }
  = require('../storylines/ordinary-negative-disclosure-job');
const { projectOrdinaryNegativeDisclosureInventory }
  = require('../storylines/ordinary-negative-disclosure-inventory');
const { createOrdinaryNarrativeRuntime } = require('./ordinary-narrative-runtime');
const { createNarrativeSupportAssessmentRuntime } = require('./narrative-support-assessment-runtime');
const { prepareGroundedNarrativeInput } = require('../storylines/grounded-narrative-input');
const { createOrdinaryNarrativeGenerationJob }
  = require('../storylines/ordinary-narrative-generation-job');
const { createSupabaseOrdinaryNarrativeGenerationJobStore }
  = require('./ordinary-narrative-generation-job-store');

const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const BATCH_ID = /^ordinary-selected-review-batch:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision):[a-f0-9]{64}$/;
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;
const OVERLAY_ID = /^review-overlay:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const PUBLICATION_CONFIRMATION_ID = /^selected-publication-confirmation:[a-f0-9]{64}$/;
const NEGATIVE_JOB_ID = /^ordinary-negative-disclosure-job:[a-f0-9]{64}$/;
const NARRATIVE_REVISION_ID = /^narrative-revision:[a-f0-9]{64}$/;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const MAX_NEGATIVE_SOURCE_PAGE_BYTES = 112 * 1024;
const NEGATIVE_REQUEST_KEYS = ['ordinary_analysis_job_id', 'analysis_snapshot_id',
  'source_bundle_id', 'background_examination_scope_id', 'audit_profile_identity',
  'ordinary_result_receipt_id', 'host_id', 'provider_settings_digest'];

function fail(code) { return new Error(`ORDINARY_SELECTED_REVIEW_RUNTIME_${code}`); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

function negativeStatusResult(value) {
  return value ? { schema: 'storylines-ordinary-negative-disclosure-status/1.0.0',
    negative_disclosure_job_id: value.negative_disclosure_job_id,
    status: value.status, version: value.version,
    created_at: value.created_at, updated_at: value.updated_at }
    : { schema: 'storylines-ordinary-negative-disclosure-status/1.0.0',
      negative_disclosure_job_id: null, status: 'NOT_RUN', version: 0,
      created_at: null, updated_at: null };
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function assertPlainData(value, seen = new Set(), limits = { nodes: 0 }, depth = 0) {
  limits.nodes++;
  if (limits.nodes > 20000 || depth > 32) throw fail('INPUT_INVALID');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw fail('INPUT_INVALID');
    return;
  }
  if (!value || typeof value !== 'object' || seen.has(value)) throw fail('INPUT_INVALID');
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value) ? prototype !== Array.prototype
    : ![Object.prototype, null].includes(prototype)) throw fail('INPUT_INVALID');
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string')) throw fail('INPUT_INVALID');
  if (Array.isArray(value)) {
    if (keys.length !== value.length + 1 || !Object.hasOwn(descriptors, 'length')) {
      throw fail('INPUT_INVALID');
    }
    for (let index = 0; index < value.length; index++) {
      const descriptor = descriptors[index];
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw fail('INPUT_INVALID');
      assertPlainData(descriptor.value, seen, limits, depth + 1);
    }
  } else {
    if (Object.values(descriptors).some(descriptor => !descriptor.enumerable
      || !Object.hasOwn(descriptor, 'value'))) throw fail('INPUT_INVALID');
    for (const descriptor of Object.values(descriptors)) {
      assertPlainData(descriptor.value, seen, limits, depth + 1);
    }
  }
  seen.delete(value);
}

function closedInput(input, keys) {
  assertPlainData(input);
  if (!exactKeys(input, keys) || !JOB_ID.test(input.job_id || '')) throw fail('INPUT_INVALID');
  const serialised = JSON.stringify(input);
  if (Buffer.byteLength(serialised, 'utf8') > 131072) throw fail('INPUT_INVALID');
  return JSON.parse(serialised);
}

function createBatchInput(input) {
  const selected = closedInput(input, ['job_id', 'mode', 'selected_candidate_ids', 'request_id']);
  if (!['CALIBRATION', 'EXCEPTION'].includes(selected.mode)
    || !UUID_V4.test(selected.request_id || '')
    || !Array.isArray(selected.selected_candidate_ids)
    || selected.selected_candidate_ids.length < 1 || selected.selected_candidate_ids.length > 100
    || selected.selected_candidate_ids.some(id => !CANDIDATE_ID.test(id))
    || new Set(selected.selected_candidate_ids).size !== selected.selected_candidate_ids.length) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function readBatchInput(input) {
  const selected = closedInput(input, ['job_id', 'selected_review_batch_id']);
  if (!BATCH_ID.test(selected.selected_review_batch_id || '')) throw fail('INPUT_INVALID');
  return selected;
}

function readJobInput(input) {
  return closedInput(input, ['job_id']);
}

function narrativeReadInput(input) {
  const selected = closedInput(input, ['job_id', 'storyline_release_id']);
  if (typeof selected.job_id !== 'string' || !JOB_ID.test(selected.job_id)
    || typeof selected.storyline_release_id !== 'string'
    || !RELEASE_ID.test(selected.storyline_release_id)) throw fail('INPUT_INVALID');
  return selected;
}

function narrativeEditInput(input) {
  const selected = closedInput(input, ['job_id', 'storyline_release_id', 'request_id',
    'expected_narrative_head_id', 'parent_narrative_revision_id', 'assertions']);
  if (typeof selected.job_id !== 'string' || !JOB_ID.test(selected.job_id)
    || typeof selected.storyline_release_id !== 'string'
    || !RELEASE_ID.test(selected.storyline_release_id)
    || typeof selected.request_id !== 'string' || !UUID_V4.test(selected.request_id)
    || typeof selected.expected_narrative_head_id !== 'string'
    || !NARRATIVE_REVISION_ID.test(selected.expected_narrative_head_id)
    || typeof selected.parent_narrative_revision_id !== 'string'
    || !NARRATIVE_REVISION_ID.test(selected.parent_narrative_revision_id)
    || selected.parent_narrative_revision_id !== selected.expected_narrative_head_id
    || !Array.isArray(selected.assertions)) throw fail('INPUT_INVALID');
  return selected;
}

function narrativeAcceptInput(input) {
  const selected = closedInput(input, ['job_id', 'storyline_release_id', 'request_id',
    'expected_narrative_head_id', 'parent_narrative_revision_id']);
  if (typeof selected.job_id !== 'string' || !JOB_ID.test(selected.job_id)
    || typeof selected.storyline_release_id !== 'string'
    || !RELEASE_ID.test(selected.storyline_release_id)
    || typeof selected.request_id !== 'string' || !UUID_V4.test(selected.request_id)
    || typeof selected.expected_narrative_head_id !== 'string'
    || !NARRATIVE_REVISION_ID.test(selected.expected_narrative_head_id)
    || typeof selected.parent_narrative_revision_id !== 'string'
    || !NARRATIVE_REVISION_ID.test(selected.parent_narrative_revision_id)
    || selected.parent_narrative_revision_id !== selected.expected_narrative_head_id) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function narrativeGenerationInput(input) {
  const selected = closedInput(input, ['job_id', 'storyline_release_id', 'operation_id',
    'expected_narrative_head_id']);
  if (!JOB_ID.test(selected.job_id || '') || !RELEASE_ID.test(selected.storyline_release_id || '')
    || !UUID_V4.test(selected.operation_id || '')
    || (selected.expected_narrative_head_id !== null
      && !NARRATIVE_REVISION_ID.test(selected.expected_narrative_head_id || ''))) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function readNegativeResultInput(input) {
  const selected = closedInput(input, ['job_id', 'negative_disclosure_job_id']);
  if (!NEGATIVE_JOB_ID.test(selected.negative_disclosure_job_id || '')) throw fail('INPUT_INVALID');
  return selected;
}

function retryNegativeInput(input) {
  const selected = closedInput(input, ['job_id', 'retry_of_negative_disclosure_job_id']);
  if (!NEGATIVE_JOB_ID.test(selected.retry_of_negative_disclosure_job_id || '')) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function readNegativeSourceInput(input) {
  const selected = closedInput(input, ['job_id', 'negative_disclosure_job_id', 'after_source_unit_id',
    'limit']);
  if (!NEGATIVE_JOB_ID.test(selected.negative_disclosure_job_id || '')
    || (selected.after_source_unit_id !== null
      && !/^source-unit:[a-f0-9]{64}$/.test(selected.after_source_unit_id || ''))
    || !Number.isSafeInteger(selected.limit) || selected.limit < 1 || selected.limit > 8) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function listGroupsInput(input) {
  const selected = closedInput(input, ['job_id', 'after_selected_review_batch_id', 'limit']);
  if (!Number.isSafeInteger(selected.limit) || selected.limit < 1 || selected.limit > 10
    || (selected.after_selected_review_batch_id !== null
      && !BATCH_ID.test(selected.after_selected_review_batch_id || ''))) throw fail('INPUT_INVALID');
  return selected;
}

function decisionInput(input) {
  assertPlainData(input);
  const keys = ['job_id', 'selected_review_batch_id', 'candidate_id', 'decision_request_id',
    'expected_displayed_revision_id', 'expected_displayed_value_id', 'decision',
    ...(input?.revision_intent === 'REPLACE_TERMINAL' ? ['revision_intent'] : []),
    'expected_overlay_head_id', 'reason', ...(input?.decision === 'EDIT' ? ['edited_value'] : [])];
  const selected = closedInput(input, keys);
  if (!BATCH_ID.test(selected.selected_review_batch_id || '')
    || !CANDIDATE_ID.test(selected.candidate_id || '')
    || !UUID_V4.test(selected.decision_request_id || '')
    || !REVISION_ID.test(selected.expected_displayed_revision_id || '')
    || !VALUE_ID.test(selected.expected_displayed_value_id || '')
    || (selected.expected_overlay_head_id !== null
      && !OVERLAY_ID.test(selected.expected_overlay_head_id || ''))
    || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(selected.decision)
    || typeof selected.reason !== 'string' || selected.reason.trim().length === 0
    || selected.reason.length > 4096
    || (selected.decision === 'EDIT' && (!selected.edited_value
      || typeof selected.edited_value !== 'object' || Array.isArray(selected.edited_value)))) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function publicationInput(input) {
  const selected = closedInput(input, ['job_id', 'selected_review_batch_id',
    'publication_confirmation_id', 'expected_store_version', 'expected_overlay_head_id',
    'expected_active_release_id']);
  if (!BATCH_ID.test(selected.selected_review_batch_id || '')
    || !PUBLICATION_CONFIRMATION_ID.test(selected.publication_confirmation_id || '')
    || !Number.isSafeInteger(selected.expected_store_version) || selected.expected_store_version < 0
    || (selected.expected_overlay_head_id !== null
      && !OVERLAY_ID.test(selected.expected_overlay_head_id || ''))
    || (selected.expected_active_release_id !== null
      && !RELEASE_ID.test(selected.expected_active_release_id || ''))) {
    throw fail('INPUT_INVALID');
  }
  return selected;
}

function negativePublicationInput(input) {
  const selected = closedInput(input, ['job_id', 'negative_disclosure_job_id',
    'publication_confirmation_id', 'expected_store_version', 'expected_overlay_head_id',
    'expected_active_release_id']);
  if (!NEGATIVE_JOB_ID.test(selected.negative_disclosure_job_id || '')
    || !PUBLICATION_CONFIRMATION_ID.test(selected.publication_confirmation_id || '')
    || !Number.isSafeInteger(selected.expected_store_version) || selected.expected_store_version < 0
    || (selected.expected_overlay_head_id !== null
      && !OVERLAY_ID.test(selected.expected_overlay_head_id || ''))
    || (selected.expected_active_release_id !== null
      && !RELEASE_ID.test(selected.expected_active_release_id || ''))) throw fail('INPUT_INVALID');
  return selected;
}

function replayInput(input) {
  assertPlainData(input);
  const keys = ['source_job_id', 'target_job_id', 'source_selected_review_batch_id',
    'target_selected_review_batch_id', 'source_review_overlay_id', 'replay_request_id',
    'expected_source_overlay_head_id', 'expected_target_overlay_head_id'];
  if (!exactKeys(input, keys) || Buffer.byteLength(JSON.stringify(input), 'utf8') > 131072) {
    throw fail('INPUT_INVALID');
  }
  const selected = JSON.parse(JSON.stringify(input));
  if (!JOB_ID.test(selected.source_job_id || '') || !JOB_ID.test(selected.target_job_id || '')
    || selected.source_job_id === selected.target_job_id
    || !BATCH_ID.test(selected.source_selected_review_batch_id || '')
    || !BATCH_ID.test(selected.target_selected_review_batch_id || '')
    || !OVERLAY_ID.test(selected.source_review_overlay_id || '')
    || !UUID_V4.test(selected.replay_request_id || '')
    || (selected.expected_source_overlay_head_id !== null
      && !OVERLAY_ID.test(selected.expected_source_overlay_head_id || ''))
    || (selected.expected_target_overlay_head_id !== null
      && !OVERLAY_ID.test(selected.expected_target_overlay_head_id || ''))) throw fail('INPUT_INVALID');
  return selected;
}

function selectedPartition(job) {
  try { assertOrdinaryAnalysisJob(job); } catch { throw fail('JOB_NOT_DESIGNATED'); }
  const supported = (job.schema === JOB_SCHEMA_V1_1 && job.request.schema === REQUEST_SCHEMA_V1_1)
    || (job.schema === JOB_SCHEMA_V1_4 && job.request.schema === REQUEST_SCHEMA_V1_4)
    || (job.schema === JOB_SCHEMA_V1_5 && job.request.schema === REQUEST_SCHEMA_V1_5)
    || (job.schema === JOB_SCHEMA_V1_6 && job.request.schema === REQUEST_SCHEMA_V1_6)
    || (job.schema === JOB_SCHEMA_V1_7 && job.request.schema === REQUEST_SCHEMA_V1_7)
    || (job.schema === JOB_SCHEMA_V1_8 && job.request.schema === REQUEST_SCHEMA_V1_8)
    || (job.schema === JOB_SCHEMA_V1_9 && job.request.schema === REQUEST_SCHEMA_V1_9)
    || (job.schema === JOB_SCHEMA_V1_10 && job.request.schema === REQUEST_SCHEMA_V1_10);
  if (!supported
    || job.request.binding?.assessment_partition !== 'DEVELOPMENT') {
    throw fail('JOB_NOT_DESIGNATED');
  }
  return job.request.binding.assessment_partition;
}

function authenticatedReviewer(auth) {
  try { assertPlainData(auth); } catch { throw fail('AUTH_INVALID'); }
  if (!exactKeys(auth, ['reviewer_id']) || typeof auth.reviewer_id !== 'string'
    || auth.reviewer_id.trim().length === 0 || auth.reviewer_id.length > 200) {
    throw fail('AUTH_INVALID');
  }
  return clone(auth).reviewer_id;
}

function loadSnapshot(opened, job) {
  const analysisStore = createFilePhase1AStore({
    directory: path.join(opened.directory, 'analysis'), readOnly: true
  });
  const snapshot = analysisStore.getSnapshot(job.outcome.analysis_snapshot_id);
  if (!snapshot || snapshot.analysis_snapshot_id !== opened.analysis_snapshot_id
    || snapshot.analysis_run_id !== opened.analysis_run_id) throw fail('PACKAGE_INVALID');
  if ([JOB_SCHEMA_V1_5, JOB_SCHEMA_V1_6, JOB_SCHEMA_V1_7, JOB_SCHEMA_V1_8, JOB_SCHEMA_V1_9, JOB_SCHEMA_V1_10].includes(job.schema)) {
    const run = analysisStore.getRun(snapshot.analysis_run_id);
    const binding = job.request.binding;
    try {
      const {binding:selection}=require('../storylines/ordinary-role-source-selection').verifyOrdinaryRoleSourceSelection({
        directory:opened.directory,extractionProfile:run?.extraction_profile,
        extractionPromptVersion:binding.extraction_prompt_version,assessmentPartition:binding.assessment_partition,
        selection:binding.role_source_selection});
      if (run.extraction_prompt_version !== binding.extraction_prompt_version
        || run.source_bundle_id !== binding.source_bundle_id
        || !isDeepStrictEqual(run.persistent_source_evidence,selection.persistent_source_evidence ?? undefined)) throw Error();
    } catch { throw fail('PACKAGE_INVALID'); }
  }
  return snapshot;
}

function boundStore(store, snapshot) {
  function assertEntry(entry) {
    if (!entry || !isDeepStrictEqual(entry.state?.analysis_snapshot, snapshot)) {
      throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
    }
    return entry;
  }
  return Object.freeze({
    async readVersioned(id) {
      if (id !== snapshot.analysis_snapshot_id) throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
      return assertEntry(await store.readVersioned(id));
    },
    async compareAndSwap(id, version, nextState) {
      if (id !== snapshot.analysis_snapshot_id
        || !isDeepStrictEqual(nextState?.analysis_snapshot, snapshot)) {
        throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
      }
      return store.compareAndSwap(id, version, nextState);
    }
  });
}

function boundNarrativeStore(store, snapshot, storylineReleaseId) {
  const selected = boundStore(store, snapshot);
  return Object.freeze({
    async readByStorylineReleaseId(releaseId) {
      if (releaseId !== storylineReleaseId) throw fail('NARRATIVE_RELEASE_MISMATCH');
      const entry = await selected.readVersioned(snapshot.analysis_snapshot_id);
      if (!entry || entry.state?.releases?.[releaseId]?.storyline_release_id !== releaseId
        || entry.state.releases[releaseId].analysis_snapshot_id !== snapshot.analysis_snapshot_id
        || entry.state.releases[releaseId].transaction_id !== snapshot.transaction_id) {
        throw fail('NARRATIVE_RELEASE_MISMATCH');
      }
      return { analysis_snapshot_id: snapshot.analysis_snapshot_id, ...entry };
    },
    compareAndSwap(key, version, nextState) {
      return selected.compareAndSwap(key, version, nextState);
    }
  });
}

function publicNarrativeRead(read, snapshot, storylineReleaseId) {
  assertPlainData(read);
  if (!exactKeys(read, ['analysis_snapshot_id', 'narrative_head_id', 'narrative_revisions'])
    || read.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || (read.narrative_head_id !== null
      && (typeof read.narrative_head_id !== 'string'
        || !NARRATIVE_REVISION_ID.test(read.narrative_head_id)))
    || !read.narrative_revisions || typeof read.narrative_revisions !== 'object'
    || Array.isArray(read.narrative_revisions)) throw fail('NARRATIVE_RESULT_INVALID');
  const byId = read.narrative_revisions;
  const ordered = [];
  const seen = new Set();
  let current = read.narrative_head_id;
  while (current !== null) {
    if (seen.has(current)) throw fail('NARRATIVE_RESULT_INVALID');
    const revision = byId[current];
    if (!revision || revision.narrative_revision_id !== current
      || revision.storyline_release_id !== storylineReleaseId
      || revision.analysis_snapshot_id !== snapshot.analysis_snapshot_id) {
      throw fail('NARRATIVE_RESULT_INVALID');
    }
    seen.add(current);
    ordered.unshift(revision);
    current = revision.parent_narrative_revision_id;
  }
  if (seen.size !== Object.keys(byId).length) throw fail('NARRATIVE_RESULT_INVALID');
  const revisions = ordered.map(revision => ({
    narrative_revision_id: revision.narrative_revision_id,
    parent_narrative_revision_id: revision.parent_narrative_revision_id,
    revision_kind: revision.revision_kind, support_status: revision.support_status,
    recorded_at: revision.recorded_at,
    assertions: revision.assertions.map(assertion => ({ assertion_id: assertion.assertion_id,
      text: assertion.text, references: assertion.references.map(reference => ({
        occurrence_id: reference.occurrence_id, revision_id: reference.revision_id,
        evidence_span_ids: [...reference.evidence_span_ids] })) }))
  }));
  return { schema: 'storylines-ordinary-narrative/1.0.0',
    storyline_release_id: storylineReleaseId, transaction_id: snapshot.transaction_id,
    narrative_head_id: read.narrative_head_id, revisions };
}

function boundPairStore(store, sourceSnapshot, targetSnapshot) {
  const snapshots = new Map([[sourceSnapshot.analysis_snapshot_id, sourceSnapshot],
    [targetSnapshot.analysis_snapshot_id, targetSnapshot]]);
  function assertEntry(id, entry) {
    if (!entry || !isDeepStrictEqual(entry.state?.analysis_snapshot, snapshots.get(id))) {
      throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
    }
    return entry;
  }
  return Object.freeze({
    async readVersioned(id) {
      if (!snapshots.has(id)) throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
      return assertEntry(id, await store.readVersioned(id));
    },
    async compareAndSwap(id, version, nextState) {
      const snapshot = snapshots.get(id);
      if (!snapshot || !isDeepStrictEqual(nextState?.analysis_snapshot, snapshot)) {
        throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
      }
      return store.compareAndSwap(id, version, nextState);
    },
    async compareAndSwapPair(input) {
      if (input.sourceKey !== sourceSnapshot.analysis_snapshot_id
        || input.targetKey !== targetSnapshot.analysis_snapshot_id
        || !isDeepStrictEqual(input.nextTargetState?.analysis_snapshot, targetSnapshot)) {
        throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
      }
      return store.compareAndSwapPair(input);
    }
  });
}

function assertBatchPackageBinding(batch, job, opened) {
  if (batch.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
    || !isDeepStrictEqual(batch.role_source_selection, job.request.binding.role_source_selection)
    || !isDeepStrictEqual(batch.candidate_proof_processing, job.request.binding.candidate_proof_processing)
    || (job.schema === JOB_SCHEMA_V1_5 && batch.schema !== 'storylines-ordinary-selected-review-batch/1.1.0')
    || (job.schema === JOB_SCHEMA_V1_6 && batch.schema !== 'storylines-ordinary-selected-review-batch/1.2.0')
    || (job.schema === JOB_SCHEMA_V1_7 && batch.schema !== 'storylines-ordinary-selected-review-batch/1.3.0')
    || (job.schema === JOB_SCHEMA_V1_8 && batch.schema !== 'storylines-ordinary-selected-review-batch/1.4.0')
    || (job.schema === JOB_SCHEMA_V1_9 && batch.schema !== 'storylines-ordinary-selected-review-batch/1.5.0')
    || (job.schema === JOB_SCHEMA_V1_10 && batch.schema !== 'storylines-ordinary-selected-review-batch/1.6.0')
    || batch.result_package_receipt_id !== opened.receipt.receipt_id
    || batch.source_bundle_id !== opened.source_bundle_id
    || batch.analysis_run_id !== opened.analysis_run_id
    || batch.analysis_snapshot_id !== opened.analysis_snapshot_id
    || batch.candidate_source_audit_id !== opened.candidate_source_audit_id) {
    throw fail('BATCH_PACKAGE_MISMATCH');
  }
}

function createOrdinarySelectedReviewRuntime(options = {}) {
  if (typeof window !== 'undefined' || !options || typeof options !== 'object'
    || Array.isArray(options) || ['client', 'store', 'delivery', 'packageAccess']
      .some(key => Object.hasOwn(options, key))) throw fail('CONFIG_INVALID');
  const { env = process.env, clientFactory = createClient,
    deliveryFactory = createOrdinaryAnalysisResultDelivery, clock = () => new Date().toISOString(),
    negativeSourcePageByteLimit = MAX_NEGATIVE_SOURCE_PAGE_BYTES } = options;
  if (typeof clientFactory !== 'function' || typeof deliveryFactory !== 'function'
    || typeof clock !== 'function' || !Number.isSafeInteger(negativeSourcePageByteLimit)
    || negativeSourcePageByteLimit < 1
    || negativeSourcePageByteLimit > MAX_NEGATIVE_SOURCE_PAGE_BYTES) throw fail('CONFIG_INVALID');
  const access = createOrdinaryAnalysisVerifiedPackageAccess({ env, clientFactory, deliveryFactory });
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const database = clientFactory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const store = createSupabasePhase1BStore({ client: database });
  const negativeEnabled = env.STORYLINES_NEGATIVE_DISCLOSURE_ENABLED === 'true';
  const negativeStore = negativeEnabled
    ? createSupabaseOrdinaryNegativeDisclosureJobStore({ client: database }) : null;
  const narrativeGenerationEnabled = env.STORYLINES_NARRATIVE_GENERATION_ENABLED === 'true';
  const narrativeGenerationStore = narrativeGenerationEnabled
    ? createSupabaseOrdinaryNarrativeGenerationJobStore({ client: database }) : null;

  function narrativeGenerationStatus(job, hasEligibleFacts = true) {
    return job ? { schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
      narrative_generation_job_id: job.narrative_generation_job_id, status: job.status,
      version: job.version, created_at: job.created_at, updated_at: job.updated_at,
      narrative_revision_id: job.status === 'READY' ? job.outcome.narrative_revision_id : null }
      : { schema: 'storylines-ordinary-narrative-generation-status/1.0.0',
        narrative_generation_job_id: null,
        status: hasEligibleFacts ? 'NOT_RUN' : 'NO_ELIGIBLE_FACTS', version: 0,
        created_at: null, updated_at: null, narrative_revision_id: null };
  }

  async function latestNegativeMetadata(ordinaryJobId, requiredId = null) {
    if (!negativeEnabled) return null;
    const rows = await negativeStore.listForOrdinaryJob({ ordinaryAnalysisJobId: ordinaryJobId,
      limit: 10 });
    return requiredId === null ? rows[0] : rows.find(row =>
      row.negative_disclosure_job_id === requiredId);
  }

  async function latestNegativeJob(ordinaryJobId, requiredId = null) {
    const metadata = await latestNegativeMetadata(ordinaryJobId, requiredId);
    if (!metadata) return null;
    const job = await negativeStore.get(metadata.negative_disclosure_job_id);
    if (!job || job.request.ordinary_analysis_job_id !== ordinaryJobId) {
      throw fail('NEGATIVE_DISCLOSURE_JOB_MISMATCH');
    }
    return job;
  }

  async function openNegativeResult({ ordinaryJobId, opened, snapshot, requiredId = null }) {
    const negativeJob = await latestNegativeJob(ordinaryJobId, requiredId);
    if (!negativeJob || negativeJob.status !== 'READY') return { job: negativeJob,
      receipt: null, proposal: null };
    const source = await readOrdinaryBackgroundExaminationSource({ snapshot,
      directory: opened.directory });
    const receipt = negativeJob.outcome.receipt;
    assertOrdinaryNegativeDisclosureReceipt(receipt, { job: negativeJob,
      analysis_snapshot: snapshot, background_examination_source: source });
    const proposal = receipt.inventory === null ? null
      : projectOrdinaryNegativeDisclosureInventory(receipt.inventory, {
        analysis_snapshot: snapshot, candidate_source_audit: receipt.audit,
        background_examination_source: source });
    return { job: negativeJob, receipt, proposal, source };
  }

  async function withPackage(jobId, operation) {
    const selected = await access.open({ job_id: jobId });
    if (selected.state !== 'READY') return selected;
    try {
      const snapshot = loadSnapshot(selected.opened, selected.job);
      const result = await operation({ ...selected, snapshot });
      return { state: 'READY', ordinary_analysis_job_id: jobId,
        analysis_snapshot_id: snapshot.analysis_snapshot_id, result: clone(result) };
    } finally { selected.opened.release(); }
  }

  async function ensureNegativeWorkspace(snapshot) {
    const snapshotId = snapshot.analysis_snapshot_id;
    const existing = await store.readVersioned(snapshotId);
    if (existing !== null) {
      if (!isDeepStrictEqual(existing.state?.analysis_snapshot, snapshot)) {
        throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
      }
      return;
    }
    const workspaceKey = `ordinary-review:${snapshotId.split(':')[1]}`;
    const created = await store.ensureWorkspace(snapshot, workspaceKey);
    if (!created || created.analysis_snapshot_id !== snapshotId
      || !isDeepStrictEqual(created.state?.analysis_snapshot, snapshot)) {
      throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
    }
  }

  function negativeRequest({ ordinaryJobId, job, opened, snapshot, source }) {
    return {
      ordinary_analysis_job_id: ordinaryJobId,
      analysis_snapshot_id: snapshot.analysis_snapshot_id,
      source_bundle_id: opened.source_bundle_id,
      background_examination_scope_id: source.scope.background_examination_scope_id,
      audit_profile_identity: clone(EXPECTED_AUDIT_PROFILE_IDENTITY),
      ordinary_result_receipt_id: opened.receipt.receipt_id,
      host_id: job.request.binding.host_id,
      provider_settings_digest: job.request.binding.provider_settings_digest
    };
  }


  async function withPackagePair(sourceJobId, targetJobId, operation) {
    const source = await access.open({ job_id: sourceJobId });
    if (source.state !== 'READY') return source;
    let target;
    try {
      target = await access.open({ job_id: targetJobId });
      if (target.state !== 'READY') return target;
      const sourceSnapshot = loadSnapshot(source.opened, source.job);
      const targetSnapshot = loadSnapshot(target.opened, target.job);
      if (sourceSnapshot.transaction_id !== targetSnapshot.transaction_id
        || !isDeepStrictEqual(source.profiles.extractionProfile, target.profiles.extractionProfile)
        || selectedPartition(source.job) !== selectedPartition(target.job)) throw fail('PACKAGE_PAIR_MISMATCH');
      const result = await operation({ source, target, sourceSnapshot, targetSnapshot });
      return { state: 'READY', ordinary_analysis_job_id: targetJobId,
        analysis_snapshot_id: targetSnapshot.analysis_snapshot_id, result: clone(result) };
    } finally {
      if (target?.state === 'READY') target.opened.release();
      source.opened.release();
    }
  }

  return Object.freeze({
    async readNarrative(input, auth) {
      const selected = narrativeReadInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const narrativeStore = boundNarrativeStore(store, snapshot,
          selected.storyline_release_id);
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: narrativeStore });
        const narrative = createOrdinaryNarrativeRuntime({ store: narrativeStore,
          reviewer: { reviewer_id: reviewerId }, now: clock, reader });
        return publicNarrativeRead(await narrative.read(selected.storyline_release_id), snapshot,
          selected.storyline_release_id);
      });
    },
    async readNarrativeSupport(input, auth) {
      assertPlainData(input);
      if (!exactKeys(input, ['job_id', 'storyline_release_id', 'narrative_revision_id'])
        || typeof input.narrative_revision_id !== 'string'
        || !NARRATIVE_REVISION_ID.test(input.narrative_revision_id)) throw fail('INPUT_INVALID');
      const revisionId = input.narrative_revision_id;
      const selected = narrativeReadInput({ job_id: input.job_id,
        storyline_release_id: input.storyline_release_id });
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ snapshot }) => {
        const narrativeStore = boundNarrativeStore(store, snapshot, selected.storyline_release_id);
        const runtime = createNarrativeSupportAssessmentRuntime({ store: narrativeStore,
          reviewer: { reviewer_id: reviewerId } });
        const read = await runtime.read(selected.storyline_release_id, revisionId);
        return { schema: 'storylines-narrative-support-view/1.0.0',
          storyline_release_id: read.storyline_release_id,
          narrative_revision_id: read.narrative_revision_id,
          is_current_head: read.is_current_head, source_scope: read.source_scope,
          assessments: read.assessments.map(row => ({ assessment_id: row.assessment_id,
            reviewed_at: row.reviewed_at, outcome: row.outcome,
            assertion_checks: row.response.output.assertion_checks,
            fact_coverage: row.response.output.fact_coverage })) };
      });
    },
    async getNarrativeGenerationStatus(input, auth) {
      const selected = narrativeReadInput(input);
      authenticatedReviewer(auth);
      if (!narrativeGenerationEnabled) return { state: 'UNAVAILABLE',
        ordinary_analysis_job_id: selected.job_id, analysis_snapshot_id: null, result: null };
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const narrativeStore = boundNarrativeStore(store, snapshot,
          selected.storyline_release_id);
        await narrativeStore.readByStorylineReleaseId(selected.storyline_release_id);
        const job = await narrativeGenerationStore.latestForRelease({
          ordinaryAnalysisJobId: selected.job_id,
          storylineReleaseId: selected.storyline_release_id });
        if (job) return narrativeGenerationStatus(job);
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: narrativeStore });
        const input = await prepareGroundedNarrativeInput({ reader,
          storyline_release_id: selected.storyline_release_id });
        return narrativeGenerationStatus(null, input.facts.length > 0);
      });
    },
    async prepareNarrativeGeneration(input, auth) {
      const selected = narrativeGenerationInput(input);
      authenticatedReviewer(auth);
      if (!narrativeGenerationEnabled) throw fail('NARRATIVE_GENERATION_DISABLED');
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        const narrativeStore = boundNarrativeStore(store, snapshot,
          selected.storyline_release_id);
        const workspace = await narrativeStore.readByStorylineReleaseId(
          selected.storyline_release_id);
        const release = workspace?.state?.releases?.[selected.storyline_release_id];
        if (!release || release.storyline_release_id !== selected.storyline_release_id) {
          throw fail('NARRATIVE_RELEASE_MISMATCH');
        }
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: narrativeStore });
        const input = await prepareGroundedNarrativeInput({ reader,
          storyline_release_id: selected.storyline_release_id });
        if (input.facts.length === 0) throw fail('NARRATIVE_GENERATION_NO_ELIGIBLE_FACTS');
        const request = { ordinary_analysis_job_id: selected.job_id,
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          source_bundle_id: opened.source_bundle_id,
          ordinary_result_receipt_id: opened.receipt.receipt_id,
          storyline_release_id: selected.storyline_release_id,
          reviewed_snapshot_id: release.reviewed_snapshot_id,
          narrative_input_id: input.narrative_input_id,
          expected_narrative_head_id: selected.expected_narrative_head_id,
          operation_id: selected.operation_id, host_id: job.request.binding.host_id,
          provider_settings_digest: job.request.binding.provider_settings_digest };
        const saved = await narrativeGenerationStore.create(
          createOrdinaryNarrativeGenerationJob({ request, clock }));
        return narrativeGenerationStatus(saved);
      });
    },
    async editNarrative(input, auth) {
      const selected = narrativeEditInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const narrativeStore = boundNarrativeStore(store, snapshot,
          selected.storyline_release_id);
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: narrativeStore });
        const narrative = createOrdinaryNarrativeRuntime({ store: narrativeStore,
          reviewer: { reviewer_id: reviewerId }, now: clock, reader });
        const { job_id: omittedJob, storyline_release_id: omittedRelease, ...command } = selected;
        void omittedJob; void omittedRelease;
        await narrative.edit(selected.storyline_release_id, command);
        return publicNarrativeRead(await narrative.read(selected.storyline_release_id), snapshot,
          selected.storyline_release_id);
      });
    },
    async acceptNarrative(input, auth) {
      const selected = narrativeAcceptInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const narrativeStore = boundNarrativeStore(store, snapshot,
          selected.storyline_release_id);
        const reader = createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: narrativeStore });
        const narrative = createOrdinaryNarrativeRuntime({ store: narrativeStore,
          reviewer: { reviewer_id: reviewerId }, now: clock, reader });
        const { job_id: omittedJob, storyline_release_id: omittedRelease, ...command } = selected;
        void omittedJob; void omittedRelease;
        await narrative.accept(selected.storyline_release_id, command);
        return publicNarrativeRead(await narrative.read(selected.storyline_release_id), snapshot,
          selected.storyline_release_id);
      });
    },
    async getNegativeDisclosureStatus(input, auth) {
      const selected = readJobInput(input);
      authenticatedReviewer(auth);
      if (!negativeEnabled) return { state: 'UNAVAILABLE',
        ordinary_analysis_job_id: selected.job_id, analysis_snapshot_id: null, result: null };
      const negative = await latestNegativeMetadata(selected.job_id);
      return { state: 'READY', ordinary_analysis_job_id: selected.job_id,
        analysis_snapshot_id: negative?.analysis_snapshot_id || null,
        result: negativeStatusResult(negative) };
    },
    async prepareNegativeDisclosure(input, auth) {
      const selected = readJobInput(input);
      authenticatedReviewer(auth);
      if (!negativeEnabled) throw fail('NEGATIVE_DISCLOSURE_DISABLED');
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        await ensureNegativeWorkspace(snapshot);
        const source = await readOrdinaryBackgroundExaminationSource({ snapshot,
          directory: opened.directory });
        const request = negativeRequest({ ordinaryJobId: selected.job_id, job, opened,
          snapshot, source });
        const saved = await negativeStore.create(createOrdinaryNegativeDisclosureJob({ request, clock }));
        return negativeStatusResult(saved);
      });
    },
    async retryNegativeDisclosure(input, auth) {
      const selected = retryNegativeInput(input);
      authenticatedReviewer(auth);
      if (!negativeEnabled) throw fail('NEGATIVE_DISCLOSURE_DISABLED');
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        const predecessor = await negativeStore.get(
          selected.retry_of_negative_disclosure_job_id);
        if (!predecessor || predecessor.status !== 'FAILED') {
          throw fail('NEGATIVE_DISCLOSURE_RETRY_PREDECESSOR_INVALID');
        }
        const source = await readOrdinaryBackgroundExaminationSource({ snapshot,
          directory: opened.directory });
        const expected = negativeRequest({ ordinaryJobId: selected.job_id, job, opened,
          snapshot, source });
        const predecessorRequest = Object.fromEntries(NEGATIVE_REQUEST_KEYS.map(key =>
          [key, predecessor.request[key]]));
        if (!isDeepStrictEqual(predecessorRequest, expected)) {
          throw fail('NEGATIVE_DISCLOSURE_RETRY_BINDING_MISMATCH');
        }
        await ensureNegativeWorkspace(snapshot);
        const retry = createOrdinaryNegativeDisclosureRetryJob({ predecessor, clock });
        const saved = await negativeStore.createRetry({ predecessorJobId:
          selected.retry_of_negative_disclosure_job_id, job: retry });
        return negativeStatusResult(saved);
      });
    },
    async readNegativeDisclosureResult(input, auth) {
      const selected = readNegativeResultInput(input);
      authenticatedReviewer(auth);
      if (!negativeEnabled) throw fail('NEGATIVE_DISCLOSURE_DISABLED');
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const result = await openNegativeResult({ ordinaryJobId: selected.job_id,
          opened, snapshot, requiredId: selected.negative_disclosure_job_id });
        if (!result.job) throw fail('NEGATIVE_DISCLOSURE_NOT_FOUND');
        if (result.job.status !== 'READY') return { status: result.job.status,
          negative_disclosure_job_id: result.job.negative_disclosure_job_id,
          negative_disclosure: null, examined_passage_count: null, source_label: null };
        return { status: result.proposal ? 'HUMAN_CONFIRMATION_REQUIRED'
          : result.receipt.audit.negative_disclosure_examination.aggregate_state,
        negative_disclosure_job_id: result.job.negative_disclosure_job_id,
        negative_disclosure: clone(result.proposal),
        examined_passage_count: result.source.scope.units.length,
        source_label: result.source.scope.source_role };
      });
    },
    async readNegativeDisclosureSource(input, auth) {
      const selected = readNegativeSourceInput(input);
      authenticatedReviewer(auth);
      if (!negativeEnabled) throw fail('NEGATIVE_DISCLOSURE_DISABLED');
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const result = await openNegativeResult({ ordinaryJobId: selected.job_id,
          opened, snapshot, requiredId: selected.negative_disclosure_job_id });
        if (!result.proposal) throw fail('NEGATIVE_DISCLOSURE_NOT_READY');
        const examined = result.proposal.source_scope.examined_source_unit_ids;
        let start = 0;
        if (selected.after_source_unit_id !== null) {
          const index = examined.indexOf(selected.after_source_unit_id);
          if (index < 0) throw fail('NEGATIVE_DISCLOSURE_SOURCE_CURSOR_INVALID');
          start = index + 1;
        }
        const sourceUnits = [];
        for (const sourceUnitId of examined.slice(start, start + selected.limit)) {
          const matches = result.source.source_units.filter(unit =>
            unit.source_unit_id === sourceUnitId);
          if (matches.length !== 1 || typeof matches[0].text !== 'string') {
            throw fail('NEGATIVE_DISCLOSURE_SOURCE_INVALID');
          }
          const candidate = [...sourceUnits,
            { source_unit_id: sourceUnitId, text: matches[0].text }];
          if (Buffer.byteLength(JSON.stringify(candidate), 'utf8')
            > negativeSourcePageByteLimit) break;
          sourceUnits.push(candidate.at(-1));
        }
        if (sourceUnits.length === 0) throw fail('NEGATIVE_DISCLOSURE_SOURCE_UNIT_TOO_LARGE');
        return { schema: 'storylines-ordinary-negative-disclosure-source-page/1.0.0',
          negative_disclosure_job_id: result.job.negative_disclosure_job_id,
          source_units: sourceUnits,
          next_cursor: start + sourceUnits.length < examined.length
            ? sourceUnits.at(-1).source_unit_id : null };
      });
    },
    async listReviewGroups(input, auth) {
      const selected = listGroupsInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ snapshot }) => {
        const existing = await store.readVersioned(snapshot.analysis_snapshot_id);
        if (existing === null) {
          if (selected.after_selected_review_batch_id !== null) {
            throw new Error('SELECTED_REVIEW_BATCH_CURSOR_INVALID');
          }
          return { total_group_count: 0, groups: [], next_cursor: null };
        }
        if (!isDeepStrictEqual(existing.state?.analysis_snapshot, snapshot)) {
          throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
        }
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        return review.listSelectedReviewGroups({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          reviewer_id: reviewerId,
          after_selected_review_batch_id: selected.after_selected_review_batch_id,
          limit: selected.limit
        });
      });
    },
    async createBatch(input, auth) {
      const selected = createBatchInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ job, profiles, opened, snapshot }) => {
        const partition = selectedPartition(job);
        const audit = readSavedCandidateSourceAudit({ snapshot, directory: opened.directory,
          sourceAuditProfile: profiles.sourceAuditProfile });
        if (audit.status !== 'ready' || !audit.audit
          || audit.candidate_source_audit_id !== opened.candidate_source_audit_id) {
          throw fail('PACKAGE_INVALID');
        }
        const draft = await createSavedStorylineReadScopeReader({ directory: opened.directory,
          reviewStore: { readByStorylineReleaseId: async () => null } })
          .read({ analysis_run_id: opened.analysis_run_id });
        const batch = prepareSelectedReviewBatch({ snapshot, job, receipt: opened.receipt,
          audit: audit.audit, draft, mode: selected.mode, assessment_partition: partition,
          selected_candidate_ids: selected.selected_candidate_ids, request_id: selected.request_id,
          reviewer_id: reviewerId, created_at: clock() });
        const saved = await store.appendSelectedReviewBatch({ snapshot, batch });
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const projected = await review.getSelectedReviewBatch({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: saved.batch.selected_review_batch_id,
          reviewer_id: reviewerId });
        assertBatchPackageBinding(projected.batch, job, opened);
        return withOrdinaryFieldOriginReview(projected, { job, profiles, opened, snapshot });
      });
    },
    async readBatch(input, auth) {
      const selected = readBatchInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ job, profiles, opened, snapshot }) => {
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const projected = await review.getSelectedReviewBatch({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: selected.selected_review_batch_id,
          reviewer_id: reviewerId });
        assertBatchPackageBinding(projected.batch, job, opened);
        return withOrdinaryFieldOriginReview(projected, { job, profiles, opened, snapshot });
      });
    },
    async readAuthoringWorkspace(input, auth) {
      const selected = readBatchInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const binding = { analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: selected.selected_review_batch_id, reviewer_id: reviewerId };
        const projected = await review.getSelectedReviewBatch(binding);
        assertBatchPackageBinding(projected.batch, job, opened);
        return review.getLawyerFactAuthoringWorkspace(binding);
      });
    },
    async appendLawyerAuthoredFact(input, auth) {
      assertPlainData(input);
      if (Object.hasOwn(input, 'action')) throw fail('INPUT_INVALID');
      const { assertLawyerFactPublicRequest } = require('../storylines/ordinary-lawyer-fact-public-contract');
      const wire = assertLawyerFactPublicRequest({ action: 'append_lawyer_authored_fact', ...input });
      const { action: omittedAction, job_id: jobId, ...command } = wire;
      void omittedAction;
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(jobId, async ({ job, opened, snapshot }) => {
        if (command.analysis_snapshot_id !== snapshot.analysis_snapshot_id) {
          throw fail('WORKSPACE_SNAPSHOT_MISMATCH');
        }
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const projected = await review.getSelectedReviewBatch({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: command.selected_review_batch_id,
          reviewer_id: reviewerId
        });
        assertBatchPackageBinding(projected.batch, job, opened);
        return review.appendLawyerAuthoredFact({ ...command, reviewer_id: reviewerId });
      });
    },
    async appendDecision(input, auth) {
      const selected = decisionInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        const { job_id: omitted, ...decision } = selected;
        void omitted;
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const projected = await review.getSelectedReviewBatch({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: selected.selected_review_batch_id,
          reviewer_id: reviewerId
        });
        assertBatchPackageBinding(projected.batch, job, opened);
        const result = await review.appendSelectedBatchDecision({
          ...decision, analysis_snapshot_id: snapshot.analysis_snapshot_id,
          reviewer_id: reviewerId
        });
        return { decision_request_id: selected.decision_request_id,
          selected_review_batch_id: selected.selected_review_batch_id,
          candidate_id: selected.candidate_id,
          ...(selected.revision_intent === 'REPLACE_TERMINAL' ? result : { overlay: result }) };
      });
    },
    async replayCorrection(input, auth) {
      const selected = replayInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackagePair(selected.source_job_id, selected.target_job_id,
        async ({ source, target, sourceSnapshot, targetSnapshot }) => {
          const review = createReviewWorkflow({
            store: boundPairStore(store, sourceSnapshot, targetSnapshot), clock
          });
          const sourceBatch = await review.getSelectedReviewBatch({
            analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id,
            selected_review_batch_id: selected.source_selected_review_batch_id,
            reviewer_id: reviewerId
          });
          const targetBatch = await review.getSelectedReviewBatch({
            analysis_snapshot_id: targetSnapshot.analysis_snapshot_id,
            selected_review_batch_id: selected.target_selected_review_batch_id,
            reviewer_id: reviewerId
          });
          assertBatchPackageBinding(sourceBatch.batch, source.job, source.opened);
          assertBatchPackageBinding(targetBatch.batch, target.job, target.opened);
          const result = await review.replaySelectedCorrection({
            source_analysis_snapshot_id: sourceSnapshot.analysis_snapshot_id,
            target_analysis_snapshot_id: targetSnapshot.analysis_snapshot_id,
            source_selected_review_batch_id: selected.source_selected_review_batch_id,
            target_selected_review_batch_id: selected.target_selected_review_batch_id,
            source_review_overlay_id: selected.source_review_overlay_id,
            replay_request_id: selected.replay_request_id,
            expected_source_overlay_head_id: selected.expected_source_overlay_head_id,
            expected_target_overlay_head_id: selected.expected_target_overlay_head_id
          });
          return { ...result, replay_request_id: selected.replay_request_id,
            source_job_id: selected.source_job_id,
            source_selected_review_batch_id: selected.source_selected_review_batch_id,
            target_selected_review_batch_id: selected.target_selected_review_batch_id,
            source_review_overlay_id: selected.source_review_overlay_id };
        });
    },
    async getPublicationSummary(input, auth) {
      const selected = readBatchInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const projected = await review.getSelectedReviewBatch({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: selected.selected_review_batch_id,
          reviewer_id: reviewerId
        });
        assertBatchPackageBinding(projected.batch, job, opened);
        const negative = negativeEnabled ? await openNegativeResult({
          ordinaryJobId: selected.job_id, opened, snapshot }) : null;
        return review.getSelectedPublicationSummary({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: selected.selected_review_batch_id,
          reviewer_id: reviewerId,
          ...(negative?.proposal ? { negative_disclosure: negative.proposal } : {})
        });
      });
    },
    async getNegativeDisclosurePublicationSummary(input, auth) {
      const selected = readNegativeResultInput(input);
      const reviewerId = authenticatedReviewer(auth);
      if (!negativeEnabled) throw fail('NEGATIVE_DISCLOSURE_DISABLED');
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const negative = await openNegativeResult({ ordinaryJobId: selected.job_id,
          opened, snapshot, requiredId: selected.negative_disclosure_job_id });
        if (!negative.proposal) throw fail('NEGATIVE_DISCLOSURE_NOT_PUBLISHABLE');
        await ensureNegativeWorkspace(snapshot);
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        return review.getNegativeDisclosurePublicationSummary({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          reviewer_id: reviewerId, negative_disclosure: negative.proposal
        });
      });
    },
    async publishReviewedVersion(input, auth) {
      const selected = publicationInput(input);
      const reviewerId = authenticatedReviewer(auth);
      return withPackage(selected.job_id, async ({ job, opened, snapshot }) => {
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const projected = await review.getSelectedReviewBatch({
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          selected_review_batch_id: selected.selected_review_batch_id,
          reviewer_id: reviewerId
        });
        assertBatchPackageBinding(projected.batch, job, opened);
        const { job_id: omitted, ...publication } = selected;
        void omitted;
        const negative = negativeEnabled ? await openNegativeResult({
          ordinaryJobId: selected.job_id, opened, snapshot }) : null;
        return review.publishReviewedStoryline({
          ...publication,
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          reviewer_id: reviewerId,
          ...(negative?.proposal ? { negative_disclosure: negative.proposal,
            negative_disclosure_receipt_id: negative.receipt.receipt_id } : {})
        });
      });
    },
    async publishNegativeDisclosureReviewedVersion(input, auth) {
      const selected = negativePublicationInput(input);
      const reviewerId = authenticatedReviewer(auth);
      if (!negativeEnabled) throw fail('NEGATIVE_DISCLOSURE_DISABLED');
      return withPackage(selected.job_id, async ({ opened, snapshot }) => {
        const negative = await openNegativeResult({ ordinaryJobId: selected.job_id,
          opened, snapshot, requiredId: selected.negative_disclosure_job_id });
        if (!negative.proposal) throw fail('NEGATIVE_DISCLOSURE_NOT_PUBLISHABLE');
        await ensureNegativeWorkspace(snapshot);
        const review = createReviewWorkflow({ store: boundStore(store, snapshot), clock });
        const { job_id: omittedJob, negative_disclosure_job_id: omittedNegative, ...publication }
          = selected;
        void omittedJob; void omittedNegative;
        return review.publishReviewedStoryline({ ...publication,
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          reviewer_id: reviewerId, negative_disclosure: negative.proposal,
          negative_disclosure_receipt_id: negative.receipt.receipt_id });
      });
    }
  });
}

module.exports = { createOrdinarySelectedReviewRuntime };
