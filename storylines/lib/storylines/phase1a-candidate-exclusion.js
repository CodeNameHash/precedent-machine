'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { sha256 } = require('./utf8-coordinates');
const { getProcessProfileDefinition, isKnownProcessConceptForProfile,
  validateProcessValueForProfile, normaliseProcessCandidateInput } = require('./process-profile-runtime');

const CANDIDATE_EXCLUSION_SCHEMA = 'storylines-phase1a-candidate-exclusion/1.0.0';
const EXCLUSION_FIELDS = Object.freeze(['candidate_identity_state', 'concept_id', 'document_id',
  'evidence', 'extraction_profile_binding', 'occurrence_identity_state', 'output_candidate_index',
  'producer_model_run_id', 'raw_candidate', 'source_audit_scope', 'source_unit_id',
  'source_unit_text_sha256', 'validation_error', 'validation_stage']);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function profileBinding(profile) {
  const definition = getProcessProfileDefinition(profile);
  return {
    profile_id: definition.profile_id,
    version: definition.version,
    process_contract_version: definition.process_contract_version,
    profile_digest: contentId('extraction-profile', profile)
  };
}

function assertCandidateProposalProvenance({ proposal, context_packet: contextPacket }) {
  if (typeof proposal?.concept_id !== 'string' || !proposal.value || typeof proposal.value !== 'object'
    || Array.isArray(proposal.value)) throw new Error('ATOMIC_CANDIDATE_INVALID');
  if (!proposal.field_evidence || typeof proposal.field_evidence !== 'object'
    || Array.isArray(proposal.field_evidence)
    || JSON.stringify(Object.keys(proposal.field_evidence).sort())
      !== JSON.stringify(Object.keys(proposal.value).sort())) {
    throw new Error('FIELD_EVIDENCE_INCOMPLETE');
  }
  const exactUnresolvedSupport = (contextPacket?.unresolved_references || []).filter((item) =>
    item.state === 'UNRESOLVED' && item.evidence_role !== 'CONTEXT_ONLY'
    && item.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
    && item.evidence_span_id === item.evidence.evidence_span_id
    && item.document_id === item.evidence.document_id
    && item.source_unit_id === item.evidence.source_unit_id)
    .map((item) => ({ evidence_span_id: item.evidence_span_id,
      evidence: item.evidence, supporting_evidence: [] }));
  const exactPriorSourceSupport = (contextPacket?.prior_source_evidence?.sources || [])
    .filter(item => item.evidence?.verification_state === 'EXACT_UNIQUE_MATCH')
    .map(item => ({ evidence_span_id: item.evidence.evidence_span_id,
      evidence: item.evidence, supporting_evidence: [] }));
  const exactAdjacentSourceSupport = (contextPacket?.adjacent_source_evidence?.sources || [])
    .filter(item => item.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
      && item.source_unit_id === item.evidence.source_unit_id
      && item.document_id === item.evidence.document_id)
    .map(item => ({ evidence_span_id: item.evidence.evidence_span_id,
      evidence: item.evidence, supporting_evidence: [] }));
  const allowed = new Map([...(contextPacket?.candidates || []), ...exactUnresolvedSupport,
    ...exactPriorSourceSupport, ...exactAdjacentSourceSupport].flatMap((item) => [
    [item.evidence_span_id, [item.evidence, ...(item.supporting_evidence || [])]],
    ...(item.supporting_evidence || []).map((evidence) => [evidence.evidence_span_id, [evidence]])
  ]));
  for (const provenance of Object.values(proposal.field_evidence)) {
    if (!exactKeys(provenance, ['evidence_span_ids', 'origin'])) {
      throw new Error('FIELD_EVIDENCE_INVALID');
    }
    if (provenance?.origin === 'CURRENT_EVIDENCE') {
      if (!Array.isArray(provenance.evidence_span_ids) || provenance.evidence_span_ids.length !== 0) {
        throw new Error('FIELD_EVIDENCE_INVALID');
      }
      continue;
    }
    if (provenance?.origin !== 'PRIOR_CONTEXT') throw new Error('FIELD_EVIDENCE_INVALID');
    const ids = provenance.evidence_span_ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !allowed.has(id))) {
      throw new Error('CONTEXT_FIELD_SUPPORT_INVALID');
    }
  }
  return allowed;
}

function processReferenceShapeValid(value, definition) {
  if (value === null) return definition.nullable === true;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.concept_id !== 'string' || value.concept_id.length === 0) return false;
  // Legacy single-target mismatches become unresolved links in the resolver.
  if (definition.reference_concepts && !definition.reference_concepts.includes(value.concept_id)) return false;
  if (value.kind === 'SOURCE_ANCHOR') {
    return (exactKeys(value, ['concept_id', 'kind', 'quotation'])
        && typeof value.quotation === 'string' && value.quotation.length > 0)
      || (exactKeys(value, ['concept_id', 'document_id', 'evidence_span_id', 'kind', 'source_unit_id'])
        && ['document_id', 'evidence_span_id', 'source_unit_id']
          .every(field => typeof value[field] === 'string' && value[field].length > 0));
  }
  return ['CANDIDATE', 'PRIOR_CONTEXT'].includes(value.kind)
    && exactKeys(value, ['candidate_id', 'concept_id', 'evidence_span_id', 'kind'])
    && typeof value.candidate_id === 'string' && value.candidate_id.length > 0
    && typeof value.evidence_span_id === 'string' && value.evidence_span_id.length > 0;
}

function processFieldShapeValid(value, definition) {
  if (value === null) return definition.nullable === true;
  if (definition.type === 'string') return typeof value === 'string' && value.length > 0;
  if (definition.type === 'string_array') return Array.isArray(value)
    && value.every(item => typeof item === 'string' && item.length > 0);
  if (definition.type === 'enum') return definition.values.includes(value);
  if (definition.type === 'decimal_string') return typeof value === 'string'
    && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value);
  if (definition.type === 'positive_integer') return Number.isSafeInteger(value) && value > 0;
  if (definition.type === 'nonnegative_integer') return Number.isSafeInteger(value) && value >= 0;
  if (['money_component_array', 'conversion_input_array'].includes(definition.type)) {
    return Array.isArray(value) && value.every(item => item && typeof item === 'object'
      && !Array.isArray(item) && exactKeys(item, Object.keys(definition.item_schema))
      && Object.entries(definition.item_schema)
        .every(([field, itemDefinition]) => processFieldShapeValid(item[field], itemDefinition)));
  }
  if (definition.type === 'reference') return processReferenceShapeValid(value, definition);
  if (definition.type === 'reference_array') return Array.isArray(value)
    && value.every(item => processReferenceShapeValid(item, { ...definition, nullable: false }));
  return false;
}

function assertProcessValueFieldShapes(profile, proposal) {
  const definition = getProcessProfileDefinition(profile).concepts[proposal.concept_id];
  if (!definition) return;
  const schema = definition.value_schema;
  if (Object.keys(proposal.value).some(field => !Object.hasOwn(schema, field))
    || Object.entries(schema).some(([field, fieldDefinition]) =>
      !(fieldDefinition.required === false && !Object.hasOwn(proposal.value, field))
        && !processFieldShapeValid(proposal.value[field], fieldDefinition))) {
    throw new Error(`PROCESS_VALUE_INVALID:${proposal.concept_id}:STRUCTURAL_SHAPE`);
  }
}

function exactEvidence(unit, quotation) {
  if (typeof quotation !== 'string' || quotation.length === 0) return null;
  const unitBytes = Buffer.from(unit.text, 'utf8');
  const quoteBytes = Buffer.from(quotation, 'utf8');
  const first = unitBytes.indexOf(quoteBytes);
  if (first < 0 || unitBytes.indexOf(quoteBytes, first + 1) >= 0) return null;
  const body = {
    document_id: unit.document_id,
    source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte + first,
    end_byte: unit.start_byte + first + quoteBytes.length,
    quotation,
    quotation_sha256: sha256(quoteBytes),
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  return { evidence_span_id: contentId('evidence-span', body), ...body };
}

function exclusionBody({ proposal, index, unit, modelRunId, profile, evidence, error }) {
  return {
    schema: CANDIDATE_EXCLUSION_SCHEMA,
    output_candidate_index: index,
    raw_candidate: clone(proposal),
    concept_id: proposal.concept_id,
    validation_error: error.message,
    validation_stage: 'PROFILE_VALUE_VALIDATION',
    extraction_profile_binding: profileBinding(profile),
    producer_model_run_id: modelRunId,
    document_id: unit.document_id,
    source_unit_id: unit.source_unit_id,
    source_unit_text_sha256: unit.text_sha256,
    evidence: clone(evidence),
    candidate_identity_state: 'NOT_MINTED',
    occurrence_identity_state: 'NOT_MINTED',
    source_audit_scope: 'NOT_AUDITED'
  };
}

function referencesFor(profile, proposal) {
  const schema = getProcessProfileDefinition(profile).concepts[proposal.concept_id]?.value_schema || {};
  const declared = Object.entries(schema).flatMap(([field, definition]) => {
    if (!['reference', 'reference_array'].includes(definition.type)) return [];
    const values = definition.type === 'reference_array' ? proposal.value?.[field] : [proposal.value?.[field]];
    if (!Array.isArray(values)) return [];
    return values.filter(value => value?.kind === 'SOURCE_ANCHOR').map(reference => ({
      reference,
      allowed_concepts: definition.reference_concepts
        || (definition.reference_concept ? [definition.reference_concept] : [])
    }));
  });
  if (Object.keys(schema).length > 0) return declared;
  const found = [];
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    if (value.kind === 'SOURCE_ANCHOR' && typeof value.concept_id === 'string') {
      found.push({ reference: value, allowed_concepts: [value.concept_id] });
      return;
    }
    Object.values(value).forEach(visit);
  };
  visit(proposal.value);
  return found;
}

function assertNoExcludedDependency({ survivors, exclusions, unit, profile }) {
  for (const survivor of survivors) {
    for (const { reference, allowed_concepts: allowedConcepts } of referencesFor(profile, survivor)) {
      const anchor = exactEvidence(unit, reference.quotation);
      if (!anchor) continue;
      const matches = exclusions.filter(exclusion => reference.concept_id === exclusion.concept_id
        && allowedConcepts.includes(exclusion.concept_id)
        && exclusion.evidence.start_byte <= anchor.start_byte
        && exclusion.evidence.end_byte >= anchor.end_byte);
      if (matches.length > 0) throw new Error('CANDIDATE_EXCLUSION_DEPENDENCY_INVALID');
    }
  }
}

function partitionProcessCandidateProposals({ proposals, unit, model_run_id: modelRunId,
  extraction_profile: profile, verify_quotation: verifyQuotation, context_packet: contextPacket = null,
  original_context: originalContext = null }) {
  if (!Array.isArray(proposals)) throw new Error('CANDIDATE_EXCLUSION_PROPOSALS_INVALID');
  const survivors = [];
  const exclusions = [];
  proposals.forEach((proposal, index) => {
    assertCandidateProposalProvenance({ proposal, context_packet: contextPacket });
    assertProcessValueFieldShapes(profile, proposal);
    try {
      const value = normaliseProcessCandidateInput({profile,contextPacket,unit,verifyQuotation,
        ...(['storylines-process-extraction/2.7.0','storylines-process-extraction/2.8.0','storylines-process-extraction/2.9.0','storylines-process-extraction/2.10.0','storylines-process-extraction/2.11.0','storylines-process-extraction/2.12.0','storylines-process-extraction/2.13.0','storylines-process-extraction/2.14.0'].includes(profile.process_contract_version)
          ?{lookupOriginalCandidates:originalContext?.lookupOriginalCandidates,sourceUnits:originalContext?.sourceUnits}: {})},proposal);
      validateProcessValueForProfile(profile, proposal?.concept_id, value);
      survivors.push(proposal);
    } catch (error) {
      const expected = typeof proposal?.concept_id === 'string'
        && isKnownProcessConceptForProfile(profile, proposal.concept_id)
        && error instanceof Error
        && error.message === `PHASE2_PROCESS_VALUE_INVALID:${proposal.concept_id}`;
      const evidence = expected && typeof verifyQuotation === 'function'
        ? verifyQuotation(unit, proposal.quotation) : null;
      if (!expected || evidence?.verification_state !== 'EXACT_UNIQUE_MATCH') throw error;
      const body = exclusionBody({ proposal, index, unit, modelRunId, profile, evidence, error });
      exclusions.push({ candidate_exclusion_id: contentId('candidate-exclusion', body), ...body });
    }
  });
  assertNoExcludedDependency({ survivors, exclusions, unit, profile });
  return { survivors, exclusions };
}

function assertCandidateExclusion({ exclusion, source_unit: unit, extraction_profile: profile,
  allowed_prior_evidence_span_ids: allowedPriorEvidenceSpanIds = null }) {
  if (!exclusion || typeof exclusion !== 'object' || Array.isArray(exclusion)) {
    throw new Error('CANDIDATE_EXCLUSION_INVALID');
  }
  const { candidate_exclusion_id: id, ...body } = exclusion;
  const fieldEvidence = body.raw_candidate?.field_evidence;
  const value = body.raw_candidate?.value;
  const fieldEvidenceValid = fieldEvidence && typeof fieldEvidence === 'object'
    && !Array.isArray(fieldEvidence) && value && typeof value === 'object' && !Array.isArray(value)
    && JSON.stringify(Object.keys(fieldEvidence).sort()) === JSON.stringify(Object.keys(value).sort())
    && Object.values(fieldEvidence).every(row => row && typeof row === 'object' && !Array.isArray(row)
      && exactKeys(row, ['evidence_span_ids', 'origin']) && Array.isArray(row.evidence_span_ids)
      && (row.origin === 'CURRENT_EVIDENCE' ? row.evidence_span_ids.length === 0
        : row.origin === 'PRIOR_CONTEXT' && row.evidence_span_ids.length > 0
          && row.evidence_span_ids.every(id => typeof id === 'string' && id.length > 0)));
  const allowedPrior = allowedPriorEvidenceSpanIds == null ? null : new Set(allowedPriorEvidenceSpanIds);
  const priorEvidenceValid = allowedPrior == null || Object.values(fieldEvidence || {})
    .filter(row => row?.origin === 'PRIOR_CONTEXT')
    .every(row => row.evidence_span_ids.every(id => allowedPrior.has(id)));
  if (!exactKeys(body, ['schema', ...EXCLUSION_FIELDS])
    || id !== contentId('candidate-exclusion', body)
    || body.schema !== CANDIDATE_EXCLUSION_SCHEMA
    || !Number.isSafeInteger(body.output_candidate_index) || body.output_candidate_index < 0
    || body.concept_id !== body.raw_candidate?.concept_id
    || !fieldEvidenceValid || !priorEvidenceValid
    || body.validation_error !== `PHASE2_PROCESS_VALUE_INVALID:${body.concept_id}`
    || body.validation_stage !== 'PROFILE_VALUE_VALIDATION'
    || body.candidate_identity_state !== 'NOT_MINTED'
    || body.occurrence_identity_state !== 'NOT_MINTED'
    || body.source_audit_scope !== 'NOT_AUDITED'
    || body.document_id !== unit?.document_id || body.source_unit_id !== unit?.source_unit_id
    || body.source_unit_text_sha256 !== unit?.text_sha256
    || sha256(Buffer.from(unit?.text || '', 'utf8')) !== unit?.text_sha256
    || typeof body.producer_model_run_id !== 'string' || body.producer_model_run_id.length === 0
    || !exactKeys(body.extraction_profile_binding,
      ['process_contract_version', 'profile_digest', 'profile_id', 'version'])
    || !isDeepStrictEqual(body.extraction_profile_binding, profileBinding(profile))) {
    throw new Error('CANDIDATE_EXCLUSION_INVALID');
  }
  const evidence = exactEvidence(unit, body.raw_candidate.quotation);
  if (!evidence || !isDeepStrictEqual(evidence, body.evidence)) {
    throw new Error('CANDIDATE_EXCLUSION_EVIDENCE_INVALID');
  }
  try {
    assertProcessValueFieldShapes(profile, body.raw_candidate);
  } catch {
    throw new Error('CANDIDATE_EXCLUSION_INVALID');
  }
  try {
    validateProcessValueForProfile(profile, body.concept_id, body.raw_candidate.value);
  } catch (error) {
    if (error instanceof Error && error.message === body.validation_error) return clone(exclusion);
  }
  throw new Error('CANDIDATE_EXCLUSION_INVALID');
}

function candidateExclusionEvidenceSpanIds(exclusion) {
  return [...new Set([exclusion?.evidence?.evidence_span_id,
    ...Object.values(exclusion?.raw_candidate?.field_evidence || {})
      .flatMap(row => row?.origin === 'PRIOR_CONTEXT' ? row.evidence_span_ids || [] : [])]
    .filter(Boolean))].sort();
}

function assertCandidateExclusionCoverage({ candidate_exclusions: exclusions, semantic_coverage: coverage }) {
  if (!Array.isArray(exclusions) || exclusions.length === 0
    || !exactKeys(coverage, ['absence_of_other_exclusions', 'affected_source_unit_ids', 'basis',
      'candidate_exclusion_ids', 'state'])
    || coverage.state !== 'PARTIAL' || coverage.basis !== 'PROFILE_VALUE_EXCLUSIONS'
    || coverage.absence_of_other_exclusions !== 'NOT_CLAIMED'
    || JSON.stringify(coverage.candidate_exclusion_ids)
      !== JSON.stringify(exclusions.map(row => row.candidate_exclusion_id))
    || JSON.stringify(coverage.affected_source_unit_ids)
      !== JSON.stringify([...new Set(exclusions.map(row => row.source_unit_id))])) {
    throw new Error('CANDIDATE_EXCLUSION_COVERAGE_INVALID');
  }
  return clone(coverage);
}

module.exports = { CANDIDATE_EXCLUSION_SCHEMA, assertCandidateExclusion,
  assertCandidateExclusionCoverage, assertCandidateProposalProvenance,
  candidateExclusionEvidenceSpanIds, partitionProcessCandidateProposals };
