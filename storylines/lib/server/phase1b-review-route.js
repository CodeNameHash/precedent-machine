'use strict';

const crypto = require('node:crypto');
const { getPhase1BReviewRuntime } = require('./phase1b-review-store');
const { encodePhase1CReviewTransport } = require('../storylines/phase1c-review-transport');

const REVIEWER_SECRET_HASH_VERSION = 'v1';
const REVIEWER_SECRET_HASH_PARAMETERS = Object.freeze({ N: 32_768, r: 8, p: 1 });
const REVIEWER_SECRET_HASH_BYTES = 32;
const REVIEWER_SECRET_SALT_BYTES = 16;
const REVIEWER_SECRET_MAX_BYTES = 1024;
const REVIEWER_SECRET_SCRYPT_OPTIONS = Object.freeze({
  ...REVIEWER_SECRET_HASH_PARAMETERS,
  maxmem: 64 * 1024 * 1024
});
const REVIEWER_SECRET_HASH_PATTERN = /^scrypt\$v1\$32768\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const REVIEWER_SECRET_HASH_OVERRIDES_ENV = 'STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON';

function requestedWorkspaceKey(req) {
  const value = req.query?.workspace;
  if (value == null || value === '') return 'metsera-phase1b';
  if (Array.isArray(value) || !['metsera-phase1b', 'metsera-phase1b-bid-refinement',
    'metsera-phase1c-process'].includes(value)) {
    throw new Error('PHASE1B_WORKSPACE_KEY_INVALID');
  }
  return value;
}

function requestedReadScope(req) {
  const query = req.query || {};
  const analysisRunId = query.analysis_run_id;
  const storylineReleaseId = query.storyline_release_id;
  const evidenceSpanId = query.evidence_span_id;
  const selected = [analysisRunId, storylineReleaseId].filter(value => value != null);
  const unknownKeys = Object.keys(query).filter(key => ![
    'workspace', 'context', 'analysis_run_id', 'storyline_release_id', 'evidence_span_id'
  ].includes(key));
  if (unknownKeys.length > 0) throw new Error('READ_SCOPE_REQUEST_INVALID');
  if (selected.length === 0) {
    if (evidenceSpanId != null || (query.context != null && query.context !== '1')) {
      throw new Error('READ_SCOPE_REQUEST_INVALID');
    }
    return null;
  }
  if (selected.length !== 1 || query.context != null
    || (analysisRunId != null && (Array.isArray(analysisRunId)
      || !/^analysis-run:[a-f0-9]{64}$/.test(analysisRunId)))
    || (storylineReleaseId != null && (Array.isArray(storylineReleaseId)
      || !/^storyline-release:[a-f0-9]{64}$/.test(storylineReleaseId)))
    || (evidenceSpanId != null && (Array.isArray(evidenceSpanId)
      || !/^evidence-span:[a-f0-9]{64}$/.test(evidenceSpanId)))) {
    throw new Error('READ_SCOPE_REQUEST_INVALID');
  }
  return analysisRunId != null ? { analysis_run_id: analysisRunId }
    : { storyline_release_id: storylineReleaseId };
}

function getHeader(req, name) {
  const value = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function reject(res, status, error) {
  if (status === 401) res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
  return res.status(status).json({ error });
}

function validNewReviewerSecret(secret) {
  return typeof secret === 'string'
    && secret.length >= 8
    && Buffer.byteLength(secret, 'utf8') <= REVIEWER_SECRET_MAX_BYTES;
}

function parseReviewerSecretHash(value) {
  const match = typeof value === 'string' && REVIEWER_SECRET_HASH_PATTERN.exec(value);
  if (!match) throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
  return { salt: Buffer.from(match[1], 'hex'), expected: Buffer.from(match[2], 'hex') };
}

function createReviewerSecretHash(secret) {
  if (!validNewReviewerSecret(secret)) throw new Error('PHASE1B_REVIEWER_SECRET_INVALID');
  const salt = crypto.randomBytes(REVIEWER_SECRET_SALT_BYTES);
  const derived = crypto.scryptSync(secret, salt, REVIEWER_SECRET_HASH_BYTES,
    REVIEWER_SECRET_SCRYPT_OPTIONS);
  return `scrypt$${REVIEWER_SECRET_HASH_VERSION}$${REVIEWER_SECRET_HASH_PARAMETERS.N}`
    + `$${REVIEWER_SECRET_HASH_PARAMETERS.r}$${REVIEWER_SECRET_HASH_PARAMETERS.p}`
    + `$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function parseReviewerSecretHashOverrides(env, rows) {
  const encoded = env[REVIEWER_SECRET_HASH_OVERRIDES_ENV];
  if (encoded == null || encoded === '') return new Map();
  if (env.VERCEL_ENV !== 'preview') throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
  let overrides;
  try {
    overrides = JSON.parse(encoded);
  } catch {
    throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
  }
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)
    || Object.keys(overrides).length === 0) {
    throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
  }
  const logins = new Set(rows.map((row) => row.login));
  const parsed = new Map();
  for (const [login, value] of Object.entries(overrides)) {
    if (!logins.has(login)) throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
    parsed.set(login, parseReviewerSecretHash(value));
  }
  return parsed;
}

function parseReviewerCredentialState(env = process.env) {
  let rows;
  try {
    rows = JSON.parse(env.STORYLINES_REVIEWER_CREDENTIALS_JSON || '');
  } catch {
    throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
  const seenLogins = new Set();
  const seenReviewers = new Set();
  for (const row of rows) {
    if (!row || !/^[a-z0-9._-]{3,64}$/i.test(row.login || '')
      || !/^[a-z0-9._:@-]{3,128}$/i.test(row.reviewer_id || '')
      || typeof row.secret !== 'string' || row.secret.length < 24
      || Object.hasOwn(row, 'secret_hash')
      || seenLogins.has(row.login) || seenReviewers.has(row.reviewer_id)) {
      throw new Error('PHASE1B_REVIEWER_CREDENTIALS_INVALID');
    }
    seenLogins.add(row.login);
    seenReviewers.add(row.reviewer_id);
  }
  return { rows, secretHashOverrides: parseReviewerSecretHashOverrides(env, rows) };
}

function parseReviewerCredentials(env = process.env) {
  return parseReviewerCredentialState(env).rows;
}

function authenticateReviewer(req, env = process.env) {
  const authorization = getHeader(req, 'authorization') || '';
  if (!authorization.startsWith('Basic ')) throw new Error('PHASE1B_AUTH_REQUIRED');
  let decoded;
  try {
    decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
  } catch {
    throw new Error('PHASE1B_AUTH_REQUIRED');
  }
  const separator = decoded.indexOf(':');
  if (separator < 1) throw new Error('PHASE1B_AUTH_REQUIRED');
  const login = decoded.slice(0, separator);
  const secret = decoded.slice(separator + 1);
  const state = parseReviewerCredentialState(env);
  const row = state.rows.find((candidate) => candidate.login === login);
  const secretHashOverride = state.secretHashOverrides.get(login);
  let actual;
  let expected;
  if (row && secretHashOverride) {
    actual = crypto.scryptSync(secret, secretHashOverride.salt, REVIEWER_SECRET_HASH_BYTES,
      REVIEWER_SECRET_SCRYPT_OPTIONS);
    expected = secretHashOverride.expected;
  } else {
    actual = crypto.createHash('sha256').update(secret).digest();
    expected = crypto.createHash('sha256')
      .update(row?.secret || 'invalid-reviewer-secret-placeholder').digest();
  }
  if (!row || !crypto.timingSafeEqual(actual, expected)) throw new Error('PHASE1B_AUTH_REQUIRED');
  return { reviewer_id: row.reviewer_id };
}

function assertSameOriginWrite(req) {
  const origin = getHeader(req, 'origin');
  const host = getHeader(req, 'x-forwarded-host') || getHeader(req, 'host');
  const protocol = getHeader(req, 'x-forwarded-proto') || (req.socket?.encrypted ? 'https' : 'http');
  const fetchSite = getHeader(req, 'sec-fetch-site');
  if (!origin || !host || origin !== `${protocol}://${host}`) throw new Error('PHASE1B_CROSS_ORIGIN_FORBIDDEN');
  if (fetchSite && fetchSite !== 'same-origin') throw new Error('PHASE1B_CROSS_ORIGIN_FORBIDDEN');
}

function redactPrivateFields(value) {
  if (Array.isArray(value)) return value.map(redactPrivateFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['reviewer_id', 'sealed_by', 'published_by', 'activated_by'].includes(key))
    .map(([key, item]) => [key, redactPrivateFields(item)]));
}

function createPhase1BReviewHandler({ runtimeProvider = getPhase1BReviewRuntime, env = process.env } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    try {
      const reviewer = authenticateReviewer(req, env);
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        return reject(res, 405, 'method_not_allowed');
      }
      if (req.method === 'GET') {
        const readScope = requestedReadScope(req);
        const runtime = await runtimeProvider(requestedWorkspaceKey(req));
        if (readScope) {
          const result = req.query.evidence_span_id
            ? await runtime.readStorylineEvidence(readScope, req.query.evidence_span_id)
            : await runtime.readStorylineScope(readScope);
          return res.status(200).json(redactPrivateFields(result));
        }
        if (req.query?.context === '1') {
          return res.status(200).json(await runtime.readSourceContext());
        }
        const workspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: runtime.analysis_snapshot_id });
        const publicWorkspace = redactPrivateFields({ ...workspace,
          workspace_key: runtime.workspace_key || requestedWorkspaceKey(req) });
        return res.status(200).json(encodePhase1CReviewTransport(publicWorkspace));
      }
      if (['analysis_run_id', 'storyline_release_id', 'evidence_span_id']
        .some(key => Object.hasOwn(req.query || {}, key))) {
        res.setHeader('Allow', 'GET');
        return reject(res, 405, 'read_scope_read_only');
      }
      if (Object.keys(req.query || {}).some(key => key !== 'workspace')) {
        throw new Error('READ_SCOPE_REQUEST_INVALID');
      }
      assertSameOriginWrite(req);
      const input = req.body && typeof req.body === 'object' ? req.body : {};
      if (!input.action || typeof input.action !== 'string' || Array.isArray(input)) return reject(res, 400, 'invalid_request_body');
      const runtime = await runtimeProvider(requestedWorkspaceKey(req));
      if (input.analysis_snapshot_id !== runtime.analysis_snapshot_id) return reject(res, 404, 'workspace_not_found');
      let result;
      switch (input.action) {
        case 'comment':
          result = await runtime.review.appendReviewComment({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'decision':
          result = await runtime.review.appendReviewDecision({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'confirm_coverage':
          result = await runtime.review.confirmCoverage({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'seal':
          result = await runtime.review.sealReviewedStoryline({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'publish':
          result = await runtime.review.publishReviewedStoryline({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'activate':
          result = await runtime.review.activateStorylineRelease({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'publish_reviewed':
          result = await runtime.review.publishReviewedVersion({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'reopen':
          result = await runtime.review.reopenStorylineRelease({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        case 'reconsider':
          result = await runtime.review.reconsiderReviewDecision({ ...input, reviewer_id: reviewer.reviewer_id });
          break;
        default:
          return reject(res, 400, 'unknown_action');
      }
      return res.status(200).json(redactPrivateFields(result));
    } catch (error) {
      const message = error?.message || String(error);
      if (message === 'PHASE1B_AUTH_REQUIRED') return reject(res, 401, 'authentication_required');
      if (message === 'PHASE1B_CROSS_ORIGIN_FORBIDDEN') return reject(res, 403, 'cross_origin_forbidden');
      if (/READ_SCOPE_.*_NOT_FOUND/.test(message)) return reject(res, 404, message);
      if (/STALE|ALREADY_DECIDED|IDEMPOTENCY_CONFLICT/.test(message)) return reject(res, 409, message);
      if (/REQUIRED|INVALID|INCOMPLETE|MISMATCH|BLOCKED|DISABLED|REFUSED|COMPETING|NOT_AVAILABLE|NOT_ALLOWED|NOT_EXACT|TOO_LONG|BYTES_CHANGED|COORDINATES_CHANGED|SCOPE_EXCEEDED/.test(message)) {
        return reject(res, 422, message);
      }
      return reject(res, 500, 'phase1b_review_failed');
    }
  };
}

module.exports = {
  assertSameOriginWrite,
  authenticateReviewer,
  createReviewerSecretHash,
  createPhase1BReviewHandler,
  parseReviewerCredentials,
  requestedReadScope,
  requestedWorkspaceKey,
  redactPrivateFields
};
