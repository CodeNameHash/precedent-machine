'use strict';

const { authenticateReviewer, assertSameOriginWrite } = require('./phase1b-review-route');
const { contentId } = require('../storylines/phase0-analysis');
const { isDeepStrictEqual } = require('node:util');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const id = (value, prefix) => typeof value === 'string'
  && new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(value);
const exactKeys = (value, keys) => value !== null && typeof value === 'object'
  && !Array.isArray(value) && Reflect.ownKeys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));

function copyData(value) {
  let nodes = 0;
  function check(data, depth) {
    if (++nodes > 20000 || depth > 32) throw new Error('INVALID_DATA');
    if (data === null || ['string', 'boolean'].includes(typeof data)) return;
    if (typeof data === 'number' && Number.isFinite(data)) return;
    if (!data || typeof data !== 'object'
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(data))) {
      throw new Error('INVALID_DATA');
    }
    const descriptors = Object.getOwnPropertyDescriptors(data);
    if (Array.isArray(data) && Reflect.ownKeys(descriptors).length !== data.length + 1) {
      throw new Error('INVALID_DATA');
    }
    if (Array.isArray(data)) {
      for (let index = 0; index < data.length; index++) {
        if (!Object.hasOwn(descriptors, String(index))) throw new Error('INVALID_DATA');
      }
    }
    for (const key of Reflect.ownKeys(descriptors)) {
      if (Array.isArray(data) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
        || (Array.isArray(data) && !/^(0|[1-9][0-9]*)$/.test(key))) throw new Error('INVALID_DATA');
      check(descriptor.value, depth + 1);
    }
  }
  check(value, 0);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, 'utf8') > 131072) throw new Error('INVALID_DATA');
  return JSON.parse(json);
}

function readInput(query) {
  const input = copyData(query);
  if (!exactKeys(input, ['job_id', 'selected_review_batch_id'])
    || !id(input.job_id, 'ordinary-analysis-job')
    || !id(input.selected_review_batch_id, 'ordinary-selected-review-batch')) throw new Error('INVALID_DATA');
  return input;
}

function writeInput(body) {
  const input = copyData(body);
  if (!id(input?.job_id, 'ordinary-analysis-job')) throw new Error('INVALID_DATA');
  if (input.action === 'create_batch') {
    if (!exactKeys(input, ['action', 'job_id', 'mode', 'selected_candidate_ids', 'request_id'])
      || !['CALIBRATION', 'EXCEPTION'].includes(input.mode)
      || typeof input.request_id !== 'string' || !UUID.test(input.request_id)
      || !Array.isArray(input.selected_candidate_ids) || input.selected_candidate_ids.length < 1
      || input.selected_candidate_ids.length > 100
      || input.selected_candidate_ids.some(value => !id(value, 'candidate'))
      || new Set(input.selected_candidate_ids).size !== input.selected_candidate_ids.length) {
      throw new Error('INVALID_DATA');
    }
  } else if (input.action === 'append_decision') {
    const replacement = input.revision_intent === 'REPLACE_TERMINAL';
    const keys = ['action', 'job_id', 'selected_review_batch_id', 'candidate_id', 'decision_request_id',
      'expected_displayed_revision_id', 'expected_displayed_value_id', 'expected_overlay_head_id',
      ...(replacement ? ['revision_intent'] : []),
      'decision', 'reason', ...(input.decision === 'EDIT' ? ['edited_value'] : [])];
    if (!exactKeys(input, keys) || !id(input.selected_review_batch_id, 'ordinary-selected-review-batch')
      || !id(input.candidate_id, 'candidate') || typeof input.decision_request_id !== 'string'
      || !UUID.test(input.decision_request_id)
      || (!id(input.expected_displayed_revision_id, 'revision')
        && !id(input.expected_displayed_revision_id, 'reviewed-revision'))
      || !id(input.expected_displayed_value_id, 'ordinary-draft-value')
      || (input.expected_overlay_head_id !== null && !id(input.expected_overlay_head_id, 'review-overlay'))
      || !['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(input.decision)
      || typeof input.reason !== 'string' || input.reason.trim().length === 0 || input.reason.length > 4096
      || (input.decision === 'EDIT' && (!input.edited_value || typeof input.edited_value !== 'object'
        || Array.isArray(input.edited_value)))) throw new Error('INVALID_DATA');
  } else throw new Error('INVALID_DATA');
  const { action, ...selected } = input;
  return { method: action === 'create_batch' ? 'createBatch' : 'appendDecision', input: selected };
}

function invalidResult() { throw new Error('SELECTED_REVIEW_PUBLIC_RESULT_INVALID'); }
function safeValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalidResult();
  const privateKeys = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
    'secret', 'password', 'authorization', 'service_role_key', 'api_key', 'access_token',
    'private_path', 'directory', 'cache_directory', 'selected_review_decision_operations',
    'receipt', 'receipt_id', 'request_binding', 'binding', 'model_runs', 'raw_response', 'stdout', 'stderr']);
  function visit(data) {
    if (!data || typeof data !== 'object') return;
    for (const [key, child] of Object.entries(data)) {
      if (privateKeys.has(key.toLowerCase())) invalidResult();
      visit(child);
    }
  }
  visit(value);
  return value;
}
function evidenceIds(value) {
  return Array.isArray(value) && value.length > 0 && value.length <= 1000
    && value.every(item => id(item, 'evidence-span')) && new Set(value).size === value.length;
}
function publicGroup(envelope, selected, reviewer) {
  const result = envelope.result;
  if (!exactKeys(result, ['batch', 'store_version', 'overlay_head_id', 'items'])
    || !Number.isSafeInteger(result.store_version) || result.store_version < 1
    || (result.overlay_head_id !== null && !id(result.overlay_head_id, 'review-overlay'))
    || !Array.isArray(result.items) || result.items.length < 1 || result.items.length > 100) invalidResult();
  const batch = result.batch;
  const batchKeys = ['schema', 'selected_review_batch_id', 'mode', 'assessment_partition',
    'qualification_effect', 'request_id', 'request_fingerprint', 'ordinary_analysis_job_id',
    'result_package_receipt_id', 'source_bundle_id', 'analysis_run_id', 'analysis_snapshot_id',
    'candidate_source_audit_id', 'reviewer_id', 'created_at', 'items'];
  if (!exactKeys(batch, batchKeys)
    || batch.schema !== 'storylines-ordinary-selected-review-batch/1.0.0'
    || !id(batch.selected_review_batch_id, 'ordinary-selected-review-batch')
    || batch.ordinary_analysis_job_id !== selected.input.job_id
    || batch.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || batch.reviewer_id !== reviewer.reviewer_id
    || !['CALIBRATION', 'EXCEPTION'].includes(batch.mode)
    || batch.assessment_partition !== 'DEVELOPMENT' || batch.qualification_effect !== 'NONE'
    || !Array.isArray(batch.items) || batch.items.length !== result.items.length) invalidResult();
  const fingerprintBody = Object.fromEntries(Object.entries(batch)
    .filter(([key]) => !['selected_review_batch_id', 'request_fingerprint', 'created_at'].includes(key)));
  const { selected_review_batch_id: batchId, ...batchBody } = batch;
  if (batchId !== contentId('ordinary-selected-review-batch', batchBody)
    || batch.request_fingerprint !== contentId('ordinary-selected-review-request', fingerprintBody)
    || typeof batch.request_id !== 'string' || !UUID.test(batch.request_id)
    || !id(batch.result_package_receipt_id, 'ordinary-analysis-result-package-receipt')
    || !id(batch.source_bundle_id, 'local-source-bundle') || !id(batch.analysis_run_id, 'analysis-run')
    || !id(batch.candidate_source_audit_id, 'candidate-source-audit')
    || typeof batch.created_at !== 'string' || !Number.isFinite(Date.parse(batch.created_at))
    || new Date(batch.created_at).toISOString() !== batch.created_at) invalidResult();
  if (selected.method === 'readBatch') {
    if (batch.selected_review_batch_id !== selected.input.selected_review_batch_id) invalidResult();
  } else if (batch.request_id !== selected.input.request_id || batch.mode !== selected.input.mode
    || !isDeepStrictEqual(batch.items.map(item => item.candidate_id).sort(),
      [...selected.input.selected_candidate_ids].sort())) invalidResult();
  const seen = new Set();
  for (let index = 0; index < result.items.length; index++) {
    const item = result.items[index];
    const original = batch.items[index];
    if (!exactKeys(original, ['candidate_id', 'selected_revision_id', 'selected_value_id', 'evidence_span_ids'])
      || !exactKeys(item, ['candidate_id', 'concept_id', 'original_selected_revision_id',
        'original_selected_value_id', 'current_displayed_revision_id', 'current_displayed_value_id',
        'current_value', 'current_evidence_span_ids', 'current_review_state'])
      || !id(item.candidate_id, 'candidate') || item.candidate_id !== original.candidate_id
      || seen.has(item.candidate_id) || typeof item.concept_id !== 'string'
      || !/^[a-z][a-z0-9_.-]{0,127}$/.test(item.concept_id)
      || !id(original.selected_revision_id, 'revision')
      || item.original_selected_revision_id !== original.selected_revision_id
      || !id(original.selected_value_id, 'ordinary-draft-value')
      || item.original_selected_value_id !== original.selected_value_id
      || (!id(item.current_displayed_revision_id, 'revision')
        && !id(item.current_displayed_revision_id, 'reviewed-revision'))
      || item.current_displayed_value_id !== contentId('ordinary-draft-value', safeValue(item.current_value))
      || !['PROPOSED', 'ACCEPTED', 'REJECTED', 'DEFERRED'].includes(item.current_review_state)
      || !evidenceIds(original.evidence_span_ids) || !evidenceIds(item.current_evidence_span_ids)
      || (item.current_displayed_revision_id === item.original_selected_revision_id
        && (item.current_displayed_value_id !== item.original_selected_value_id
          || item.current_review_state !== 'PROPOSED'
          || !isDeepStrictEqual(item.current_evidence_span_ids, original.evidence_span_ids)))) invalidResult();
    seen.add(item.candidate_id);
  }
  return { selected_review_batch_id: batch.selected_review_batch_id,
    mode: batch.mode, assessment_partition: batch.assessment_partition,
    qualification_effect: batch.qualification_effect, store_version: result.store_version,
    overlay_head_id: result.overlay_head_id, items: result.items };
}

function publicDecision(envelope, input, reviewer) {
  const result = envelope.result;
  const replacement = input.revision_intent === 'REPLACE_TERMINAL';
  if (!exactKeys(result, ['decision_request_id', 'selected_review_batch_id', 'candidate_id',
    ...(replacement ? ['reconsideration_overlay'] : []), 'overlay'])
    || result.decision_request_id !== input.decision_request_id
    || result.selected_review_batch_id !== input.selected_review_batch_id
    || result.candidate_id !== input.candidate_id) invalidResult();
  const overlay = result.overlay;
  const reconsideration = replacement ? result.reconsideration_overlay : null;
  const keys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id', 'occurrence_id',
    'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id', 'evidence_span_ids', 'admission_set_id',
    'previous_overlay_head_id', 'decision', 'reviewed_value', 'reviewer_id', 'reviewed_at', 'reason',
    'replay_key', 'review_state'];
  if (!exactKeys(overlay, keys)) invalidResult();
  const reviewState = input.decision === 'DEFER' ? 'DEFERRED'
    : input.decision === 'REJECT' ? 'REJECTED' : 'ACCEPTED';
  if (overlay.analysis_snapshot_id !== envelope.analysis_snapshot_id
    || overlay.candidate_id !== input.candidate_id || overlay.reviewer_id !== reviewer.reviewer_id
    || overlay.prior_revision_id !== input.expected_displayed_revision_id
    || overlay.previous_overlay_head_id !== (replacement
      ? reconsideration?.review_overlay_id : input.expected_overlay_head_id)
    || overlay.decision !== input.decision || overlay.reason !== input.reason
    || overlay.review_state !== reviewState || !evidenceIds(overlay.evidence_span_ids)
    || !id(overlay.occurrence_id, 'occurrence') || typeof overlay.admission_set_id !== 'string'
    || !/^[a-f0-9]{64}$/.test(overlay.admission_set_id)
    || !id(overlay.evidence_span_id, 'evidence-span')
    || !overlay.evidence_span_ids.includes(overlay.evidence_span_id)
    || typeof overlay.reviewed_at !== 'string' || !Number.isFinite(Date.parse(overlay.reviewed_at))
    || new Date(overlay.reviewed_at).toISOString() !== overlay.reviewed_at) invalidResult();
  const replay = overlay.replay_key;
  if (!exactKeys(replay, ['evidence_span_id', 'admission_set_id', 'occurrence_context'])
    || replay.evidence_span_id !== overlay.evidence_span_id
    || replay.admission_set_id !== overlay.admission_set_id
    || !exactKeys(replay.occurrence_context,
      ['concept_id', 'relevant_actors', 'event_anchor', 'document_context'])) invalidResult();
  const context = replay.occurrence_context;
  if (typeof context.concept_id !== 'string' || !/^[a-z][a-z0-9_.-]{0,127}$/.test(context.concept_id)
    || !context.relevant_actors || typeof context.relevant_actors !== 'object' || Array.isArray(context.relevant_actors)
    || !exactKeys(context.document_context, ['document_id', 'source_unit_id'])
    || typeof context.document_context.document_id !== 'string'
    || !/^[a-f0-9]{64}$/.test(context.document_context.document_id)
    || !id(context.document_context.source_unit_id, 'source-unit')) invalidResult();
  safeValue(overlay.reviewed_value);
  if (input.decision === 'EDIT'
    ? !isDeepStrictEqual(overlay.reviewed_value, input.edited_value)
    : contentId('ordinary-draft-value', overlay.reviewed_value) !== input.expected_displayed_value_id) invalidResult();
  const { review_overlay_id: overlayId, review_state: omittedState, ...body } = overlay;
  void omittedState;
  const revision = { occurrence_id: overlay.occurrence_id, prior_revision_id: overlay.prior_revision_id,
    value: overlay.reviewed_value, evidence_span_id: overlay.evidence_span_id,
    evidence_span_ids: overlay.evidence_span_ids, review_state: overlay.review_state,
    reviewer_id: overlay.reviewer_id, reviewed_at: overlay.reviewed_at, reason: overlay.reason };
  if (overlayId !== contentId('review-overlay', body)
    || overlay.reviewed_revision_id !== contentId('reviewed-revision', revision)) invalidResult();
  let publicReconsideration = null;
  if (replacement) {
    const reconsiderationKeys = ['review_overlay_id', 'analysis_snapshot_id', 'candidate_id',
      'occurrence_id', 'prior_revision_id', 'reviewed_revision_id', 'evidence_span_id',
      'admission_set_id', 'previous_overlay_head_id', 'decision', 'review_state', 'reviewed_value',
      'reviewer_id', 'reviewed_at', 'reason', 'reconsidered_review_overlay_id', 'replay_key'];
    if (!exactKeys(reconsideration, reconsiderationKeys)
      || reconsideration.analysis_snapshot_id !== envelope.analysis_snapshot_id
      || reconsideration.candidate_id !== input.candidate_id
      || reconsideration.occurrence_id !== overlay.occurrence_id
      || reconsideration.prior_revision_id !== input.expected_displayed_revision_id
      || reconsideration.reviewed_revision_id !== input.expected_displayed_revision_id
      || reconsideration.evidence_span_id !== overlay.evidence_span_id
      || reconsideration.admission_set_id !== overlay.admission_set_id
      || reconsideration.previous_overlay_head_id !== input.expected_overlay_head_id
      || reconsideration.decision !== 'RECONSIDER' || reconsideration.review_state !== 'PROPOSED'
      || reconsideration.reviewer_id !== reviewer.reviewer_id
      || reconsideration.reviewed_at !== overlay.reviewed_at
      || reconsideration.reason !== 'Replaced by a later explicit selected-review decision.'
      || !id(reconsideration.reconsidered_review_overlay_id, 'review-overlay')
      || [reconsideration.review_overlay_id, overlay.review_overlay_id]
        .includes(reconsideration.reconsidered_review_overlay_id)
      || (input.decision !== 'EDIT'
        && !isDeepStrictEqual(reconsideration.reviewed_value, overlay.reviewed_value))
      || !isDeepStrictEqual(reconsideration.replay_key, overlay.replay_key)) invalidResult();
    safeValue(reconsideration.reviewed_value);
    const { review_overlay_id: reconsiderationId, ...reconsiderationBody } = reconsideration;
    if (reconsiderationId !== contentId('review-overlay', reconsiderationBody)
      || contentId('ordinary-draft-value', reconsideration.reviewed_value)
        !== input.expected_displayed_value_id) invalidResult();
    publicReconsideration = {
      review_overlay_id: reconsideration.review_overlay_id,
      reviewed_revision_id: reconsideration.reviewed_revision_id,
      review_state: reconsideration.review_state,
      decision: reconsideration.decision,
      reviewed_at: reconsideration.reviewed_at,
      reason: reconsideration.reason,
      reconsidered_review_overlay_id: reconsideration.reconsidered_review_overlay_id
    };
  }
  return { decision_request_id: result.decision_request_id,
    selected_review_batch_id: result.selected_review_batch_id, candidate_id: result.candidate_id,
    ...(replacement ? { reconsideration_overlay: publicReconsideration } : {}),
    overlay: { review_overlay_id: overlay.review_overlay_id, reviewed_revision_id: overlay.reviewed_revision_id,
      review_state: overlay.review_state, decision: overlay.decision, reviewed_value: overlay.reviewed_value,
      evidence_span_ids: overlay.evidence_span_ids, reviewed_at: overlay.reviewed_at, reason: overlay.reason } };
}

function createOrdinarySelectedReviewHandler({ env = process.env,
  runtimeProvider = () => require('./ordinary-selected-review-runtime').createOrdinarySelectedReviewRuntime({ env }) } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    const reject = (status, error) => res.status(status).json({ error });
    if (env.VERCEL_ENV === 'production'
      || (env.VERCEL_ENV !== 'preview' && env.NODE_ENV !== 'development')) {
      return reject(404, 'not_found');
    }
    try {
      const reviewer = authenticateReviewer(req, env);
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return reject(405, 'method_not_allowed');
      }
      let selected;
      if (req.method === 'GET') {
        try { selected = { method: 'readBatch', input: readInput(req.query ?? {}) }; }
        catch { return reject(400, 'invalid_request'); }
      } else {
        assertSameOriginWrite(req);
        if (typeof req.headers?.['content-type'] !== 'string'
          || !/^application\/json(?:\s*;[^\r\n]*)?$/i.test(req.headers['content-type'])) {
          return reject(415, 'json_required');
        }
        try {
          if (!exactKeys(copyData(req.query ?? {}), [])) throw new Error('INVALID_DATA');
          selected = writeInput(req.body);
        } catch { return reject(400, 'invalid_request'); }
      }
      const runtime = await runtimeProvider();
      const result = copyData(await runtime[selected.method](selected.input, reviewer));
      if (exactKeys(result, ['state']) && result.state === 'NOT_FOUND') return reject(404, 'analysis_not_found');
      if (exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_status', 'reason'])
        && result.state === 'PENDING' && result.ordinary_analysis_job_id === selected.input.job_id
        && ((result.reason === 'RESULT_NOT_DELIVERED' && result.analysis_status === 'READY')
          || (result.reason === 'ANALYSIS_NOT_READY'
            && ['QUEUED', 'RUNNING', 'PAUSED', 'RECOVERY_REQUIRED', 'FAILED'].includes(result.analysis_status)))) {
        return res.status(202).json(result);
      }
      if (exactKeys(result, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
        && result.state === 'READY' && result.ordinary_analysis_job_id === selected.input.job_id
        && id(result.analysis_snapshot_id, 'analysis-snapshot')) {
        return res.status(200).json({ ...result, result: selected.method === 'appendDecision'
          ? publicDecision(result, selected.input, reviewer) : publicGroup(result, selected, reviewer) });
      }
      return reject(503, 'selected_review_unavailable');
    } catch (error) {
      if (error?.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      if (error?.message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') return reject(403, 'cross_origin_forbidden');
      if (['STALE_OVERLAY_HEAD', 'PHASE1B_STORE_STALE_VERSION', 'SELECTED_REVIEW_DISPLAY_MISMATCH',
        'REVIEW_ITEM_ALREADY_DECIDED', 'SELECTED_REVIEW_REPLACEMENT_NOT_AVAILABLE']
        .includes(error?.message)) {
        return reject(409, 'review_changed');
      }
      if (['SELECTED_REVIEW_DECISION_IDEMPOTENCY_CONFLICT', 'SELECTED_REVIEW_BATCH_REQUEST_CONFLICT']
        .includes(error?.message)) return reject(409, 'request_conflict');
      if (error?.message === 'SELECTED_REVIEW_BATCH_OVERLAP') return reject(409, 'selection_conflict');
      if (['SELECTED_REVIEW_BATCH_REVIEWER_MISMATCH', 'SELECTED_REVIEW_BATCH_NOT_FOUND',
        'SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND']
        .includes(error?.message)) return reject(404, 'review_not_found');
      return reject(503, 'selected_review_unavailable');
    }
  };
}

module.exports = { createOrdinarySelectedReviewHandler };
