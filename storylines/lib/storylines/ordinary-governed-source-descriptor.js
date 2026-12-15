'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');

const ORDINARY_GOVERNED_SOURCE_DESCRIPTOR_SCHEMA
  = 'storylines-ordinary-governed-source-descriptor/1.0.0';
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const DIGEST = /^[a-f0-9]{64}$/;
const ROLE = /^[A-Z][A-Z0-9_]{0,127}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const DESCRIPTOR_ID = /^ordinary-governed-source-descriptor:[a-f0-9]{64}$/;

function fail(code) {
  throw new Error(`ORDINARY_GOVERNED_SOURCE_DESCRIPTOR_${code}`);
}

function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));
}

function closedArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!dataProperty(value, index)) return false;
  }
  return true;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function same(left, right) {
  return isDeepStrictEqual(left, right);
}

function assertStringArray(value, pattern, { empty = false } = {}) {
  if (!closedArray(value) || (!empty && value.length === 0)
    || value.some(item => typeof item !== 'string' || !pattern.test(item))
    || new Set(value).size !== value.length) fail('INVALID');
}

function assertPolicy(value) {
  if (!exactObject(value, ['policy_id', 'version', 'digest'])
    || typeof value.policy_id !== 'string' || !SAFE_NAME.test(value.policy_id)
    || typeof value.version !== 'string' || !SAFE_NAME.test(value.version)
    || typeof value.digest !== 'string' || !DIGEST.test(value.digest)) fail('INVALID');
}

function descriptorBody(value) {
  const { ordinary_governed_source_descriptor_id: omitted, ...body } = clone(value);
  return body;
}

function assertBindings(value, bindings) {
  if (!bindings || typeof bindings !== 'object') return;
  const { scope, packageDocument, sourceUnits, orderedSection, intakeRequest,
    transactionId, admissionSetId, sourceGaps } = bindings;
  if (scope && scope.status !== 'SOURCE_SCOPE_SATISFIED') fail('SCOPE_MISMATCH');
  if ((transactionId !== undefined && value.transaction_id !== transactionId)
    || (admissionSetId !== undefined && value.admission_set_id !== admissionSetId)) {
    fail('BUNDLE_MISMATCH');
  }
  if (sourceGaps !== undefined && !same(value.source_gaps, sourceGaps)) fail('SOURCE_GAPS_MISMATCH');
  if (scope && (value.ordinary_source_intake_id !== scope.ordinary_source_intake_id
    || value.request_digest !== scope.request_digest
    || value.transaction_id !== scope.transaction_id
    || value.admission_set_id !== scope.admission_set_id
    || !same(value.source_policy, scope.source_policy)
    || !same(value.expected_source_roles, scope.expected_source_roles)
    || !same(value.present_source_roles, scope.present_source_roles)
    || !same(value.source_gaps, scope.source_gaps))) fail('SCOPE_MISMATCH');
  if (intakeRequest && (value.ordinary_source_intake_id !== intakeRequest.ordinary_source_intake_id
    || value.request_digest !== intakeRequest.request_digest
    || !same(value.source_policy, intakeRequest.binding?.source_policy)
    || !same(value.expected_source_roles, intakeRequest.binding?.expected_source_roles)
    || !same(value.present_source_roles, [intakeRequest.binding?.source_role]))) {
    fail('INTAKE_MISMATCH');
  }
  if (packageDocument && (value.transaction_id !== packageDocument.transaction_id
    || value.source_limits.document_id !== packageDocument.document_id
    || !same(value.present_source_roles, [packageDocument.sec_identity?.source_role]))) {
    fail('DOCUMENT_MISMATCH');
  }
  if (sourceUnits && (!same(value.governed_source_unit_ids,
    sourceUnits.map(unit => unit.source_unit_id))
    || sourceUnits.some(unit => unit.document_id !== value.source_limits.document_id))) {
    fail('SOURCE_UNITS_MISMATCH');
  }
  if (orderedSection && (value.source_limits.document_id !== orderedSection.document_id
    || value.source_limits.ordered_section_id !== orderedSection.section_id
    || value.source_limits.ordered_section_digest
      !== contentId('ordinary-governed-source-ordered-section', orderedSection).split(':')[1]
    || value.source_limits.start_byte !== orderedSection.start_byte
    || value.source_limits.end_byte !== orderedSection.end_byte
    || !same(value.governed_source_unit_ids, orderedSection.source_unit_ids)
    || !same(value.source_limits.included_range_ids,
      (orderedSection.ranges || []).map(range => range.range_id))
    || !same(value.source_limits.excluded_range_ids,
      (orderedSection.exclusions || []).map(exclusion => exclusion.exclusion_id)))) {
    fail('ORDERED_SECTION_MISMATCH');
  }
}

function assertOrdinaryGovernedSourceDescriptor(value, bindings = {}) {
  const fields = ['schema', 'ordinary_governed_source_descriptor_id',
    'ordinary_source_intake_id', 'request_digest', 'transaction_id', 'admission_set_id',
    'source_policy', 'expected_source_roles', 'present_source_roles',
    'governed_source_unit_ids', 'source_limits', 'source_gaps', 'sec_cutoff'];
  const limitFields = ['basis', 'whole_filing_complete', 'document_id', 'ordered_section_id',
    'ordered_section_digest', 'start_byte', 'end_byte', 'included_range_ids',
    'excluded_range_ids'];
  if (!exactObject(value, fields)
    || value.schema !== ORDINARY_GOVERNED_SOURCE_DESCRIPTOR_SCHEMA
    || typeof value.ordinary_governed_source_descriptor_id !== 'string'
    || !DESCRIPTOR_ID.test(value.ordinary_governed_source_descriptor_id)
    || typeof value.ordinary_source_intake_id !== 'string'
    || !/^ordinary-source-intake:[a-f0-9]{64}$/.test(value.ordinary_source_intake_id)
    || typeof value.request_digest !== 'string' || !DIGEST.test(value.request_digest)
    || typeof value.transaction_id !== 'string' || !DIGEST.test(value.transaction_id)
    || typeof value.admission_set_id !== 'string' || !DIGEST.test(value.admission_set_id)
    || !exactObject(value.source_limits, limitFields)
    || !['SELECTED_STRUCTURAL_RANGES', 'GUARDED_BACKGROUND_SECTION']
      .includes(value.source_limits.basis)
    || value.source_limits.whole_filing_complete !== false
    || typeof value.source_limits.document_id !== 'string' || !DIGEST.test(value.source_limits.document_id)
    || typeof value.source_limits.ordered_section_id !== 'string'
    || !/^(?:background-section|ordered-structural-range-collection):[a-f0-9]{64}$/
      .test(value.source_limits.ordered_section_id)
    || typeof value.source_limits.ordered_section_digest !== 'string'
    || !DIGEST.test(value.source_limits.ordered_section_digest)
    || !Number.isSafeInteger(value.source_limits.start_byte) || value.source_limits.start_byte < 0
    || !Number.isSafeInteger(value.source_limits.end_byte)
    || value.source_limits.end_byte <= value.source_limits.start_byte
    || value.sec_cutoff !== null) fail('INVALID');
  assertPolicy(value.source_policy);
  assertStringArray(value.expected_source_roles, ROLE);
  assertStringArray(value.present_source_roles, ROLE);
  if (!same(value.present_source_roles, value.expected_source_roles)) fail('INVALID');
  assertStringArray(value.governed_source_unit_ids, SOURCE_UNIT_ID);
  assertStringArray(value.source_limits.included_range_ids, /^structural-range:[a-f0-9]{64}$/, { empty: true });
  assertStringArray(value.source_limits.excluded_range_ids, /^structural-range-exclusion:[a-f0-9]{64}$/, { empty: true });
  if (!closedArray(value.source_gaps) || value.source_gaps.length !== 0) fail('INVALID');
  if ((value.source_limits.basis === 'SELECTED_STRUCTURAL_RANGES')
    !== value.source_limits.included_range_ids.length > 0
    || (value.source_limits.basis === 'SELECTED_STRUCTURAL_RANGES')
      !== value.source_limits.ordered_section_id.startsWith(
        'ordered-structural-range-collection:')
    || (value.source_limits.basis === 'GUARDED_BACKGROUND_SECTION'
      && value.source_limits.excluded_range_ids.length !== 0)) fail('INVALID');
  if (value.ordinary_governed_source_descriptor_id
    !== contentId('ordinary-governed-source-descriptor', descriptorBody(value))) fail('ID_MISMATCH');
  assertBindings(value, bindings);
  return value;
}

function createOrdinaryGovernedSourceDescriptor({ scope, packageDocument, sourceUnits,
  orderedSection } = {}) {
  const structural = orderedSection && Object.hasOwn(orderedSection, 'collection_version');
  const body = {
    schema: ORDINARY_GOVERNED_SOURCE_DESCRIPTOR_SCHEMA,
    ordinary_source_intake_id: scope?.ordinary_source_intake_id,
    request_digest: scope?.request_digest,
    transaction_id: scope?.transaction_id,
    admission_set_id: scope?.admission_set_id,
    source_policy: clone(scope?.source_policy),
    expected_source_roles: clone(scope?.expected_source_roles),
    present_source_roles: clone(scope?.present_source_roles),
    governed_source_unit_ids: sourceUnits?.map(unit => unit.source_unit_id),
    source_limits: {
      basis: structural ? 'SELECTED_STRUCTURAL_RANGES' : 'GUARDED_BACKGROUND_SECTION',
      whole_filing_complete: false,
      document_id: orderedSection?.document_id,
      ordered_section_id: orderedSection?.section_id,
      ordered_section_digest: orderedSection
        ? contentId('ordinary-governed-source-ordered-section', orderedSection).split(':')[1] : undefined,
      start_byte: orderedSection?.start_byte,
      end_byte: orderedSection?.end_byte,
      included_range_ids: (orderedSection?.ranges || []).map(range => range.range_id),
      excluded_range_ids: (orderedSection?.exclusions || []).map(exclusion => exclusion.exclusion_id)
    },
    source_gaps: clone(scope?.source_gaps),
    sec_cutoff: null
  };
  const descriptor = { ordinary_governed_source_descriptor_id:
    contentId('ordinary-governed-source-descriptor', body), ...body };
  assertOrdinaryGovernedSourceDescriptor(descriptor,
    { scope, packageDocument, sourceUnits, orderedSection });
  return deepFreeze(descriptor);
}

module.exports = { ORDINARY_GOVERNED_SOURCE_DESCRIPTOR_SCHEMA,
  assertOrdinaryGovernedSourceDescriptor, createOrdinaryGovernedSourceDescriptor };
