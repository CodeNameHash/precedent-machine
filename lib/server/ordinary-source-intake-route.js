'use strict';

const { authenticateReviewer, assertSameOriginWrite } = require('./phase1b-review-route');
const { assertOrdinarySourceIntakePublicRequest }
  = require('../storylines/ordinary-source-intake-request');
const { OUTCOME_CODES } = require('../storylines/ordinary-source-intake-job');
const { contentId } = require('../storylines/phase0-analysis');
const { createOrdinarySourceIntakeRuntime } = require('./ordinary-source-intake-runtime');

const INTAKE_ID = /^ordinary-source-intake:[a-f0-9]{64}$/;
const ANALYSIS_JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const SELECTION_REVISION = /^ordinary-source-selection-revision:[a-f0-9]{64}$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const VALIDATION_NONCE = '00000000-0000-4000-8000-000000000000';
const VALIDATION_URL = 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm';
const VERSIONS = new Map([
  ['QUEUED', [0]], ['FETCH_RESERVED', [1]], ['RECOVERY_REQUIRED', [2]],
  ['SOURCE_UNSUPPORTED', [2, 3]], ['FAILED', [2, 3]], ['ANALYSIS_ENQUEUED', [2, 3]]
]);

function invalidResult() { throw new Error('ORDINARY_SOURCE_INTAKE_PUBLIC_RESULT_INVALID'); }
function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => dataProperty(value, key));
}
function closedArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!dataProperty(value, index)) return false;
  }
  return true;
}
function timestamp(value) {
  return typeof value === 'string' && TIMESTAMP.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function validatePublicChoice(sourceSelectionKey, sourceUrl) {
  assertOrdinarySourceIntakePublicRequest({ source_selection_key: sourceSelectionKey,
    source_url: sourceUrl, request_nonce: VALIDATION_NONCE });
}
function publicSelections(rows) {
  if (!closedArray(rows) || rows.length < 1 || rows.length > 100) invalidResult();
  const keys = new Set();
  for (const row of rows) {
    if (!exactKeys(row, ['source_selection_key', 'label', 'source_role', 'expected_source_roles',
      'selection_revision'])
      || typeof row.label !== 'string' || row.label.trim().length === 0
      || row.label.length > 160 || /[\u0000-\u001f\u007f]/u.test(row.label)
      || typeof row.source_role !== 'string' || !ROLE.test(row.source_role)
      || !closedArray(row.expected_source_roles)
      || row.expected_source_roles.length < 1 || row.expected_source_roles.length > 100
      || row.expected_source_roles.some(role => typeof role !== 'string' || !ROLE.test(role))
      || new Set(row.expected_source_roles).size !== row.expected_source_roles.length
      || !row.expected_source_roles.includes(row.source_role)
      || typeof row.selection_revision !== 'string'
      || !SELECTION_REVISION.test(row.selection_revision)
      || keys.has(row.source_selection_key)) invalidResult();
    validatePublicChoice(row.source_selection_key, VALIDATION_URL);
    keys.add(row.source_selection_key);
  }
  return structuredClone(rows);
}
function publicIntake(job) {
  if (!job || typeof job !== 'object' || !dataProperty(job, 'status')) invalidResult();
  const keys = ['ordinary_source_intake_id', 'source_selection_key', 'source_url', 'status',
    'version', 'created_at', 'updated_at', 'outcome'];
  if (Object.hasOwn(job, 'selection_revision')) keys.push('selection_revision');
  if (job.status === 'ANALYSIS_ENQUEUED') keys.push('analysis_job_id');
  if (!exactKeys(job, keys) || typeof job.ordinary_source_intake_id !== 'string'
    || !INTAKE_ID.test(job.ordinary_source_intake_id)
    || !Number.isSafeInteger(job.version) || !VERSIONS.get(job.status)?.includes(job.version)
    || !timestamp(job.created_at) || !timestamp(job.updated_at)
    || job.updated_at < job.created_at
    || (job.status === 'QUEUED' && job.updated_at !== job.created_at)) invalidResult();
  validatePublicChoice(job.source_selection_key, job.source_url);
  if (Object.hasOwn(job, 'selection_revision')
    && (typeof job.selection_revision !== 'string'
      || !SELECTION_REVISION.test(job.selection_revision))) invalidResult();
  if (['QUEUED', 'FETCH_RESERVED', 'ANALYSIS_ENQUEUED'].includes(job.status)) {
    if (job.outcome !== null) invalidResult();
  } else if (!exactKeys(job.outcome, ['code']) || typeof job.outcome.code !== 'string'
    || !OUTCOME_CODES[job.status].includes(job.outcome.code)) invalidResult();
  if (job.status === 'ANALYSIS_ENQUEUED'
    && (typeof job.analysis_job_id !== 'string' || !ANALYSIS_JOB_ID.test(job.analysis_job_id))) {
    invalidResult();
  }
  return structuredClone(job);
}

function createOrdinarySourceIntakeHandler({ env = process.env,
  runtimeProvider = () => createOrdinarySourceIntakeRuntime({ env }) } = {}) {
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
      authenticateReviewer(req, env);
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return reject(405, 'method_not_allowed');
      }
      const query = req.query === undefined ? {} : req.query;
      if (req.method === 'GET') {
        if (!exactKeys(query, []) && (!exactKeys(query, ['intake_id'])
          || typeof query.intake_id !== 'string' || !INTAKE_ID.test(query.intake_id))) {
          return reject(400, 'invalid_request');
        }
        const intakeId = Object.hasOwn(query, 'intake_id') ? query.intake_id : undefined;
        const runtime = await runtimeProvider();
        if (intakeId === undefined) {
          return res.status(200).json({ selections: publicSelections(await runtime.listSelections()) });
        }
        const job = await runtime.read(intakeId);
        if (job === null) return reject(404, 'intake_not_found');
        const result = publicIntake(job);
        if (result.ordinary_source_intake_id !== intakeId) invalidResult();
        return res.status(200).json(result);
      }
      assertSameOriginWrite(req);
      if (!exactKeys(query, [])) return reject(400, 'invalid_request');
      if (typeof req.headers?.['content-type'] !== 'string'
        || !/^application\/json(?:\s*;[^\r\n]*)?$/i.test(req.headers['content-type'])) {
        return reject(415, 'json_required');
      }
      let request;
      try {
        assertOrdinarySourceIntakePublicRequest(req.body);
        request = Object.freeze(structuredClone(req.body));
        assertOrdinarySourceIntakePublicRequest(request);
      } catch { return reject(400, 'invalid_request'); }
      const expectedId = contentId('ordinary-source-intake', { request_nonce: request.request_nonce });
      const runtime = await runtimeProvider();
      const result = publicIntake(await runtime.enqueue(request));
      if (result.ordinary_source_intake_id !== expectedId
        || result.source_selection_key !== request.source_selection_key
        || result.source_url !== request.source_url
        || Object.hasOwn(result, 'selection_revision') !== Object.hasOwn(request, 'selection_revision')
        || (Object.hasOwn(request, 'selection_revision')
          && result.selection_revision !== request.selection_revision)) invalidResult();
      return res.status(202).json(result);
    } catch (error) {
      if (error?.message === 'PHASE1B_AUTH_REQUIRED') {
        res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
        return reject(401, 'authentication_required');
      }
      if (error?.message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') return reject(403, 'cross_origin_forbidden');
      if (error?.message === 'ORDINARY_SOURCE_INTAKE_SELECTION_UNKNOWN') return reject(422, 'selection_unavailable');
      if (error?.message === 'ORDINARY_SOURCE_INTAKE_SELECTION_REVISION_MISMATCH') {
        return reject(409, 'selection_changed');
      }
      if (error?.message === 'ORDINARY_SOURCE_INTAKE_COORDINATOR_REQUEST_REBOUND') {
        return reject(409, 'request_changed');
      }
      if (error?.message === 'ORDINARY_SOURCE_INTAKE_COORDINATOR_SELECTION_REVISION_REQUIRED') {
        return reject(409, 'selection_changed');
      }
      return reject(503, 'source_intakes_unavailable');
    }
  };
}

module.exports = { createOrdinarySourceIntakeHandler };
