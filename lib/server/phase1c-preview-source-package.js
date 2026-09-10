const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSavedProcessSourceContextReader } = require('./phase1c-saved-source-context');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { candidateSourceAuditInputKey } = require('../storylines/local-analysis-runner');
const { createFileCandidateSourceAuditStore } = require('../storylines/phase1c-candidate-source-audit-store');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { retirePrivateKernelLock } = require('../storylines/private-kernel-lock');
const { COMBINED_BUNDLE_FILENAME, loadCombinedLocalSourceDescriptor }
  = require('../storylines/local-source-bundle');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');

const READ_SCOPE_RUN_FIELDS = Object.freeze([
  'analysis_run_id', 'contract_version', 'transaction_id', 'admission_set_id',
  'extraction_profile_id', 'idempotency_key', 'source_bundle_id', 'ordered_section',
  'extraction_profile', 'occurrence_identity_version', 'section_manifest', 'status',
  'analysis_snapshot_id'
]);
const OWNED_OUTPUT = Symbol('process-source-package-owned-output');

function removeOwnedOutput(directory, identity) {
  let current;
  try { current = fs.lstatSync(directory); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_DIRECTORY_REPLACED');
  }
  if (!current.isDirectory() || current.isSymbolicLink()
    || current.dev !== identity.dev || current.ino !== identity.ino
    || (current.mode & 0o777) !== 0o700) {
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_DIRECTORY_REPLACED');
  }
  fs.rmSync(directory, { recursive: true, force: true });
}

function removePreparedProcessSourcePackage(result) {
  const identity = result?.[OWNED_OUTPUT];
  if (!identity || result.directory !== identity.directory) {
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_OWNERSHIP_INVALID');
  }
  removeOwnedOutput(identity.directory, identity);
}

function readScopeRun(run) {
  if (!run || READ_SCOPE_RUN_FIELDS.some(field => !Object.hasOwn(run, field))) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID');
  }
  const hasCombinedId = Object.hasOwn(run, 'combined_source_bundle_id');
  const hasPriorEvidence = Object.hasOwn(run, 'prior_source_evidence');
  if (hasCombinedId !== hasPriorEvidence) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID');
  }
  const fields = [...READ_SCOPE_RUN_FIELDS,
    ...(hasCombinedId ? ['combined_source_bundle_id', 'prior_source_evidence'] : []),
    ...(Object.hasOwn(run, 'governed_source_descriptor') ? ['governed_source_descriptor'] : [])];
  return Object.fromEntries(fields.map(field => [field,
    JSON.parse(JSON.stringify(run[field]))]));
}

function copyPrivateFile(sourceDirectory, outputDirectory, relativePath) {
  const destination = path.join(outputDirectory, relativePath);
  const parent = path.dirname(destination);
  if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(sourceDirectory, relativePath), destination, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(destination, 0o600);
}

async function prepareProcessSourcePackage({ sourceDirectory, analysisSnapshot, outputDirectory,
  sourceAuditProfile }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_PACKAGE_SERVER_ONLY');
  if (typeof outputDirectory !== 'string' || !path.isAbsolute(outputDirectory)
    || fs.realpathSync(path.dirname(outputDirectory)) !== path.dirname(outputDirectory)) {
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_PATH_INVALID');
  }
  if (fs.existsSync(outputDirectory)) throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_EXISTS');
  const context = await createSavedProcessSourceContextReader({ snapshot: analysisSnapshot,
    directory: sourceDirectory })();
  const combined = context.combined_source_bundle_id
    ? loadCombinedLocalSourceDescriptor({ directory: sourceDirectory }) : null;
  const audit = readSavedCandidateSourceAudit({ snapshot: analysisSnapshot, directory: sourceDirectory,
    ...(sourceAuditProfile === undefined ? {} : { sourceAuditProfile }) });
  if (audit.status !== 'ready') throw new Error('PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY');
  const sourceAnalysisStore = createFilePhase1AStore({ directory:
    path.join(sourceDirectory, 'analysis'), readOnly: true });
  const sourceRun = sourceAnalysisStore.getRun(analysisSnapshot.analysis_run_id);
  const sourceSnapshot = sourceAnalysisStore.getSnapshot(analysisSnapshot.analysis_snapshot_id);
  if (!sourceRun || JSON.stringify(sourceSnapshot) !== JSON.stringify(analysisSnapshot)
    || sourceRun.analysis_snapshot_id !== analysisSnapshot.analysis_snapshot_id) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_SCOPE_MISMATCH');
  }
  const sourceReadScope = createSavedStorylineReadScopeReader({ directory: sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } });
  const sourceProjection = await sourceReadScope.read({ analysis_run_id: sourceRun.analysis_run_id });
  if (sourceProjection.analysis_snapshot_id !== analysisSnapshot.analysis_snapshot_id) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_SCOPE_MISMATCH');
  }
  const sourceStore = createFileCandidateSourceAuditStore({ directory: path.join(sourceDirectory, 'analysis'), readOnly: true });
  const run = sourceStore.findRunByIdempotencyKey(candidateSourceAuditInputKey(
    analysisSnapshot.analysis_snapshot_id, sourceAuditProfile));
  const recoveryBatchIds = new Set((run.recovery_lineage || [])
    .filter(event => event.state === 'RESERVED').map(event => event.audit_batch_id));
  const recoveryRecords = recoveryBatchIds.size === 0 ? []
    : sourceStore.listModelRuns(run.audit_run_id)
      .filter(record => recoveryBatchIds.has(record.audit_batch_id));
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  const created = fs.lstatSync(outputDirectory);
  const identity = Object.freeze({ directory: outputDirectory, dev: created.dev, ino: created.ino });
  try {
    const sourceFiles = ['local-source-bundle.json', ...(combined ? [COMBINED_BUNDLE_FILENAME,
      ...combined.combinedSourceBundle.prior_source_bundles.map(row => row.relative_path)] : [])];
    for (const relativePath of sourceFiles) {
      copyPrivateFile(sourceDirectory, outputDirectory, relativePath);
    }
    const analysisDirectory = path.join(outputDirectory, 'analysis');
    fs.mkdirSync(analysisDirectory, { mode: 0o700 });
    const destinationAnalysisStore = createFilePhase1AStore({ directory: analysisDirectory,
      format: 'legacy-v1' });
    destinationAnalysisStore.putRun(readScopeRun(sourceRun));
    destinationAnalysisStore.putSnapshot(analysisSnapshot);
    const destinationStore = createFileCandidateSourceAuditStore({ directory: analysisDirectory });
    destinationStore.putRun(run);
    destinationStore.putAudit(audit.audit);
    for (const record of recoveryRecords) destinationStore.putModelRun(record);
    const checkedContext = await createSavedProcessSourceContextReader({ snapshot: analysisSnapshot,
      directory: outputDirectory })();
    const checkedAudit = readSavedCandidateSourceAudit({ snapshot: analysisSnapshot,
      directory: outputDirectory,
      ...(sourceAuditProfile === undefined ? {} : { sourceAuditProfile }) });
    const checkedReadScope = createSavedStorylineReadScopeReader({ directory: outputDirectory,
      reviewStore: { readByStorylineReleaseId: async () => null } });
    const checkedProjection = await checkedReadScope.read({ analysis_run_id: sourceRun.analysis_run_id });
    if (checkedContext.source_bundle_id !== context.source_bundle_id
      || checkedAudit.status !== 'ready' || checkedAudit.candidate_source_audit_id !== audit.candidate_source_audit_id
      || JSON.stringify(destinationStore.listModelRuns(run.audit_run_id)) !== JSON.stringify(recoveryRecords)
      || checkedProjection.analysis_snapshot_id !== analysisSnapshot.analysis_snapshot_id) {
      throw new Error('PROCESS_SOURCE_PACKAGE_VERIFICATION_FAILED');
    }
    retirePrivateKernelLock({ directory: analysisDirectory,
      name: '.candidate-source-audit.json.kernel-lock-v1',
      legacy_name: '.candidate-source-audit.json.lock' });
    const result = { directory: outputDirectory, analysis_run_id: sourceRun.analysis_run_id,
      analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
      source_bundle_id: context.source_bundle_id,
      ...(context.combined_source_bundle_id
        ? { combined_source_bundle_id: context.combined_source_bundle_id } : {}),
      candidate_source_audit_id: audit.candidate_source_audit_id,
      files: [...sourceFiles, 'analysis/phase1a-analysis.json',
        'analysis/candidate-source-audit.json'].map(relativePath => {
        const bytes = fs.readFileSync(path.join(outputDirectory, relativePath));
        return { relative_path: relativePath, byte_length: bytes.length,
          sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
      }) };
    Object.defineProperty(result, OWNED_OUTPUT, { value: identity });
    return result;
  } catch (error) {
    removeOwnedOutput(outputDirectory, identity);
    throw error;
  }
}

module.exports = { prepareProcessSourcePackage, removePreparedProcessSourcePackage };
