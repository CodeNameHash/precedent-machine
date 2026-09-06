'use strict';

const REASONS = new Set(['ORIGINAL_EXTRACTION_FINDING', 'LATER_REVISIONS_NOT_DISPLAYED',
  'COMPETING_REVISIONS', 'UNVERIFIED_CANDIDATE', 'FIELD_SUPPORT_INCOMPLETE',
  'CONCEPT_FIT_NOT_SUPPORTED', 'ORIGINAL_AUDIT_FINDING', 'DEPENDENCY_AUDIT_FINDING',
  'CURRENT_REFERENCE_FINDING']);
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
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

function assertOrdinaryDraftDiagnostics(diagnostics, draft) {
  if (!exactKeys(diagnostics, ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id', 'items'])
    || diagnostics.schema !== 'storylines-ordinary-draft-diagnostics/1.0.0'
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
    const bases = proposal.revisions.filter(revision => revision.prior_revision_id == null);
    if (bases.length !== 1 || bases[0].revision_id !== item.selected_revision_id
      || !sameValue(bases[0].proposed_value, proposal.value)
      || bases[0].disposition !== proposal.disposition || bases[0].review_state !== proposal.review_state) invalid();
  });
  return diagnostics;
}

module.exports = { assertOrdinaryDraftDiagnostics };
