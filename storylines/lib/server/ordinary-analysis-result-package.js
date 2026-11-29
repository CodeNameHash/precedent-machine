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
const { COMBINED_BUNDLE_FILENAME, loadCombinedLocalSourceDescriptor }
  = require('../storylines/local-source-bundle');

const RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.0.0';
const COMBINED_RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.1.0';
const REGISTERED_RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.2.0';
const PROOF_RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.3.0';
const RECENT_MEETING_RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.4.0';
const MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.5.0';
const PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA = 'storylines-ordinary-analysis-result-package/1.6.0';
const RECEIPT_KIND = 'ordinary-analysis-result-package-receipt';
const FILES = Object.freeze([
  'local-source-bundle.json',
  'analysis/phase1a-analysis.json',
  'analysis/candidate-source-audit.json'
]);
const HEX = /^[a-f0-9]{64}$/;
const REGISTERED_FILES=Object.freeze([...FILES,'analysis/registered-full-run.json','analysis/registered-snapshot.json']);

function combinedFiles(files) {
  if (!Array.isArray(files) || files.length < FILES.length + 2
    || files[0]?.relative_path !== 'local-source-bundle.json'
    || files[1]?.relative_path !== COMBINED_BUNDLE_FILENAME
    || files.at(-2)?.relative_path !== 'analysis/phase1a-analysis.json'
    || files.at(-1)?.relative_path !== 'analysis/candidate-source-audit.json') return false;
  const paths = files.map(row => row?.relative_path);
  return new Set(paths).size === paths.length && paths.slice(2, -2).every(relativePath =>
    typeof relativePath === 'string' && !path.isAbsolute(relativePath)
    && relativePath !== 'local-source-bundle.json' && !relativePath.includes('\\')
    && path.posix.basename(relativePath) === 'local-source-bundle.json'
    && relativePath.split('/').every(part => part && part !== '.' && part !== '..'));
}

const proofJob = job => ['storylines-ordinary-analysis-job/1.7.0', 'storylines-ordinary-analysis-job/1.8.0', 'storylines-ordinary-analysis-job/1.9.0', 'storylines-ordinary-analysis-job/1.10.0'].includes(job.schema);
const registeredJob = job => job.schema === 'storylines-ordinary-analysis-job/1.6.0' || proofJob(job);
const recentJob = job => job.schema === 'storylines-ordinary-analysis-job/1.8.0';
const ownerContextJob = job => job.schema === 'storylines-ordinary-analysis-job/1.9.0';
const proseSupportJob = job => job.schema === 'storylines-ordinary-analysis-job/1.10.0';
function schemaForFiles(files,processing=false,recent=false,ownerContext=false,proseSupport=false) {
  if ((recent || ownerContext || proseSupport) && !processing) throw new Error('RESULT_PACKAGE_RECEIPT_INVALID');
  if(Array.isArray(files)&&isDeepStrictEqual(files.map(row=>row?.relative_path),REGISTERED_FILES))return proseSupport?PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA:ownerContext?MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA:recent?RECENT_MEETING_RESULT_PACKAGE_SCHEMA:processing?PROOF_RESULT_PACKAGE_SCHEMA:REGISTERED_RESULT_PACKAGE_SCHEMA;
  if(processing)throw new Error('RESULT_PACKAGE_RECEIPT_INVALID');
  if (Array.isArray(files) && isDeepStrictEqual(files.map(row => row?.relative_path), FILES)) {
    return RESULT_PACKAGE_SCHEMA;
  }
  if (combinedFiles(files)) return COMBINED_RESULT_PACKAGE_SCHEMA;
  throw new Error('RESULT_PACKAGE_RECEIPT_INVALID');
}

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
  const body = { schema: schemaForFiles(files,proofJob(selectedJob),recentJob(selectedJob),ownerContextJob(selectedJob),proseSupportJob(selectedJob)),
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
    || ![RESULT_PACKAGE_SCHEMA, COMBINED_RESULT_PACKAGE_SCHEMA, REGISTERED_RESULT_PACKAGE_SCHEMA,PROOF_RESULT_PACKAGE_SCHEMA,RECENT_MEETING_RESULT_PACKAGE_SCHEMA,MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA,PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA].includes(receipt.schema)
    || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(receipt.ordinary_analysis_job_id || '')
    || !Number.isSafeInteger(receipt.job_version) || receipt.job_version < 1
    || !Array.isArray(receipt.files)
    || receipt.files.some((row, index) => !exactKeys(row,
      ['relative_path', 'byte_length', 'sha256'])
      || !Number.isSafeInteger(row.byte_length) || row.byte_length < 1
      || typeof row.sha256 !== 'string' || !HEX.test(row.sha256))
    || receipt.schema !== schemaForFiles(receipt.files,[PROOF_RESULT_PACKAGE_SCHEMA,RECENT_MEETING_RESULT_PACKAGE_SCHEMA,MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA,PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA].includes(receipt.schema),receipt.schema===RECENT_MEETING_RESULT_PACKAGE_SCHEMA,receipt.schema===MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA,receipt.schema===PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA)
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
  const combinedBinding = job.request.binding.combined_source_bundle_id;
  if (receipt.ordinary_analysis_job_id !== job.ordinary_analysis_job_id
    || receipt.job_version !== job.version
    || !isDeepStrictEqual(receipt.request_binding, job.request.binding)
    || !isDeepStrictEqual(receipt.ready_outcome, job.outcome)
    || (receipt.schema === COMBINED_RESULT_PACKAGE_SCHEMA) !== Boolean(combinedBinding)
    || (receipt.schema === REGISTERED_RESULT_PACKAGE_SCHEMA)!==(job.schema==='storylines-ordinary-analysis-job/1.6.0')
    || (receipt.schema === PROOF_RESULT_PACKAGE_SCHEMA)!==(job.schema==='storylines-ordinary-analysis-job/1.7.0')
    || (receipt.schema === RECENT_MEETING_RESULT_PACKAGE_SCHEMA)!==recentJob(job)
    || (receipt.schema === MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA)!==ownerContextJob(job)
    || (receipt.schema === PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA)!==proseSupportJob(job)) {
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

function exactInventory(directory, receipt) {
  const files = [];
  const directories = [];
  function visit(relativeDirectory) {
    const absolute = path.join(directory, relativeDirectory);
    let entries;
    try { entries = fs.readdirSync(absolute); } catch {
      throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
    }
    for (const name of entries) {
      const relative = relativeDirectory ? path.posix.join(relativeDirectory, name) : name;
      const metadata = fs.lstatSync(path.join(directory, relative));
      if (metadata.isSymbolicLink()) throw new Error(
        receipt.files.some(row => row.relative_path === relative)
          ? 'RESULT_PACKAGE_FILE_UNSAFE' : 'RESULT_PACKAGE_FILE_INVENTORY_INVALID');
      if (metadata.isDirectory()) {
        if ((metadata.mode & 0o777) !== 0o700) {
          throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
        }
        directories.push(relative);
        visit(relative);
      } else if (metadata.isFile()) files.push(relative);
      else throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
    }
  }
  visit('');
  if (!isDeepStrictEqual(files.sort(), receipt.files.map(row => row.relative_path).sort())) {
    throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
  }
  const expectedDirectories = new Set();
  for (const row of receipt.files) {
    let parent = path.posix.dirname(row.relative_path);
    while (parent !== '.') {
      expectedDirectories.add(parent);
      parent = path.posix.dirname(parent);
    }
  }
  if (!isDeepStrictEqual(directories.sort(), [...expectedDirectories].sort())) {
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
  exactInventory(directory, receipt);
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
  if (receipt.schema === COMBINED_RESULT_PACKAGE_SCHEMA) {
    const combined = loadCombinedLocalSourceDescriptor({ directory });
    const expected = ['local-source-bundle.json', COMBINED_BUNDLE_FILENAME,
      ...combined.combinedSourceBundle.prior_source_bundles.map(row => row.relative_path),
      'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json'];
    if (!isDeepStrictEqual(receipt.files.map(row => row.relative_path), expected)) {
      throw new Error('RESULT_PACKAGE_FILE_INVENTORY_INVALID');
    }
  }
}

async function verifySavedRecords({ job, directory, extractionProfile, sourceAuditProfile }) {
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(job.outcome.analysis_snapshot_id);
  const run = store.getRun(job.outcome.analysis_run_id);
  if(proofJob(job)){
    if(!isDeepStrictEqual(run?.candidate_proof_processing,job.request.binding.candidate_proof_processing))throw new Error('RESULT_PACKAGE_PROOF_BINDING_MISMATCH');
    require('./saved-candidate-proof-context').loadSavedCandidateProofContext({directory,run,snapshot});
  }else assertNormalProcessing(run, snapshot);
  if (!snapshot || !run || snapshot.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || snapshot.analysis_run_id !== job.outcome.analysis_run_id
    || run.analysis_run_id !== job.outcome.analysis_run_id
    || run.analysis_snapshot_id !== job.outcome.analysis_snapshot_id
    || run.extraction_prompt_version !== job.request.binding.extraction_prompt_version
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
  if (registeredJob(job)) {
    const selected = require('../storylines/ordinary-role-source-selection').verifyOrdinaryRoleSourceSelection({
      directory, extractionProfile, extractionPromptVersion: job.request.binding.extraction_prompt_version,
      assessmentPartition: job.request.binding.assessment_partition, selection: job.request.binding.role_source_selection });
    if (!isDeepStrictEqual(run.persistent_source_evidence ?? null, selected.binding.persistent_source_evidence)) {
      throw new Error('RESULT_PACKAGE_ROLE_SOURCE_MISMATCH');
    }
  }
  const context = await createSavedProcessSourceContextReader({ snapshot, directory })();
  if (context.source_bundle_id !== job.request.binding.source_bundle_id
    || (context.combined_source_bundle_id || null)
      !== (job.request.binding.combined_source_bundle_id || null)) {
    throw new Error('RESULT_PACKAGE_SOURCE_MISMATCH');
  }
  if (context.combined_source_bundle_id) {
    const combined = loadCombinedLocalSourceDescriptor({ directory });
    if (run.combined_source_bundle_id !== context.combined_source_bundle_id
      || !isDeepStrictEqual(run.prior_source_evidence, combined.priorSourceEvidence)) {
      throw new Error('RESULT_PACKAGE_SOURCE_MISMATCH');
    }
  } else if (run.combined_source_bundle_id !== undefined
    || run.prior_source_evidence !== undefined) {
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

function assertNormalProcessing(run, snapshot) {
  for (const value of [run, run?.extraction_prompt_start_input, snapshot,
    ...Object.values(run?.unit_results || {})]) {
    if (value && ['candidate_proof_processing', 'candidate_proof_decisions'].some(key => Object.hasOwn(value, key))) {
      throw new Error('RESULT_PACKAGE_DIAGNOSTIC_PROCESSING_UNSUPPORTED');
    }
  }
}

async function reopenOrdinaryAnalysisResultPackageWithArtifactUnscoped({ job, directory, receipt,
  extractionProfile, sourceAuditProfile } = {}) {
  const selected = validatedReceiptInputs({ job, receipt, extractionProfile, sourceAuditProfile });
  verifyFiles(directory, selected.receipt);
  const verified = await verifySavedRecords({ job: selected.job, directory,
    extractionProfile: selected.extractionProfile, sourceAuditProfile: selected.sourceAuditProfile });
  if([REGISTERED_RESULT_PACKAGE_SCHEMA,PROOF_RESULT_PACKAGE_SCHEMA,RECENT_MEETING_RESULT_PACKAGE_SCHEMA,MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA,PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA].includes(selected.receipt.schema)){
    const readPinned=name=>{
      const bytes=readPrivateFile(path.join(directory,name)),pin=selected.receipt.files.find(row=>row.relative_path===name);
      if(bytes.length!==pin.byte_length||crypto.createHash('sha256').update(bytes).digest('hex')!==pin.sha256) {
        throw new Error('RESULT_PACKAGE_FILE_MISMATCH');
      }
      return JSON.parse(bytes);
    };
    const fullRun=readPinned(REGISTERED_FILES[3]);
    const fullSnapshot=readPinned(REGISTERED_FILES[4]);
    if(!proofJob(selected.job))assertNormalProcessing(fullRun, fullSnapshot);
    const store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
    const reduced=store.getRun(selected.job.outcome.analysis_run_id);
    if(!isDeepStrictEqual(fullSnapshot,verified.snapshot)||Object.entries(reduced).some(([key,value])=>!isDeepStrictEqual(value,fullRun[key]))) {
      throw new Error('RESULT_PACKAGE_REGISTERED_ANALYSIS_MISMATCH');
    }
    require('./registered-reported-occurrence-context').assertRegisteredSavedResults(fullRun,fullSnapshot,
      fullSnapshot.section_manifest.units.map(row=>row.source_unit_id));
  }
  return { receipt: clone(selected.receipt), analysis_run_id: verified.snapshot.analysis_run_id,
    analysis_snapshot_id: verified.snapshot.analysis_snapshot_id,
    candidate_source_audit_id: verified.audit.candidate_source_audit_id,
    source_bundle_id: verified.context.source_bundle_id,
    ...(verified.context.combined_source_bundle_id
      ? { combined_source_bundle_id: verified.context.combined_source_bundle_id } : {}),
    verified_artifact: deepFreeze({ snapshot: verified.snapshot, audit: verified.audit.audit,
      projection: verified.projection }) };
}

async function reopenOrdinaryAnalysisResultPackage(input) {
  const { verified_artifact: omitted, ...result }
    = await reopenOrdinaryAnalysisResultPackageWithArtifact(input);
  void omitted;
  return result;
}

function reopenOrdinaryAnalysisResultPackageWithArtifact(input) {
  return require('../storylines/candidate-proof-verification-session').withCandidateProofVerificationSession(
    () => reopenOrdinaryAnalysisResultPackageWithArtifactUnscoped(input));
}

function verifyOrdinaryAnalysisResultPackageFiles(input) {
  const selected = validatedReceiptInputs(input);
  verifyFiles(input.directory, selected.receipt);
}

async function prepareOrdinaryAnalysisResultPackageUnscoped({ job, sourceDirectory, outputDirectory,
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
      sourceAuditProfile: selectedSourceAuditProfile,
      ...(registeredJob(selectedJob)
        ? {retainAuditFieldOriginProof:true,retainRegisteredAnalysis:true,
          ...(proofJob(selectedJob)?{retainCandidateProofProcessing:true}:{})} : {}) });
    if (packed.analysis_run_id !== selectedJob.outcome.analysis_run_id
      || packed.analysis_snapshot_id !== selectedJob.outcome.analysis_snapshot_id
      || packed.source_bundle_id !== selectedJob.request.binding.source_bundle_id
      || (packed.combined_source_bundle_id || null)
        !== (selectedJob.request.binding.combined_source_bundle_id || null)
      || packed.candidate_source_audit_id !== selectedJob.outcome.candidate_source_audit_id) {
      throw new Error('RESULT_PACKAGE_ANALYSIS_MISMATCH');
    }
    const body = { schema: schemaForFiles(packed.files,proofJob(selectedJob),recentJob(selectedJob),ownerContextJob(selectedJob),proseSupportJob(selectedJob)),
      ordinary_analysis_job_id: selectedJob.ordinary_analysis_job_id, job_version: selectedJob.version,
      request_binding: clone(selectedJob.request.binding), ready_outcome: clone(selectedJob.outcome),
      files: clone(packed.files) };
    const receipt = { receipt_id: contentId(RECEIPT_KIND, body), ...body };
    assertReceipt(receipt);
    await reopenOrdinaryAnalysisResultPackageWithArtifactUnscoped({ job: selectedJob, directory: outputDirectory, receipt,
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

function prepareOrdinaryAnalysisResultPackage(input) {
  return require('../storylines/candidate-proof-verification-session').withCandidateProofVerificationSession(
    () => prepareOrdinaryAnalysisResultPackageUnscoped(input));
}

module.exports = { MAX_FILE_BYTES, MAX_PACKAGE_BYTES, RESULT_PACKAGE_SCHEMA,
  COMBINED_RESULT_PACKAGE_SCHEMA,
  REGISTERED_RESULT_PACKAGE_SCHEMA,
  PROOF_RESULT_PACKAGE_SCHEMA,
  RECENT_MEETING_RESULT_PACKAGE_SCHEMA, MEETING_OWNER_CONTEXT_RESULT_PACKAGE_SCHEMA, PROSE_SUPPORT_RESULT_PACKAGE_SCHEMA,
  deriveOrdinaryAnalysisResultReceiptId,
  prepareOrdinaryAnalysisResultPackage, reopenOrdinaryAnalysisResultPackage,
  reopenOrdinaryAnalysisResultPackageWithArtifact,
  verifyOrdinaryAnalysisResultPackageFiles,
  validateOrdinaryAnalysisResultReceipt };
