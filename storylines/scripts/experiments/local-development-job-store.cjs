'use strict';
const fs = require('node:fs'), path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../../lib/storylines/phase0-analysis');
const { assertOrdinaryAnalysisJob } = require('../../lib/storylines/ordinary-analysis-job');
const { acquirePrivateKernelLock } = require('../../lib/storylines/private-kernel-lock');
const SCHEMA = 'local-development-single-job-store/1';
const JOB_SCHEMAS = ['storylines-ordinary-analysis-job/1.8.0', 'storylines-ordinary-analysis-job/1.9.0',
  'storylines-ordinary-analysis-job/1.10.0'];
const clone = value => structuredClone(value);
const fail = code => { throw Error(`LOCAL_DEVELOPMENT_JOB_${code}`); };
const exact = (value, keys) => value && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
function createLocalDevelopmentJobStore({ directory } = {}) {
  if (!path.isAbsolute(directory || '') || fs.realpathSync(directory) !== directory) fail('DIRECTORY_UNSAFE');
  const metadata = fs.lstatSync(directory);
  if (!metadata.isDirectory() || (metadata.mode & 0o077) || metadata.uid !== process.getuid()) fail('DIRECTORY_UNSAFE');
  function readRows() {
    const names = fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort();
    if (names.length > 10000) fail('LIMIT');
    let bytes = 0;
    const rows = names.map((name, index) => {
      if (name !== `${String(index).padStart(8, '0')}.json`) fail('HISTORY_INVALID');
      const file = path.join(directory, name), stat = fs.lstatSync(file);
      bytes += stat.size;
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024 * 1024
        || bytes > 64 * 1024 * 1024 || (stat.mode & 0o077) || stat.uid !== process.getuid()) fail('FILE_UNSAFE');
      const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      let value;
      try {
        const opened = fs.fstatSync(descriptor);
        if (opened.dev !== stat.dev || opened.ino !== stat.ino) fail('FILE_CHANGED');
        value = JSON.parse(fs.readFileSync(descriptor, 'utf8'));
      } finally { fs.closeSync(descriptor); }
      if (!exact(value, ['schema', 'prior_record_id', 'job', 'record_id']) || value.schema !== SCHEMA) fail('HISTORY_INVALID');
      const { record_id, ...body } = value;
      if (record_id !== contentId('local-development-job-record', body)) fail('HISTORY_INVALID');
      assertOrdinaryAnalysisJob(value.job);
      if (!JOB_SCHEMAS.includes(value.job.schema) || value.job.version !== index) fail('HISTORY_INVALID');
      return value;
    });
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].prior_record_id !== (i ? rows[i - 1].record_id : null)
        || (i && (rows[i].job.schema !== rows[0].job.schema || !isDeepStrictEqual(rows[i].job.request, rows[0].job.request)
          || rows[i].job.ordinary_analysis_job_id !== rows[0].job.ordinary_analysis_job_id))) fail('HISTORY_INVALID');
    }
    return rows;
  }
  function locked(operation) {
    const release = acquirePrivateKernelLock({ directory, name: '.job.kernel-lock', legacy_name: '.job.legacy-lock' });
    try { return operation(readRows()); } finally { release(); }
  }
  function append(rows, job) {
    assertOrdinaryAnalysisJob(job);
    if (!JOB_SCHEMAS.includes(job.schema) || job.version !== rows.length
      || (rows.length && (job.schema !== rows[0].job.schema || !isDeepStrictEqual(job.request, rows[0].job.request)))) fail('REQUEST_CHANGED');
    const body = { schema: SCHEMA, prior_record_id: rows.at(-1)?.record_id || null, job: clone(job) };
    const record = { ...body, record_id: contentId('local-development-job-record', body) };
    const file = path.join(directory, `${String(rows.length).padStart(8, '0')}.json`);
    const descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    try { fs.writeFileSync(descriptor, `${JSON.stringify(record)}\n`); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
    const parent = fs.openSync(directory, fs.constants.O_RDONLY);
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
    return clone(job);
  }
  const read = operation => locked(rows => operation(rows.at(-1)?.job || null));
  return Object.freeze({
    async ensureJob(job) {
      return locked(rows => {
        if (rows.length) {
          if (!isDeepStrictEqual(rows[0].job, job)) fail('REQUEST_CHANGED');
          return clone(rows.at(-1).job);
        }
        if (job?.status !== 'QUEUED' || job.version !== 0) fail('INITIAL_INVALID');
        return append(rows, job);
      });
    },
    async readJob(id) { return read(job => job?.ordinary_analysis_job_id === id ? clone(job) : null); },
    async readJobByClaimToken(token) { return read(job => job?.status === 'RUNNING' && job.claim.claim_token === token ? clone(job) : null); },
    async claimNext(input) {
      return locked(rows => {
        const job = rows.at(-1)?.job;
        if (!job || !['QUEUED', 'PAUSED'].includes(job.status)) return null;
        if (job.request.binding.host_id !== input.host_id || Date.parse(input.claimed_at) < Date.parse(job.updated_at)) fail('CLAIM_INVALID');
        return append(rows, { ...job, status: 'RUNNING', version: job.version + 1,
          updated_at: input.claimed_at, outcome: null, claim: {
            claim_token: input.claim_token, host_id: input.host_id, worker_id: input.worker_id,
            provider_timeout_ms: input.provider_timeout_ms, claimed_at: input.claimed_at,
            lease_expires_at: input.lease_expires_at } });
      });
    },
    async compareAndSwapClaim(input) {
      return locked(rows => {
        const job = rows.at(-1)?.job, patch = input.patch;
        const renew = exact(patch, ['updated_at', 'claim']);
        const finalise = exact(patch, ['status', 'updated_at', 'claim', 'outcome']);
        if (!job || job.status !== 'RUNNING' || job.ordinary_analysis_job_id !== input.ordinary_analysis_job_id
          || job.version !== input.expected_version || job.claim.claim_token !== input.claim_token
          || !Number.isFinite(Date.parse(input.must_be_unexpired_at))
          || Date.parse(job.claim.lease_expires_at) <= Date.parse(input.must_be_unexpired_at)
          || Date.parse(input.must_be_unexpired_at) < Date.parse(job.updated_at)
          || patch?.updated_at !== input.must_be_unexpired_at || (!renew && !finalise)) fail('STALE_CLAIM');
        if (renew && (!exact(patch.claim, Object.keys(job.claim))
          || !isDeepStrictEqual({ ...patch.claim, lease_expires_at: job.claim.lease_expires_at }, job.claim)
          || Date.parse(patch.claim.lease_expires_at) < Date.parse(job.claim.lease_expires_at))) fail('CLAIM_INVALID');
        if (finalise && (!['PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(patch.status) || patch.claim !== null)) fail('CLAIM_INVALID');
        return append(rows, { ...job, ...clone(patch), version: job.version + 1 });
      });
    },
    async listHostJobs({ host_id, status, after_job_id, limit }) {
      if (after_job_id !== null || limit !== 2) fail('LIST_INVALID');
      return read(job => ({ jobs: job?.request.binding.host_id === host_id && job.status === status ? [clone(job)] : [], next_after_job_id: null }));
    }
  });
}
module.exports = { createLocalDevelopmentJobStore };
