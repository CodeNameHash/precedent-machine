'use strict';

const { analyseRevisionLineage } = require('./revision-lineage');

const REASONS = new Set(['ORIGINAL_EXTRACTION_FINDING', 'LATER_REVISIONS_NOT_DISPLAYED',
  'COMPETING_REVISIONS', 'UNVERIFIED_CANDIDATE', 'FIELD_SUPPORT_INCOMPLETE',
  'CONCEPT_FIT_NOT_SUPPORTED', 'ORIGINAL_AUDIT_FINDING', 'DEPENDENCY_AUDIT_FINDING',
  'CURRENT_REFERENCE_FINDING']);
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const POLICY_ID = /^automation-policy:[a-f0-9]{64}$/;
const ASSESSMENT_ID = /^automation-assessment:[a-f0-9]{64}$/;
const DEFAULT_POLICY_ID = 'automation-policy:83292077feb7e3f52dcecc19ddf928840e27467add466076ee7b4e1a283bcfeb';
// The verified server computes this digest; public checks bind the displayed base and validate the digest's format.
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;
const REVIEW_METADATA_KEYS = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by']);

function invalid() { throw new Error('ORDINARY_DRAFT_DIAGNOSTICS_PUBLIC_INVALID'); }

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key)
      && Object.getOwnPropertyDescriptor(value, key).enumerable
      && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}

function sameValue(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

function matches(pattern, value) { return typeof value === 'string' && pattern.test(value); }

function denseArray(value) {
  return Array.isArray(value) && Reflect.ownKeys(value).length === value.length + 1
    && Array.from({ length: value.length }, (_item, index) => String(index))
      .every(key => Object.hasOwn(value, key));
}

function containsReviewMetadata(value) {
  if (!value || typeof value !== 'object') return false;
  return Object.keys(value).some(key => REVIEW_METADATA_KEYS.has(key) || containsReviewMetadata(value[key]));
}

function assertDefaultAutomation(value, items) {
  if (!exactKeys(value, ['schema', 'policy', 'assessments', 'eligible_revision_ids'])
    || value.schema !== 'storylines-ordinary-automation-assessment-public/1.0.0'
    || !exactKeys(value.policy,
      ['automation_policy_id', 'version', 'qualification_state'])
    || !matches(POLICY_ID, value.policy.automation_policy_id)
    || value.policy.automation_policy_id !== DEFAULT_POLICY_ID
    || value.policy.version !== '1.0.0'
    || value.policy.qualification_state !== 'UNQUALIFIED'
    || !denseArray(value.eligible_revision_ids) || value.eligible_revision_ids.length !== 0
    || !denseArray(value.assessments) || value.assessments.length !== items.length) invalid();
  const seen = new Set();
  value.assessments.forEach((assessment, index) => {
    const item = items[index];
    const baseReasons = [...item.reason_codes, 'NO_QUALIFIED_POLICY'].sort();
    const legacyReasons = [...baseReasons, 'LEGACY_ASSESSMENT_PARTITION'].sort();
    if (!exactKeys(assessment, ['automation_assessment_id', 'candidate_id',
      'selected_revision_id', 'selected_value_id', 'outcome', 'reason_codes'])
      || !matches(ASSESSMENT_ID, assessment.automation_assessment_id)
      || seen.has(assessment.automation_assessment_id)
      || assessment.candidate_id !== item.candidate_id
      || assessment.selected_revision_id !== item.selected_revision_id
      || assessment.selected_value_id !== item.selected_value_id
      || assessment.outcome !== 'EXCLUDED'
      || !denseArray(assessment.reason_codes) || assessment.reason_codes.length === 0
      || !assessment.reason_codes.includes('NO_QUALIFIED_POLICY')
      || (!sameValue(assessment.reason_codes, baseReasons)
        && !sameValue(assessment.reason_codes, legacyReasons))
      || assessment.reason_codes.some((code, position) =>
        !REASONS.has(code) && !['NO_QUALIFIED_POLICY', 'LEGACY_ASSESSMENT_PARTITION'].includes(code)
        || (position > 0 && assessment.reason_codes[position - 1] >= code))) invalid();
    seen.add(assessment.automation_assessment_id);
  });
}

function assertOrdinaryDraftDiagnostics(diagnostics, draft) {
  const automated = diagnostics?.schema === 'storylines-ordinary-draft-diagnostics/1.1.0';
  const keys = ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id', 'items',
    ...(automated ? ['automation'] : [])];
  if (!exactKeys(diagnostics, keys)
    || (!automated && diagnostics.schema !== 'storylines-ordinary-draft-diagnostics/1.0.0')
    || !matches(SNAPSHOT_ID, diagnostics.analysis_snapshot_id)
    || diagnostics.analysis_snapshot_id !== draft?.analysis_snapshot_id
    || !matches(AUDIT_ID, diagnostics.candidate_source_audit_id)
    || draft?.scope_kind !== 'ANALYSIS_RUN' || !denseArray(draft.proposals)
    || !denseArray(diagnostics.items) || diagnostics.items.length !== draft.proposals.length) invalid();
  const seen = new Set();
  diagnostics.items.forEach((item, index) => {
    const proposal = draft.proposals[index];
    if (!exactKeys(item, ['candidate_id', 'selected_revision_id', 'selected_value_id',
      'qualification', 'stage', 'exception_state', 'reason_codes'])
      || !matches(CANDIDATE_ID, item.candidate_id) || seen.has(item.candidate_id)
      || item.candidate_id !== proposal?.candidate_id
      || proposal.review_state !== 'PROPOSED'
      || !matches(REVISION_ID, item.selected_revision_id)
      || !matches(VALUE_ID, item.selected_value_id)
      || item.qualification !== 'UNQUALIFIED' || item.stage !== 'DRAFT'
      || !denseArray(item.reason_codes)
      || item.reason_codes.some((code, position) => !REASONS.has(code)
        || (position > 0 && item.reason_codes[position - 1] >= code))
      || item.exception_state !== (item.reason_codes.length ? 'FLAGGED' : 'NONE_RECORDED')
      || !denseArray(proposal.revisions) || containsReviewMetadata(proposal.revisions)) invalid();
    seen.add(item.candidate_id);
    const revisionIds = new Set();
    for (const revision of proposal.revisions) {
      if (!revision || revision.candidate_id !== item.candidate_id
        || !matches(REVISION_ID, revision.revision_id) || revisionIds.has(revision.revision_id)) invalid();
      revisionIds.add(revision.revision_id);
    }
    let lineage;
    try { lineage = analyseRevisionLineage(proposal.revisions, item.candidate_id); } catch { invalid(); }
    const base = lineage.bases[0];
    if (base.revision_id !== item.selected_revision_id
      || !sameValue(base.proposed_value, proposal.value)
      || base.disposition !== proposal.disposition || base.review_state !== proposal.review_state) invalid();
  });
  if (automated) assertDefaultAutomation(diagnostics.automation, diagnostics.items);
  return diagnostics;
}

module.exports = { assertOrdinaryDraftDiagnostics };
