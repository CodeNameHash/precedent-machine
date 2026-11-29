const { contentId } = require('./phase0-analysis');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION,
  CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION }
  = require('./phase1c-candidate-source-audit');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function candidateReferences(value) {
  if (Array.isArray(value)) return value.flatMap(candidateReferences);
  if (!value || typeof value !== 'object') return [];
  return [typeof value.candidate_id === 'string' ? value.candidate_id : null,
    ...Object.values(value).flatMap(candidateReferences)].filter(Boolean);
}

function exactKeys(value, expected) {
  return Object.keys(value).sort().join('\0') === [...expected].sort().join('\0');
}

function pointerSegment(value) {
  return String(value).replaceAll('~', '~0').replaceAll('/', '~1');
}

function sourceAnchors(value, pointer = '') {
  if (Array.isArray(value)) return value.flatMap((item, index) =>
    sourceAnchors(item, `${pointer}/${index}`));
  if (!value || typeof value !== 'object') return [];
  if (value.kind === 'SOURCE_ANCHOR') {
    const quotationForm = exactKeys(value, ['kind', 'concept_id', 'quotation'])
      && typeof value.concept_id === 'string' && value.concept_id.length > 0
      && typeof value.quotation === 'string' && value.quotation.length > 0;
    const locationForm = exactKeys(value,
      ['kind', 'concept_id', 'document_id', 'source_unit_id', 'evidence_span_id'])
      && ['concept_id', 'document_id', 'source_unit_id', 'evidence_span_id']
        .every(field => typeof value[field] === 'string' && value[field].length > 0);
    return quotationForm || locationForm ? [{ anchor: value, json_pointer: pointer }] : [];
  }
  return Object.entries(value).flatMap(([key, item]) =>
    sourceAnchors(item, `${pointer}/${pointerSegment(key)}`));
}

function verifiedUnit(unit) {
  if (!unit || typeof unit.text !== 'string' || typeof unit.document_id !== 'string'
    || !Number.isSafeInteger(unit.start_byte) || !Number.isSafeInteger(unit.end_byte)) return null;
  const bytes = Buffer.from(unit.text, 'utf8');
  if (unit.end_byte - unit.start_byte !== bytes.length || sha256(bytes) !== unit.text_sha256) return null;
  return bytes;
}

function exactQuotationRange(unit, quotation) {
  const bytes = verifiedUnit(unit);
  if (!bytes) return null;
  const quoted = Buffer.from(quotation, 'utf8');
  const first = quoted.length > 0 ? bytes.indexOf(quoted) : -1;
  if (first < 0 || bytes.indexOf(quoted, first + 1) >= 0) return null;
  return { start_byte: unit.start_byte + first, end_byte: unit.start_byte + first + quoted.length };
}

function verifiedPrimaryEvidence(candidate, units) {
  const item = candidate?.evidence;
  const unit = units.get(candidate?.source_unit_id);
  if (!verifiedUnit(unit) || unit.document_id !== candidate.document_id
    || item?.verification_state !== 'EXACT_UNIQUE_MATCH'
    || item.document_id !== candidate.document_id || item.source_unit_id !== candidate.source_unit_id
    || typeof item.evidence_span_id !== 'string' || typeof item.quotation !== 'string'
    || !Number.isSafeInteger(item.start_byte) || !Number.isSafeInteger(item.end_byte)
    || item.start_byte < unit.start_byte || item.end_byte > unit.end_byte
    || item.end_byte <= item.start_byte) return null;
  let exact;
  try {
    exact = sliceUtf8(unit.text, item.start_byte - unit.start_byte, item.end_byte - unit.start_byte);
  } catch {
    return null;
  }
  const { evidence_span_id: omitted, ...body } = item;
  if (exact.text !== item.quotation || exact.sha256 !== item.quotation_sha256
    || contentId('evidence-span', body) !== item.evidence_span_id
    || exactQuotationRange(unit, item.quotation)?.start_byte !== item.start_byte) return null;
  return item;
}

function sourceAnchorIssueWarnings({ owner, selected, snapshot, candidates, issueCodes }) {
  const sourceUnits = Array.isArray(snapshot.source_units) ? snapshot.source_units : [];
  const units = new Map(sourceUnits.map(unit => [unit.source_unit_id, unit]));
  if (units.size !== sourceUnits.length) return [];
  const ownerUnit = units.get(owner.source_unit_id);
  if (!ownerUnit || ownerUnit.document_id !== owner.document_id) return [];
  const matches = new Map();
  for (const reference of sourceAnchors(selected.proposed_value)) {
    const { anchor, json_pointer: jsonPointer } = reference;
    let targets;
    let referenceRange;
    let referenceSourceUnitId;
    if (Object.hasOwn(anchor, 'quotation')) {
      const range = exactQuotationRange(ownerUnit, anchor.quotation);
      if (!range) continue;
      targets = [...candidates.values()].filter(candidate => {
        const evidence = verifiedPrimaryEvidence(candidate, units);
        return candidate.candidate_id !== owner.candidate_id
          && candidate.concept_id === anchor.concept_id && evidence
          && candidate.document_id === owner.document_id && candidate.source_unit_id === owner.source_unit_id
          && evidence.start_byte <= range.start_byte && evidence.end_byte >= range.end_byte;
      });
      referenceRange = range;
      referenceSourceUnitId = owner.source_unit_id;
    } else {
      if (anchor.document_id !== owner.document_id || !units.has(anchor.source_unit_id)) continue;
      targets = [...candidates.values()].filter(candidate => {
        const evidence = verifiedPrimaryEvidence(candidate, units);
        return candidate.candidate_id !== owner.candidate_id
          && candidate.concept_id === anchor.concept_id && evidence
          && evidence.document_id === anchor.document_id && evidence.source_unit_id === anchor.source_unit_id
          && evidence.evidence_span_id === anchor.evidence_span_id;
      });
      if (targets.length === 1) {
        referenceRange = targets[0].evidence;
        referenceSourceUnitId = anchor.source_unit_id;
      }
    }
    if (targets.length !== 1) continue;
    const target = targets[0];
    const codes = [...(issueCodes.get(target.candidate_id) || [])].sort();
    if (codes.length === 0) continue;
    const key = `${jsonPointer}\0${target.candidate_id}`;
    matches.set(key, { code: 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE',
      candidate_id: owner.candidate_id, revision_id: selected.revision_id,
      json_pointer: jsonPointer, overlapping_candidate_id: target.candidate_id,
      overlapping_issue_codes: codes, basis: 'SOURCE_SPAN_OVERLAP_NOT_EVENT_IDENTITY',
      referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT',
      reference_source_unit_id: referenceSourceUnitId,
      reference_start_byte: referenceRange.start_byte, reference_end_byte: referenceRange.end_byte });
  }
  return [...matches.values()].sort((left, right) => left.json_pointer.localeCompare(right.json_pointer)
    || left.overlapping_candidate_id.localeCompare(right.overlapping_candidate_id));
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
  const conceptFitEnabled = audit.schema === PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION;
  if (conceptFitEnabled && audit.issue_projection.projection_version
    !== CONCEPT_FIT_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION) {
    throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
  }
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
    const conceptFit = conceptFitEnabled && assessment?.concept_fit ? {
      state: assessment.concept_fit.state,
      reason: assessment.concept_fit.reason,
      evidence_items: (assessment.concept_fit.evidence_span_ids || []).map(id => evidence.get(id))
    } : conceptFitEnabled && Array.isArray(assessment?.concept_fit_validation_errors)
      ? { state: 'INVALID', reason: null, evidence_items: [] }
      : { state: 'NOT_CHECKED', reason: null, evidence_items: [] };
    if (!['SUPPORTED', 'UNSUPPORTED', 'UNCERTAIN', 'INVALID', 'NOT_CHECKED'].includes(conceptFit.state)
      || (!['INVALID', 'NOT_CHECKED'].includes(conceptFit.state)
        && (typeof conceptFit.reason !== 'string' || !conceptFit.reason.trim()
          || conceptFit.evidence_items.length === 0
          || conceptFit.evidence_items.some(item => !item
            || item.verification_state !== 'EXACT_UNIQUE_MATCH')))) {
      throw new Error('SOURCE_AUDIT_REVIEW_BUNDLE_INVALID');
    }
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
      }).concat(sourceAnchorIssueWarnings({ owner: candidate, selected, snapshot, candidates, issueCodes }));
    return {
      candidate_id: candidate.candidate_id,
      original_candidate_evidence_state: assessment?.evidence_state || 'UNASSESSED',
      original_concept_fit: conceptFit,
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
