'use strict';
const assert = require('node:assert/strict');
const { contentId } = require('../storylines/phase0-analysis');
const { modelRequestDigest } = require('../storylines/phase1a-model-provider');
const { verifyQuotation } = require('../storylines/phase1a-analysis');
const { assertRepairPlainData } = require('../storylines/extraction-response-repair');
const { validateCandidateSourceAuditOutput, planCandidateSourceAuditBatches, describeSourceAuditProposalValue } = require('../storylines/phase1c-candidate-source-audit');
const { buildCandidateSourceAuditRequest, candidateSourceAuditRenderedPromptByteCount } = require('../storylines/phase1c-candidate-source-audit-runner');
const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: originalProfile } = require('../storylines/phase2-dedicated-meeting-owner-profile');
const { ORAL_CONFIRMATION_PROCESS_PROFILE: targetProfile } = require('../storylines/phase2-oral-confirmation-profile');
const { validateProcessValueForProfile, isProcessValueCompleteForProfile } = require('../storylines/process-profile-runtime');
const { proposedRevisionBase } = require('./proposed-revision-correction');

function seal(kind, value, key) {
  const { [key]: id, ...body } = value;
  assert.equal(id, contentId(kind, body));
}

function prepareProspectiveAuditProposalCorrection({ snapshot, prior_audit, model_run, candidate_id, revision_id,
  original_model_records, proposal_id, target_profile }) {
  assertRepairPlainData({ snapshot, prior_audit, model_run, candidate_id, revision_id, proposal_id, target_profile,
    ...(original_model_records === undefined ? {} : { original_model_records }) });
  const { candidate, revision } = proposedRevisionBase(snapshot, candidate_id, revision_id);
  assert.deepEqual(snapshot.extraction_profile, originalProfile, 'PROSPECTIVE_PROPOSAL_ORIGINAL_PROFILE');
  assert.deepEqual(target_profile, targetProfile, 'PROSPECTIVE_PROPOSAL_TARGET_PROFILE');
  assert.equal(candidate.concept_id, 'adviser.opinion', 'PROSPECTIVE_PROPOSAL_CONCEPT');
  assert.equal(candidate.evidence?.verification_state, 'EXACT_UNIQUE_MATCH', 'PROSPECTIVE_PROPOSAL_PRIMARY_PROOF');
  seal('candidate-source-audit', prior_audit, 'candidate_source_audit_id');
  seal('candidate-source-audit-model-run', model_run, 'model_run_id');
  assert.deepEqual(prior_audit.coverage?.missing_candidate_ids, [], 'PROSPECTIVE_PROPOSAL_FULL_AUDIT_REQUIRED');
  const ordered = rows => [...rows].sort((a, b) => a.candidate_id.localeCompare(b.candidate_id));
  assert.deepEqual(ordered(prior_audit.candidates), ordered(snapshot.candidates));
  assert.deepEqual(prior_audit.field_support_assessments.map(row => row.candidate_id).sort(),
    snapshot.candidates.map(row => row.candidate_id).sort(), 'PROSPECTIVE_PROPOSAL_FULL_AUDIT_REQUIRED');
  assert.equal(prior_audit.base_analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(prior_audit.base_analysis_snapshot_digest, contentId('candidate-source-audit-base-snapshot', snapshot));
  assert.equal(model_run.status, 'COMPLETED');
  assert.equal(model_run.request_digest, modelRequestDigest(model_run.request));
  assert.equal(model_run.response_digest, contentId('model-response', model_run.raw_response));
  assert.equal(model_run.request.base_analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(model_run.request.base_analysis_snapshot_digest, prior_audit.base_analysis_snapshot_digest);
  assert(prior_audit.batch_ids.includes(model_run.audit_batch_id));
  const { purpose, source_audit_profile, prompt, base_analysis_snapshot_id,
    base_analysis_snapshot_digest, target_scope, request_digest, ...batch } = model_run.request;
  assert.equal(purpose, 'candidate-source-audit');
  assert.equal(batch.audit_batch_id, model_run.audit_batch_id);
  const { audit_batch_id, ...batchBody } = batch;
  assert.equal(audit_batch_id, contentId('candidate-source-audit-batch', batchBody));
  assert.equal(prior_audit.target_scope, 'ORIGINAL_CANDIDATE_PROPOSALS');
  const planned = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    original_model_records,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile: prior_audit.audit_profile,
    rendered_prompt_byte_count: row => candidateSourceAuditRenderedPromptByteCount({ analysis_snapshot: snapshot,
      profile: prior_audit.audit_profile, batch: row }) });
  assert.deepEqual(prior_audit.batch_ids, planned.map(row => row.audit_batch_id));
  assert.deepEqual(planned.filter(row => row.audit_batch_id === audit_batch_id), [batch], 'PROSPECTIVE_PROPOSAL_BATCH_CHANGED');
  const expectedRequest = buildCandidateSourceAuditRequest({ analysis_snapshot: snapshot,
    profile: prior_audit.audit_profile, batch });
  assert.deepEqual(model_run.request, expectedRequest, 'PROSPECTIVE_PROPOSAL_REQUEST_CHANGED');
  assert.deepEqual(batch.candidates.filter(row => row.candidate_id === candidate_id), [candidate]);
  const validation = validateCandidateSourceAuditOutput({ batch, output: model_run.raw_response.output });
  const proposals = validation.audit_proposals.filter(row => row.candidate_id === candidate_id);
  assert.equal(proposals.length, 1, 'PROSPECTIVE_PROPOSAL_AMBIGUOUS');
  const proposal = proposals[0];
  assert.equal(proposal.proposal_state, 'MACHINE_PROPOSED');
  assert.equal(proposal.audit_proposal_id, proposal_id, 'PROSPECTIVE_PROPOSAL_ID');
  assert.deepEqual(proposal.validation_errors, ['SOURCE_AUDIT_PROPOSAL_VALUE_INVALID']);
  assert.equal(proposal.proposed_value.opinion_form, 'ORAL_CONFIRMED_IN_WRITING');
  assert.equal(proposal.proposed_value.delivery_state, 'EXPRESSLY_DELIVERED');
  assert.equal(proposal.proposed_value.written_opinion_date, null);
  const originalProposalDiagnostic = describeSourceAuditProposalValue({ concept_id: candidate.concept_id,
    proposed_value: proposal.proposed_value, target_process_profile_binding: batch.target_process_profile_binding });
  assert.equal(originalProposalDiagnostic.state, 'INCOMPLETE', 'PROSPECTIVE_PROPOSAL_NOT_COMPLETENESS_ONLY');
  validateProcessValueForProfile(target_profile, candidate.concept_id, proposal.proposed_value);
  assert.equal(isProcessValueCompleteForProfile(target_profile, candidate.concept_id, proposal.proposed_value), true);
  const originalCandidateDiagnostic = describeSourceAuditProposalValue({ concept_id: candidate.concept_id,
    proposed_value: candidate.value, target_process_profile_binding: batch.target_process_profile_binding });
  assert(proposal.field_support.every(row => row.origin !== 'UNSUPPORTED'));
  assert.deepEqual(prior_audit.audit_proposals.filter(row => row.candidate_id === candidate_id), [proposal]);
  const finding = validation.findings.find(row => row.candidate_id === candidate_id);
  assert.deepEqual(prior_audit.field_support_assessments.filter(row => row.candidate_id === candidate_id), [finding]);
  assert.deepEqual(finding.validation_errors, [], 'PROSPECTIVE_PROPOSAL_ORIGINAL_FINDING_INVALID');
  assert.equal(finding.concept_fit.state, 'SUPPORTED');
  assert.deepEqual(finding.concept_fit_validation_errors, []);
  assert.deepEqual(finding.source_findings, []);
  const ids = new Set([...proposal.field_support.flatMap(row => row.evidence_span_ids),
    ...finding.concept_fit.evidence_span_ids]);
  const evidence = [...ids].map(id => {
    const old = validation.evidence_spans.find(row => row.evidence_span_id === id);
    assert(old, 'PROSPECTIVE_PROPOSAL_EVIDENCE_MISSING');
    const units = snapshot.source_units.filter(unit => unit.source_unit_id === old.source_unit_id);
    assert.equal(units.length, 1);
    assert.equal(units[0].document_id, candidate.document_id);
    const exact = verifyQuotation(units[0], old.quotation);
    assert.equal(exact.verification_state, 'EXACT_UNIQUE_MATCH');
    for (const key of ['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'quotation_sha256'])
      assert.deepEqual(exact[key], old[key]);
    return exact;
  });
  const body = { version: 'prospective-audit-proposal-correction/1',
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id, prior_revision_id: revision_id,
    original_value: structuredClone(candidate.value), proposed_value: structuredClone(proposal.proposed_value),
    prior_audit: structuredClone(prior_audit), original_model_run: structuredClone(model_run),
    ...(original_model_records === undefined ? {} : { original_model_records: structuredClone(original_model_records) }),
    original_model_run_id: model_run.model_run_id, request_digest: model_run.request_digest,
    response_digest: model_run.response_digest, audit_proposal_id: proposal.audit_proposal_id,
    target_profile: structuredClone(target_profile),
    original_proposal_diagnostic: originalProposalDiagnostic,
    original_candidate_diagnostic: originalCandidateDiagnostic,
    original_candidate_issues: structuredClone(prior_audit.issue_projection.candidate_issues.filter(row => row.candidate_id === candidate_id)),
    original_dispositions: { candidate: candidate.disposition, revision: revision.disposition },
    target_value_complete: true, source_support: 'INDEPENDENT_REVIEW_REQUIRED',
    evidence, state: 'SOURCE_REVIEW_REQUIRED', provider_calls: 0,
    application: false, human_acceptance: false, publication: false };
  return { correction_id: contentId('prospective-audit-proposal-correction', body), ...body };
}
module.exports = { prepareProspectiveAuditProposalCorrection };
