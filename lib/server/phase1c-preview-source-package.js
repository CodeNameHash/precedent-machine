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
const { contentId } = require('../storylines/phase0-analysis');

const READ_SCOPE_RUN_FIELDS = Object.freeze([
  'analysis_run_id', 'contract_version', 'transaction_id', 'admission_set_id',
  'extraction_profile_id', 'idempotency_key', 'source_bundle_id', 'ordered_section',
  'extraction_profile', 'occurrence_identity_version', 'section_manifest', 'status',
  'analysis_snapshot_id'
]);
const OWNED_OUTPUT = Symbol('process-source-package-owned-output');
function recentMeetingRun(run) {
  return run.extraction_prompt_version === '1.5.0'
    && [require('../storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE,
      require('../storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE]
      .some(profile => require('node:util').isDeepStrictEqual(run.extraction_profile, profile))
    && require('node:util').isDeepStrictEqual(run.candidate_proof_processing,
      { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' });
}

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

function readScopeRun(run, retainCandidateProofProcessing=false) {
  if (!run || READ_SCOPE_RUN_FIELDS.some(field => !Object.hasOwn(run, field))
    || Object.hasOwn(run, 'prior_source_window')
    || Object.hasOwn(run.extraction_prompt_start_input || {}, 'prior_source_window')
    || (!retainCandidateProofProcessing&&(Object.hasOwn(run, 'candidate_proof_processing')
    || Object.hasOwn(run.extraction_prompt_start_input || {}, 'candidate_proof_processing')))) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID');
  }
  const hasCombinedId = Object.hasOwn(run, 'combined_source_bundle_id');
  const hasPriorEvidence = Object.hasOwn(run, 'prior_source_evidence');
  if (hasCombinedId !== hasPriorEvidence) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID');
  }
  const promptFields = ['extraction_prompt_version', 'extraction_prompt_binding', 'extraction_prompt_start_input'];
  const hasPrompt = promptFields.some(field => Object.hasOwn(run, field));
  const relationshipProfile = run.extraction_prompt_version === '1.4.0'
    && [require('../storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE,
      require('../storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE]
      .some(profile => require('node:util').isDeepStrictEqual(profile, run.extraction_profile));
  if (hasPrompt && (promptFields.some(field => !Object.hasOwn(run, field))
    || (!['1.2.0', '1.3.0'].includes(run.extraction_prompt_version) && !relationshipProfile
      && !(retainCandidateProofProcessing && recentMeetingRun(run))))) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ANALYSIS_RUN_INVALID');
  }
  const fields = [...READ_SCOPE_RUN_FIELDS,
    ...(retainCandidateProofProcessing?['candidate_proof_processing']:[]),
    ...(hasPrompt ? promptFields : []),
    ...(Object.hasOwn(run, 'persistent_source_evidence') ? ['persistent_source_evidence'] : []),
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
  sourceAuditProfile, selectedAudit, retainAuditFieldOriginProof = false, retainRegisteredAnalysis = false,
  retainCandidateProofProcessing = false }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_PACKAGE_SERVER_ONLY');
  if (typeof retainAuditFieldOriginProof !== 'boolean' || (retainAuditFieldOriginProof && selectedAudit !== undefined)) {
    throw new Error('PROCESS_SOURCE_PACKAGE_FIELD_ORIGIN_OPTION_INVALID');
  }
  if(typeof retainRegisteredAnalysis!=='boolean'||(retainRegisteredAnalysis&&!retainAuditFieldOriginProof)) {
    throw new Error('PROCESS_SOURCE_PACKAGE_REGISTERED_ANALYSIS_OPTION_INVALID');
  }
  if(typeof retainCandidateProofProcessing!=='boolean'||(retainCandidateProofProcessing&&!retainRegisteredAnalysis))
    throw new Error('PROCESS_SOURCE_PACKAGE_PROOF_OPTION_INVALID');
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
    ...(sourceAuditProfile === undefined ? {} : { sourceAuditProfile }),
    ...(selectedAudit === undefined ? {} : { selectedAudit }) });
  if (audit.status !== 'ready') throw new Error('PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY');
  const sourceAnalysisStore = createFilePhase1AStore({ directory:
    path.join(sourceDirectory, 'analysis'), readOnly: true });
  const sourceRun = sourceAnalysisStore.getRun(analysisSnapshot.analysis_run_id);
  const proofContext=retainCandidateProofProcessing?require('./saved-candidate-proof-context')
    .loadSavedCandidateProofContext({directory:sourceDirectory,run:sourceRun,snapshot:analysisSnapshot}):null;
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
  const sourceStore = createFileCandidateSourceAuditStore({ directory: path.join(selectedAudit?.directory || sourceDirectory, 'analysis'), readOnly: true });
  const selectedReceipt = selectedAudit?.schema === 'packaged-source-audit-selection/1'
    ? JSON.parse(fs.readFileSync(path.join(sourceDirectory, 'source-audit-selection.json'))) : null;
  const run = sourceStore.findRunByIdempotencyKey(selectedReceipt?.idempotency_key || selectedAudit?.idempotency_key
    || candidateSourceAuditInputKey(analysisSnapshot.analysis_snapshot_id, sourceAuditProfile));
  if (!run || run.candidate_source_audit_id !== audit.candidate_source_audit_id) {
    throw new Error('PROCESS_SOURCE_PACKAGE_AUDIT_SCOPE_MISMATCH');
  }
  const recoveryBatchIds = new Set((run.recovery_lineage || [])
    .filter(event => event.state === 'RESERVED').map(event => event.audit_batch_id));
  const recoveryRecords = retainAuditFieldOriginProof ? sourceStore.listModelRuns(run.audit_run_id)
    .filter(record => run.batch_ids.includes(record.audit_batch_id)) : recoveryBatchIds.size === 0 ? []
    : sourceStore.listModelRuns(run.audit_run_id)
      .filter(record => recoveryBatchIds.has(record.audit_batch_id));
  const readFieldOrigins = store => require('../storylines/phase1c-candidate-source-audit-runner')
    .readCandidateSourceAuditFieldOriginComparisons({analysis_snapshot:analysisSnapshot,store,
      ...(proofContext?{candidate_proof_context:proofContext}:{}),
      ...(['2.6.0', '2.7.0'].includes(sourceAuditProfile?.version) ? {
        original_model_records: sourceAnalysisStore.listModelRuns(sourceRun.analysis_run_id)
          .filter(record => record.status === 'COMPLETED' && record.purpose === 'source-unit-extraction')
      } : {}),
      idempotency_key:run.idempotency_key,profile:sourceAuditProfile,assessment_partition:'DEVELOPMENT'});
  if (retainAuditFieldOriginProof && !recentMeetingRun(sourceRun) && (sourceRun.extraction_prompt_version !== '1.4.0'
    || !require('node:util').isDeepStrictEqual(sourceRun.extraction_profile,
      require('../storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE))) {
    throw new Error('PROCESS_SOURCE_PACKAGE_FIELD_ORIGIN_OPTION_INVALID');
  }
  const sourceFieldOrigins = retainAuditFieldOriginProof ? readFieldOrigins(sourceStore) : null;
  const verifySelectedSource = () => {
    if (selectedAudit === undefined) return;
    const checked = readSavedCandidateSourceAudit({ snapshot: analysisSnapshot, directory: sourceDirectory,
      selectedAudit, ...(sourceAuditProfile === undefined ? {} : { sourceAuditProfile }) });
    const current = sourceStore.findRunByIdempotencyKey(run.idempotency_key);
    if (checked.status !== 'ready' || checked.candidate_source_audit_id !== audit.candidate_source_audit_id
      || JSON.stringify(current) !== JSON.stringify(run)) throw new Error('PROCESS_SOURCE_PACKAGE_AUDIT_SCOPE_MISMATCH');
  };
  verifySelectedSource();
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
    destinationAnalysisStore.putRun(readScopeRun(sourceRun,retainCandidateProofProcessing));
    destinationAnalysisStore.putSnapshot(analysisSnapshot);
    if(proofContext)for(const record of proofContext.modelRuns)destinationAnalysisStore.putModelRun(record);
    const registeredFiles=retainRegisteredAnalysis?['analysis/registered-full-run.json','analysis/registered-snapshot.json']:[];
    if(retainRegisteredAnalysis){
      for(const [index,value]of [sourceRun,analysisSnapshot].entries()) {
        fs.writeFileSync(path.join(outputDirectory,registeredFiles[index]),JSON.stringify(value),{mode:0o600,flag:'wx'});
      }
    }
    const destinationStore = createFileCandidateSourceAuditStore({ directory: analysisDirectory });
    destinationStore.putRun(run);
    destinationStore.putAudit(audit.audit);
    for (const record of recoveryRecords) destinationStore.putModelRun(record);
    let packagedSelection;
    if (selectedAudit !== undefined) {
      const receipt = { schema: 'packaged-source-audit-receipt/1',
        analysis_run_id: analysisSnapshot.analysis_run_id, analysis_snapshot_id: analysisSnapshot.analysis_snapshot_id,
        source_bundle_id: context.source_bundle_id,
        snapshot_digest: contentId('candidate-source-audit-base-snapshot', analysisSnapshot),
        audit_run_id: run.audit_run_id, candidate_source_audit_id: audit.candidate_source_audit_id,
        idempotency_key: run.idempotency_key, profile: run.profile, original_selection: selectedAudit,
        files: Object.fromEntries(['analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json']
          .map(name => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(outputDirectory, name))).digest('hex')])) };
      const bytes = Buffer.from(JSON.stringify(receipt));
      fs.writeFileSync(path.join(outputDirectory, 'source-audit-selection.json'), bytes, { mode: 0o600, flag: 'wx' });
      packagedSelection = { schema: 'packaged-source-audit-selection/1',
        receipt_sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    }
    const checkedContext = await createSavedProcessSourceContextReader({ snapshot: analysisSnapshot,
      directory: outputDirectory })();
    const checkedAudit = readSavedCandidateSourceAudit({ snapshot: analysisSnapshot,
      directory: outputDirectory,
      ...(sourceAuditProfile === undefined ? {} : { sourceAuditProfile }),
      ...(packagedSelection ? { selectedAudit: packagedSelection } : {}) });
    const checkedReadScope = createSavedStorylineReadScopeReader({ directory: outputDirectory,
      reviewStore: { readByStorylineReleaseId: async () => null } });
    const checkedProjection = await checkedReadScope.read({ analysis_run_id: sourceRun.analysis_run_id });
    if (retainAuditFieldOriginProof && (!require('node:util').isDeepStrictEqual(readFieldOrigins(destinationStore), sourceFieldOrigins)
      || !require('node:util').isDeepStrictEqual(readFieldOrigins(sourceStore), sourceFieldOrigins))) {
      throw new Error('PROCESS_SOURCE_PACKAGE_FIELD_ORIGIN_CHANGED');
    }
    if (checkedContext.source_bundle_id !== context.source_bundle_id
      || checkedAudit.status !== 'ready' || checkedAudit.candidate_source_audit_id !== audit.candidate_source_audit_id
      || JSON.stringify(destinationStore.listModelRuns(run.audit_run_id)) !== JSON.stringify(recoveryRecords)
      || checkedProjection.analysis_snapshot_id !== analysisSnapshot.analysis_snapshot_id) {
      throw new Error('PROCESS_SOURCE_PACKAGE_VERIFICATION_FAILED');
    }
    if(retainRegisteredAnalysis&&(!require('node:util').isDeepStrictEqual(sourceAnalysisStore.getRun(sourceRun.analysis_run_id),sourceRun)
      ||!require('node:util').isDeepStrictEqual(sourceAnalysisStore.getSnapshot(analysisSnapshot.analysis_snapshot_id),analysisSnapshot))) {
      throw new Error('PROCESS_SOURCE_PACKAGE_REGISTERED_ANALYSIS_CHANGED');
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
      ...(packagedSelection ? { selectedAudit: packagedSelection } : {}),
      files: [...sourceFiles, 'analysis/phase1a-analysis.json',
        'analysis/candidate-source-audit.json', ...registeredFiles, ...(packagedSelection ? ['source-audit-selection.json'] : [])].map(relativePath => {
        const bytes = fs.readFileSync(path.join(outputDirectory, relativePath));
        return { relative_path: relativePath, byte_length: bytes.length,
          sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
      }) };
    verifySelectedSource();
    Object.defineProperty(result, OWNED_OUTPUT, { value: identity });
    return result;
  } catch (error) {
    removeOwnedOutput(outputDirectory, identity);
    throw error;
  }
}

module.exports = { prepareProcessSourcePackage, removePreparedProcessSourcePackage };
