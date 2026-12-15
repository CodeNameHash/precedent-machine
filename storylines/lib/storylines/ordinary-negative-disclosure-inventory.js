'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('./phase0-analysis');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');
const { assertOrdinaryGovernedSourceDescriptor }
  = require('./ordinary-governed-source-descriptor');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE, NEGATIVE_DISCLOSURE_CLAIM,
  NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT, NEGATIVE_DISCLOSURE_SOURCE_AUDIT_CONTRACT_VERSION,
  SOURCE_AUDIT_ISSUE_PROJECTION_VERSION }
  = require('./phase1c-candidate-source-audit');

const ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_SCHEMA
  = 'storylines-ordinary-negative-disclosure-inventory/1.0.0';
const NEGATIVE_DISCLOSURE_EXAMINATION_SCHEMA
  = 'storylines-negative-disclosure-examination/1.0.0';
const BACKGROUND_EXAMINATION_SCOPE_SCHEMA
  = 'storylines-ordinary-background-examination-scope/1.0.0';
const CANDIDATE_SOURCE_AUDIT_SCHEMA = NEGATIVE_DISCLOSURE_SOURCE_AUDIT_CONTRACT_VERSION;
const DIGEST = /^[a-f0-9]{64}$/;
const SOURCE_UNIT_ID = /^source-unit:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^candidate-source-audit-evidence:[a-f0-9]{64}$/;
const MODEL_RUN_ID = /^candidate-source-audit-model-run:[a-f0-9]{64}$/;
const BATCH_ID = /^candidate-source-audit-batch:[a-f0-9]{64}$/;

const NEGATIVE_DISCLOSURE_EXAMINER = deepFreeze({
  origin: 'MACHINE',
  profile_id: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.profile_id,
  profile_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.version,
  prompt_id: NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT.prompt_id,
  prompt_version: NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT.version,
  prompt_digest: contentId('negative-disclosure-examination-prompt',
    NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT).split(':')[1]
});

function fail(code) {
  throw new Error(`ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_${code}`);
}

function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function plainRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).every(key => typeof key === 'string' && dataProperty(value, key));
}

function exactObject(value, keys) {
  return plainRecord(value) && Reflect.ownKeys(value).length === keys.length
    && keys.every(key => dataProperty(value, key));
}

function closedArray(value, { empty = true } = {}) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== value.length + 1 || (!empty && value.length === 0)) {
    return false;
  }
  return value.every((unused, index) => dataProperty(value, index));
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

function without(value, field) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== field));
}

function same(left, right) {
  return isDeepStrictEqual(left, right);
}

function validAddress(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}

function assertContentAddress(value, field, kind, pattern) {
  if (!validAddress(value[field], pattern)
    || value[field] !== contentId(kind, without(value, field))) fail('CONTENT_ID_MISMATCH');
}

function assertSnapshot(snapshot) {
  if (!plainRecord(snapshot)
    || !validAddress(snapshot.analysis_snapshot_id, /^analysis-snapshot:[a-f0-9]{64}$/)
    || !validAddress(snapshot.analysis_run_id, /^analysis-run:[a-f0-9]{64}$/)
    || snapshot.analysis_snapshot_id !== contentId('analysis-snapshot',
      without(snapshot, 'analysis_snapshot_id'))
    || snapshot.status !== 'completed'
    || !validAddress(snapshot.transaction_id, DIGEST)
    || !validAddress(snapshot.admission_set_id, DIGEST)
    || !closedArray(snapshot.documents, { empty: false })
    || !closedArray(snapshot.source_units, { empty: false })
    || !plainRecord(snapshot.execution_coverage)
    || snapshot.execution_coverage.status !== 'COMPLETE'
    || !closedArray(snapshot.execution_coverage.processed_source_unit_ids)
    || !closedArray(snapshot.execution_coverage.failed_source_unit_ids)
    || snapshot.execution_coverage.failed_source_unit_ids.length !== 0
    || !closedArray(snapshot.execution_coverage.source_gaps)
    || snapshot.execution_coverage.source_gaps.length !== 0) fail('SNAPSHOT_INVALID');
}

function assertScopeShape(scope) {
  const fields = ['schema', 'background_examination_scope_id', 'analysis_snapshot_id',
    'analysis_run_id', 'source_bundle_id', 'transaction_id', 'admission_set_id', 'document_id',
    'source_role', 'canonical_sha256', 'scope_kind', 'section_manifest_id', 'section_id',
    'start_byte', 'end_byte', 'text_sha256', 'units', 'structural_segments_digest',
    'source_gaps', 'whole_background_section_complete', 'whole_filing_complete', 'sec_cutoff',
    'governed_source_descriptor_id', 'governance_basis'];
  if (!exactObject(scope, fields)
    || scope.schema !== BACKGROUND_EXAMINATION_SCOPE_SCHEMA
    || !validAddress(scope.background_examination_scope_id,
      /^background-examination-scope:[a-f0-9]{64}$/)
    || !validAddress(scope.analysis_snapshot_id, /^analysis-snapshot:[a-f0-9]{64}$/)
    || !validAddress(scope.analysis_run_id, /^analysis-run:[a-f0-9]{64}$/)
    || !validAddress(scope.source_bundle_id, /^local-source-bundle:[a-f0-9]{64}$/)
    || !validAddress(scope.transaction_id, DIGEST)
    || !validAddress(scope.admission_set_id, DIGEST)
    || !validAddress(scope.document_id, DIGEST)
    || typeof scope.source_role !== 'string' || !/^[A-Z][A-Z0-9_]{0,127}$/.test(scope.source_role)
    || !validAddress(scope.canonical_sha256, DIGEST)
    || scope.scope_kind !== 'EXACT_BACKGROUND_SECTION'
    || !validAddress(scope.section_manifest_id, /^ordered-section-manifest:[a-f0-9]{64}$/)
    || !validAddress(scope.section_id,
      /^(?:background-section|structural-range):[a-f0-9]{64}$/)
    || !Number.isSafeInteger(scope.start_byte) || scope.start_byte < 0
    || !Number.isSafeInteger(scope.end_byte) || scope.end_byte <= scope.start_byte
    || !validAddress(scope.text_sha256, DIGEST)
    || !validAddress(scope.structural_segments_digest, DIGEST)
    || !closedArray(scope.units, { empty: false })
    || !closedArray(scope.source_gaps) || scope.source_gaps.length !== 0
    || scope.whole_background_section_complete !== true
    || scope.whole_filing_complete !== false || scope.sec_cutoff !== null
    || !['GOVERNED_DESCRIPTOR', 'VERIFIED_LEGACY_LOCAL_BUNDLE']
      .includes(scope.governance_basis)) fail('SOURCE_SCOPE_INVALID');
  const unitFields = ['source_unit_id', 'text_sha256'];
  if (scope.units.some(unit => !exactObject(unit, unitFields)
    || !validAddress(unit.source_unit_id, SOURCE_UNIT_ID)
    || !validAddress(unit.text_sha256, DIGEST))
    || new Set(scope.units.map(unit => unit.source_unit_id)).size !== scope.units.length) {
    fail('SOURCE_SCOPE_INVALID');
  }
  assertContentAddress(scope, 'background_examination_scope_id',
    'background-examination-scope', /^background-examination-scope:[a-f0-9]{64}$/);
}

function assertManifestBinding(scope, snapshot) {
  const manifest = snapshot.section_manifest;
  if (!plainRecord(manifest) || manifest.section_manifest_id !== scope.section_manifest_id
    || manifest.section_manifest_id !== contentId('ordered-section-manifest',
      without(manifest, 'section_manifest_id'))) {
    fail('SECTION_MANIFEST_MISMATCH');
  }
  const unitIds = scope.units.map(unit => unit.source_unit_id);
  if (scope.section_id.startsWith('structural-range:')) {
    if (!closedArray(manifest.ranges, { empty: false })) fail('SECTION_MANIFEST_MISMATCH');
    const matches = manifest.ranges.filter(range => range?.range_id === scope.section_id);
    const range = matches[0];
    if (matches.length !== 1 || !plainRecord(range) || range.range_key !== 'BACKGROUND'
      || range.scope_role !== 'BACKGROUND' || range.start_byte !== scope.start_byte
      || range.end_byte !== scope.end_byte || range.text_sha256 !== scope.text_sha256
      || !same(range.source_unit_ids, unitIds)) fail('SECTION_MANIFEST_MISMATCH');
  } else if (manifest.section_id !== scope.section_id
    || manifest.start_byte !== scope.start_byte || manifest.end_byte !== scope.end_byte
    || !same(manifest.units?.map(unit => unit.source_unit_id), unitIds)) {
    fail('SECTION_MANIFEST_MISMATCH');
  }
}

function assertScopeBinding(scope, snapshot) {
  if (scope.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || scope.analysis_run_id !== snapshot.analysis_run_id
    || scope.transaction_id !== snapshot.transaction_id
    || scope.admission_set_id !== snapshot.admission_set_id) fail('SOURCE_SCOPE_BINDING_MISMATCH');
  const document = snapshot.documents.find(row => row?.document_id === scope.document_id);
  if (!document || document.canonical_sha256 !== scope.canonical_sha256) fail('DOCUMENT_MISMATCH');
  const byId = new Map(snapshot.source_units.map(unit => [unit?.source_unit_id, unit]));
  if (byId.size !== snapshot.source_units.length) fail('SNAPSHOT_INVALID');
  const units = scope.units.map(row => byId.get(row.source_unit_id));
  if (units.some((unit, index) => !unit || unit.document_id !== scope.document_id
    || unit.text_sha256 !== scope.units[index].text_sha256
    || !Number.isSafeInteger(unit.start_byte) || !Number.isSafeInteger(unit.end_byte)
    || unit.start_byte < scope.start_byte || unit.end_byte > scope.end_byte)) {
    fail('SOURCE_UNIT_MISMATCH');
  }
  const selected = snapshot.source_units.filter(unit =>
    scope.units.some(row => row.source_unit_id === unit.source_unit_id));
  if (!same(selected.map(unit => unit.source_unit_id), scope.units.map(unit => unit.source_unit_id))) {
    fail('SOURCE_UNIT_MISMATCH');
  }
  const processed = snapshot.execution_coverage.processed_source_unit_ids;
  if (!same(processed, snapshot.source_units.map(unit => unit.source_unit_id))) {
    fail('EXECUTION_INCOMPLETE');
  }
  assertManifestBinding(scope, snapshot);
  const descriptor = snapshot.governed_source_descriptor;
  if (scope.governance_basis === 'VERIFIED_LEGACY_LOCAL_BUNDLE') {
    if (descriptor !== undefined || scope.governed_source_descriptor_id !== null) {
      fail('GOVERNANCE_BASIS_MISMATCH');
    }
    return;
  }
  if (!descriptor || scope.governed_source_descriptor_id
    !== descriptor.ordinary_governed_source_descriptor_id) fail('GOVERNANCE_BASIS_MISMATCH');
  try {
    assertOrdinaryGovernedSourceDescriptor(descriptor, {
      transactionId: snapshot.transaction_id, admissionSetId: snapshot.admission_set_id,
      sourceUnits: snapshot.source_units, sourceGaps: []
    });
  } catch (error) {
    fail('GOVERNED_DESCRIPTOR_INVALID');
  }
  if (descriptor.source_limits.document_id !== scope.document_id
    || descriptor.source_limits.start_byte > scope.start_byte
    || descriptor.source_limits.end_byte < scope.end_byte
    || scope.units.some(unit => !descriptor.governed_source_unit_ids.includes(unit.source_unit_id))
    || (scope.section_id.startsWith('structural-range:')
      ? !descriptor.source_limits.included_range_ids.includes(scope.section_id)
      : descriptor.source_limits.ordered_section_id !== scope.section_id)) {
    fail('GOVERNED_DESCRIPTOR_MISMATCH');
  }
}

function assertAudit(audit, snapshot) {
  const fields = ['candidate_source_audit_id', 'schema', 'target_scope',
    'base_analysis_snapshot_id', 'base_analysis_snapshot_digest', 'audit_profile',
    'candidates', 'evidence_spans', 'field_support_assessments', 'audit_proposals',
    'negative_disclosure_examination', 'producer_model_run_ids_by_batch', 'coverage',
    'batch_ids', 'issue_projection'];
  const issueProjection = { projection_version: SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
  candidate_issues: [], dependency_issues: [] };
  if (!exactObject(audit, fields) || audit.schema !== CANDIDATE_SOURCE_AUDIT_SCHEMA
    || !plainRecord(audit.audit_profile)
    || !same(audit.audit_profile, NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE)
    || audit.target_scope !== 'EXCLUSIVITY_ARRANGEMENT_DISCLOSURE_IN_BACKGROUND'
    || !validAddress(audit.candidate_source_audit_id,
      /^candidate-source-audit:[a-f0-9]{64}$/)
    || audit.candidate_source_audit_id !== contentId('candidate-source-audit',
      without(audit, 'candidate_source_audit_id'))
    || audit.base_analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || audit.base_analysis_snapshot_digest
      !== contentId('candidate-source-audit-base-snapshot', snapshot)
    || !dataProperty(audit, 'negative_disclosure_examination')
    || !closedArray(audit.evidence_spans)
    || !closedArray(audit.candidates) || audit.candidates.length !== 0
    || !closedArray(audit.field_support_assessments)
    || audit.field_support_assessments.length !== 0
    || !closedArray(audit.audit_proposals) || audit.audit_proposals.length !== 0
    || !same(audit.issue_projection, issueProjection)
    || !closedArray(audit.batch_ids, { empty: false })
    || audit.batch_ids.some(id => !validAddress(id, BATCH_ID))
    || new Set(audit.batch_ids).size !== audit.batch_ids.length
    || !plainRecord(audit.producer_model_run_ids_by_batch)
    || Object.keys(audit.producer_model_run_ids_by_batch).length !== audit.batch_ids.length
    || audit.batch_ids.some(id => !Object.hasOwn(audit.producer_model_run_ids_by_batch, id))
    || Object.values(audit.producer_model_run_ids_by_batch)
      .some(id => !validAddress(id, MODEL_RUN_ID))
    || new Set(Object.values(audit.producer_model_run_ids_by_batch)).size
      !== audit.batch_ids.length) fail('AUDIT_INVALID');
}

function assertExaminer(examiner) {
  const fields = ['origin', 'profile_id', 'profile_version', 'prompt_id', 'prompt_version',
    'prompt_digest'];
  if (!exactObject(examiner, fields) || !same(examiner, NEGATIVE_DISCLOSURE_EXAMINER)) {
    fail('EXAMINER_INVALID');
  }
}

function expectedAggregate(assessments) {
  if (assessments.some(row => row.state === 'FAILED')) return 'FAILED';
  if (assessments.some(row => row.state === 'ARRANGEMENT_DISCLOSURE')) return 'DISCLOSED';
  if (assessments.some(row => row.state === 'AMBIGUOUS')) return 'AMBIGUOUS';
  return 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION';
}

function assertEvidence(audit, assessments, scope, snapshot) {
  const evidenceById = new Map();
  const scopedUnitIds = new Set(scope.units.map(unit => unit.source_unit_id));
  const sourceUnits = new Map(snapshot.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const evidence of audit.evidence_spans) {
    const sourceUnit = sourceUnits.get(evidence?.source_unit_id);
    let exact = null;
    let quotationIsUnique = false;
    try {
      exact = sourceUnit && typeof sourceUnit.text === 'string'
        ? sliceUtf8(sourceUnit.text, evidence.start_byte - sourceUnit.start_byte,
          evidence.end_byte - sourceUnit.start_byte) : null;
      const unitBytes = Buffer.from(sourceUnit.text, 'utf8');
      const quotationBytes = Buffer.from(evidence.quotation, 'utf8');
      const first = quotationBytes.length > 0 ? unitBytes.indexOf(quotationBytes) : -1;
      quotationIsUnique = first >= 0 && unitBytes.indexOf(quotationBytes, first + 1) < 0;
    } catch (error) {
      exact = null;
    }
    if (!plainRecord(evidence) || !validAddress(evidence.evidence_span_id, EVIDENCE_ID)
      || evidence.evidence_span_id !== contentId('candidate-source-audit-evidence',
        without(evidence, 'evidence_span_id')) || evidenceById.has(evidence.evidence_span_id)) {
      fail('AUDIT_EVIDENCE_INVALID');
    }
    if (!scopedUnitIds.has(evidence.source_unit_id) || !sourceUnit
      || evidence.document_id !== scope.document_id
      || evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
      || !Number.isSafeInteger(evidence.start_byte) || !Number.isSafeInteger(evidence.end_byte)
      || evidence.start_byte < sourceUnit.start_byte || evidence.end_byte > sourceUnit.end_byte
      || evidence.end_byte <= evidence.start_byte || !exact || exact.text !== evidence.quotation
      || !quotationIsUnique || sha256(evidence.quotation) !== evidence.quotation_sha256) {
      fail('AUDIT_EVIDENCE_INVALID');
    }
    evidenceById.set(evidence.evidence_span_id, evidence);
  }
  const referenced = new Set();
  for (const assessment of assessments) {
    const evidence = assessment.evidence_span_ids.map(id => evidenceById.get(id));
    if (evidence.some(row => !row)
      || (['ARRANGEMENT_DISCLOSURE', 'AMBIGUOUS'].includes(assessment.state)
        && !evidence.some(row => row.source_unit_id === assessment.source_unit_id))) {
      fail('ASSESSMENT_EVIDENCE_MISMATCH');
    }
    assessment.evidence_span_ids.forEach(id => referenced.add(id));
  }
  if (evidenceById.size !== referenced.size
    || [...evidenceById.keys()].some(id => !referenced.has(id))) {
    fail('AUDIT_EVIDENCE_INVALID');
  }
}

function assertExamination(examination, audit, snapshot) {
  const fields = ['schema', 'claim', 'source_scope', 'examiner', 'source_unit_assessments',
    'aggregate_state', 'model_run_ids'];
  if (!exactObject(examination, fields)
    || examination.schema !== NEGATIVE_DISCLOSURE_EXAMINATION_SCHEMA
    || !same(examination.claim, NEGATIVE_DISCLOSURE_CLAIM)) fail('EXAMINATION_INVALID');
  assertScopeShape(examination.source_scope);
  assertScopeBinding(examination.source_scope, snapshot);
  assertExaminer(examination.examiner);
  if (examination.examiner.profile_id !== audit.audit_profile.profile_id
    || examination.examiner.profile_version !== audit.audit_profile.version) fail('EXAMINER_INVALID');
  if (!closedArray(examination.source_unit_assessments, { empty: false })
    || !closedArray(examination.model_run_ids, { empty: false })
    || examination.model_run_ids.some(id => !validAddress(id, MODEL_RUN_ID))
    || new Set(examination.model_run_ids).size !== examination.model_run_ids.length) {
    fail('EXAMINATION_INVALID');
  }
  const states = ['NO_ARRANGEMENT_DISCLOSURE', 'ARRANGEMENT_DISCLOSURE', 'AMBIGUOUS', 'FAILED'];
  const rows = examination.source_unit_assessments;
  const rowFields = ['source_unit_id', 'text_sha256', 'state', 'reason', 'evidence_span_ids'];
  if (rows.some(row => !exactObject(row, rowFields) || !validAddress(row.source_unit_id, SOURCE_UNIT_ID)
    || !validAddress(row.text_sha256, DIGEST) || !states.includes(row.state)
    || typeof row.reason !== 'string' || !row.reason.trim()
    || Buffer.byteLength(row.reason, 'utf8') > 2048
    || !closedArray(row.evidence_span_ids)
    || row.evidence_span_ids.some(id => !validAddress(id, EVIDENCE_ID))
    || new Set(row.evidence_span_ids).size !== row.evidence_span_ids.length
    || (row.state === 'NO_ARRANGEMENT_DISCLOSURE' && row.evidence_span_ids.length !== 0)
    || (row.state === 'FAILED' && row.evidence_span_ids.length !== 0)
    || (['ARRANGEMENT_DISCLOSURE', 'AMBIGUOUS'].includes(row.state)
      && row.evidence_span_ids.length === 0))) fail('ASSESSMENT_INVALID');
  if (!same(rows.map(row => ({ source_unit_id: row.source_unit_id, text_sha256: row.text_sha256 })),
    examination.source_scope.units)) fail('ASSESSMENT_COVERAGE_MISMATCH');
  assertEvidence(audit, rows, examination.source_scope, snapshot);
  if (examination.aggregate_state !== expectedAggregate(rows)) fail('AGGREGATE_MISMATCH');
  const expectedCoverage = {
    state: examination.aggregate_state === 'FAILED' ? 'FAILED' : 'COMPLETE',
    scope: 'EXACT_BACKGROUND_SECTION_FOR_SPECIFIC_PROPOSITION',
    checked_source_unit_ids: rows.map(row => row.source_unit_id),
    missing_source_unit_ids: [],
    aggregate_state: examination.aggregate_state,
    whole_filing_complete: false,
    absence_of_other_claims: 'NOT_CLAIMED'
  };
  if (!same(audit.coverage, expectedCoverage)
    || !same(examination.model_run_ids, audit.batch_ids.map(id =>
      audit.producer_model_run_ids_by_batch[id]))) fail('AUDIT_EXECUTION_BINDING_MISMATCH');
  return examination;
}

function assertBackgroundExaminationSource(source, examination, snapshot) {
  if (!exactObject(source, ['scope', 'source_units'])
    || !same(source.scope, examination.source_scope)
    || !closedArray(source.source_units, { empty: false })) {
    fail('BACKGROUND_EXAMINATION_SOURCE_INVALID');
  }
  const ids = new Set(examination.source_scope.units.map(unit => unit.source_unit_id));
  const expected = snapshot.source_units.filter(unit => ids.has(unit.source_unit_id));
  if (!same(source.source_units, expected)
    || !same(source.source_units.map(unit => ({ source_unit_id: unit.source_unit_id,
      text_sha256: unit.text_sha256 })), examination.source_scope.units)) {
    fail('BACKGROUND_EXAMINATION_SOURCE_MISMATCH');
  }
}

function inventoryBody(examination, audit, snapshot) {
  return {
    schema: ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_SCHEMA,
    claim: clone(NEGATIVE_DISCLOSURE_CLAIM),
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    analysis_run_id: snapshot.analysis_run_id,
    base_analysis_snapshot_digest: audit.base_analysis_snapshot_digest,
    candidate_source_audit_id: audit.candidate_source_audit_id,
    source_scope: clone(examination.source_scope),
    examiner: clone(examination.examiner),
    source_unit_assessments: clone(examination.source_unit_assessments),
    aggregate_state: examination.aggregate_state,
    fact_state: 'ABSENT',
    eligibility_state: 'PROPOSED',
    examiner_origin: 'MACHINE',
    model_run_ids: clone(examination.model_run_ids)
  };
}

function assertInventoryAddress(value) {
  const fields = ['schema', 'ordinary_negative_disclosure_inventory_id', 'claim',
    'analysis_snapshot_id', 'analysis_run_id', 'base_analysis_snapshot_digest',
    'candidate_source_audit_id', 'source_scope', 'examiner', 'source_unit_assessments',
    'aggregate_state', 'fact_state', 'eligibility_state', 'examiner_origin', 'model_run_ids'];
  if (!exactObject(value, fields)
    || value.schema !== ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_SCHEMA
    || !validAddress(value.ordinary_negative_disclosure_inventory_id,
      /^ordinary-negative-disclosure-inventory:[a-f0-9]{64}$/)
    || value.ordinary_negative_disclosure_inventory_id
      !== contentId('ordinary-negative-disclosure-inventory',
        without(value, 'ordinary_negative_disclosure_inventory_id'))
    || value.fact_state !== 'ABSENT' || value.eligibility_state !== 'PROPOSED'
    || value.examiner_origin !== 'MACHINE'
    || !same(value.claim, NEGATIVE_DISCLOSURE_CLAIM)) fail('INVALID');
}

function assertOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot,
  candidate_source_audit: audit, background_examination_source: backgroundSource } = {}) {
  if (!snapshot || !audit || !backgroundSource) fail('BINDINGS_REQUIRED');
  assertSnapshot(snapshot);
  assertAudit(audit, snapshot);
  const examination = assertExamination(audit.negative_disclosure_examination, audit, snapshot);
  assertBackgroundExaminationSource(backgroundSource, examination, snapshot);
  return audit;
}

function assertOrdinaryNegativeDisclosureInventory(value,
  { analysis_snapshot: snapshot, candidate_source_audit: audit,
    background_examination_source: backgroundSource } = {}) {
  assertInventoryAddress(value);
  assertOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, background_examination_source: backgroundSource });
  const examination = audit.negative_disclosure_examination;
  if (examination.aggregate_state !== 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION') {
    fail('NEGATIVE_NOT_ESTABLISHED');
  }
  if (!same(value, {
    ordinary_negative_disclosure_inventory_id: value.ordinary_negative_disclosure_inventory_id,
    ...inventoryBody(examination, audit, snapshot)
  })) fail('BINDING_MISMATCH');
  return value;
}

function createOrdinaryNegativeDisclosureInventory({ analysis_snapshot: snapshot,
  candidate_source_audit: audit, background_examination_source: backgroundSource } = {}) {
  assertOrdinaryNegativeDisclosureAudit({ analysis_snapshot: snapshot,
    candidate_source_audit: audit, background_examination_source: backgroundSource });
  const examination = audit.negative_disclosure_examination;
  if (examination.aggregate_state !== 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION') {
    fail('NEGATIVE_NOT_ESTABLISHED');
  }
  const body = inventoryBody(examination, audit, snapshot);
  const inventory = { ordinary_negative_disclosure_inventory_id:
    contentId('ordinary-negative-disclosure-inventory', body), ...body };
  assertOrdinaryNegativeDisclosureInventory(inventory,
    { analysis_snapshot: snapshot, candidate_source_audit: audit,
      background_examination_source: backgroundSource });
  return deepFreeze(inventory);
}

function projectOrdinaryNegativeDisclosureInventory(value, bindings) {
  assertOrdinaryNegativeDisclosureInventory(value, bindings);
  const scope = value?.source_scope;
  if (!plainRecord(scope)) fail('INVALID');
  return deepFreeze({
    ordinary_negative_disclosure_inventory_id: value.ordinary_negative_disclosure_inventory_id,
    claim: clone(value.claim),
    aggregate_state: value.aggregate_state,
    fact_state: value.fact_state,
    eligibility_state: value.eligibility_state,
    examiner_origin: value.examiner_origin,
    candidate_source_audit_id: value.candidate_source_audit_id,
    ordinary_governed_source_descriptor_id: scope.governed_source_descriptor_id,
    source_scope: {
      schema: scope.schema,
      background_examination_scope_id: scope.background_examination_scope_id,
      governance_basis: scope.governance_basis,
      source_bundle_id: scope.source_bundle_id,
      document_id: scope.document_id,
      source_role: scope.source_role,
      scope_kind: scope.scope_kind,
      section_id: scope.section_id,
      start_byte: scope.start_byte,
      end_byte: scope.end_byte,
      examined_source_unit_ids: scope.units.map(unit => unit.source_unit_id),
      whole_background_section_complete: scope.whole_background_section_complete,
      whole_filing_complete: scope.whole_filing_complete,
      sec_cutoff: scope.sec_cutoff
    }
  });
}

module.exports = { NEGATIVE_DISCLOSURE_CLAIM,
  ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_SCHEMA,
  createOrdinaryNegativeDisclosureInventory,
  assertOrdinaryNegativeDisclosureAudit,
  assertOrdinaryNegativeDisclosureInventory,
  projectOrdinaryNegativeDisclosureInventory };
