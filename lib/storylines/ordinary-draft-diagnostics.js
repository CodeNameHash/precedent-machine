'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { createRevisionId } = require('./phase1a-analysis');
const { DISCLOSURE_PROCESS_PROFILE } = require('./phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('./phase2-deal-jump-profile');
const { PROPOSAL_RESPONSE_PROCESS_PROFILE }
  = require('./phase2-proposal-response-profile');
const { isProcessValueCompleteForProfile } = require('./process-profile-runtime');
const { assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshot,
  assertCandidateSourceAuditSnapshotProfile, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  projectCandidateSourceAuditIssues } = require('./phase1c-candidate-source-audit');
const { projectCandidateSourceAuditForReview } = require('./phase1c-source-audit-review');
const { analyseRevisionLineage } = require('./revision-lineage');

function invalid() { throw new Error('ORDINARY_DRAFT_DIAGNOSTICS_INPUT_INVALID'); }
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

function revisionHistory(revisions, base) {
  for (const row of revisions) {
    if (row === base) continue;
    if (row.occurrence_id !== base.occurrence_id
      || row.revision_id !== contentId('revision', Object.fromEntries(Object.entries(row)
        .filter(([key]) => key !== 'revision_id')))) invalid();
  }
  let lineage;
  try { lineage = analyseRevisionLineage(revisions, base.candidate_id); } catch { invalid(); }
  return { later: revisions.length > 1, competing: lineage.leaves.length > 1 };
}

function projectOrdinaryDraftDiagnostics({ snapshot, audit, draft,
  sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }) {
  try {
    assertCandidateSourceAuditSnapshot(snapshot);
    assertCandidateSourceAuditProfile(sourceAuditProfile);
    assertCandidateSourceAuditSnapshotProfile(snapshot, sourceAuditProfile);
  } catch { invalid(); }
  if (![DISCLOSURE_PROCESS_PROFILE, DEAL_JUMP_PROCESS_PROFILE,
    PROPOSAL_RESPONSE_PROCESS_PROFILE]
    .some(profile => isDeepStrictEqual(snapshot.extraction_profile, profile))
    || draft?.scope_kind !== 'ANALYSIS_RUN' || draft.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || !isDeepStrictEqual(draft.read_scope, { analysis_run_id: snapshot.analysis_run_id })
    || !Array.isArray(draft.proposals) || !Array.isArray(snapshot.revisions)
    || draft.proposals.length !== snapshot.candidates.length
    || new Set(snapshot.candidates.map(row => row.candidate_id)).size !== snapshot.candidates.length
    || new Set(snapshot.revisions.map(row => row.revision_id)).size !== snapshot.revisions.length) invalid();
  const candidateIds = new Set(snapshot.candidates.map(row => row.candidate_id));
  if (snapshot.revisions.some(row => !candidateIds.has(row.candidate_id))) invalid();
  const histories = [];
  const selected = snapshot.candidates.map((candidate, index) => {
    const displayed = draft.proposals[index];
    const revisions = snapshot.revisions.filter(row => row.candidate_id === candidate.candidate_id);
    let lineage;
    try { lineage = analyseRevisionLineage(revisions, candidate.candidate_id); } catch { invalid(); }
    const base = lineage.bases[0];
    if (displayed?.candidate_id !== candidate.candidate_id
      || displayed.concept_id !== candidate.concept_id
      || displayed.disposition !== candidate.disposition || displayed.review_state !== candidate.review_state
      || !isDeepStrictEqual(displayed.value, candidate.value)
      || !isDeepStrictEqual(base.proposed_value, candidate.value)
      || base.revision_id !== createRevisionId(candidate, base.occurrence_id)
      || base.revision_id !== contentId('revision', Object.fromEntries(Object.entries(base)
        .filter(([key]) => !['revision_id', 'candidate_id'].includes(key))))
      || !isDeepStrictEqual(displayed.revisions, revisions)) invalid();
    histories.push(revisionHistory(revisions, base));
    return { candidate_id: candidate.candidate_id, revision_id: base.revision_id,
      proposed_value: candidate.value, clarification_state: 'NONE', is_original_revision: true };
  });
  if (!audit || audit.schema !== sourceAuditProfile.contract_version
    || !Array.isArray(audit.field_support_assessments)
    || new Set(audit.field_support_assessments.map(row => row.candidate_id)).size
      !== audit.field_support_assessments.length
    || audit.field_support_assessments.some(row => !candidateIds.has(row.candidate_id))
    || !isDeepStrictEqual(audit.audit_profile, sourceAuditProfile)
    || !isDeepStrictEqual(audit.issue_projection, projectCandidateSourceAuditIssues(audit))) invalid();
  const projected = projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, selected_proposals: selected });
  return {
    schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: audit.candidate_source_audit_id,
    items: projected.item_diagnostics.map((diagnostic, index) => {
      const candidate = snapshot.candidates[index];
      const assessment = audit.field_support_assessments.find(row => row.candidate_id === candidate.candidate_id);
      const reasons = new Set();
      if (candidate.disposition !== 'resolved') reasons.add('ORIGINAL_EXTRACTION_FINDING');
      if (histories[index].later) reasons.add('LATER_REVISIONS_NOT_DISPLAYED');
      if (histories[index].competing) reasons.add('COMPETING_REVISIONS');
      if (candidate.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
        || !isProcessValueCompleteForProfile(snapshot.extraction_profile, candidate.concept_id, candidate.value)) {
        reasons.add('UNVERIFIED_CANDIDATE');
      }
      if (diagnostic.original_candidate_evidence_state !== 'SUPPORTED'
        || assessment?.validation_errors?.length !== 0) reasons.add('FIELD_SUPPORT_INCOMPLETE');
      if (diagnostic.original_concept_fit.state !== 'SUPPORTED'
        || assessment?.concept_fit_validation_errors?.length !== 0) reasons.add('CONCEPT_FIT_NOT_SUPPORTED');
      if (diagnostic.original_candidate_issue_codes.length > 0) reasons.add('ORIGINAL_AUDIT_FINDING');
      if (audit.issue_projection.dependency_issues.some(row => row.candidate_id === candidate.candidate_id)) {
        reasons.add('DEPENDENCY_AUDIT_FINDING');
      }
      if (diagnostic.derived_warnings.length > 0) reasons.add('CURRENT_REFERENCE_FINDING');
      return { candidate_id: candidate.candidate_id, selected_revision_id: selected[index].revision_id,
        selected_value_id: contentId('ordinary-draft-value', candidate.value),
        qualification: 'UNQUALIFIED', stage: 'DRAFT',
        exception_state: reasons.size ? 'FLAGGED' : 'NONE_RECORDED', reason_codes: [...reasons].sort() };
    })
  };
}

function attachOrdinaryAutomationAssessment(diagnostics, automation) {
  if (diagnostics?.schema !== 'storylines-ordinary-draft-diagnostics/1.0.0'
    || automation?.schema !== 'storylines-ordinary-automation-assessment-public/1.0.0'
    || !Array.isArray(diagnostics.items) || !Array.isArray(automation.assessments)
    || diagnostics.items.length !== automation.assessments.length
    || diagnostics.items.some((item, index) => {
      const assessment = automation.assessments[index];
      return assessment?.candidate_id !== item.candidate_id
        || assessment.selected_revision_id !== item.selected_revision_id
        || assessment.selected_value_id !== item.selected_value_id;
    })) invalid();
  return { ...clone(diagnostics), schema: 'storylines-ordinary-draft-diagnostics/1.1.0',
    automation: clone(automation) };
}

module.exports = { attachOrdinaryAutomationAssessment, projectOrdinaryDraftDiagnostics };
