'use strict';

const { analyseRevisionLineage } = require('./revision-lineage');

const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^revision:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const FOLLOWUP_ID = /^process-reference-followup:[a-f0-9]{64}$/;
const DOCUMENT_ID = /^[a-f0-9]{64}$/;
const PROFILE = Object.freeze({
  contract_version: 'storylines-process-reference-followup/1.1.0',
  target_scope: 'EXPLICIT_SOURCE_BACKED_CORRECTIONS',
  output_contract_version: 'storylines-process-reference-followup-output/1.1.0',
  output_contract_digest: 'c5d085bb1deac7df3862b7dedd153c142981fe94965e6fd45241e6a28155ad96'
});

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function containsPrivateKey(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsPrivateKey);
  const forbidden = new Set(['model_runs', 'batch_ids', 'raw_response', 'stdout', 'stderr', 'prompt',
    'request', 'response', 'receipt', 'receipt_id', 'request_binding', 'binding', 'directory']);
  return Object.entries(value).some(([key, item]) => forbidden.has(key) || containsPrivateKey(item));
}

function validEvidence(row) {
  return exactKeys(row, ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
    'end_byte', 'quotation', 'quotation_sha256', 'verification_state'])
    && EVIDENCE_ID.test(row.evidence_span_id || '') && DOCUMENT_ID.test(row.document_id || '')
    && SOURCE_UNIT_ID.test(row.source_unit_id || '')
    && Number.isSafeInteger(row.start_byte) && row.start_byte >= 0
    && Number.isSafeInteger(row.end_byte) && row.end_byte > row.start_byte
    && typeof row.quotation === 'string' && row.quotation.length > 0
    && /^[a-f0-9]{64}$/.test(row.quotation_sha256 || '')
    && row.verification_state === 'EXACT_UNIQUE_MATCH';
}

function validSuccessor(revision, result, ownerCandidateId) {
  const provenance = revision?.reference_followup_provenance;
  if (!exactKeys(provenance, ['contract_version', 'reference_followup_profile',
    'bound_parent_revision_ids', 'editable_fields', 'reference_candidate_ids',
    'required_evidence', 'field_evidence', 'evidence'])
    || provenance.contract_version !== 'storylines-process-reference-followup/1.1.0'
    || JSON.stringify(provenance.reference_followup_profile) !== JSON.stringify(PROFILE)
    || !Array.isArray(revision.prior_revision_ids) || revision.prior_revision_ids.length === 0
    || JSON.stringify(revision.prior_revision_ids) !== JSON.stringify(provenance.bound_parent_revision_ids)
    || !Array.isArray(provenance.editable_fields) || provenance.editable_fields.length === 0
    || !provenance.editable_fields.every((field, index) => typeof field === 'string' && field.length > 0
      && (index === 0 || provenance.editable_fields[index - 1] < field))
    || !Array.isArray(provenance.reference_candidate_ids)
    || provenance.reference_candidate_ids.some((id, index) => !CANDIDATE_ID.test(id || '')
      || id === ownerCandidateId || result.proposals.filter(row => row.candidate_id === id).length !== 1
      || (index > 0 && provenance.reference_candidate_ids[index - 1] >= id))
    || !Array.isArray(provenance.required_evidence)
    || !provenance.field_evidence || typeof provenance.field_evidence !== 'object'
    || Array.isArray(provenance.field_evidence)
    || !Array.isArray(provenance.evidence) || provenance.evidence.length === 0
    || provenance.evidence.some((row, index) => !validEvidence(row)
      || (index > 0 && provenance.evidence[index - 1].evidence_span_id >= row.evidence_span_id))
    || !provenance.required_evidence.every(validEvidence)
    || !Array.isArray(revision.evidence_span_ids)
    || provenance.required_evidence.some(row => !result.evidence_span_ids.includes(row.evidence_span_id))
    || provenance.evidence.some(row => !revision.evidence_span_ids.includes(row.evidence_span_id)
      || !result.evidence_span_ids.includes(row.evidence_span_id))
    || !provenance.editable_fields.every(field => Object.hasOwn(provenance.field_evidence, field))
    || Object.values(provenance.field_evidence).some(row => !exactKeys(row,
      ['origin', 'evidence_span_ids'])
      || !['CURRENT_EVIDENCE', 'PRIOR_CONTEXT'].includes(row.origin)
      || !Array.isArray(row.evidence_span_ids)
      || row.evidence_span_ids.some((id, index) => !EVIDENCE_ID.test(id || '')
        || !provenance.evidence.some(evidence => evidence.evidence_span_id === id)
        || !revision.evidence_span_ids.includes(id) || !result.evidence_span_ids.includes(id)
        || (index > 0 && row.evidence_span_ids[index - 1] >= id)))
    || containsPrivateKey(revision)) return false;
  return true;
}

function isValidPublicReferenceFollowupShape(value) {
  return exactKeys(value, ['schema', 'process_reference_followup_id', 'status',
    'successor_revision_ids', 'unresolved_results'])
    && value.schema === 'storylines-public-reference-followup/1.0.0'
    && FOLLOWUP_ID.test(value.process_reference_followup_id || '')
    && ['ready', 'partial'].includes(value.status)
    && Array.isArray(value.successor_revision_ids)
    && new Set(value.successor_revision_ids).size === value.successor_revision_ids.length
    && value.successor_revision_ids.every(id => REVISION_ID.test(id || ''))
    && Array.isArray(value.unresolved_results)
    && value.unresolved_results.every(row => exactKeys(row, ['candidate_id', 'prior_revision_ids',
      'reason', 'source_unit_id', 'evidence_span_id'])
      && CANDIDATE_ID.test(row.candidate_id || '')
      && Array.isArray(row.prior_revision_ids) && row.prior_revision_ids.length > 0
      && new Set(row.prior_revision_ids).size === row.prior_revision_ids.length
      && row.prior_revision_ids.every(id => REVISION_ID.test(id || ''))
      && ['NO_EXACT_SOURCE_SUPPORT', 'AMBIGUOUS_SOURCE_SUPPORT',
        'COMPLETE_VALUE_UNAVAILABLE'].includes(row.reason)
      && SOURCE_UNIT_ID.test(row.source_unit_id || '')
      && EVIDENCE_ID.test(row.evidence_span_id || ''))
    && new Set(value.unresolved_results.map(row => row.candidate_id)).size
      === value.unresolved_results.length
    && value.successor_revision_ids.length + value.unresolved_results.length > 0
    && (value.status !== 'ready' || (value.unresolved_results.length === 0
      && value.successor_revision_ids.length > 0))
    && (value.status !== 'partial' || value.unresolved_results.length > 0)
    && !containsPrivateKey(value);
}

function isValidPublicReferenceFollowup(value, result) {
  if (!isValidPublicReferenceFollowupShape(value)
    || !Array.isArray(result?.proposals) || !Array.isArray(result?.evidence_span_ids)) return false;
  const revisions = new Map();
  const revisionCandidates = new Map();
  const leafIds = new Set();
  for (const proposal of result.proposals) {
    if (!Array.isArray(proposal?.revisions)) return false;
    let lineage;
    try { lineage = analyseRevisionLineage(proposal.revisions, proposal.candidate_id); }
    catch { return false; }
    lineage.leaves.forEach(revision => leafIds.add(revision.revision_id));
    for (const revision of proposal.revisions) {
      if (revisions.has(revision?.revision_id)) return false;
      revisions.set(revision?.revision_id, revision);
      revisionCandidates.set(revision?.revision_id, proposal.candidate_id);
    }
  }
  const outcomeCandidates = new Set();
  if (value.successor_revision_ids.some(id => {
    const revision = revisions.get(id);
    const candidateId = revisionCandidates.get(id);
    let priorLeaves;
    try {
      priorLeaves = analyseRevisionLineage(result.proposals.find(row => row.candidate_id === candidateId)
        .revisions.filter(row => row.revision_id !== id), candidateId).leaves
        .map(row => row.revision_id).sort();
    } catch { return true; }
    if (!revision || !leafIds.has(id) || !validSuccessor(revision, result, candidateId)
      || revision.candidate_id !== candidateId || outcomeCandidates.has(candidateId)
      || JSON.stringify(revision.prior_revision_ids) !== JSON.stringify(priorLeaves)) return true;
    outcomeCandidates.add(candidateId);
    return false;
  })) return false;
  const candidates = new Set();
  return value.unresolved_results.every(row => {
    if (!exactKeys(row, ['candidate_id', 'prior_revision_ids',
      'reason', 'source_unit_id', 'evidence_span_id'])) return false;
    const proposal = result.proposals.find(item => item.candidate_id === row.candidate_id);
    const revisionIds = new Set((proposal?.revisions || []).map(revision => revision.revision_id));
    let currentLeaves;
    try { currentLeaves = analyseRevisionLineage(proposal?.revisions, row.candidate_id).leaves
      .map(revision => revision.revision_id).sort(); } catch { return false; }
    return CANDIDATE_ID.test(row.candidate_id || '') && !candidates.has(row.candidate_id)
      && !outcomeCandidates.has(row.candidate_id)
      && candidates.add(row.candidate_id)
      && Array.isArray(row.prior_revision_ids) && row.prior_revision_ids.length > 0
      && new Set(row.prior_revision_ids).size === row.prior_revision_ids.length
      && row.prior_revision_ids.every(id => REVISION_ID.test(id || ''))
      && ['NO_EXACT_SOURCE_SUPPORT', 'AMBIGUOUS_SOURCE_SUPPORT',
        'COMPLETE_VALUE_UNAVAILABLE'].includes(row.reason)
      && SOURCE_UNIT_ID.test(row.source_unit_id || '')
      && EVIDENCE_ID.test(row.evidence_span_id || '')
      && proposal != null && proposal.source_unit_id === row.source_unit_id
      && (proposal.evidence_span_ids || [proposal.evidence_span_id]).includes(row.evidence_span_id)
      && result.evidence_span_ids.includes(row.evidence_span_id)
      && row.prior_revision_ids.every(id => revisionIds.has(id) && leafIds.has(id))
      && JSON.stringify(row.prior_revision_ids) === JSON.stringify(currentLeaves);
  });
}

module.exports = { isValidPublicReferenceFollowup, isValidPublicReferenceFollowupShape };
