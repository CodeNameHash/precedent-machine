'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { assertOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { getProcessProfileDefinition } = require('../storylines/process-profile-runtime');
const { assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshotProfile }
  = require('../storylines/phase1c-candidate-source-audit');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createSavedProcessSourceContextReader } = require('./phase1c-saved-source-context');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { prepareProcessSourcePackage, removePreparedProcessSourcePackage }
  = require('./phase1c-preview-source-package');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const { MAX_FILE_BYTES, MAX_PACKAGE_BYTES } = require('./ordinary-analysis-result-limits');

const RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.0.0';
const RECEIPT_KIND = 'ordinary-analysis-result-package-receipt';
const FILES = Object.freeze([
  'local-source-bundle.json',
  'analysis/phase1a-analysis.json',
  'analysis/candidate-source-audit.json'
]);
const HEX = /^[a-f0-9]{64}$/;

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}

function serverOnly() {
  if (typeof window !== 'undefined') throw new Error('RESULT_PACKAGE_SERVER_ONLY');
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function profileIdentity(profile) {
  const contractVersion = profile?.process_contract_version || profile?.contract_version;
  if (typeof profile?.profile_id !== 'string' || typeof profile?.version !== 'string'
    || typeof contractVersion !== 'string') throw new Error('RESULT_PACKAGE_PROFILE_MISMATCH');
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: contractVersion,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function assertReadyJob(job) {
  try { assertOrdinaryAnalysisJob(job); } catch {
    throw new Error('RESULT_PACKAGE_JOB_INVALID');
  }
  if (job.status !== 'READY') throw new Error('RESULT_PACKAGE_JOB_NOT_READY');
  return job;
}

function assertProfiles(job, extractionProfile, sourceAuditProfile) {
  try {
    getProcessProfileDefinition(extractionProfile);
    assertCandidateSourceAuditProfile(sourceAuditProfile);
    assertCandidateSourceAuditSnapshotProfile({ extraction_profile: extractionProfile }, sourceAuditProfile);
  } catch {
    throw new Error('RESULT_PACKAGE_PROFILE_MISMATCH');
  }
  if (!isDeepStrictEqual(job.request.binding.extraction_profile_identity,
    profileIdentity(extractionProfile))
    || !isDeepStrictEqual(job.request.binding.source_audit_profile_identity,
      profileIdentity(sourceAuditProfile))) {
    throw new Error('RESULT_PACKAGE_PROFILE_MISMATCH');
  }
}

function receiptBody(receipt) {
  return Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== 'receipt_id'));
}

function receiptIdentityData(value, seen = new WeakSet()) {
  if (value === null) return true;
  if (typeof value !== 'object') return typeof value === 'string'
    || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  if (seen.has(value)) return false;
  seen.add(value);
  try {
    const prototype = Object.getPrototypeOf(value);
    if (Array.isArray(value) ? prototype !== Array.prototype
      : prototype !== Object.prototype && prototype !== null) return false;
    const keys = Reflect.ownKeys(value);
    if (keys.some(key => typeof key !== 'string')) return false;
    if (Array.isArray(value)) {
      const expected = [...value.keys()].map(String).concat('length');
      if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) return false;
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
      if (Array.isArray(value) && key === 'length') continue;
      if (!descriptor.enumerable || !receiptIdentityData(descriptor.value, seen)) return false;
    }
    return true;
  } finally {
    seen.delete(value);
  }
}

function deriveOrdinaryAnalysisResultReceiptId(input = {}) {
  serverOnly();
  if (!receiptIdentityData(input) || !exactKeys(input, ['job', 'files'])) {
    throw new Error('RESULT_PACKAGE_RECEIPT_IDENTITY_INPUT_INVALID');
  }
  const { job, files } = input;
  const selectedJob = clone(job);
  assertReadyJob(selectedJob);
  const body = { schema: RESULT_PACKAGE_SCHEMA,
    ordinary_analysis_job_id: selectedJob.ordinary_analysis_job_id,
    job_version: selectedJob.version, request_binding: clone(selectedJob.request.binding),
    ready_outcome: clone(selectedJob.outcome), files: clone(files) };
  const receipt = { receipt_id: contentId(RECEIPT_KIND, body), ...body };
  assertReceipt(receipt);
  assertReceiptMatchesJob(receipt, selectedJob);
  return receipt.receipt_id;
}

function assertReceipt(receipt) {
  if (!exactKeys(receipt, ['receipt_id', 'schema', 'ordinary_analysis_job_id', 'job_version',
    'request_binding', 'ready_outcome', 'files'])
    || receipt.schema !== RESULT_PACKAGE_SCHEMA
    || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(receipt.ordinary_analysis_job_id || '')
    || !Number.isSafeInteger(receipt.job_version) || receipt.job_version < 1
    || !Array.isArray(receipt.files) || receipt.files.length !== FILES.length
    || receipt.files.some((row, index) => !exactKeys(row,
      ['relative_path', 'byte_length', 'sha256']) || row.relative_path !== FILES[index]
      || !Number.isSafeInteger(row.byte_length) || row.byte_length < 1
      || typeof row.sha256 !== 'string' || !HEX.test(row.sha256))
    || receipt.receipt_id !== contentId(RECEIPT_KIND, receiptBody(receipt))) {
    throw new Error('RESULT_PACKAGE_RECEIPT_INVALID');
  }
  const total = receipt.files.reduce((sum, row) => sum + row.byte_length, 0);
  if (receipt.files.some(row => row.byte_length > MAX_FILE_BYTES) || total > MAX_PACKAGE_BYTES) {
    throw new Error('RESULT_PACKAGE_SIZE_EXCEEDED');
  }
  return receipt;
}

function assertReceiptMatchesJob(receipt, job) {
  if (receipt.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
    || receipt.job_version !== job.version
    || !isDeepStrictEqual(receipt.request_binding, job.request.binding)
    || !isDeepStrictEqual(receipt.ready_outcome, job.outcome)) {
    throw new Error('RESULT_PACKAGE_JOB_MISMATCH');
  }
}

function validatedReceiptInputs({ job, receipt, extractionProfile, sourceAuditProfile } = {}) {
  serverOnly();
  const selected = { job: clone(job), receipt: clone(receipt),
    extractionProfile: clone(extractionProfile), sourceAuditProfile: clone(sourceAuditProfile) };
  assertReadyJob(selected.job);
  assertProfiles(selected.job, selected.extractionProfile, selected.sourceAuditProfile);
  assertReceipt(selected.receipt);
  assertReceiptMatchesJob(selected.receipt, selected.job);
  return selected;
}

function validateOrdinaryAnalysisResultReceipt(input) {
  return clone(validatedReceiptInputs(input).receipt);
}

function privateDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || path.resolve(directory) !== directory) throw new Error('RESULT_PACKAGE_DIRECTORY_INVALID');
  let metadata;
  try { metadata = fs.lstatSync(directory); } catch {
    throw new Error('RESULT_PACKAGE_DIRECTORY_INVALID');
  }
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || fs.realpathSync(directory) !== directory
    || (metadata.mode & 0o777) !== 0o700) throw new Error('RESULT_PACKAGE_DIRECTORY_UNSAFE');
  return directory;
}

function exactInventory(directory) {
  let rootEntries;
  let analysisEntries;
  let analysis;
  try {
    rootEntries = fs.readdirSync(directory).sort();
    analysis = fs.lstatSync(path.join(directory, 'analysis'));
    analysisEntries = fs.readdirSync(path.join(directory, 'analysis')).sort();
  } catch {
    throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
  }
  if (!isDeepStrictEqual(rootEntries, ['analysis', 'local-source-bundle.json'])
    || !analysis.isDirectory() || analysis.isSymbolicLink() || (analysis.mode & 0o777) !== 0o700
    || !isDeepStrictEqual(analysisEntries,
      ['candidate-source-audit.json', 'phase1a-analysis.json'])) {
    throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
  }
}

function readPrivateFile(file) {
  let before;
  let descriptor;
  try {
    before = fs.lstatSync(file);
    if (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o777) !== 0o600
      || before.size > MAX_FILE_BYTES) throw new Error('RESULT_PACKAGE_FILE_UNSAFE');
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || (opened.mode & 0o777) !== 0o600) {
      throw new Error('RESULT_PACKAGE_FILE_UNSAFE');
    }
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size) {
      throw new Error('RESULT_PACKAGE_FILE_UNSAFE');
    }
    return bytes;
  } catch (error) {
    if (/^RESULT_PACKAGE_/.test(error.message || '')) throw error;
    throw new Error('RESULT_PACKAGE_FILE_UNSAFE');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

function verifyFiles(directory, receipt) {
  privateDirectory(directory);
  exactInventory(directory);
  let total = 0;
  for (const row of receipt.files) {
    const bytes = readPrivateFile(path.join(directory, row.relative_path));
    total += bytes.length;
    if (bytes.length !== row.byte_length
      || crypto.createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
      throw new Error('RESULT_PACKAGE_FILE_MISMATCH');
    }
  }
  if (total > MAX_PACKAGE_BYTES) throw new Error('RESULT_PACKAGE_SIZE_EXCEEDED');
}

async function verifySavedRecords({ job, directory, extractionProfile, sourceAuditProfile }) {
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(job.outcome.analysis_snapshot_id);
  const run = store.getRun(job.outcome.analysis_run_id);
  if (!snapshot || !run || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || snapshot.analysis_run_id !== job.outcome.analysis_run_id
    || run.analysis_run_id !== job.outcome.analysis_run_id
    || run.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || !['completed', 'ready'].includes(snapshot.status) || run.status !== 'ready'
    || snapshot.execution_coverage?.status !== 'COMPLETE'
    || !Array.isArray(snapshot.execution_coverage.processed_source_unit_ids)
    || !Array.isArray(snapshot.section_manifest?.units)
    || snapshot.execution_coverage.processed_source_unit_ids.length
      !== snapshot.section_manifest.units.length
    || job.outcome.completed_source_units !== snapshot.section_manifest.units.length
    || job.outcome.total_source_units !== snapshot.section_manifest.units.length
    || !isDeepStrictEqual(snapshot.extraction_profile, extractionProfile)
    || !isDeepStrictEqual(run.extraction_profile, extractionProfile)
    || !isDeepStrictEqual(run.governed_source_descriptor,
      snapshot.governed_source_descriptor)) {
    throw new Error('RESULT_PACKAGE_ANALYSIS_MISMATCH');
  }
  const context = await createSavedProcessSourceContextReader({ snapshot, directory })();
  if (context.source_bundle_id !== job.request.binding.source_bundle_id) {
    throw new Error('RESULT_PACKAGE_SOURCE_MISMATCH');
  }
  const audit = readSavedCandidateSourceAudit({ snapshot, directory, sourceAuditProfile });
  if (audit.status !== 'ready'
    || audit.candidate_source_audit_id !== job.outcome.candidate_source_audit_id) {
    throw new Error('RESULT_PACKAGE_AUDIT_MISMATCH');
  }
  const scope = createSavedStorylineReadScopeReader({ directory,
    reviewStore: { readByStorylineReleaseId: async () => null } });
  const projection = await scope.read({ analysis_run_id: job.outcome.analysis_run_id });
  if (projection.analysis_snapshot_id !== job.outcome.analysis_snapshot_id) {
    throw new Error('RESULT_PACKAGE_ANALYSIS_MISMATCH');
  }
  return { snapshot, context, audit, projection };
}

async function reopenOrdinaryAnalysisResultPackageWithArtifact({ job, directory, receipt,
  extractionProfile, sourceAuditProfile } = {}) {
  const selected = validatedReceiptInputs({ job, receipt, extractionProfile, sourceAuditProfile });
  verifyFiles(directory, selected.receipt);
  const verified = await verifySavedRecords({ job: selected.job, directory,
    extractionProfile: selected.extractionProfile, sourceAuditProfile: selected.sourceAuditProfile });
  return { receipt: clone(selected.receipt), analysis_run_id: verified.snapshot.analysis_run_id,
    analysis_snapshot_id: verified.snapshot.analysis_snapshot_id,
    candidate_source_audit_id: verified.audit.candidate_source_audit_id,
    source_bundle_id: verified.context.source_bundle_id,
    verified_artifact: deepFreeze({ snapshot: verified.snapshot, audit: verified.audit.audit,
      projection: verified.projection }) };
}

async function reopenOrdinaryAnalysisResultPackage(input) {
  const { verified_artifact: omitted, ...result }
    = await reopenOrdinaryAnalysisResultPackageWithArtifact(input);
  void omitted;
  return result;
}

function verifyOrdinaryAnalysisResultPackageFiles(input) {
  const selected = validatedReceiptInputs(input);
  verifyFiles(input.directory, selected.receipt);
}

async function prepareOrdinaryAnalysisResultPackage({ job, sourceDirectory, outputDirectory,
  extractionProfile, sourceAuditProfile } = {}) {
  serverOnly();
  const selectedJob = clone(job);
  const selectedExtractionProfile = clone(extractionProfile);
  const selectedSourceAuditProfile = clone(sourceAuditProfile);
  assertReadyJob(selectedJob);
  assertProfiles(selectedJob, selectedExtractionProfile, selectedSourceAuditProfile);
  const source = await verifySavedRecords({ job: selectedJob, directory: sourceDirectory,
    extractionProfile: selectedExtractionProfile, sourceAuditProfile: selectedSourceAuditProfile });
  if (source.context.source_bundle_id !== selectedJob.request.binding.source_bundle_id) {
    throw new Error('RESULT_PACKAGE_SOURCE_MISMATCH');
  }
  let packed;
  try {
    packed = await prepareProcessSourcePackage({ sourceDirectory,
      analysisSnapshot: source.snapshot, outputDirectory,
      sourceAuditProfile: selectedSourceAuditProfile });
    if (packed.analysis_run_id !== selectedJob.outcome.analysis_run_id
      || packed.analysis_snapshot_id !== selectedJob.outcome.analysis_snapshot_id
      || packed.source_bundle_id !== selectedJob.request.binding.source_bundle_id
      || packed.candidate_source_audit_id !== selectedJob.outcome.candidate_source_audit_id) {
      throw new Error('RESULT_PACKAGE_ANALYSIS_MISMATCH');
    }
    const body = { schema: RESULT_PACKAGE_SCHEMA,
      ordinary_analysis_job_id: selectedJob.ordinary_analysis_job_id, job_version: selectedJob.version,
      request_binding: clone(selectedJob.request.binding), ready_outcome: clone(selectedJob.outcome),
      files: clone(packed.files) };
    const receipt = { receipt_id: contentId(RECEIPT_KIND, body), ...body };
    assertReceipt(receipt);
    await reopenOrdinaryAnalysisResultPackage({ job: selectedJob, directory: outputDirectory, receipt,
      extractionProfile: selectedExtractionProfile,
      sourceAuditProfile: selectedSourceAuditProfile });
    return receipt;
  } catch (error) {
    if (packed) {
      try { removePreparedProcessSourcePackage(packed); }
      catch { throw new Error('RESULT_PACKAGE_OUTPUT_DIRECTORY_REPLACED'); }
    }
    throw error;
  }
}

module.exports = { MAX_FILE_BYTES, MAX_PACKAGE_BYTES, RESULT_PACKAGE_SCHEMA,
  deriveOrdinaryAnalysisResultReceiptId,
  prepareOrdinaryAnalysisResultPackage, reopenOrdinaryAnalysisResultPackage,
  reopenOrdinaryAnalysisResultPackageWithArtifact,
  verifyOrdinaryAnalysisResultPackageFiles,
  validateOrdinaryAnalysisResultReceipt };
