'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { NEGATIVE_DISCLOSURE_CLAIM }
  = require('./ordinary-negative-disclosure-inventory');

const REVIEWED_NEGATIVE_DISCLOSURE_SCHEMA
  = 'storylines-reviewed-negative-disclosure/1.0.0';
const INVENTORY_ID = /^ordinary-negative-disclosure-inventory:[a-f0-9]{64}$/;
const AUDIT_ID = /^candidate-source-audit:[a-f0-9]{64}$/;
const RECEIPT_ID = /^ordinary-negative-disclosure-receipt:[a-f0-9]{64}$/;
const REVIEWED_ID = /^reviewed-negative-disclosure:[a-f0-9]{64}$/;
const SCOPE_ID = /^background-examination-scope:[a-f0-9]{64}$/;
const SOURCE_BUNDLE_ID = /^local-source-bundle:[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const DESCRIPTOR_ID = /^ordinary-governed-source-descriptor:[a-f0-9]{64}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const CONTRADICTORY_CONCEPTS = new Set([
  'exclusivity.entered', 'exclusivity.extension', 'exclusivity.termination'
]);

function fail(code) {
  throw new Error(`ORDINARY_NEGATIVE_DISCLOSURE_PUBLICATION_${code}`);
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function without(value, field) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== field));
}

function validTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

function assertSourceScope(scope) {
  const keys = ['schema', 'background_examination_scope_id', 'governance_basis',
    'source_bundle_id', 'document_id', 'source_role', 'scope_kind', 'section_id',
    'start_byte', 'end_byte', 'examined_source_unit_ids', 'whole_background_section_complete',
    'whole_filing_complete', 'sec_cutoff'];
  if (!exactKeys(scope, keys)
    || scope.schema !== 'storylines-ordinary-background-examination-scope/1.0.0'
    || !SCOPE_ID.test(scope.background_examination_scope_id || '')
    || !SOURCE_BUNDLE_ID.test(scope.source_bundle_id || '')
    || !DIGEST.test(scope.document_id || '')
    || typeof scope.source_role !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(scope.source_role)
    || scope.scope_kind !== 'EXACT_BACKGROUND_SECTION'
    || !/^(?:background-section|structural-range):[a-f0-9]{64}$/.test(scope.section_id || '')
    || !Number.isSafeInteger(scope.start_byte) || scope.start_byte < 0
    || !Number.isSafeInteger(scope.end_byte) || scope.end_byte <= scope.start_byte
    || !Array.isArray(scope.examined_source_unit_ids)
    || scope.examined_source_unit_ids.length === 0
    || scope.examined_source_unit_ids.some(id => !SOURCE_UNIT_ID.test(id))
    || new Set(scope.examined_source_unit_ids).size !== scope.examined_source_unit_ids.length
    || scope.whole_background_section_complete !== true
    || scope.whole_filing_complete !== false || scope.sec_cutoff !== null
    || !['GOVERNED_DESCRIPTOR', 'VERIFIED_LEGACY_LOCAL_BUNDLE'].includes(scope.governance_basis)) {
    fail('SOURCE_SCOPE_INVALID');
  }
  return scope;
}

function assertOrdinaryNegativeDisclosureProposal(value) {
  const keys = ['ordinary_negative_disclosure_inventory_id', 'claim', 'aggregate_state',
    'fact_state', 'eligibility_state', 'examiner_origin', 'candidate_source_audit_id',
    'ordinary_governed_source_descriptor_id', 'source_scope'];
  if (!exactKeys(value, keys)
    || !INVENTORY_ID.test(value.ordinary_negative_disclosure_inventory_id || '')
    || !isDeepStrictEqual(value.claim, NEGATIVE_DISCLOSURE_CLAIM)
    || value.aggregate_state !== 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION'
    || value.fact_state !== 'ABSENT' || value.eligibility_state !== 'PROPOSED'
    || value.examiner_origin !== 'MACHINE'
    || !AUDIT_ID.test(value.candidate_source_audit_id || '')
    || (value.ordinary_governed_source_descriptor_id !== null
      && !DESCRIPTOR_ID.test(value.ordinary_governed_source_descriptor_id || ''))) fail('PROPOSAL_INVALID');
  assertSourceScope(value.source_scope);
  if ((value.source_scope.governance_basis === 'GOVERNED_DESCRIPTOR')
      !== (value.ordinary_governed_source_descriptor_id !== null)) fail('PROPOSAL_INVALID');
  return value;
}

function assertOrdinaryNegativeDisclosureProposalSnapshotBinding(value, snapshot) {
  assertOrdinaryNegativeDisclosureProposal(value);
  if (!snapshot || !Array.isArray(snapshot.documents) || !Array.isArray(snapshot.source_units)) {
    fail('SNAPSHOT_BINDING_INVALID');
  }
  const scope = value.source_scope;
  const documents = snapshot.documents.filter(row => row?.document_id === scope.document_id);
  if (documents.length !== 1) {
    fail('SNAPSHOT_BINDING_INVALID');
  }
  const documentRole = documents[0]?.sec_identity?.source_role ?? documents[0]?.source_role;
  if (documentRole !== undefined && documentRole !== scope.source_role) {
    fail('SNAPSHOT_BINDING_INVALID');
  }
  const containedUnits = snapshot.source_units.filter(unit => unit?.document_id === scope.document_id
    && Number.isSafeInteger(unit.start_byte) && Number.isSafeInteger(unit.end_byte)
    && unit.start_byte >= scope.start_byte && unit.end_byte <= scope.end_byte
    && unit.end_byte > unit.start_byte);
  if (!isDeepStrictEqual(containedUnits.map(unit => unit.source_unit_id),
    scope.examined_source_unit_ids)
    || containedUnits.some(unit => !SOURCE_UNIT_ID.test(unit.source_unit_id || ''))) {
    fail('SNAPSHOT_BINDING_INVALID');
  }
  return value;
}

function createReviewedNegativeDisclosure({ proposal, receipt_id: receiptId,
  reviewer_id: reviewerId, reviewed_at: reviewedAt }) {
  assertOrdinaryNegativeDisclosureProposal(proposal);
  if (!RECEIPT_ID.test(receiptId || '') || typeof reviewerId !== 'string'
    || !reviewerId.trim() || reviewerId.length > 200 || !validTime(reviewedAt)) fail('INPUT_INVALID');
  const body = {
    schema: REVIEWED_NEGATIVE_DISCLOSURE_SCHEMA,
    receipt_id: receiptId,
    ordinary_negative_disclosure_inventory_id:
      proposal.ordinary_negative_disclosure_inventory_id,
    candidate_source_audit_id: proposal.candidate_source_audit_id,
    ordinary_governed_source_descriptor_id:
      proposal.ordinary_governed_source_descriptor_id,
    claim: clone(proposal.claim),
    source_scope: clone(proposal.source_scope),
    fact_state: 'ABSENT',
    review_state: 'ACCEPTED',
    reviewed_by: reviewerId,
    reviewed_at: reviewedAt
  };
  return Object.freeze({ reviewed_negative_disclosure_id:
    contentId('reviewed-negative-disclosure', body), ...body });
}

function assertReviewedNegativeDisclosure(value) {
  const keys = ['reviewed_negative_disclosure_id', 'schema', 'receipt_id',
    'ordinary_negative_disclosure_inventory_id', 'candidate_source_audit_id',
    'ordinary_governed_source_descriptor_id', 'claim',
    'source_scope', 'fact_state', 'review_state', 'reviewed_by', 'reviewed_at'];
  if (!exactKeys(value, keys)
    || value.schema !== REVIEWED_NEGATIVE_DISCLOSURE_SCHEMA
    || !REVIEWED_ID.test(value.reviewed_negative_disclosure_id || '')
    || value.reviewed_negative_disclosure_id !== contentId('reviewed-negative-disclosure',
      without(value, 'reviewed_negative_disclosure_id'))
    || !RECEIPT_ID.test(value.receipt_id || '')
    || !INVENTORY_ID.test(value.ordinary_negative_disclosure_inventory_id || '')
    || !AUDIT_ID.test(value.candidate_source_audit_id || '')
    || (value.ordinary_governed_source_descriptor_id !== null
      && !DESCRIPTOR_ID.test(value.ordinary_governed_source_descriptor_id || ''))
    || !isDeepStrictEqual(value.claim, NEGATIVE_DISCLOSURE_CLAIM)
    || value.fact_state !== 'ABSENT' || value.review_state !== 'ACCEPTED'
    || typeof value.reviewed_by !== 'string' || !value.reviewed_by.trim()
    || value.reviewed_by.length > 200 || !validTime(value.reviewed_at)) fail('REVIEWED_INVALID');
  assertSourceScope(value.source_scope);
  if ((value.source_scope.governance_basis === 'GOVERNED_DESCRIPTOR')
      !== (value.ordinary_governed_source_descriptor_id !== null)) fail('REVIEWED_INVALID');
  return value;
}

function evidenceSourceUnitIds(snapshot, fact) {
  if (Array.isArray(fact?.evidence_records)) {
    return new Set(fact.evidence_records.map(row => row?.source_unit_id).filter(Boolean));
  }
  const ids = new Set(fact?.evidence_span_ids || [fact?.evidence_span_id].filter(Boolean));
  const candidate = snapshot.candidates?.find(row => row?.candidate_id === fact?.candidate_id);
  const evidence = [candidate?.evidence, ...(candidate?.supporting_evidence || [])];
  return new Set(evidence.filter(row => ids.has(row?.evidence_span_id))
    .map(row => row.source_unit_id));
}

function negativeDisclosureContradiction({ analysis_snapshot: snapshot,
  accepted_revisions: revisions = [], accepted_lawyer_facts: lawyerFacts = [], proposal }) {
  assertOrdinaryNegativeDisclosureProposalSnapshotBinding(proposal, snapshot);
  if (!snapshot || !Array.isArray(snapshot.candidates)
    || !Array.isArray(revisions) || !Array.isArray(lawyerFacts)) fail('INPUT_INVALID');
  const examined = new Set(proposal.source_scope.examined_source_unit_ids);
  return [...revisions, ...lawyerFacts].some(fact => CONTRADICTORY_CONCEPTS.has(fact?.concept_id)
    && [...evidenceSourceUnitIds(snapshot, fact)].some(id => examined.has(id)));
}

module.exports = { REVIEWED_NEGATIVE_DISCLOSURE_SCHEMA,
  assertOrdinaryNegativeDisclosureProposal, assertOrdinaryNegativeDisclosureProposalSnapshotBinding,
  assertReviewedNegativeDisclosure,
  createReviewedNegativeDisclosure, negativeDisclosureContradiction };
