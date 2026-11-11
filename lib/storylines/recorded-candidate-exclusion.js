'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { verifyQuotation } = require('./phase1a-analysis');
const { sha256 } = require('./utf8-coordinates');
const { assertCandidateExclusion, candidateExclusionEvidenceSpanIds: legacyEvidenceIds }
  = require('./phase1a-candidate-exclusion');
const { getProcessProfileDefinition, validateProcessValueForProfile }
  = require('./process-profile-runtime');
const { expectedProcessValueErrors, STRUCTURAL_GROUP_NORMALISATION_SCHEMA,
  STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_VERSION, STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST }
  = require('./process-structural-group-extraction');
const { validateOrderedSectionStructuralGroupProjection } = require('./phase1a-section-context');

const STRUCTURAL_EXCLUSION_SCHEMA = 'storylines-structural-group-candidate-exclusion/2.0.0';
const FIELDS = ['schema', 'structural_group_id', 'candidate_ref', 'source_unit_id',
  'source_unit_text_sha256', 'concept_id', 'output_candidate_index', 'raw_candidate',
  'raw_candidate_digest', 'validation_error', 'validation_stage', 'primary_evidence',
  'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
  'extraction_profile_digest'];
const fail = () => { throw new Error('STRUCTURAL_CANDIDATE_EXCLUSION_INVALID'); };
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
const object = value => value && typeof value === 'object' && !Array.isArray(value);

function structuralContext(snapshot, exclusion) {
  const { section_manifest_id: manifestId, ...manifestBody } = snapshot.section_manifest || {};
  if (manifestId !== contentId('ordered-section-manifest', manifestBody)) fail();
  try { validateOrderedSectionStructuralGroupProjection({ ...Object.fromEntries([
    'collection_version', 'document_id', 'structural_groups', 'unit_provenance', 'units'
  ].map(key => [key, manifestBody[key]])), source_unit_ids: manifestBody.source_unit_ids
    || manifestBody.units.map(row => row.source_unit_id) }); } catch { fail(); }
  const profile = snapshot.extraction_profile;
  const definition = getProcessProfileDefinition(profile).concepts[exclusion.concept_id];
  const group = snapshot.section_manifest?.structural_groups
    ?.find(row => row.structural_group_id === exclusion.structural_group_id);
  const sources = new Map(snapshot.source_units.map(row => [row.source_unit_id, row]));
  const unit = sources.get(exclusion.source_unit_id);
  const indexes = new Map(snapshot.section_manifest.units.map((row, index) => [row.source_unit_id, index]));
  const groupIds = new Set(group?.members.map(row => row.source_unit_id));
  if (!definition || !group || !unit || !groupIds.has(unit.source_unit_id)) fail();
  for (const member of group.members) {
    const source = sources.get(member.source_unit_id);
    if (!source || source.document_id !== group.document_id
      || ['start_byte', 'end_byte', 'text_sha256'].some(field => source[field] !== member[field])) fail();
  }
  const firstIndex = Math.min(...[...groupIds].map(id => indexes.get(id)));
  const exact = (source, quotation) => {
    if (!source || sha256(source.text) !== source.text_sha256
      || Buffer.byteLength(source.text, 'utf8') !== source.end_byte - source.start_byte) fail();
    const evidence = verifyQuotation(source, quotation);
    if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') fail();
    return evidence;
  };
  const prior = new Map();
  const register = evidence => {
    const source = sources.get(evidence?.source_unit_id);
    if (!source || !indexes.has(source.source_unit_id) || indexes.get(source.source_unit_id) >= firstIndex
      || source.document_id !== unit.document_id) return;
    if (!isDeepStrictEqual(exact(source, evidence.quotation), evidence)) fail();
    if (prior.has(evidence.evidence_span_id)
      && !isDeepStrictEqual(prior.get(evidence.evidence_span_id), evidence)) fail();
    prior.set(evidence.evidence_span_id, evidence);
  };
  snapshot.candidates.flatMap(row => [row.evidence, ...(row.supporting_evidence || [])])
    .concat((snapshot.unresolved_references || []).filter(row => row.evidence_role !== 'CONTEXT_ONLY')
      .map(row => row.evidence)).filter(Boolean).forEach(register);
  // Structural extraction can cite an exact earlier paragraph even when no candidate owns it.
  snapshot.source_units.filter(row => indexes.get(row.source_unit_id) < firstIndex
    && row.document_id === unit.document_id).forEach(row => register(exact(row, row.text)));
  return { profile, definition, group, sources, unit, groupIds, prior, exact };
}

function assertRecordedNormalisation(snapshot, exclusion, group) {
  const { recorded_group_import_id: importId, ...importBody } = snapshot.recorded_group_import || {};
  if (importId !== contentId('recorded-group-analysis-import', importBody)
    || !Array.isArray(importBody.diagnostic_model_run_map)) fail();
  const mappings = importBody.diagnostic_model_run_map.filter(row => row.model_run_id === exclusion.producer_model_run_id);
  if (mappings.length !== 1) fail();
  const mapping = mappings[0], run = snapshot.model_runs.find(row => row.model_run_id === exclusion.producer_model_run_id);
  if (!run || run.request_digest !== mapping.request_digest || run.response_digest !== mapping.response_digest
    || !Array.isArray(mapping.structural_group_normalisation_ids)
    || !Array.isArray(mapping.owned_source_unit_ids)
    || group.members.some(member => !mapping.owned_source_unit_ids.includes(member.source_unit_id))) fail();
  const saved = snapshot.candidate_exclusions?.filter(row => row.candidate_exclusion_id === exclusion.candidate_exclusion_id);
  if (saved?.length !== 1 || !isDeepStrictEqual(saved[0], exclusion)) fail();
  const memberResults = Object.fromEntries(group.members.map(member => {
    const sourceUnitId = member.source_unit_id;
    const inGroup = row => row.source_unit_id === sourceUnitId
      && row.structural_group_id === group.structural_group_id
      && row.producer_model_run_id === exclusion.producer_model_run_id;
    const candidates = snapshot.candidates.filter(inGroup).sort((a,b) =>
      a.evidence.start_byte-b.evidence.start_byte || a.candidate_id.localeCompare(b.candidate_id));
    const excluded = snapshot.candidate_exclusions.filter(inGroup).sort((a,b) => a.candidate_exclusion_id.localeCompare(b.candidate_exclusion_id));
    const coverage = (snapshot.coverage_records || []).filter(inGroup);
    if (coverage.length !== 1) fail();
    return [sourceUnitId, { candidates, ...(excluded.length ? { candidate_exclusions: excluded } : {}),
      unresolved_references: (snapshot.unresolved_references || []).filter(row => row.source_unit_id === sourceUnitId)
        .sort((a,b) => a.unresolved_reference_id.localeCompare(b.unresolved_reference_id)), coverage_record: coverage[0] }];
  }));
  const body = { schema: STRUCTURAL_GROUP_NORMALISATION_SCHEMA,
    contract_version: STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_VERSION,
    contract_digest: STRUCTURAL_GROUP_EXTRACTION_OUTPUT_CONTRACT_DIGEST,
    section_manifest_id: mapping.normalisation_manifest_id,
    extraction_profile_id: snapshot.extraction_profile.profile_id,
    extraction_profile_version: snapshot.extraction_profile.version,
    extraction_profile_digest: contentId('extraction-profile', snapshot.extraction_profile),
    structural_group_id: group.structural_group_id, producer_model_run_id: exclusion.producer_model_run_id,
    legacy_unit_results_compatible: false, runtime_ready: false, prior_candidate_references_supported: false,
    member_results: memberResults };
  if (!mapping.structural_group_normalisation_ids.includes(contentId('structural-group-normalisation', body))) fail();
}

function verifyStructuralExclusion({ exclusion, snapshot }) {
  if (!object(exclusion) || !snapshot || !Array.isArray(snapshot.candidates)) fail();
  const { candidate_exclusion_id: id, ...body } = exclusion;
  const raw = body.raw_candidate;
  const context = structuralContext(snapshot, exclusion);
  const { profile, definition, sources, unit, groupIds, prior, exact } = context;
  if (!exactKeys(body, FIELDS) || body.schema !== STRUCTURAL_EXCLUSION_SCHEMA
    || id !== contentId('structural-group-candidate-exclusion', body)
    || !exactKeys(raw, ['candidate_ref', 'source_unit_id', 'concept_id', 'value', 'quotation', 'field_evidence'])
    || !object(raw.value) || !object(raw.field_evidence)
    || !body.candidate_ref || raw.candidate_ref !== body.candidate_ref
    || raw.source_unit_id !== body.source_unit_id || raw.concept_id !== body.concept_id
    || body.raw_candidate_digest !== contentId('structural-group-raw-candidate', raw)
    || body.source_unit_text_sha256 !== unit.text_sha256
    || !Number.isSafeInteger(body.output_candidate_index) || body.output_candidate_index < 0
    || body.validation_stage !== 'PROFILE_VALUE_VALIDATION'
    || !expectedProcessValueErrors(profile, body.concept_id).has(body.validation_error)
    || body.extraction_profile_id !== profile.profile_id
    || body.extraction_profile_version !== profile.version
    || body.extraction_profile_digest !== contentId('extraction-profile', profile)
    || !snapshot.model_runs?.some(row => row.model_run_id === body.producer_model_run_id)
    || !isDeepStrictEqual(exact(unit, raw.quotation), body.primary_evidence)
    || !exactKeys(raw.field_evidence, Object.keys(raw.value))) fail();
  assertRecordedNormalisation(snapshot, exclusion, context.group);
  const supports = new Map();
  const evidenceRecords = [body.primary_evidence];
  for (const [field, row] of Object.entries(raw.field_evidence)) {
    if (!exactKeys(row, ['support']) || !Array.isArray(row.support) || !row.support.length
      || new Set(row.support.map(item => item?.origin)).size !== row.support.length) fail();
    const spans = [];
    for (const item of row.support) {
      if (item?.origin === 'PRIOR_CONTEXT') {
        if (!exactKeys(item, ['origin', 'evidence_span_ids'])
          || !Array.isArray(item.evidence_span_ids) || !item.evidence_span_ids.length
          || new Set(item.evidence_span_ids).size !== item.evidence_span_ids.length
          || item.evidence_span_ids.some(id => !prior.has(id))) fail();
        spans.push(...item.evidence_span_ids.map(id => prior.get(id)));
      } else {
        if (!['CURRENT_UNIT', 'CURRENT_GROUP'].includes(item?.origin)
          || !exactKeys(item, ['origin', 'citations']) || !Array.isArray(item.citations)
          || !item.citations.length || new Set(item.citations.map(citation =>
            `${citation?.source_unit_id}\0${citation?.quotation}`)).size !== item.citations.length) fail();
        for (const citation of item.citations) {
          if (!exactKeys(citation, ['source_unit_id', 'quotation'])
            || !groupIds.has(citation.source_unit_id)
            || (item.origin === 'CURRENT_UNIT') !== (citation.source_unit_id === unit.source_unit_id)) fail();
          spans.push(exact(sources.get(citation.source_unit_id), citation.quotation));
        }
      }
    }
    supports.set(field, spans);
    evidenceRecords.push(...spans);
  }
  const value = structuredClone(raw.value);
  const targets = new Map();
  for (const [field, fieldDefinition] of Object.entries(definition.value_schema)) {
    if (!['reference', 'reference_array'].includes(fieldDefinition.type)) continue;
    const references = fieldDefinition.type === 'reference_array' ? value[field] : [value[field]];
    if (!Array.isArray(references)) continue;
    const resolved = references.map(reference => {
      if (reference === null) return null;
      if (!exactKeys(reference, ['kind', 'candidate_ref', 'concept_id'])
        || reference.kind !== 'GROUP_CANDIDATE' || !reference.candidate_ref
        || reference.candidate_ref === body.candidate_ref) fail();
      const allowed = fieldDefinition.reference_concepts
        || (fieldDefinition.reference_concept ? [fieldDefinition.reference_concept] : []);
      const spans = supports.get(field) || [];
      const origins = raw.field_evidence[field]?.support.map(row => row.origin) || [];
      const matches = snapshot.candidates.filter(row => row.structural_group_id === body.structural_group_id
        && row.producer_model_run_id === body.producer_model_run_id
        && row.concept_id === reference.concept_id
        && spans.some(span => isDeepStrictEqual(span, row.evidence)));
      if (!allowed.includes(reference.concept_id) || matches.length !== 1) fail();
      const target = matches[0];
      const sameUnit = target.source_unit_id === body.source_unit_id;
      if (!origins.includes('CURRENT_UNIT') || (!sameUnit && !origins.includes('CURRENT_GROUP'))
        || (sameUnit && origins.includes('CURRENT_GROUP'))
        || !spans.some(span => span.source_unit_id === body.source_unit_id
          && span.evidence_span_id !== target.evidence.evidence_span_id)
        || (targets.has(reference.candidate_ref) && targets.get(reference.candidate_ref) !== target.candidate_id)) fail();
      targets.set(reference.candidate_ref, target.candidate_id);
      return { kind: 'CANDIDATE', candidate_id: target.candidate_id, concept_id: target.concept_id,
        evidence_span_id: target.evidence.evidence_span_id };
    });
    value[field] = fieldDefinition.type === 'reference_array' ? resolved : resolved[0];
  }
  const containsGroupReference = row => Array.isArray(row) ? row.some(containsGroupReference)
    : object(row) && (row.kind === 'GROUP_CANDIDATE' || Object.values(row).some(containsGroupReference));
  if (containsGroupReference(value)) fail();
  let failure = null;
  try { validateProcessValueForProfile(profile, body.concept_id, value); } catch (error) { failure = error.message; }
  if (failure !== body.validation_error) fail();
  return [...new Map(evidenceRecords.map(row => [row.evidence_span_id, row])).values()];
}

function assertRecordedCandidateExclusion(input) {
  if (input.exclusion?.schema !== STRUCTURAL_EXCLUSION_SCHEMA) return assertCandidateExclusion(input);
  verifyStructuralExclusion(input);
  return structuredClone(input.exclusion);
}

function candidateExclusionEvidenceRecords(exclusion, snapshot) {
  return exclusion?.schema === STRUCTURAL_EXCLUSION_SCHEMA
    ? verifyStructuralExclusion({ exclusion, snapshot }) : [exclusion.evidence];
}

function candidateExclusionEvidenceSpanIds(exclusion, snapshot) {
  return exclusion?.schema === STRUCTURAL_EXCLUSION_SCHEMA
    ? candidateExclusionEvidenceRecords(exclusion, snapshot).map(row => row.evidence_span_id).sort()
    : legacyEvidenceIds(exclusion);
}

module.exports = { STRUCTURAL_EXCLUSION_SCHEMA, assertRecordedCandidateExclusion,
  candidateExclusionEvidenceRecords, candidateExclusionEvidenceSpanIds };
