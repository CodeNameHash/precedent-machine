'use strict';

const CANDIDATE_EXCLUSION_ID = /^candidate-exclusion:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).every(key => typeof key === 'string')
    && Reflect.ownKeys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function plainData(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) {
    return false;
  }
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  const expectedArrayKeys = Array.isArray(value)
    ? [...value.keys()].map(String).concat('length') : null;
  const valid = keys.every(key => typeof key === 'string'
    && Object.hasOwn(descriptors[key], 'value')
    && (Array.isArray(value) && key === 'length'
      || descriptors[key].enumerable && plainData(descriptors[key].value, seen)))
    && (!expectedArrayKeys || keys.length === expectedArrayKeys.length
      && keys.every(key => expectedArrayKeys.includes(key)));
  seen.delete(value);
  return valid;
}

function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }

function validCandidateExclusionPublic(result) {
  const hasExclusions = Object.hasOwn(result || {}, 'candidate_exclusions');
  const hasCoverage = Object.hasOwn(result || {}, 'semantic_coverage');
  if (hasExclusions !== hasCoverage) return false;
  if (!hasExclusions) return true;
  const exclusions = result.candidate_exclusions;
  const coverage = result.semantic_coverage;
  if (!Array.isArray(exclusions) || exclusions.length === 0
    || !plainData(exclusions) || !plainData(coverage) || !plainData(result.trust)
    || !Array.isArray(result.evidence_span_ids)
    || !exactKeys(coverage, ['state', 'basis', 'candidate_exclusion_ids',
      'affected_source_unit_ids', 'absence_of_other_exclusions'])
    || coverage.state !== 'PARTIAL' || coverage.basis !== 'PROFILE_VALUE_EXCLUSIONS'
    || coverage.absence_of_other_exclusions !== 'NOT_CLAIMED'
    || !Array.isArray(coverage.candidate_exclusion_ids)
    || !Array.isArray(coverage.affected_source_unit_ids)) return false;
  const ids = []; const sourceIds = [];
  for (const exclusion of exclusions) {
    if (!exactKeys(exclusion, ['candidate_exclusion_id', 'output_candidate_index', 'concept_id',
      'validation_error', 'validation_stage', 'raw_value', 'evidence_span_id',
      'evidence_span_ids', 'source_unit_id', 'candidate_identity_state',
      'occurrence_identity_state', 'source_audit_scope'])
      || !CANDIDATE_EXCLUSION_ID.test(exclusion.candidate_exclusion_id || '')
      || !Number.isSafeInteger(exclusion.output_candidate_index)
      || exclusion.output_candidate_index < 0
      || typeof exclusion.concept_id !== 'string' || exclusion.concept_id.length === 0
      || exclusion.validation_error !== `PHASE2_PROCESS_VALUE_INVALID:${exclusion.concept_id}`
      || exclusion.validation_stage !== 'PROFILE_VALUE_VALIDATION'
      || !plainData(exclusion.raw_value) || !exclusion.raw_value
      || typeof exclusion.raw_value !== 'object' || Array.isArray(exclusion.raw_value)
      || !EVIDENCE_ID.test(exclusion.evidence_span_id || '')
      || !Array.isArray(exclusion.evidence_span_ids)
      || exclusion.evidence_span_ids.length === 0
      || exclusion.evidence_span_ids.some(id => !EVIDENCE_ID.test(id || '')
        || !result.evidence_span_ids.includes(id))
      || new Set(exclusion.evidence_span_ids).size !== exclusion.evidence_span_ids.length
      || !exclusion.evidence_span_ids.includes(exclusion.evidence_span_id)
      || !SOURCE_UNIT_ID.test(exclusion.source_unit_id || '')
      || exclusion.candidate_identity_state !== 'NOT_MINTED'
      || exclusion.occurrence_identity_state !== 'NOT_MINTED'
      || exclusion.source_audit_scope !== 'NOT_AUDITED') return false;
    ids.push(exclusion.candidate_exclusion_id);
    if (!sourceIds.includes(exclusion.source_unit_id)) sourceIds.push(exclusion.source_unit_id);
  }
  return new Set(ids).size === ids.length
    && same(coverage.candidate_exclusion_ids, ids)
    && same(coverage.affected_source_unit_ids, sourceIds)
    && result.trust && typeof result.trust === 'object' && !Array.isArray(result.trust)
    && result.trust.semantic_coverage_state === 'PARTIAL'
    && same(result.trust.candidate_exclusion_ids, ids);
}

module.exports = { validCandidateExclusionPublic };
