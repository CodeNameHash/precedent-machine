'use strict';

const { assertOrdinarySourceIntakePublicRequest }
  = require('../storylines/ordinary-source-intake-public-request');
const { loadRecoveryChain, clearConfirmedRecoveryIntent, loadOrdinaryDraftPage,
  assertOrdinaryDraftPageMatchesJob, statusMessage }
  = require('./ordinary-analysis-client');

const STORAGE_KEY = 'storylines:ordinary-source-intake-request:v1';
const STORAGE_SCHEMA = 'storylines-ordinary-source-intake-browser-request/1.0.0';
const STORAGE_SCHEMA_V1_1 = 'storylines-ordinary-source-intake-browser-request/1.1.0';
const MAX_POLLS = 40;
const INTAKE_ID = /^ordinary-source-intake:[a-f0-9]{64}$/;
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const SELECTION_REVISION = /^ordinary-source-selection-revision:[a-f0-9]{64}$/;
const SAMPLE_NONCE = '00000000-0000-4000-8000-000000000000';
const SAMPLE_URL = 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm';
const VERSIONS = { QUEUED: [0], FETCH_RESERVED: [1], RECOVERY_REQUIRED: [2],
  FAILED: [2, 3], SOURCE_UNSUPPORTED: [2, 3], ANALYSIS_ENQUEUED: [2, 3] };
const OUTCOMES = { SOURCE_UNSUPPORTED: ['SOURCE_UNSUPPORTED'],
  FAILED: ['SOURCE_REFUSED', 'BINDING_DRIFT', 'PREPARATION_FAILED'],
  RECOVERY_REQUIRED: ['FETCH_UNCERTAIN', 'LEASE_EXPIRED', 'SAVED_STATE_UNCERTAIN'] };

function fail(code) { throw new Error(`ORDINARY_SOURCE_INTAKE_BROWSER_${code}`); }
function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}
function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));
}
function closedArray(value, max = 100) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) if (!dataProperty(value, index)) return false;
  return true;
}
function publicRequest(request) {
  return { source_selection_key: request.source_selection_key, source_url: request.source_url,
    request_nonce: request.request_nonce,
    ...(Object.hasOwn(request, 'selection_revision')
      ? { selection_revision: request.selection_revision } : {}) };
}
function assertStored(value) {
  const legacy = exactKeys(value,
    ['schema', 'source_selection_key', 'source_url', 'request_nonce', 'intake_id']);
  const revised = exactKeys(value,
    ['schema', 'source_selection_key', 'source_url', 'request_nonce', 'selection_revision', 'intake_id']);
  if ((!legacy && !revised) || (legacy ? value.schema !== STORAGE_SCHEMA : value.schema !== STORAGE_SCHEMA_V1_1)
    || (revised && (typeof value.selection_revision !== 'string'
      || !SELECTION_REVISION.test(value.selection_revision))) || (value.intake_id !== null
      && (typeof value.intake_id !== 'string' || !INTAKE_ID.test(value.intake_id)))) fail('STATE_INVALID');
  try { assertOrdinarySourceIntakePublicRequest(publicRequest(value)); } catch { fail('STATE_INVALID'); }
  return value;
}
function parseStoredIntakeRequest(text) {
  let value;
  try { value = JSON.parse(text); } catch { fail('STATE_INVALID'); }
  return assertStored(value);
}
function getBrowserStorage(browser = globalThis.window) {
  try {
    const storage = browser.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
      || typeof storage.removeItem !== 'function') throw new Error();
    return storage;
  } catch { fail('STORAGE_READ_FAILED'); }
}
function readStoredIntakeRequest(storage) {
  let text;
  try { text = storage.getItem(STORAGE_KEY); } catch { fail('STORAGE_READ_FAILED'); }
  return text === null ? null : parseStoredIntakeRequest(text);
}
function persist(storage, value) {
  assertStored(value);
  try { storage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { fail('STORAGE_WRITE_FAILED'); }
  return value;
}
function persistNewIntakeRequest(storage, fields, nonceFactory = () => globalThis.crypto.randomUUID()) {
  if (!exactKeys(fields, ['source_selection_key', 'source_url', 'selection_revision'])) fail('INPUT_INVALID');
  try { assertOrdinarySourceIntakePublicRequest({ ...fields, request_nonce: SAMPLE_NONCE }); }
  catch { fail('INPUT_INVALID'); }
  let nonce;
  try { nonce = nonceFactory(); } catch { fail('IDENTITY_UNAVAILABLE'); }
  return persist(storage, { schema: STORAGE_SCHEMA_V1_1, ...fields, request_nonce: nonce, intake_id: null });
}
function removeStoredIntakeRequest(storage) {
  try { storage.removeItem(STORAGE_KEY); } catch { fail('STORAGE_REMOVE_FAILED'); }
}
function assertStillSaved(storage, request) {
  const current = readStoredIntakeRequest(storage);
  if (!current || current.request_nonce !== request.request_nonce
    || current.source_selection_key !== request.source_selection_key
    || current.source_url !== request.source_url
    || current.selection_revision !== request.selection_revision
    || (current.intake_id !== null && current.intake_id !== request.intake_id)) fail('STATE_CHANGED');
}
async function deriveIntakeId(request, cryptoProvider = globalThis.crypto) {
  assertOrdinarySourceIntakePublicRequest(request);
  try {
    const bytes = new TextEncoder().encode(JSON.stringify({ request_nonce: request.request_nonce }));
    const digest = new Uint8Array(await cryptoProvider.subtle.digest('SHA-256', bytes));
    if (digest.length !== 32) throw new Error();
    return `ordinary-source-intake:${Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')}`;
  } catch { fail('IDENTITY_UNAVAILABLE'); }
}
function sourceChoicesResponse(body) {
  if (!exactKeys(body, ['selections']) || !closedArray(body.selections) || body.selections.length === 0) {
    fail('CHOICES_INVALID');
  }
  const seen = new Set();
  for (const row of body.selections) {
    if (!exactKeys(row, ['source_selection_key', 'label', 'source_role', 'expected_source_roles',
      'selection_revision'])
      || typeof row.label !== 'string' || !row.label.trim() || row.label.length > 160
      || /[\u0000-\u001f\u007f]/u.test(row.label) || typeof row.source_role !== 'string'
      || !ROLE.test(row.source_role) || !closedArray(row.expected_source_roles)
      || row.expected_source_roles.length === 0
      || row.expected_source_roles.some(role => typeof role !== 'string' || !ROLE.test(role))
      || new Set(row.expected_source_roles).size !== row.expected_source_roles.length
      || !row.expected_source_roles.includes(row.source_role)
      || typeof row.selection_revision !== 'string'
      || !SELECTION_REVISION.test(row.selection_revision) || seen.has(row.source_selection_key)) {
      fail('CHOICES_INVALID');
    }
    try { assertOrdinarySourceIntakePublicRequest({ source_selection_key: row.source_selection_key,
      source_url: SAMPLE_URL, request_nonce: SAMPLE_NONCE }); } catch { fail('CHOICES_INVALID'); }
    seen.add(row.source_selection_key);
  }
  return structuredClone(body.selections);
}
function timestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function intakeResponse(body, request, expectedId) {
  if (!body || typeof body !== 'object' || !dataProperty(body, 'status')) fail('RESPONSE_INVALID');
  const keys = ['ordinary_source_intake_id', 'source_selection_key', 'source_url', 'status',
    'version', 'created_at', 'updated_at', 'outcome'];
  if (Object.hasOwn(request, 'selection_revision')) keys.push('selection_revision');
  if (body.status === 'ANALYSIS_ENQUEUED') keys.push('analysis_job_id');
  if (!exactKeys(body, keys) || body.ordinary_source_intake_id !== expectedId
    || body.source_selection_key !== request.source_selection_key || body.source_url !== request.source_url
    || (Object.hasOwn(request, 'selection_revision')
      && body.selection_revision !== request.selection_revision)
    || typeof body.status !== 'string' || !Object.hasOwn(VERSIONS, body.status)
    || !Number.isSafeInteger(body.version) || !VERSIONS[body.status].includes(body.version)
    || !timestamp(body.created_at) || !timestamp(body.updated_at) || body.updated_at < body.created_at
    || (body.status === 'QUEUED' && body.created_at !== body.updated_at)) fail('RESPONSE_INVALID');
  if (Object.hasOwn(OUTCOMES, body.status)) {
    if (!exactKeys(body.outcome, ['code']) || typeof body.outcome.code !== 'string'
      || !OUTCOMES[body.status].some(code => body.outcome.code === `ORDINARY_SOURCE_INTAKE_${code}`)) {
      fail('RESPONSE_INVALID');
    }
  } else if (body.outcome !== null) fail('RESPONSE_INVALID');
  if (body.status === 'ANALYSIS_ENQUEUED'
    && (typeof body.analysis_job_id !== 'string' || !JOB_ID.test(body.analysis_job_id))) fail('RESPONSE_INVALID');
  return structuredClone(body);
}
function assertCurrent(signal) { if (signal?.aborted) fail('CANCELLED'); }

function createIntakeFetcher({ fetcher = globalThis.fetch, signal, timeout_ms: timeoutMs = 15000 } = {}) {
  if (typeof fetcher !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1
    || timeoutMs > 30000) fail('REQUEST_INVALID');
  return async (url, options = {}) => {
    assertCurrent(signal);
    const controller = new AbortController();
    let timer;
    let abort;
    const interrupted = new Promise((resolve, reject) => {
      abort = () => { controller.abort(); reject(new Error('ORDINARY_SOURCE_INTAKE_BROWSER_CANCELLED')); };
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => {
        controller.abort(); reject(new Error('ORDINARY_SOURCE_INTAKE_BROWSER_REQUEST_UNAVAILABLE'));
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([(async () => {
        const value = await fetcher(url, { ...options, signal: controller.signal });
        const body = await value.json();
        return { status: value.status, ok: value.ok, json: async () => body };
      })(), interrupted]);
      assertCurrent(signal);
      return response;
    } catch {
      assertCurrent(signal);
      fail('REQUEST_UNAVAILABLE');
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
    }
  };
}
function intakeStatusMessage(intake) {
  if (intake?.status === 'QUEUED') return 'Waiting to read the filing.';
  if (intake?.status === 'FETCH_RESERVED') return 'Reading and saving the filing.';
  if (intake?.status === 'SOURCE_UNSUPPORTED') return 'This filing is not supported yet.';
  if (intake?.status === 'RECOVERY_REQUIRED') return 'Recovery is needed before this request can continue.';
  if (intake?.status === 'FAILED') return 'The filing could not be prepared. No analysis result is available.';
  if (intake?.status === 'ANALYSIS_ENQUEUED') return 'Filing saved. Waiting for analysis.';
  return 'Ready to start.';
}
async function pollIntakeRequest(request, { storage, fetcher = globalThis.fetch,
  cryptoProvider = globalThis.crypto, signal, timeout_ms: timeoutMs = 15000 } = {}) {
  const saved = structuredClone(assertStored(request));
  const expectedId = await deriveIntakeId(publicRequest(saved), cryptoProvider);
  assertCurrent(signal);
  if (saved.intake_id !== null && saved.intake_id !== expectedId) fail('STATE_INVALID');
  const boundedFetch = createIntakeFetcher({ fetcher, signal, timeout_ms: timeoutMs });
  const initial = saved.intake_id === null;
  if (initial) assertStillSaved(storage, saved);
  let response = await boundedFetch(initial ? '/api/storylines/source-intakes'
    : `/api/storylines/source-intakes?intake_id=${encodeURIComponent(expectedId)}`,
  initial ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(publicRequest(saved)) } : { credentials: 'same-origin' });
  let expectedStatus = initial ? 202 : 200;
  if (initial && response.status === 422) {
    try {
      response = await boundedFetch(`/api/storylines/source-intakes?intake_id=${encodeURIComponent(expectedId)}`,
        { credentials: 'same-origin' });
    } catch { assertCurrent(signal); fail('SELECTION_UNAVAILABLE'); }
    if (response.status !== 200) fail('SELECTION_UNAVAILABLE');
    expectedStatus = 200;
  }
  if (initial && response.status === 409) {
    const conflict = await response.json();
    if (exactKeys(conflict, ['error']) && conflict.error === 'selection_changed') fail('SELECTION_CHANGED');
    if (exactKeys(conflict, ['error']) && conflict.error === 'request_changed') fail('REQUEST_CHANGED');
    fail('SUBMISSION_UNCERTAIN');
  }
  if (response.status !== expectedStatus) {
    fail(initial ? 'SUBMISSION_UNCERTAIN' : 'PROGRESS_UNAVAILABLE');
  }
  const intake = intakeResponse(await response.json(), saved, expectedId);
  assertCurrent(signal);
  if (initial) assertStillSaved(storage, { ...saved, intake_id: expectedId });
  const next = initial ? persist(storage, { ...saved, intake_id: expectedId }) : saved;
  const result = { request: next, intake, analysisJob: null, recoveryHistory: [], draftPage: null,
    again: ['QUEUED', 'FETCH_RESERVED'].includes(intake.status), message: intakeStatusMessage(intake) };
  if (initial) {
    result.again ||= intake.status === 'ANALYSIS_ENQUEUED';
    return result;
  }
  if (intake.status !== 'ANALYSIS_ENQUEUED') return result;
  const chain = await loadRecoveryChain({ root_job_id: intake.analysis_job_id,
    selection_key: `intake/${expectedId.split(':')[1]}` }, boundedFetch);
  clearConfirmedRecoveryIntent(storage, expectedId, chain);
  const job = chain[chain.length - 1];
  assertCurrent(signal);
  result.analysisJob = job;
  result.recoveryHistory = chain;
  result.message = statusMessage(job);
  result.again = ['QUEUED', 'RUNNING', 'PAUSED'].includes(job.status);
  if (job.status !== 'READY') return result;
  const decoded = await loadOrdinaryDraftPage({ jobId: job.ordinary_analysis_job_id,
    fetcher: boundedFetch });
  assertCurrent(signal);
  result.again = decoded.status === 'pending';
  if (decoded.status === 'ready') {
    assertOrdinaryDraftPageMatchesJob(decoded, job);
    result.draftPage = decoded;
  }
  result.message = decoded.status === 'ready' ? 'Analysis complete.'
    : 'Analysis complete. The saved result has not been delivered yet.';
  return result;
}

async function loadSourceChoices(fetcher = globalThis.fetch) {
  const response = await fetcher('/api/storylines/source-intakes', { credentials: 'same-origin' });
  if (response.status !== 200) fail('CHOICES_UNAVAILABLE');
  return sourceChoicesResponse(await response.json());
}

module.exports = { STORAGE_KEY, MAX_POLLS, getBrowserStorage, parseStoredIntakeRequest, readStoredIntakeRequest,
  persistNewIntakeRequest, removeStoredIntakeRequest, deriveIntakeId, sourceChoicesResponse,
  intakeResponse, createIntakeFetcher, intakeStatusMessage, pollIntakeRequest, loadSourceChoices };
