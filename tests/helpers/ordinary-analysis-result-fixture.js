'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { contentId } = require('../../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../../lib/storylines/ordinary-analysis-job');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../../lib/storylines/background-section-source');
const { runLocalStorylineAnalysis } = require('../../lib/storylines/local-analysis-runner');
const { DISCLOSURE_PROCESS_PROFILE } = require('../../lib/storylines/phase2-disclosure-profile');
const { candidateSourceAuditValuePointers, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../../lib/storylines/phase1c-candidate-source-audit');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION, DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST }
  = require('../../lib/storylines/codex-cli-model-provider');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }
  = require('../../lib/storylines/phase1c-candidate-source-audit-format');
const { createBackgroundSourceFixture } = require('./background-section-structure-fixture');
const { writeCombinedFixture } = require('./combined-local-source-fixture');

function profileIdentity(profile) {
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: profile.process_contract_version || profile.contract_version,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

async function createOrdinaryAnalysisResultFixture(t, { assessmentPartition = null, storeFormat = null,
  sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  extractionProfile = DISCLOSURE_PROCESS_PROFILE, combinedFixture = null,
  extractionCandidateFactory = null, extractionPromptVersion, sourceAuditFindingFactory = null,
  roleSourceSelection = false, roleSourceSelectionVersion, sourceText, candidateProofProcessing } = {}) {
  let bundle;
  if (combinedFixture) {
    bundle = combinedFixture.primary.bundle;
  } else {
    const source = await createBackgroundSourceFixture(sourceText ? {html:require('./background-section-structure-fixture')
      .defaultHtml().replace('The board met and discussed several paths.',sourceText)} : {});
    const section = buildBackgroundSection(source);
    bundle = createLocalSourceBundle({ transactionId: source.transactionId,
      admissionSetId: source.admissionSetId,
      packageDocument: [...source.core.store.documents.values()][0],
      sourceUnits: section.source_units, orderedSection: section.ordered_section });
  }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-result-package-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDirectory = path.join(root, 'source');
  const combined = combinedFixture
    ? await writeCombinedFixture(sourceDirectory, combinedFixture.primary,
      combinedFixture.prior, 0, combinedFixture.priorRelativePath)
    : null;
  if (!combinedFixture) saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const role = roleSourceSelection ? require('../../lib/storylines/ordinary-role-source-selection')
    .deriveOrdinaryRoleSourceSelection({directory:sourceDirectory,extractionProfile,extractionPromptVersion,assessmentPartition,
      ...(roleSourceSelectionVersion ? {selectionVersion:roleSourceSelectionVersion} : {})}).binding : null;
  if (storeFormat) createFilePhase1AStore({ directory: path.join(sourceDirectory, 'analysis'), format: storeFormat });
  const extractionProvider = createModelProvider({ provider: 'offline-test', model: 'result-extraction',
    parameters: { output_contract_version: DISCLOSURE_PROCESS_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: DISCLOSURE_PROCESS_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
      const value = { contact_date: null, relative_time: request.source_unit.text,
        actors: [request.source_unit.text.split(/\s+/u)[0]], contact_form: null,
        subject: request.source_unit.text, conditions: [], related_event_references: [] };
      const candidates = extractionCandidateFactory ? extractionCandidateFactory(request)
        : [{ concept_id: 'contact.event', value, quotation: request.source_unit.text,
        field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }];
      return { candidates, unresolved_references: [],
        proposed_coverage: { state: 'COMPLETE',
          concept_ids: [...new Set(candidates.map(row => row.concept_id))] } };
    } });
  const auditProvider = createModelProvider({ provider: 'offline-test', model: 'result-audit',
    parameters: { output_contract_version: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
    complete: async request => ({ audit_batch_id: request.audit_batch_id,
      target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
          json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
            source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
        source_findings: [], concept_fit: { state: 'UNCERTAIN',
          reason: 'Synthetic package fixture. No semantic conclusion is claimed.', citations: [{
            source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } }))
        .map(finding => sourceAuditFindingFactory ? sourceAuditFindingFactory(finding, request) : finding),
      audit_proposals: [] }) });
  const provider = { get callCount() { return extractionProvider.callCount + auditProvider.callCount; },
    complete: request => request.purpose === 'candidate-source-audit'
      ? auditProvider.complete(request) : extractionProvider.complete(request) };
  const result = await runLocalStorylineAnalysis({ directory: sourceDirectory,
    extractionProfile,
    ...(candidateProofProcessing === undefined ? {} : { candidateProofProcessing }),
    ...(extractionPromptVersion === undefined ? {} : { extractionPromptVersion }),
    ...(role?.persistent_source_evidence ? {persistentSourceEvidence:role.persistent_source_evidence} : {}),
    sourceAuditProfile, provider });
  assert.equal(result.status, 'ready', JSON.stringify(result));
  const binding = { host_id: 'test-host', source_bundle_id: bundle.bundle_id,
    ...(combined ? { combined_source_bundle_id: combined.combined_source_bundle_id } : {}),
    extraction_profile_identity: profileIdentity(extractionProfile),
    source_audit_profile_identity: profileIdentity(sourceAuditProfile),
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: 'd'.repeat(64),
    ...(extractionPromptVersion === undefined ? {} : { extraction_prompt_version: extractionPromptVersion }),
    ...(role ? {role_source_selection:role} : {}),
    ...(candidateProofProcessing === undefined ? {} : { candidate_proof_processing: candidateProofProcessing }),
    ...(assessmentPartition === null ? {} : { assessment_partition: assessmentPartition }) };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'metsera-process',
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-06T10:00:00.000Z' });
  const job = { ...structuredClone(queued), status: 'READY', version: 3,
    updated_at: '2026-09-06T10:05:00.000Z', outcome: {
      analysis_run_id: result.analysis_run_id,
      analysis_snapshot_id: result.analysis_snapshot_id,
      candidate_source_audit_id: result.source_audit.candidate_source_audit_id,
      completed_source_units: result.completed_source_units,
      total_source_units: result.total_source_units } };
  return { job, provider, root, sourceDirectory, combined };
}

module.exports = { createOrdinaryAnalysisResultFixture };
