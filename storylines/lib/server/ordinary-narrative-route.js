'use strict';

const { authenticateReviewer, assertSameOriginWrite } = require('./phase1b-review-route');
const { assertNarrativeSupportView } = require('../client/narrative-support-view');

const MAX_REQUEST_BYTES = 128 * 1024;
const MAX_RESULT_BYTES = 2 * 1024 * 1024;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const RELEASE_ID = /^storyline-release:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const NARRATIVE_REVISION_ID = /^narrative-revision:[a-f0-9]{64}$/;
const NARRATIVE_ASSERTION_ID = /^narrative-assertion:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const FACT_REVISION_ID = /^(?:revision|reviewed-revision|lawyer-authored-revision):[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}
function matches(pattern, value) { return typeof value === 'string' && pattern.test(value); }
function isoTime(value) {
  if (typeof value !== 'string') return false;
  const parsed = new Date(value);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString() === value;
}
function copyData(value, maximumBytes = MAX_REQUEST_BYTES) {
  let nodes = 0;
  const seen = new Set();
  function check(data, depth) {
    if (++nodes > 50000 || depth > 32) throw new Error('INVALID_DATA');
    if (data === null || ['string', 'boolean'].includes(typeof data)) return;
    if (typeof data === 'number' && Number.isFinite(data)) return;
    if (!data || typeof data !== 'object' || seen.has(data)) throw new Error('INVALID_DATA');
    const array = Array.isArray(data);
    const prototype = Object.getPrototypeOf(data);
    if (array ? prototype !== Array.prototype : ![Object.prototype, null].includes(prototype)) {
      throw new Error('INVALID_DATA');
    }
    const keys = Reflect.ownKeys(data);
    const descriptors = Object.getOwnPropertyDescriptors(data);
    if (keys.some(key => typeof key !== 'string')
      || (array && keys.length !== data.length + 1)) throw new Error('INVALID_DATA');
    seen.add(data);
    for (const key of keys) {
      if (array && key === 'length') continue;
      const descriptor = descriptors[key];
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')
        || (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= data.length))) {
        throw new Error('INVALID_DATA');
      }
      check(descriptor.value, depth + 1);
    }
    seen.delete(data);
  }
  check(value, 0);
  const encoded = JSON.stringify(value);
  if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'utf8') > maximumBytes) {
    throw new Error('INVALID_DATA');
  }
  return JSON.parse(encoded);
}

function readInput(query) {
  const input = copyData(query);
  if (input?.view === 'support') {
    if (!exactKeys(input, ['job_id', 'storyline_release_id', 'narrative_revision_id', 'view'])
      || !matches(JOB_ID, input.job_id) || !matches(RELEASE_ID, input.storyline_release_id)
      || !matches(NARRATIVE_REVISION_ID, input.narrative_revision_id)) throw new Error('INVALID_DATA');
    delete input.view;
    return { method: 'readNarrativeSupport', input };
  }
  const status = input?.view === 'generation_status';
  if (!exactKeys(input, ['job_id', 'storyline_release_id', ...(status ? ['view'] : [])])
    || !matches(JOB_ID, input.job_id) || !matches(RELEASE_ID, input.storyline_release_id)) {
    throw new Error('INVALID_DATA');
  }
  if (status) delete input.view;
  return { method: status ? 'getNarrativeGenerationStatus' : 'readNarrative', input };
}

function writeInput(body) {
  const input = copyData(body);
  const generate = input?.action === 'generate_narrative';
  if (generate) {
    if (!exactKeys(input, ['action', 'job_id', 'storyline_release_id', 'operation_id',
      'expected_narrative_head_id']) || !matches(JOB_ID, input.job_id)
      || !matches(RELEASE_ID, input.storyline_release_id)
      || !matches(UUID_V4, input.operation_id)
      || (input.expected_narrative_head_id !== null
        && !matches(NARRATIVE_REVISION_ID, input.expected_narrative_head_id))) {
      throw new Error('INVALID_DATA');
    }
    const { action, ...selected } = input;
    void action;
    return { method: 'prepareNarrativeGeneration', input: selected };
  }
  const edit = input?.action === 'edit_narrative';
  const keys = ['action', 'job_id', 'storyline_release_id', 'request_id',
    'expected_narrative_head_id', 'parent_narrative_revision_id', ...(edit ? ['assertions'] : [])];
  if (!['edit_narrative', 'accept_narrative'].includes(input?.action)
    || !exactKeys(input, keys) || !matches(JOB_ID, input.job_id)
    || !matches(RELEASE_ID, input.storyline_release_id)
    || !matches(UUID_V4, input.request_id)
    || !matches(NARRATIVE_REVISION_ID, input.expected_narrative_head_id)
    || !matches(NARRATIVE_REVISION_ID, input.parent_narrative_revision_id)
    || input.parent_narrative_revision_id !== input.expected_narrative_head_id
    || (edit && !Array.isArray(input.assertions))) throw new Error('INVALID_DATA');
  const { action, ...selected } = input;
  return { method: edit ? 'editNarrative' : 'acceptNarrative', input: selected };
}

function publicGenerationStatus(envelope, input) {
  if (exactKeys(envelope, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    && envelope.state === 'UNAVAILABLE' && envelope.ordinary_analysis_job_id === input.job_id
    && envelope.analysis_snapshot_id === null && envelope.result === null) return envelope;
  const result = envelope.result;
  if (!exactKeys(envelope, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || envelope.state !== 'READY' || envelope.ordinary_analysis_job_id !== input.job_id
    || !matches(SNAPSHOT_ID, envelope.analysis_snapshot_id)
    || !exactKeys(result, ['schema', 'narrative_generation_job_id', 'status', 'version',
      'created_at', 'updated_at', 'narrative_revision_id'])
    || result.schema !== 'storylines-ordinary-narrative-generation-status/1.0.0'
    || !['NOT_RUN', 'NO_ELIGIBLE_FACTS', 'QUEUED', 'RUNNING', 'READY', 'FAILED', 'RECOVERY_REQUIRED']
      .includes(result.status) || !Number.isSafeInteger(result.version) || result.version < 0
    || (['NOT_RUN', 'NO_ELIGIBLE_FACTS'].includes(result.status)
      ? result.narrative_generation_job_id !== null
      || result.version !== 0 || result.created_at !== null || result.updated_at !== null
      || result.narrative_revision_id !== null
      : !matches(/^ordinary-narrative-generation-job:[a-f0-9]{64}$/,
        result.narrative_generation_job_id)
        || ![result.created_at, result.updated_at].every(isoTime)
        || Date.parse(result.updated_at) < Date.parse(result.created_at)
        || (result.status === 'READY'
          ? !matches(NARRATIVE_REVISION_ID, result.narrative_revision_id)
          : result.narrative_revision_id !== null))) throw new Error('INVALID_RESULT');
  return copyData(envelope, MAX_RESULT_BYTES);
}

function validateAssertions(assertions) {
  if (!Array.isArray(assertions) || assertions.length < 1 || assertions.length > 80) {
    throw new Error('INVALID_RESULT');
  }
  const assertionIds = new Set();
  for (const assertion of assertions) {
    if (!exactKeys(assertion, ['assertion_id', 'text', 'references'])
      || !matches(NARRATIVE_ASSERTION_ID, assertion.assertion_id)
      || assertionIds.has(assertion.assertion_id) || typeof assertion.text !== 'string'
      || assertion.text.trim().length === 0 || assertion.text.length > 1500
      || !Array.isArray(assertion.references) || assertion.references.length < 1) {
      throw new Error('INVALID_RESULT');
    }
    assertionIds.add(assertion.assertion_id);
    const occurrenceIds = new Set();
    for (const reference of assertion.references) {
      if (!exactKeys(reference, ['occurrence_id', 'revision_id', 'evidence_span_ids'])
        || !matches(OCCURRENCE_ID, reference.occurrence_id)
        || occurrenceIds.has(reference.occurrence_id)
        || !matches(FACT_REVISION_ID, reference.revision_id)
        || !Array.isArray(reference.evidence_span_ids)
        || reference.evidence_span_ids.length < 1
        || reference.evidence_span_ids.some(id => !matches(EVIDENCE_ID, id))
        || new Set(reference.evidence_span_ids).size !== reference.evidence_span_ids.length) {
        throw new Error('INVALID_RESULT');
      }
      occurrenceIds.add(reference.occurrence_id);
    }
  }
}

function publicNarrative(envelope, input) {
  const result = envelope.result;
  if (!exactKeys(envelope, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
    || envelope.state !== 'READY' || envelope.ordinary_analysis_job_id !== input.job_id
    || !matches(SNAPSHOT_ID, envelope.analysis_snapshot_id)
    || !exactKeys(result, ['schema', 'storyline_release_id', 'transaction_id',
      'narrative_head_id', 'revisions'])
    || result.schema !== 'storylines-ordinary-narrative/1.0.0'
    || result.storyline_release_id !== input.storyline_release_id
    || !matches(/^[a-f0-9]{64}$/, result.transaction_id)
    || (result.narrative_head_id !== null
      && !matches(NARRATIVE_REVISION_ID, result.narrative_head_id))
    || !Array.isArray(result.revisions)) throw new Error('INVALID_RESULT');
  const revisionIds = new Set();
  let parent = null;
  for (const revision of result.revisions) {
    if (!exactKeys(revision, ['narrative_revision_id', 'parent_narrative_revision_id',
      'revision_kind', 'support_status', 'recorded_at', 'assertions'])
      || !matches(NARRATIVE_REVISION_ID, revision.narrative_revision_id)
      || revisionIds.has(revision.narrative_revision_id)
      || revision.parent_narrative_revision_id !== parent
      || !['GENERATED', 'EDITED', 'ACCEPTED'].includes(revision.revision_kind)
      || (parent === null && revision.revision_kind !== 'GENERATED')
      || revision.support_status !== (revision.revision_kind === 'ACCEPTED'
        ? 'HUMAN_REVIEWED' : 'DRAFT') || !isoTime(revision.recorded_at)) {
      throw new Error('INVALID_RESULT');
    }
    validateAssertions(revision.assertions);
    revisionIds.add(revision.narrative_revision_id);
    parent = revision.narrative_revision_id;
  }
  if ((result.revisions.length === 0 && result.narrative_head_id !== null)
    || (result.revisions.length > 0 && result.narrative_head_id !== parent)) {
    throw new Error('INVALID_RESULT');
  }
  return copyData({ schema: result.schema, job_id: input.job_id,
    storyline_release_id: result.storyline_release_id,
    analysis_snapshot_id: envelope.analysis_snapshot_id,
    transaction_id: result.transaction_id, narrative_head_id: result.narrative_head_id,
    revisions: result.revisions }, MAX_RESULT_BYTES);
}

function createOrdinaryNarrativeHandler({ env = process.env,
  runtimeProvider = () => require('./ordinary-selected-review-runtime')
    .createOrdinarySelectedReviewRuntime({ env }) } = {}) {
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
        try { selected = readInput(req.query ?? {}); }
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
      const envelope = copyData(await runtime[selected.method](selected.input, reviewer),
        MAX_RESULT_BYTES);
      if (exactKeys(envelope, ['state']) && envelope.state === 'NOT_FOUND') {
        return reject(404, 'analysis_not_found');
      }
      if (exactKeys(envelope, ['state', 'ordinary_analysis_job_id', 'analysis_status', 'reason'])
        && envelope.state === 'PENDING'
        && envelope.ordinary_analysis_job_id === selected.input.job_id
        && ((envelope.reason === 'RESULT_NOT_DELIVERED' && envelope.analysis_status === 'READY')
          || (envelope.reason === 'ANALYSIS_NOT_READY'
            && ['QUEUED', 'RUNNING', 'PAUSED', 'RECOVERY_REQUIRED', 'FAILED']
              .includes(envelope.analysis_status)))) return res.status(202).json(envelope);
      if (['getNarrativeGenerationStatus', 'prepareNarrativeGeneration']
        .includes(selected.method)) {
        return res.status(200).json(publicGenerationStatus(envelope, selected.input));
      }
      if (selected.method === 'readNarrativeSupport') {
        if (!exactKeys(envelope, ['state', 'ordinary_analysis_job_id', 'analysis_snapshot_id', 'result'])
          || envelope.state !== 'READY' || envelope.ordinary_analysis_job_id !== selected.input.job_id
          || !matches(SNAPSHOT_ID, envelope.analysis_snapshot_id)) throw new Error('INVALID_RESULT');
        return res.status(200).json(assertNarrativeSupportView(envelope.result, selected.input));
      }
      return res.status(200).json(publicNarrative(envelope, selected.input));
    } catch (error) {
      if (error?.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      if (error?.message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') {
        return reject(403, 'cross_origin_forbidden');
      }
      if (['NARRATIVE_HEAD_STALE', 'PHASE1B_STORE_STALE_VERSION']
        .includes(error?.message)) return reject(409, 'narrative_changed');
      if (error?.message === 'NARRATIVE_REQUEST_ID_CONFLICT') {
        return reject(409, 'request_conflict');
      }
      if (['NARRATIVE_ASSERTIONS_INVALID', 'NARRATIVE_COMMAND_INVALID',
        'NARRATIVE_PLAIN_DATA_INVALID'].includes(error?.message)) {
        return reject(422, 'narrative_not_accepted');
      }
      if (error?.message === 'ORDINARY_SELECTED_REVIEW_RUNTIME_NARRATIVE_RELEASE_MISMATCH') {
        return reject(404, 'narrative_not_found');
      }
      if (error?.message === 'ORDINARY_SELECTED_REVIEW_RUNTIME_NARRATIVE_GENERATION_DISABLED') {
        return reject(503, 'narrative_generation_unavailable');
      }
      if (error?.message
        === 'ORDINARY_SELECTED_REVIEW_RUNTIME_NARRATIVE_GENERATION_NO_ELIGIBLE_FACTS') {
        return reject(422, 'narrative_generation_no_eligible_facts');
      }
      return reject(503, 'narrative_unavailable');
    }
  };
}

module.exports = { createOrdinaryNarrativeHandler };
