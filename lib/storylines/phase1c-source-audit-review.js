const { contentId } = require('./phase0-analysis');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function candidateReferences(value) {
  if (Array.isArray(value)) return value.flatMap(candidateReferences);
  if (!value || typeof value !== 'object') return [];
  return [typeof value.candidate_id === 'string' ? value.candidate_id : null,
    ...Object.values(value).flatMap(candidateReferences)].filter(Boolean);
}

function sameCandidateSet(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  const byId = new Map(right.map(candidate => [candidate?.candidate_id, candidate]));
  if (byId.size !== right.length || byId.has(undefined)) return false;
  const seen = new Set();
  for (const candidate of left) {
    if (typeof candidate?.candidate_id !== 'string' || seen.has(candidate.candidate_id)) return false;
    seen.add(candidate.candidate_id);
    const expected = byId.get(candidate.candidate_id);
    if (!expected || contentId('source-audit-review-candidate', candidate)
      !== contentId('source-audit-review-candidate', expected)) return false;
  }
  return true;
}

function assertBundle(snapshot, audit) {
  if (!audit || audit.target_scope !== 'ORIGINAL_CANDIDATE_PROPOSALS'
    || audit.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || audit.base_analysis_snapshot_digest !== contentId('candidate-source-audit-base-snapshot', snapshot)
    || !sameCandidateSet(audit.candidates, snapshot.candidates)
    || audit.candidate_source_audit_id !== contentId('candidate-source-audit',
      Object.fromEntries(Object.entries(audit).filter(([key]) => key !== 'candidate_source_audit_id')))
    || !Array.isArray(audit.field_support_assessments) || !Array.isArray(audit.audit_proposals)
    || !Array.isArray(audit.issue_projection?.candidate_issues)
    || !Array.isArray(audit.issue_projection?.dependency_issues)) {
    throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
  }
}

function projectCandidateSourceAuditForReview({ analysis_snapshot: snapshot,
  candidate_source_audit: audit, selected_proposals: selectedProposals }) {
  assertBundle(snapshot, audit);
  if (!Array.isArray(selectedProposals) || new Set(selectedProposals.map(row => row?.candidate_id)).size
    !== selectedProposals.length) throw new Error('SOURCE_AUDIT_REVIEW_SELECTION_INVALID');
  const candidates = new Map(snapshot.candidates.map(row => [row.candidate_id, row]));
  const evidenceSpans = Array.isArray(audit.evidence_spans) ? audit.evidence_spans : [];
  const evidence = new Map(evidenceSpans.map(row => [row.evidence_span_id, row]));
  if (evidence.size !== evidenceSpans.length) throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
  const issueCodes = new Map(snapshot.candidates.map(candidate => [candidate.candidate_id, new Set()]));
  for (const issue of audit.issue_projection.candidate_issues) {
    if (!issueCodes.has(issue.candidate_id) || !Array.isArray(issue.issue_codes)) {
      throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
    }
    issue.issue_codes.forEach(code => issueCodes.get(issue.candidate_id).add(code));
  }
  for (const issue of audit.issue_projection.dependency_issues) {
    if (!issueCodes.has(issue.candidate_id) || !Array.isArray(issue.issue_codes)) {
      throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
    }
    issue.issue_codes.forEach(code => issueCodes.get(issue.candidate_id).add(code));
  }
  const itemDiagnostics = selectedProposals.map(selected => {
    const candidate = candidates.get(selected?.candidate_id);
    if (!candidate || typeof selected.revision_id !== 'string'
      || !selected.proposed_value || typeof selected.proposed_value !== 'object'
      || !['NONE', 'UNIQUE', 'AMBIGUOUS'].includes(selected.clarification_state)
      || typeof selected.is_original_revision !== 'boolean') {
      throw new Error('SOURCE_AUDIT_REVIEW_SELECTION_INVALID');
    }
    const assessment = audit.field_support_assessments.find(row => row.candidate_id === candidate.candidate_id);
    const originalLaterContext = (assessment?.source_findings || [])
      .filter(finding => finding.kind === 'ATTRIBUTED_LATER_NEGATIVE' && finding.value === 'OTHER')
      .map(finding => {
        if (typeof finding.attribution !== 'string' || finding.attribution.length === 0
          || typeof finding.temporal_wording !== 'string' || finding.temporal_wording.length === 0
          || !Array.isArray(finding.evidence_span_ids) || finding.evidence_span_ids.length === 0) {
          throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
        }
        const evidenceItems = finding.evidence_span_ids.map(id => evidence.get(id));
        if (evidenceItems.some(item => !item || item.verification_state !== 'EXACT_UNIQUE_MATCH'
          || typeof item.quotation !== 'string' || item.quotation.length === 0
          || typeof item.source_unit_id !== 'string')) {
          throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
        }
        return { classification: 'UNCLASSIFIED_LATER_CONTEXT', attribution: finding.attribution,
          temporal_wording: finding.temporal_wording, evidence_items: evidenceItems.map(item => ({
            evidence_span_id: item.evidence_span_id, source_unit_id: item.source_unit_id,
            quotation: item.quotation, verification_state: item.verification_state
          })) };
      });
    const derivedWarnings = [...new Set(candidateReferences(selected.proposed_value))].sort()
      .flatMap(referencedCandidateId => {
        const referencedCodes = [...(issueCodes.get(referencedCandidateId) || [])].sort();
        return referencedCodes.length === 0 ? [] : [{
          code: 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE',
          candidate_id: candidate.candidate_id,
          revision_id: selected.revision_id,
          referenced_candidate_id: referencedCandidateId,
          referenced_issue_codes: referencedCodes,
          basis: 'CURRENT_PROPOSED_VALUE_REFERENCE',
          referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT'
        }];
      });
    return {
      candidate_id: candidate.candidate_id,
      original_candidate_evidence_state: assessment?.evidence_state || 'UNASSESSED',
      original_candidate_issue_codes: [...issueCodes.get(candidate.candidate_id)].sort(),
      original_normalisation_summaries: audit.audit_proposals
        .filter(row => row.candidate_id === candidate.candidate_id)
        .map(row => ({ audit_proposal_id: row.audit_proposal_id,
          proposal_state: row.proposal_state,
          validation_errors: clone(row.validation_errors || []) })),
      original_later_context: originalLaterContext,
      selected_revision_id: selected.revision_id,
      selected_value_scope: selected.clarification_state === 'AMBIGUOUS'
        ? 'COMPETING_REVISIONS_NOT_AUDITED'
        : selected.is_original_revision ? 'ORIGINAL_AUDITED' : 'LATER_REVISION_NOT_AUDITED',
      derived_warnings: derivedWarnings
    };
  });
  return {
    source_audit: { status: 'ready', candidate_source_audit_id: audit.candidate_source_audit_id,
      scope: 'ORIGINAL_CANDIDATE_PROPOSALS', clarification_revision_scope: 'NOT_AUDITED' },
    item_diagnostics: itemDiagnostics
  };
}

module.exports = { projectCandidateSourceAuditForReview };
