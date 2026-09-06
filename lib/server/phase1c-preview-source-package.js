const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSavedProcessSourceContextReader } = require('./phase1c-saved-source-context');
const { readSavedCandidateSourceAudit } = require('./phase1c-saved-source-audit');
const { candidateSourceAuditInputKey } = require('../storylines/local-analysis-runner');
const { createFileCandidateSourceAuditStore } = require('../storylines/phase1c-candidate-source-audit-store');

async function prepareProcessSourcePackage({ sourceDirectory, analysisSnapshot, outputDirectory }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_PACKAGE_SERVER_ONLY');
  if (typeof outputDirectory !== 'string' || !path.isAbsolute(outputDirectory)
    || fs.realpathSync(path.dirname(outputDirectory)) !== path.dirname(outputDirectory)) {
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_PATH_INVALID');
  }
  if (fs.existsSync(outputDirectory)) throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_EXISTS');
  const context = await createSavedProcessSourceContextReader({ snapshot: analysisSnapshot,
    directory: sourceDirectory })();
  const audit = readSavedCandidateSourceAudit({ snapshot: analysisSnapshot, directory: sourceDirectory });
  if (audit.status !== 'ready') throw new Error('PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY');
  const sourceStore = createFileCandidateSourceAuditStore({ directory: path.join(sourceDirectory, 'analysis'), readOnly: true });
  const run = sourceStore.findRunByIdempotencyKey(candidateSourceAuditInputKey(analysisSnapshot.analysis_snapshot_id));
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  try {
    fs.copyFileSync(path.join(sourceDirectory, 'local-source-bundle.json'),
      path.join(outputDirectory, 'local-source-bundle.json'), fs.constants.COPYFILE_EXCL);
    fs.chmodSync(path.join(outputDirectory, 'local-source-bundle.json'), 0o600);
    const analysisDirectory = path.join(outputDirectory, 'analysis');
    fs.mkdirSync(analysisDirectory, { mode: 0o700 });
    const destinationStore = createFileCandidateSourceAuditStore({ directory: analysisDirectory });
    destinationStore.putRun(run);
    destinationStore.putAudit(audit.audit);
    const checkedContext = await createSavedProcessSourceContextReader({ snapshot: analysisSnapshot,
      directory: outputDirectory })();
    const checkedAudit = readSavedCandidateSourceAudit({ snapshot: analysisSnapshot, directory: outputDirectory });
    if (checkedContext.source_bundle_id !== context.source_bundle_id
      || checkedAudit.status !== 'ready' || checkedAudit.candidate_source_audit_id !== audit.candidate_source_audit_id) {
      throw new Error('PROCESS_SOURCE_PACKAGE_VERIFICATION_FAILED');
    }
    return { directory: outputDirectory, analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
      source_bundle_id: context.source_bundle_id, candidate_source_audit_id: audit.candidate_source_audit_id,
      files: ['local-source-bundle.json', 'analysis/candidate-source-audit.json'].map(relativePath => {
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
