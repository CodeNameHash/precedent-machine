'use strict';
const assert = require('node:assert/strict');
const { contentId } = require('../storylines/phase0-analysis');
const { modelRequestDigest } = require('../storylines/phase1a-model-provider');
const { verifyQuotation } = require('../storylines/phase1a-analysis');
const { assertRepairPlainData } = require('../storylines/extraction-response-repair');
const { validateCandidateSourceAuditOutput, planCandidateSourceAuditBatches } = require('../storylines/phase1c-candidate-source-audit');
const { buildCandidateSourceAuditRequest, candidateSourceAuditRenderedPromptByteCount } = require('../storylines/phase1c-candidate-source-audit-runner');
const { proposedRevisionBase } = require('./proposed-revision-correction');
const { currentRevision } = require('../storylines/revision-lineage');
const { isDeepStrictEqual } = require('node:util');

function seal(kind, value, key) {
  const { [key]: id, ...body } = value;
  assert.equal(id, contentId(kind, body));
}

function referenceDependencies(snapshot, candidate, value) {
  const references = Object.entries(value).filter(([key]) => key.includes('reference'))
    .flatMap(([field, ref]) => (Array.isArray(ref) ? ref.map((reference, index) => ({ field: `${field}/${index}`, reference }))
      : ref === null ? [] : [{ field, reference: ref }]));
  return references.map(({ field, reference }) => {
    assert(['CANDIDATE', 'SOURCE_ANCHOR'].includes(reference.kind), 'VALID_PROPOSAL_REFERENCE_KIND');
    const targets = snapshot.candidates.filter(row => row.document_id === candidate.document_id
      && row.concept_id === reference.concept_id
      && (reference.kind === 'CANDIDATE' ? row.candidate_id === reference.candidate_id
        : row.document_id === reference.document_id && row.source_unit_id === reference.source_unit_id)
      && row.evidence.evidence_span_id === reference.evidence_span_id);
    assert.equal(targets.length, 1, 'VALID_PROPOSAL_REFERENCE_TARGET');
    const target = targets[0], revision = currentRevision(snapshot.revisions, target.candidate_id);
    assert(revision && revision.review_state === 'PROPOSED' && target.review_state === 'PROPOSED', 'VALID_PROPOSAL_REFERENCE_REVISION');
    assert.deepEqual(revision.proposed_value, target.value, 'VALID_PROPOSAL_REFERENCE_REVISION');
    const units = snapshot.source_units.filter(row => row.source_unit_id === target.source_unit_id);
    assert.equal(units.length, 1, 'VALID_PROPOSAL_REFERENCE_SOURCE');
    const evidence = verifyQuotation(units[0], target.evidence.quotation);
    assert.equal(evidence.verification_state, 'EXACT_UNIQUE_MATCH', 'VALID_PROPOSAL_REFERENCE_SOURCE');
    assert.deepEqual(evidence, target.evidence, 'VALID_PROPOSAL_REFERENCE_SOURCE');
    return { field, reference: structuredClone(reference), candidate_id: target.candidate_id,
      revision_id: revision.revision_id, evidence: structuredClone(evidence),
      candidate_disposition: target.disposition, revision_disposition: revision.disposition,
      candidate_disposition_reason: target.disposition_reason ?? null,
      revision_disposition_reason: revision.disposition_reason ?? null };
  });
}

function prepareValidSourceAuditProposalCorrection({ snapshot, prior_audit, model_run, candidate_id, revision_id,
  original_model_records, correction_scope }) {
  assert(correction_scope === undefined || correction_scope === 'WHOLE_VALUE', 'VALID_PROPOSAL_SCOPE_INVALID');
  const wholeValue = correction_scope === 'WHOLE_VALUE';
  assertRepairPlainData({ snapshot, prior_audit, model_run, candidate_id, revision_id,
    ...(original_model_records === undefined ? {} : { original_model_records }) });
  const { candidate, revision } = proposedRevisionBase(snapshot, candidate_id, revision_id);
  const missingOwner = wholeValue && candidate.concept_id === 'process.material_event'
    && candidate.value.occurrence_scope === 'MEETING_DETAIL' && candidate.value.meeting_reference === null
    && [candidate, revision].every(row => row.disposition === 'review_queue'
      && row.disposition_reason === 'PROCESS_REFERENCE_UNRESOLVED');
  if (!missingOwner) {
    assert.equal(candidate.disposition, 'resolved', 'VALID_PROPOSAL_HELD_CANDIDATE');
    assert.equal(revision.disposition, 'resolved', 'VALID_PROPOSAL_HELD_REVISION');
  }
  assert(!['bid.proposal', 'calculation', 'process.consideration_calculation'].some(kind => candidate.concept_id === kind
    || candidate.concept_id.startsWith(`${kind}.`)), 'VALID_PROPOSAL_COMPOSITION_OR_PROOF_REVIEW_REQUIRED');
  seal('candidate-source-audit', prior_audit, 'candidate_source_audit_id');
  seal('candidate-source-audit-model-run', model_run, 'model_run_id');
  assert.deepEqual(prior_audit.coverage?.missing_candidate_ids, [], 'VALID_PROPOSAL_FULL_AUDIT_REQUIRED');
  const ordered = rows => [...rows].sort((a, b) => a.candidate_id.localeCompare(b.candidate_id));
  assert.deepEqual(ordered(prior_audit.candidates), ordered(snapshot.candidates));
  assert.deepEqual(prior_audit.field_support_assessments.map(row => row.candidate_id).sort(),
    snapshot.candidates.map(row => row.candidate_id).sort(), 'VALID_PROPOSAL_FULL_AUDIT_REQUIRED');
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
  assert.deepEqual(planned.filter(row => row.audit_batch_id === audit_batch_id), [batch], 'VALID_PROPOSAL_BATCH_CHANGED');
  const expectedRequest = buildCandidateSourceAuditRequest({ analysis_snapshot: snapshot,
    profile: prior_audit.audit_profile, batch });
  assert.deepEqual(model_run.request, expectedRequest, 'VALID_PROPOSAL_REQUEST_CHANGED');
  assert.deepEqual(batch.candidates.filter(row => row.candidate_id === candidate_id), [candidate]);
  const validation = validateCandidateSourceAuditOutput({ batch, output: model_run.raw_response.output });
  const proposals = validation.audit_proposals.filter(row => row.candidate_id === candidate_id);
  assert.equal(proposals.length, 1, 'VALID_PROPOSAL_AMBIGUOUS');
  const proposal = proposals[0];
  assert.equal(proposal.proposal_state, 'MACHINE_PROPOSED');
  assert.deepEqual(proposal.validation_errors, []);
  assert(proposal.field_support.every(row => row.origin !== 'UNSUPPORTED'));
  assert.deepEqual(prior_audit.audit_proposals.filter(row => row.candidate_id === candidate_id), [proposal]);
  const finding = validation.findings.find(row => row.candidate_id === candidate_id);
  assert.deepEqual(prior_audit.field_support_assessments.filter(row => row.candidate_id === candidate_id), [finding]);
  if (!wholeValue) assert.equal(finding.concept_fit.state, 'SUPPORTED');
  else assert.deepEqual(finding.validation_errors, []);
  assert.deepEqual(finding.concept_fit_validation_errors, []);
  assert.deepEqual(finding.source_findings, []);
  let reference_dependencies;
  if (wholeValue) {
    assert(!isDeepStrictEqual(candidate.value, proposal.proposed_value), 'VALID_PROPOSAL_NO_CHANGE');
    if (missingOwner) {
      const { meeting_reference: originalOwner, ...originalRest } = candidate.value;
      const { meeting_reference: proposedOwner, ...proposedRest } = proposal.proposed_value;
      assert(proposedOwner, 'VALID_PROPOSAL_MISSING_OWNER');
      assert.deepEqual(proposedRest, originalRest, 'VALID_PROPOSAL_UNRELATED_HOLD_REPAIR');
    }
    reference_dependencies = referenceDependencies(snapshot, candidate, proposal.proposed_value);
  } else {
    const { description: oldDescription, ...oldRest } = candidate.value;
    const { description: newDescription, ...newRest } = proposal.proposed_value;
    assert.equal(typeof oldDescription, 'string');
    assert.equal(typeof newDescription, 'string');
    assert(newDescription.trim() && oldDescription !== newDescription, 'VALID_PROPOSAL_NO_DESCRIPTION_CHANGE');
    assert.deepEqual(newRest, oldRest, 'VALID_PROPOSAL_UNRELATED_CHANGE');
  }
  const ids = new Set([...proposal.field_support.flatMap(row => row.evidence_span_ids),
    ...finding.concept_fit.evidence_span_ids]);
  const evidence = [...ids].map(id => {
    const old = validation.evidence_spans.find(row => row.evidence_span_id === id);
    assert(old, 'VALID_PROPOSAL_EVIDENCE_MISSING');
    const units = snapshot.source_units.filter(unit => unit.source_unit_id === old.source_unit_id);
    assert.equal(units.length, 1);
    assert.equal(units[0].document_id, candidate.document_id);
    const exact = verifyQuotation(units[0], old.quotation);
    assert.equal(exact.verification_state, 'EXACT_UNIQUE_MATCH');
    for (const key of ['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'quotation', 'quotation_sha256'])
      assert.deepEqual(exact[key], old[key]);
    return exact;
  });
  const body = { version: wholeValue ? 'valid-source-audit-proposal-correction/2' : 'valid-source-audit-proposal-correction/1',
    ...(wholeValue ? { correction_scope, reference_dependencies } : {}),
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id, prior_revision_id: revision_id,
    original_value: structuredClone(candidate.value), proposed_value: structuredClone(proposal.proposed_value),
    prior_audit: structuredClone(prior_audit), original_model_run: structuredClone(model_run),
    ...(original_model_records === undefined ? {} : { original_model_records: structuredClone(original_model_records) }),
    original_model_run_id: model_run.model_run_id, request_digest: model_run.request_digest,
    response_digest: model_run.response_digest, audit_proposal_id: proposal.audit_proposal_id,
    evidence, state: 'SOURCE_REVIEW_REQUIRED', provider_calls: 0,
    application: false, human_acceptance: false, publication: false };
  return { correction_id: contentId('valid-source-audit-proposal-correction', body), ...body };
}
module.exports = { prepareValidSourceAuditProposalCorrection };
