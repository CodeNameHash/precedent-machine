const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSavedProcessSourceContextReader } = require('./phase1c-saved-source-context');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { candidateSourceAuditInputKey } = require('../storylines/local-analysis-runner');
const { createFileCandidateSourceAuditStore } = require('../storylines/phase1c-candidate-source-audit-store');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');

const READ_SCOPE_RUN_FIELDS = Object.freeze([
  'analysis_run_id', 'contract_version', 'transaction_id', 'admission_set_id',
  'extraction_profile_id', 'idempotency_key', 'source_bundle_id', 'ordered_section',
  'extraction_profile', 'occurrence_identity_version', 'section_manifest', 'status',
  'analysis_snapshot_id'
]);

function readScopeRun(run) {
  if (!run || READ_SCOPE_RUN_FIELDS.some(field => !Object.hasOwn(run, field))) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID');
  }
  return Object.fromEntries(READ_SCOPE_RUN_FIELDS.map(field => [field,
    JSON.parse(JSON.stringify(run[field]))]));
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
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  try {
    fs.copyFileSync(path.join(sourceDirectory, 'local-source-bundle.json'),
      path.join(outputDirectory, 'local-source-bundle.json'), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(path.join(outputDirectory, 'local-source-bundle.json'), 0o600);
    const analysisDirectory = path.join(outputDirectory, 'analysis');
    fs.mkdirSync(analysisDirectory, { mode: 0o700 });
    const destinationAnalysisStore = createFilePhase1AStore({ directory: analysisDirectory });
    destinationAnalysisStore.putRun(readScopeRun(sourceRun));
    destinationAnalysisStore.putSnapshot(analysisSnapshot);
    const destinationStore = createFileCandidateSourceAuditStore({ directory: analysisDirectory });
    destinationStore.putRun(run);
    destinationStore.putAudit(audit.audit);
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
      || checkedProjection.analysis_snapshot_id !== analysisSnapshot.analysis_snapshot_id) {
      throw new Error('PROCESS_SOURCE_PACKAGE_VERIFICATION_FAILED');
    }
    return { directory: outputDirectory, analysis_run_id: sourceRun.analysis_run_id,
      analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
      source_bundle_id: context.source_bundle_id, candidate_source_audit_id: audit.candidate_source_audit_id,
      files: ['local-source-bundle.json', 'analysis/phase1a-analysis.json',
        'analysis/candidate-source-audit.json'].map(relativePath => {
        const bytes = fs.readFileSync(path.join(outputDirectory, relativePath));
        return { relative_path: relativePath, byte_length: bytes.length,
          sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
      }) };
  } catch (error) {
    // Only this call's exclusively created output is removed after a failed verification.
    fs.rmSync(outputDirectory, { recursive: true, force: true });
    throw error;
  }
}

module.exports = { prepareProcessSourcePackage };
