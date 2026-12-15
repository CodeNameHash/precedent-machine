'use strict';

const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { validateOrderedSectionStructuralGroupProjection }
  = require('./phase1a-section-context');
const { getProcessProfileDefinition, isKnownProcessConceptForProfile, validateProcessValueForProfile }
  = require('./process-profile-runtime');
const { sha256 } = require('./utf8-coordinates');

const STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_VERSION
  = 'storylines-process-structural-group-extraction-output/2.0.0';
const STRUCTURAL_GROUP_NORMALISATION_SCHEMA
  = 'storylines-process-structural-group-normalisation/2.0.0';
const VALIDATED_PRIOR_CONTEXT_SCHEMA = 'storylines-validated-prior-context/1.0.0';
const PRIOR_SOURCE_EVIDENCE_SCHEMA = 'storylines-prior-source-evidence/2.0.0';
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT = deepFreeze({
  candidates: [{ candidate_ref: 'response-local unique string', source_unit_id: 'exact supplied member ID',
    concept_id: 'profile concept ID', value: 'typed value', quotation: 'exact owner-unit quotation',
    field_evidence: 'one row per value field, shaped as {support:[...]}. CURRENT_UNIT and CURRENT_GROUP support entries use exact response-local {source_unit_id, quotation} citations. PRIOR_CONTEXT support entries use exact supplied evidence_span_ids.',
    reference_rule: 'group candidate references are {kind: GROUP_CANDIDATE, candidate_ref, concept_id}; durable IDs are forbidden' }],
  unresolved_references: [{ source_unit_id: 'exact supplied member ID', reference_text: 'string',
    quotation: 'exact owner-unit quotation', candidate_ref: 'optional response-local candidate ref' }],
  member_coverage: [{ source_unit_id: 'each supplied member exactly once', state: 'COMPLETE or PARTIAL',
    concept_ids: ['unique concept IDs'] }]
});
const STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST
  = sha256(JSON.stringify(STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function containsGroupCandidateToken(value) {
  if (Array.isArray(value)) return value.some(containsGroupCandidateToken);
  if (!value || typeof value !== 'object') return false;
  if (value.kind === 'GROUP_CANDIDATE') return true;
  return Object.values(value).some(containsGroupCandidateToken);
}

function expectedProcessValueErrors(profile, conceptId) {
  const prefixes = new Map([
    ['storylines-process-extraction/1.0.0', ['PROCESS_VALUE_INVALID']],
    ['storylines-process-extraction/2.0.0', ['PROCESS_VALUE_INVALID', 'PHASE2_PROCESS_VALUE_INVALID']],
    ['storylines-process-extraction/2.1.0', ['PROCESS_VALUE_INVALID', 'PHASE2_PROCESS_VALUE_INVALID',
      'DISCLOSURE_PROCESS_VALUE_INVALID']],
    ['storylines-process-extraction/2.2.0', ['PROCESS_VALUE_INVALID', 'PHASE2_PROCESS_VALUE_INVALID',
      'DISCLOSURE_PROCESS_VALUE_INVALID', 'CLARIFIED_PROCESS_VALUE_INVALID']],
    ['storylines-process-extraction/2.3.0', ['PROCESS_VALUE_INVALID', 'PHASE2_PROCESS_VALUE_INVALID',
      'DISCLOSURE_PROCESS_VALUE_INVALID', 'CLARIFIED_PROCESS_VALUE_INVALID',
      'DEAL_JUMP_PROCESS_VALUE_INVALID']],
    ['storylines-process-extraction/2.4.0', ['PROCESS_VALUE_INVALID', 'PHASE2_PROCESS_VALUE_INVALID',
      'DISCLOSURE_PROCESS_VALUE_INVALID', 'CLARIFIED_PROCESS_VALUE_INVALID',
      'DEAL_JUMP_PROCESS_VALUE_INVALID', 'PROPOSAL_RESPONSE_PROCESS_VALUE_INVALID']]
  ]);
  return new Set(prefixes.get(profile.process_contract_version)
    .map(prefix => `${prefix}:${conceptId}`));
}

function assertManifestIdentity(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('STRUCTURAL_GROUP_MANIFEST_INVALID');
  }
  const { section_manifest_id: id, ...body } = manifest;
  if (id !== contentId('ordered-section-manifest', body)) {
    throw new Error('STRUCTURAL_GROUP_MANIFEST_INVALID');
  }
  try {
    validateOrderedSectionStructuralGroupProjection({
      collection_version: manifest.collection_version,
      document_id: manifest.document_id,
      source_unit_ids: manifest.source_unit_ids,
      structural_groups: manifest.structural_groups,
      unit_provenance: manifest.unit_provenance,
      units: manifest.units
    });
  } catch {
    throw new Error('STRUCTURAL_GROUP_MANIFEST_INVALID');
  }
}

function exactMemberUnits(manifest, groupId, supplied) {
  const group = manifest.structural_groups.find(row => row.structural_group_id === groupId);
  if (!group) throw new Error('STRUCTURAL_GROUP_NOT_FOUND');
  if (!Array.isArray(supplied)
    || JSON.stringify(supplied.map(row => row?.source_unit_id))
      !== JSON.stringify(group.members.map(row => row.source_unit_id))) {
    throw new Error('STRUCTURAL_GROUP_SOURCE_UNIT_INVALID');
  }
  const manifestById = new Map(manifest.units.map(row => [row.source_unit_id, row]));
  for (const unit of supplied) {
    const saved = manifestById.get(unit.source_unit_id);
    if (!saved || unit.document_id !== saved.document_id || unit.start_byte !== saved.start_byte
      || unit.end_byte !== saved.end_byte || unit.text_sha256 !== saved.text_sha256
      || typeof unit.text !== 'string' || sha256(unit.text) !== unit.text_sha256) {
      throw new Error('STRUCTURAL_GROUP_SOURCE_UNIT_INVALID');
    }
  }
  return { group, byId: new Map(supplied.map(unit => [unit.source_unit_id, unit])) };
}

function validPriorEvidence(evidence) {
  if (!exactKeys(evidence, ['evidence_span_id', 'document_id', 'source_unit_id', 'start_byte',
    'end_byte', 'quotation', 'quotation_sha256', 'verification_state'])
    || evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
    || typeof evidence.document_id !== 'string' || !evidence.document_id
    || typeof evidence.source_unit_id !== 'string' || !evidence.source_unit_id
    || !Number.isSafeInteger(evidence.start_byte) || !Number.isSafeInteger(evidence.end_byte)
    || evidence.start_byte < 0 || evidence.end_byte <= evidence.start_byte
    || typeof evidence.quotation !== 'string' || !evidence.quotation
    || evidence.end_byte - evidence.start_byte !== Buffer.byteLength(evidence.quotation, 'utf8')
    || evidence.quotation_sha256 !== sha256(evidence.quotation)) return false;
  const { evidence_span_id: id, ...body } = evidence;
  return id === contentId('evidence-span', body);
}

function priorEvidenceIndex(packet, manifest, group) {
  const currentGroupIndex = manifest.structural_groups
    .findIndex(row => row.structural_group_id === group.structural_group_id);
  const expectedCompletedGroupIds = manifest.structural_groups.slice(0, currentGroupIndex)
    .map(row => row.structural_group_id);
  if (!exactKeys(packet, ['schema', 'section_manifest_id', 'completed_structural_groups',
    'source_units', 'candidates', 'prior_source_evidence'])
    || packet.schema !== VALIDATED_PRIOR_CONTEXT_SCHEMA
    || packet.section_manifest_id !== manifest.section_manifest_id
    || !Array.isArray(packet.completed_structural_groups)
    || packet.completed_structural_groups.some(row => !exactKeys(row,
      ['structural_group_id', 'execution_state', 'semantic_coverage'])
      || row.execution_state !== 'COMPLETED'
      || !['COMPLETE', 'PARTIAL'].includes(row.semantic_coverage))
    || JSON.stringify(packet.completed_structural_groups.map(row => row.structural_group_id))
      !== JSON.stringify(expectedCompletedGroupIds)
    || !Array.isArray(packet.source_units) || !Array.isArray(packet.candidates)
    || !Array.isArray(packet.prior_source_evidence)) {
    throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
  }
  const map = new Map();
  const candidateIds = new Set();
  const unitById = new Map(manifest.units.map((unit, index) => [unit.source_unit_id, { unit, index }]));
  const firstCurrentIndex = Math.min(...group.members.map(member => unitById.get(member.source_unit_id).index));
  const completedGroupIds = new Set(packet.completed_structural_groups
    .map(row => row.structural_group_id));
  const priorSourceById = new Map();
  for (const source of packet.source_units) {
    const location = unitById.get(source?.source_unit_id);
    if (!location || priorSourceById.has(source.source_unit_id) || location.index >= firstCurrentIndex
      || source.document_id !== manifest.document_id || source.document_id !== location.unit.document_id
      || source.start_byte !== location.unit.start_byte || source.end_byte !== location.unit.end_byte
      || source.text_sha256 !== location.unit.text_sha256 || typeof source.text !== 'string'
      || sha256(source.text) !== source.text_sha256) {
      throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
    }
    priorSourceById.set(source.source_unit_id, source);
  }
  const addEvidence = evidence => {
    const location = unitById.get(evidence?.source_unit_id);
    const source = priorSourceById.get(evidence?.source_unit_id);
    const reverified = source ? verifyQuotation(source, evidence.quotation) : null;
    if (!validPriorEvidence(evidence) || evidence.document_id !== manifest.document_id
      || !location || !source || location.index >= firstCurrentIndex
      || evidence.start_byte < location.unit.start_byte || evidence.end_byte > location.unit.end_byte
      || JSON.stringify(canonical(reverified)) !== JSON.stringify(canonical(evidence))) {
      throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
    }
    const existing = map.get(evidence.evidence_span_id);
    if (existing && JSON.stringify(canonical(existing)) !== JSON.stringify(canonical(evidence))) {
      throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
    }
    if (!existing) map.set(evidence.evidence_span_id, evidence);
  };
  for (const candidate of packet.candidates) {
    if (!exactKeys(candidate, ['candidate_id', 'document_id', 'source_unit_id', 'evidence',
      'supporting_evidence']) || !/^candidate:[a-f0-9]{64}$/.test(candidate.candidate_id)
      || candidateIds.has(candidate.candidate_id)
      || candidate.document_id !== candidate.evidence?.document_id
      || candidate.source_unit_id !== candidate.evidence?.source_unit_id
      || !Array.isArray(candidate.supporting_evidence)) {
      throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
    }
    candidateIds.add(candidate.candidate_id);
    const candidateEvidenceIds = new Set();
    for (const evidence of [candidate.evidence, ...(candidate.supporting_evidence || [])]) {
      if (candidateEvidenceIds.has(evidence?.evidence_span_id)) {
        throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
      }
      candidateEvidenceIds.add(evidence.evidence_span_id);
      addEvidence(evidence);
    }
  }
  const carrierIds = new Set();
  for (const carrier of packet.prior_source_evidence) {
    if (!carrier || typeof carrier !== 'object' || Array.isArray(carrier)) {
      throw new Error('STRUCTURAL_GROUP_PRIOR_SOURCE_EVIDENCE_INVALID');
    }
    const { prior_source_evidence_id: id, ...body } = carrier;
    const location = unitById.get(body.source_unit_id);
    const sourceGroupId = manifest.unit_provenance.find(row => row.source_unit_id === body.source_unit_id)
      ?.structural_group_ref?.structural_group_id;
    if (!exactKeys(body, ['schema', 'section_manifest_id', 'structural_group_id', 'source_unit_id',
      'evidence_role', 'evidence']) || body.schema !== PRIOR_SOURCE_EVIDENCE_SCHEMA
      || body.section_manifest_id !== manifest.section_manifest_id
      || body.evidence_role !== 'SOURCE_CONTEXT' || body.structural_group_id !== sourceGroupId
      || !completedGroupIds.has(body.structural_group_id) || !location || location.index >= firstCurrentIndex
      || body.evidence?.source_unit_id !== body.source_unit_id
      || id !== contentId('prior-source-evidence', body) || carrierIds.has(id)) {
      throw new Error('STRUCTURAL_GROUP_PRIOR_SOURCE_EVIDENCE_INVALID');
    }
    carrierIds.add(id);
    addEvidence(body.evidence);
  }
  const citedSourceIds = [...new Set([...map.values()].map(evidence => evidence.source_unit_id))].sort();
  if (JSON.stringify([...priorSourceById.keys()].sort()) !== JSON.stringify(citedSourceIds)) {
    throw new Error('STRUCTURAL_GROUP_PRIOR_CONTEXT_INVALID');
  }
  return map;
}

function normaliseStructuralGroupExtraction({ section_manifest: manifest, source_units: suppliedUnits,
  structural_group_id: groupId, extraction_profile: profile, producer_model_run_id: modelRunId,
  prior_context: priorContext, output } = {}) {
  assertManifestIdentity(manifest);
  const { group, byId: unitsById } = exactMemberUnits(manifest, groupId, suppliedUnits);
  getProcessProfileDefinition(profile);
  if (typeof modelRunId !== 'string' || !modelRunId || !output || typeof output !== 'object'
    || !exactKeys(output, ['candidates', 'unresolved_references', 'member_coverage'])
    || !Array.isArray(output.candidates) || !Array.isArray(output.unresolved_references)
    || !Array.isArray(output.member_coverage)) {
    throw new Error('STRUCTURAL_GROUP_OUTPUT_INVALID');
  }
  const memberIds = group.members.map(row => row.source_unit_id);
  const coverageIds = output.member_coverage.map(row => row?.source_unit_id);
  if (new Set(coverageIds).size !== memberIds.length
    || JSON.stringify([...coverageIds].sort()) !== JSON.stringify([...memberIds].sort())
    || output.member_coverage.some(row => !exactKeys(row, ['source_unit_id', 'state', 'concept_ids'])
      || !['COMPLETE', 'PARTIAL'].includes(row.state) || !Array.isArray(row.concept_ids)
      || row.concept_ids.some(id => typeof id !== 'string' || !id)
      || new Set(row.concept_ids).size !== row.concept_ids.length)) {
    throw new Error('STRUCTURAL_GROUP_COVERAGE_INVALID');
  }
  for (const sourceUnitId of memberIds) {
    const stated = output.member_coverage.find(row => row.source_unit_id === sourceUnitId).concept_ids;
    const actual = [...new Set(output.candidates.filter(row => row?.source_unit_id === sourceUnitId)
      .map(row => row.concept_id))].sort();
    if (JSON.stringify([...stated].sort()) !== JSON.stringify(actual)) {
      throw new Error('STRUCTURAL_GROUP_COVERAGE_INVALID');
    }
  }

  const refs = new Map();
  output.candidates.forEach((proposal, index) => {
    if (!exactKeys(proposal, ['candidate_ref', 'source_unit_id', 'concept_id', 'value',
      'quotation', 'field_evidence'])
      || typeof proposal?.candidate_ref !== 'string' || !proposal.candidate_ref
      || refs.has(proposal.candidate_ref)) throw new Error('STRUCTURAL_GROUP_CANDIDATE_REF_INVALID');
    refs.set(proposal.candidate_ref, { proposal, index });
  });
  const prior = priorEvidenceIndex(priorContext, manifest, group);
  const checked = new Map();
  const primary = new Map();
  const fieldSupports = new Map();
  for (const [ref, { proposal }] of refs) {
    const unit = unitsById.get(proposal.source_unit_id);
    if (!unit || typeof proposal.concept_id !== 'string' || !proposal.value
      || typeof proposal.value !== 'object' || Array.isArray(proposal.value)
      || !proposal.field_evidence || typeof proposal.field_evidence !== 'object'
      || Array.isArray(proposal.field_evidence)
      || JSON.stringify(Object.keys(proposal.field_evidence).sort())
        !== JSON.stringify(Object.keys(proposal.value).sort())) {
      throw new Error('STRUCTURAL_GROUP_CANDIDATE_INVALID');
    }
    const evidence = verifyQuotation(unit, proposal.quotation);
    if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
      throw new Error('STRUCTURAL_GROUP_PRIMARY_EVIDENCE_INVALID');
    }
    primary.set(ref, evidence);
    const support = {};
    for (const [field, row] of Object.entries(proposal.field_evidence)) {
      if (!exactKeys(row, ['support']) || !Array.isArray(row.support) || row.support.length === 0
        || new Set(row.support.map(item => item?.origin)).size !== row.support.length) {
        throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
      }
      const normalized = [];
      const spans = [];
      for (const item of row.support) {
        if (!item || !['CURRENT_UNIT', 'CURRENT_GROUP', 'PRIOR_CONTEXT'].includes(item.origin)) {
          throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
        }
        if (item.origin === 'PRIOR_CONTEXT') {
          if (!exactKeys(item, ['origin', 'evidence_span_ids'])
            || !Array.isArray(item.evidence_span_ids) || item.evidence_span_ids.length === 0
            || new Set(item.evidence_span_ids).size !== item.evidence_span_ids.length
            || item.evidence_span_ids.some(id => !prior.has(id))) {
            throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
          }
          const selected = [...item.evidence_span_ids].sort().map(id => clone(prior.get(id)));
          spans.push(...selected);
          normalized.push({ origin: item.origin, evidence_span_ids: selected.map(span => span.evidence_span_id) });
          continue;
        }
        if (!exactKeys(item, ['origin', 'citations']) || !Array.isArray(item.citations)
          || item.citations.length === 0
          || new Set(item.citations.map(citation =>
            `${citation?.source_unit_id}\0${citation?.quotation}`)).size !== item.citations.length) {
          throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
        }
        const selected = item.citations.map(citation => {
          if (!exactKeys(citation, ['source_unit_id', 'quotation'])) {
            throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
          }
          const citedUnit = unitsById.get(citation.source_unit_id);
          if (!citedUnit || (item.origin === 'CURRENT_UNIT') !== (citedUnit === unit)) {
            throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
          }
          const span = verifyQuotation(citedUnit, citation.quotation);
          if (span.verification_state !== 'EXACT_UNIQUE_MATCH') {
            throw new Error('STRUCTURAL_GROUP_FIELD_EVIDENCE_INVALID');
          }
          return span;
        });
        spans.push(...selected);
        normalized.push({ origin: item.origin, structural_group_id: groupId,
          evidence_span_ids: selected.map(span => span.evidence_span_id).sort() });
      }
      const originOrder = new Map([['CURRENT_UNIT', 0], ['CURRENT_GROUP', 1], ['PRIOR_CONTEXT', 2]]);
      support[field] = { spans, normalized: normalized.sort((left, right) =>
        originOrder.get(left.origin) - originOrder.get(right.origin)) };
    }
    fieldSupports.set(ref, support);
  }

  const visiting = new Set();
  const exclusions = new Map();
  const resolveCandidate = ref => {
    if (checked.has(ref)) return checked.get(ref);
    const entry = refs.get(ref);
    if (!entry) throw new Error('STRUCTURAL_GROUP_REFERENCE_MISSING');
    if (visiting.has(ref)) throw new Error('STRUCTURAL_GROUP_REFERENCE_CYCLE');
    visiting.add(ref);
    const proposal = entry.proposal;
    const definition = getProcessProfileDefinition(profile).concepts[proposal.concept_id];
    const value = clone(proposal.value);
    for (const [field, fieldDefinition] of Object.entries(definition?.value_schema || {})) {
      if (!['reference', 'reference_array'].includes(fieldDefinition.type)) continue;
      const values = fieldDefinition.type === 'reference_array' ? value[field] : [value[field]];
      if (!Array.isArray(values)) continue;
      const resolved = values.map(reference => {
        if (reference === null) return null;
        if (!exactKeys(reference, ['kind', 'candidate_ref', 'concept_id'])
          || reference.kind !== 'GROUP_CANDIDATE') {
          throw new Error('STRUCTURAL_GROUP_REFERENCE_INVALID');
        }
        if (reference.candidate_ref === ref) throw new Error('STRUCTURAL_GROUP_REFERENCE_SELF');
        const targetEntry = refs.get(reference.candidate_ref);
        if (!targetEntry || targetEntry.proposal.concept_id !== reference.concept_id) {
          throw new Error('STRUCTURAL_GROUP_REFERENCE_INVALID');
        }
        const allowed = fieldDefinition.reference_concepts
          || (fieldDefinition.reference_concept ? [fieldDefinition.reference_concept] : []);
        if (!allowed.includes(reference.concept_id)) throw new Error('STRUCTURAL_GROUP_REFERENCE_WRONG_CONCEPT');
        const referenceSupport = fieldSupports.get(ref)?.[field]?.spans;
        const targetEvidence = primary.get(reference.candidate_ref);
        const origins = proposal.field_evidence[field]?.support?.map(item => item.origin) || [];
        const sameUnit = targetEntry.proposal.source_unit_id === proposal.source_unit_id;
        if (!origins.includes('CURRENT_UNIT') || (!sameUnit && !origins.includes('CURRENT_GROUP'))
          || (sameUnit && origins.includes('CURRENT_GROUP'))
          || !referenceSupport?.some(span => span.source_unit_id === proposal.source_unit_id
            && span.evidence_span_id !== targetEvidence?.evidence_span_id)
          || !targetEvidence || !referenceSupport.some(span => span.evidence_span_id === targetEvidence.evidence_span_id)) {
          throw new Error('STRUCTURAL_GROUP_REFERENCE_EVIDENCE_INVALID');
        }
        const target = resolveCandidate(reference.candidate_ref);
        if (exclusions.has(reference.candidate_ref)) throw new Error('STRUCTURAL_GROUP_REFERENCE_EXCLUDED');
        return { kind: 'CANDIDATE', candidate_id: target.candidate_id,
          concept_id: target.concept_id, evidence_span_id: target.evidence.evidence_span_id };
      });
      value[field] = fieldDefinition.type === 'reference_array' ? resolved : resolved[0];
    }
    let validated;
    if (containsGroupCandidateToken(value)) throw new Error('STRUCTURAL_GROUP_REFERENCE_INVALID');
    try {
      validated = validateProcessValueForProfile(profile, proposal.concept_id, value);
    } catch (error) {
      if (!isKnownProcessConceptForProfile(profile, proposal.concept_id)) throw error;
      const validationError = String(error.message || error);
      if (!expectedProcessValueErrors(profile, proposal.concept_id).has(validationError)) throw error;
      const unit = unitsById.get(proposal.source_unit_id);
      const exclusionBody = { schema: 'storylines-structural-group-candidate-exclusion/2.0.0',
        structural_group_id: groupId, candidate_ref: ref, source_unit_id: proposal.source_unit_id,
        source_unit_text_sha256: unit.text_sha256, concept_id: proposal.concept_id,
        output_candidate_index: entry.index, raw_candidate: clone(proposal),
        raw_candidate_digest: contentId('structural-group-raw-candidate', proposal),
        validation_error: validationError, validation_stage: 'PROFILE_VALUE_VALIDATION',
        primary_evidence: clone(primary.get(ref)), producer_model_run_id: modelRunId,
        extraction_profile_id: profile.profile_id, extraction_profile_version: profile.version,
        extraction_profile_digest: contentId('extraction-profile', profile) };
      exclusions.set(ref, { candidate_exclusion_id:
        contentId('structural-group-candidate-exclusion', exclusionBody), ...exclusionBody });
      visiting.delete(ref);
      return null;
    }
    const supports = fieldSupports.get(ref);
    const normalisedFieldEvidence = {};
    for (const field of Object.keys(proposal.field_evidence)) {
      normalisedFieldEvidence[field] = { support: clone(supports[field].normalized) };
    }
    const evidence = primary.get(ref);
    const currentGroupFieldSupport = Object.fromEntries(Object.entries(normalisedFieldEvidence)
      .flatMap(([field, row]) => {
        const groupSupport = row.support.find(item => item.origin === 'CURRENT_GROUP');
        return groupSupport ? [[field, { structural_group_id: groupId,
          evidence_span_ids: [...groupSupport.evidence_span_ids] }]] : [];
      }));
    const allSupports = [...new Map(Object.values(supports).flatMap(item => item.spans)
      .map(item => [item.evidence_span_id, clone(item)])).values()]
      .filter(item => item.evidence_span_id !== evidence.evidence_span_id)
      .sort((left, right) => left.evidence_span_id.localeCompare(right.evidence_span_id));
    const identity = { concept_id: proposal.concept_id, value: validated,
      document_id: unitsById.get(proposal.source_unit_id).document_id,
      source_unit_id: proposal.source_unit_id, evidence,
      producer_model_run_id: modelRunId, extraction_profile_id: profile.profile_id,
      extraction_profile_version: profile.version, field_evidence: normalisedFieldEvidence,
      current_group_field_support: currentGroupFieldSupport,
      structural_group_id: groupId,
      normalisation_schema: STRUCTURAL_GROUP_NORMALISATION_SCHEMA };
    const candidate = { candidate_id: contentId('candidate', identity), ...identity,
      review_state: 'PROPOSED', disposition: 'review_queue',
      disposition_reason: 'STRUCTURAL_GROUP_EXTRACTION_PROPOSED',
      route_provenance: { router: 'BOUNDED_STRUCTURAL_GROUP/V1',
        structural_group_id: groupId, source_unit_id: proposal.source_unit_id,
        model_run_id: modelRunId, extraction_profile_id: profile.profile_id,
        extraction_profile_version: profile.version },
      supporting_evidence: allSupports,
      supporting_evidence_span_ids: allSupports.map(item => item.evidence_span_id) };
    checked.set(ref, candidate);
    visiting.delete(ref);
    return candidate;
  };
  for (const ref of refs.keys()) resolveCandidate(ref);
  if (new Set([...checked.values()].map(candidate => candidate.candidate_id)).size !== checked.size) {
    throw new Error('STRUCTURAL_GROUP_DUPLICATE_CANDIDATE');
  }
  for (const [ref, { proposal }] of refs) {
    if (checked.has(ref)) {
      const definition = getProcessProfileDefinition(profile).concepts[proposal.concept_id];
      for (const [field, fieldDefinition] of Object.entries(definition?.value_schema || {})) {
        if (!['reference', 'reference_array'].includes(fieldDefinition.type)) continue;
        const rows = fieldDefinition.type === 'reference_array' ? proposal.value[field] : [proposal.value[field]];
        if ((rows || []).some(row => row?.kind === 'GROUP_CANDIDATE' && exclusions.has(row.candidate_ref))) {
          throw new Error('STRUCTURAL_GROUP_REFERENCE_EXCLUDED');
        }
      }
    }
  }

  const memberResults = Object.fromEntries(memberIds.map(sourceUnitId => {
    const coverage = output.member_coverage.find(row => row.source_unit_id === sourceUnitId);
    const candidates = [...checked.values()].filter(row => row.source_unit_id === sourceUnitId)
      .sort((left, right) => left.evidence.start_byte - right.evidence.start_byte
        || left.candidate_id.localeCompare(right.candidate_id));
    const candidateExclusions = [...exclusions.values()].filter(row => row.source_unit_id === sourceUnitId)
      .sort((left, right) => left.candidate_exclusion_id.localeCompare(right.candidate_exclusion_id));
    const coverageBody = { schema: STRUCTURAL_GROUP_NORMALISATION_SCHEMA,
      structural_group_id: groupId, source_unit_id: sourceUnitId,
      declared_state: coverage.state, state: candidateExclusions.length ? 'PARTIAL' : coverage.state,
      concept_ids: [...coverage.concept_ids].sort(), producer_model_run_id: modelRunId,
      candidate_exclusion_ids: candidateExclusions.map(row => row.candidate_exclusion_id).sort() };
    return [sourceUnitId, { candidates, ...(candidateExclusions.length ? { candidate_exclusions: candidateExclusions } : {}),
      unresolved_references: [], coverage_record: {
        coverage_record_id: contentId('structural-group-coverage-record', coverageBody), ...coverageBody } }];
  }));

  const unresolvedRows = new Set();
  const unresolvedIds = new Set();
  for (const row of output.unresolved_references) {
    const keys = ['source_unit_id', 'reference_text', 'quotation',
      ...(Object.hasOwn(row || {}, 'candidate_ref') ? ['candidate_ref'] : [])];
    if (!exactKeys(row, keys)
      || !unitsById.has(row.source_unit_id) || typeof row.reference_text !== 'string'
      || !row.reference_text || (row.candidate_ref != null && !refs.has(row.candidate_ref))
      || unresolvedRows.has(JSON.stringify(row))) {
      throw new Error('STRUCTURAL_GROUP_UNRESOLVED_REFERENCE_INVALID');
    }
    unresolvedRows.add(JSON.stringify(row));
    const evidence = verifyQuotation(unitsById.get(row.source_unit_id), row.quotation);
    if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
      throw new Error('STRUCTURAL_GROUP_UNRESOLVED_REFERENCE_INVALID');
    }
    const related = row.candidate_ref ? checked.get(row.candidate_ref) : null;
    if (row.candidate_ref && (!related || related.source_unit_id !== row.source_unit_id)) {
      throw new Error('STRUCTURAL_GROUP_UNRESOLVED_REFERENCE_INVALID');
    }
    const body = { reference_text: row.reference_text,
      related_candidate_id: related?.candidate_id || null,
      document_id: evidence.document_id, source_unit_id: row.source_unit_id,
      evidence_span_id: evidence.evidence_span_id };
    const unresolvedReferenceId = contentId('unresolved-reference', body);
    if (unresolvedIds.has(unresolvedReferenceId)) {
      throw new Error('STRUCTURAL_GROUP_UNRESOLVED_REFERENCE_INVALID');
    }
    unresolvedIds.add(unresolvedReferenceId);
    memberResults[row.source_unit_id].unresolved_references.push({
      unresolved_reference_id: unresolvedReferenceId, ...body, evidence, state: 'UNRESOLVED' });
  }
  Object.values(memberResults).forEach(result => result.unresolved_references.sort((left, right) =>
    left.unresolved_reference_id.localeCompare(right.unresolved_reference_id)));
  const body = { schema: STRUCTURAL_GROUP_NORMALISATION_SCHEMA,
    contract_version: STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_VERSION,
    contract_digest: STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST,
    section_manifest_id: manifest.section_manifest_id,
    extraction_profile_id: profile.profile_id,
    extraction_profile_version: profile.version,
    extraction_profile_digest: contentId('extraction-profile', profile),
    structural_group_id: groupId, producer_model_run_id: modelRunId,
    legacy_unit_results_compatible: false, runtime_ready: false,
    prior_candidate_references_supported: false, member_results: memberResults };
  return { structural_group_normalisation_id: contentId('structural-group-normalisation', body), ...body };
}

module.exports = { STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT,
  STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST,
  STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_VERSION, STRUCTURAL_GROUP_NORMALISATION_SCHEMA,
  PRIOR_SOURCE_EVIDENCE_SCHEMA, VALIDATED_PRIOR_CONTEXT_SCHEMA,
  normaliseStructuralGroupExtraction, expectedProcessValueErrors };
