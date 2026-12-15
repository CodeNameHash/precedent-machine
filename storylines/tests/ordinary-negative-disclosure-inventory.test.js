'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE,
  NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT,
  NEGATIVE_DISCLOSURE_SOURCE_AUDIT_CONTRACT_VERSION,
  SOURCE_AUDIT_ISSUE_PROJECTION_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const {
  NEGATIVE_DISCLOSURE_CLAIM,
  ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_SCHEMA,
  createOrdinaryNegativeDisclosureInventory,
  assertOrdinaryNegativeDisclosureAudit,
  assertOrdinaryNegativeDisclosureInventory,
  projectOrdinaryNegativeDisclosureInventory
} = require('../lib/storylines/ordinary-negative-disclosure-inventory');
const { EXPECTED_AUDIT_PROFILE_IDENTITY, createOrdinaryNegativeDisclosureJob,
  transitionOrdinaryNegativeDisclosureJob }
  = require('../lib/storylines/ordinary-negative-disclosure-job');
const { assertOrdinaryNegativeDisclosureReceipt,
  createOrdinaryNegativeDisclosureReceipt }
  = require('../lib/server/ordinary-negative-disclosure-receipt');
const { createOrdinaryNegativeDisclosureDriver }
  = require('../lib/server/ordinary-negative-disclosure-driver');

const hex = character => character.repeat(64);
const sourceUnitId = character => `source-unit:${hex(character)}`;
const modelRunId = character => `candidate-source-audit-model-run:${hex(character)}`;

function address(kind, field, body) {
  return { [field]: contentId(kind, body), ...body };
}

function resign(value, field, kind) {
  const body = structuredClone(value);
  delete body[field];
  return address(kind, field, body);
}

function evidenceFor(unit, character = 'e') {
  const quotation = Buffer.from(unit.text, 'utf8').subarray(0, 4).toString('utf8');
  const body = {
    document_id: hex('3'),
    source_unit_id: unit.source_unit_id,
    start_byte: unit.start_byte,
    end_byte: unit.start_byte + 4,
    quotation,
    quotation_sha256: require('../lib/storylines/utf8-coordinates').sha256(quotation),
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  return address('candidate-source-audit-evidence', 'evidence_span_id', body);
}

function examinerFixture() {
  return { origin: 'MACHINE',
    profile_id: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.profile_id,
    profile_version: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE.version,
    prompt_id: NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT.prompt_id,
    prompt_version: NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT.version,
    prompt_digest: contentId('negative-disclosure-examination-prompt',
      NEGATIVE_DISCLOSURE_EXAMINATION_PROMPT).split(':')[1] };
}

function fixture({ processed = 'all', governed = false } = {}) {
  const units = [
    { source_unit_id: sourceUnitId('a'), document_id: hex('3'), start_byte: 100,
      end_byte: 110, text_sha256: hex('a'), text: 'Background' },
    { source_unit_id: sourceUnitId('b'), document_id: hex('3'), start_byte: 110,
      end_byte: 120, text_sha256: hex('b'), text: 'No term.' },
    { source_unit_id: sourceUnitId('c'), document_id: hex('3'), start_byte: 200,
      end_byte: 210, text_sha256: hex('c'), text: 'Board text' }
  ];
  const backgroundId = governed
    ? `background-section:${hex('7')}` : `structural-range:${hex('7')}`;
  const manifestBody = governed ? {
    mode: 'ordered-section-v1', admission_set_id: hex('2'), document_id: hex('3'),
    section_id: backgroundId, start_byte: 100, end_byte: 120,
    structural_segments: [], units: units.slice(0, 2).map((unit, sequence_index) => ({
      source_unit_id: unit.source_unit_id, document_id: unit.document_id,
      start_byte: unit.start_byte, end_byte: unit.end_byte, sequence_index,
      text_sha256: unit.text_sha256
    }))
  } : {
    mode: 'ordered-section-v1', admission_set_id: hex('2'), document_id: hex('3'),
    section_id: `ordered-structural-range-collection:${hex('6')}`,
    start_byte: 100, end_byte: 210,
    ranges: [
      { range_id: backgroundId, range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
        start_byte: 100, end_byte: 120, text_sha256: hex('8'),
        source_unit_ids: units.slice(0, 2).map(unit => unit.source_unit_id) },
      { range_id: `structural-range:${hex('9')}`, range_key: 'BOARD_REASONS',
        scope_role: 'BOARD_REASONS', start_byte: 200, end_byte: 210,
        text_sha256: hex('9'), source_unit_ids: [units[2].source_unit_id] }
    ],
    units: units.map((unit, sequence_index) => ({ ...unit, sequence_index }))
  };
  const manifest = address('ordered-section-manifest', 'section_manifest_id', manifestBody);
  let descriptor;
  if (governed) {
    const descriptorBody = {
      schema: 'storylines-ordinary-governed-source-descriptor/1.0.0',
      ordinary_source_intake_id: `ordinary-source-intake:${hex('4')}`,
      request_digest: hex('5'), transaction_id: hex('1'), admission_set_id: hex('2'),
      source_policy: { policy_id: 'fixture', version: '1.0.0', digest: hex('6') },
      expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
      present_source_roles: ['MERGER_PROXY_DEFINITIVE'],
      governed_source_unit_ids: units.slice(0, 2).map(unit => unit.source_unit_id),
      source_limits: { basis: 'GUARDED_BACKGROUND_SECTION', whole_filing_complete: false,
        document_id: hex('3'), ordered_section_id: backgroundId,
        ordered_section_digest: hex('7'), start_byte: 100, end_byte: 120,
        included_range_ids: [], excluded_range_ids: [] },
      source_gaps: [], sec_cutoff: null
    };
    descriptor = address('ordinary-governed-source-descriptor',
      'ordinary_governed_source_descriptor_id', descriptorBody);
  }
  const processedIds = processed === 'all' ? units.map(unit => unit.source_unit_id)
    : processed === 'background' ? units.slice(0, 2).map(unit => unit.source_unit_id)
      : [units[0].source_unit_id];
  const snapshotBody = {
    contract_version: 'storylines-analysis-snapshot/fixture',
    analysis_run_id: `analysis-run:${hex('1')}`, transaction_id: hex('1'),
    admission_set_id: hex('2'), status: 'completed',
    documents: [{ document_id: hex('3'), canonical_sha256: hex('4') }],
    source_units: governed ? units.slice(0, 2) : units,
    candidates: [], section_manifest: manifest,
    ...(descriptor ? { governed_source_descriptor: descriptor } : {}),
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: processedIds,
      failed_source_unit_ids: [], source_gaps: [] }
  };
  const snapshot = address('analysis-snapshot', 'analysis_snapshot_id', snapshotBody);
  const scopeBody = {
    schema: 'storylines-ordinary-background-examination-scope/1.0.0',
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    analysis_run_id: snapshot.analysis_run_id,
    source_bundle_id: `local-source-bundle:${hex('5')}`,
    transaction_id: snapshot.transaction_id, admission_set_id: snapshot.admission_set_id,
    document_id: hex('3'), source_role: 'MERGER_PROXY_DEFINITIVE', canonical_sha256: hex('4'),
    scope_kind: 'EXACT_BACKGROUND_SECTION', section_manifest_id: manifest.section_manifest_id,
    section_id: backgroundId, start_byte: 100, end_byte: 120, text_sha256: hex('8'),
    units: units.slice(0, 2).map(unit => ({ source_unit_id: unit.source_unit_id,
      text_sha256: unit.text_sha256 })),
    structural_segments_digest:
      contentId('background-examination-structural-segments', []).split(':')[1],
    source_gaps: [], whole_background_section_complete: true, whole_filing_complete: false,
    sec_cutoff: null,
    governed_source_descriptor_id: descriptor?.ordinary_governed_source_descriptor_id || null,
    governance_basis: governed ? 'GOVERNED_DESCRIPTOR' : 'VERIFIED_LEGACY_LOCAL_BUNDLE'
  };
  const scope = address('background-examination-scope',
    'background_examination_scope_id', scopeBody);
  const examination = {
    schema: 'storylines-negative-disclosure-examination/1.0.0',
    claim: structuredClone(NEGATIVE_DISCLOSURE_CLAIM), source_scope: scope,
    examiner: examinerFixture(),
    source_unit_assessments: scope.units.map(unit => ({ ...unit,
      state: 'NO_ARRANGEMENT_DISCLOSURE', reason: 'The unit contains no arrangement disclosure.',
      evidence_span_ids: [] })),
    aggregate_state: 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION',
    model_run_ids: [modelRunId('f')]
  };
  const auditBody = {
    schema: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_CONTRACT_VERSION,
    target_scope: 'EXCLUSIVITY_ARRANGEMENT_DISCLOSURE_IN_BACKGROUND',
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    audit_profile: structuredClone(NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE),
    candidates: [], evidence_spans: [], field_support_assessments: [], audit_proposals: [],
    coverage: { state: 'COMPLETE', scope: 'EXACT_BACKGROUND_SECTION_FOR_SPECIFIC_PROPOSITION',
      checked_source_unit_ids: scope.units.map(unit => unit.source_unit_id),
      missing_source_unit_ids: [], aggregate_state: examination.aggregate_state,
      whole_filing_complete: false, absence_of_other_claims: 'NOT_CLAIMED' },
    batch_ids: [`candidate-source-audit-batch:${hex('e')}`],
    producer_model_run_ids_by_batch: {
      [`candidate-source-audit-batch:${hex('e')}`]: modelRunId('f')
    },
    issue_projection: {
      projection_version: SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
      candidate_issues: [], dependency_issues: []
    },
    negative_disclosure_examination: examination
  };
  const audit = address('candidate-source-audit', 'candidate_source_audit_id', auditBody);
  return { snapshot, audit, units, scope, descriptor,
    background_examination_source: { scope: structuredClone(scope),
      source_units: structuredClone((governed ? units.slice(0, 2) : units.slice(0, 2))) } };
}

function inputFor(fixtureValue, audit = fixtureValue.audit) {
  return { analysis_snapshot: fixtureValue.snapshot, candidate_source_audit: audit,
    background_examination_source: fixtureValue.background_examination_source };
}

function runningJob(fixtureValue) {
  const request = { ordinary_analysis_job_id: `ordinary-analysis-job:${hex('1')}`,
    analysis_snapshot_id: fixtureValue.snapshot.analysis_snapshot_id,
    source_bundle_id: fixtureValue.scope.source_bundle_id,
    background_examination_scope_id: fixtureValue.scope.background_examination_scope_id,
    audit_profile_identity: EXPECTED_AUDIT_PROFILE_IDENTITY,
    ordinary_result_receipt_id: `ordinary-analysis-result-package-receipt:${hex('5')}`,
    host_id: 'host-one', provider_settings_digest: hex('6') };
  const queued = createOrdinaryNegativeDisclosureJob({ request,
    clock: () => '2026-09-09T14:00:00.000Z' });
  return transitionOrdinaryNegativeDisclosureJob({ job: queued, status: 'RUNNING', claim: {
    claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'worker-one',
    host_id: 'host-one', provider_timeout_ms: 1000,
    claimed_at: '2026-09-09T14:00:01.000Z', lease_expires_at: '2026-09-09T14:01:02.000Z'
  }, clock: () => '2026-09-09T14:00:01.000Z' });
}

function resignAudit(audit) {
  return resign(audit, 'candidate_source_audit_id', 'candidate-source-audit');
}

function replaceExamination(fixtureValue, change) {
  const audit = structuredClone(fixtureValue.audit);
  change(audit.negative_disclosure_examination, audit);
  const examination = audit.negative_disclosure_examination;
  audit.coverage = { state: examination.aggregate_state === 'FAILED' ? 'FAILED' : 'COMPLETE',
    scope: 'EXACT_BACKGROUND_SECTION_FOR_SPECIFIC_PROPOSITION',
    checked_source_unit_ids: examination.source_unit_assessments.map(row => row.source_unit_id),
    missing_source_unit_ids: [], aggregate_state: examination.aggregate_state,
    whole_filing_complete: false, absence_of_other_claims: 'NOT_CLAIMED' };
  return resignAudit(audit);
}

function governedCollectionFixture() {
  const f = fixture();
  const descriptorBody = {
    schema: 'storylines-ordinary-governed-source-descriptor/1.0.0',
    ordinary_source_intake_id: `ordinary-source-intake:${hex('4')}`,
    request_digest: hex('5'), transaction_id: hex('1'), admission_set_id: hex('2'),
    source_policy: { policy_id: 'fixture', version: '1.0.0', digest: hex('6') },
    expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    present_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    governed_source_unit_ids: f.units.map(unit => unit.source_unit_id),
    source_limits: { basis: 'SELECTED_STRUCTURAL_RANGES', whole_filing_complete: false,
      document_id: hex('3'), ordered_section_id: f.snapshot.section_manifest.section_id,
      ordered_section_digest: hex('7'), start_byte: 100, end_byte: 210,
      included_range_ids: f.snapshot.section_manifest.ranges.map(range => range.range_id),
      excluded_range_ids: [] },
    source_gaps: [], sec_cutoff: null
  };
  const descriptor = address('ordinary-governed-source-descriptor',
    'ordinary_governed_source_descriptor_id', descriptorBody);
  const snapshot = structuredClone(f.snapshot);
  snapshot.governed_source_descriptor = descriptor;
  const resignedSnapshot = resign(snapshot, 'analysis_snapshot_id', 'analysis-snapshot');
  const audit = structuredClone(f.audit);
  const scope = audit.negative_disclosure_examination.source_scope;
  scope.analysis_snapshot_id = resignedSnapshot.analysis_snapshot_id;
  scope.governance_basis = 'GOVERNED_DESCRIPTOR';
  scope.governed_source_descriptor_id = descriptor.ordinary_governed_source_descriptor_id;
  audit.negative_disclosure_examination.source_scope = resign(scope,
    'background_examination_scope_id', 'background-examination-scope');
  audit.base_analysis_snapshot_id = resignedSnapshot.analysis_snapshot_id;
  audit.base_analysis_snapshot_digest
    = contentId('candidate-source-audit-base-snapshot', resignedSnapshot);
  return { ...f, descriptor, snapshot: resignedSnapshot, audit: resignAudit(audit),
    background_examination_source: {
      scope: structuredClone(audit.negative_disclosure_examination.source_scope),
      source_units: structuredClone(f.units.slice(0, 2))
    } };
}

function auditForScope(snapshot, backgroundSource) {
  const scope = backgroundSource.scope;
  const batchId = `candidate-source-audit-batch:${hex('e')}`;
  const modelId = modelRunId('f');
  const aggregate = 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION';
  const examination = {
    schema: 'storylines-negative-disclosure-examination/1.0.0',
    claim: structuredClone(NEGATIVE_DISCLOSURE_CLAIM), source_scope: structuredClone(scope),
    examiner: examinerFixture(),
    source_unit_assessments: scope.units.map(unit => ({ ...unit,
      state: 'NO_ARRANGEMENT_DISCLOSURE', reason: 'No arrangement disclosure in this unit.',
      evidence_span_ids: [] })),
    aggregate_state: aggregate, model_run_ids: [modelId]
  };
  const body = {
    schema: NEGATIVE_DISCLOSURE_SOURCE_AUDIT_CONTRACT_VERSION,
    target_scope: 'EXCLUSIVITY_ARRANGEMENT_DISCLOSURE_IN_BACKGROUND',
    base_analysis_snapshot_id: snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest: contentId('candidate-source-audit-base-snapshot', snapshot),
    audit_profile: structuredClone(NEGATIVE_DISCLOSURE_SOURCE_AUDIT_PROFILE),
    candidates: [], evidence_spans: [], field_support_assessments: [], audit_proposals: [],
    coverage: { state: 'COMPLETE', scope: 'EXACT_BACKGROUND_SECTION_FOR_SPECIFIC_PROPOSITION',
      checked_source_unit_ids: scope.units.map(unit => unit.source_unit_id),
      missing_source_unit_ids: [], aggregate_state: aggregate, whole_filing_complete: false,
      absence_of_other_claims: 'NOT_CLAIMED' },
    batch_ids: [batchId], producer_model_run_ids_by_batch: { [batchId]: modelId },
    issue_projection: {
      projection_version: SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
      candidate_issues: [], dependency_issues: []
    },
    negative_disclosure_examination: examination
  };
  return address('candidate-source-audit', 'candidate_source_audit_id', body);
}

test('creates one immutable proposed absence inventory from an exhaustive legacy Background scope', () => {
  const f = fixture();
  const inventory = createOrdinaryNegativeDisclosureInventory(inputFor(f));
  assert.equal(inventory.schema, ORDINARY_NEGATIVE_DISCLOSURE_INVENTORY_SCHEMA);
  assert.deepEqual(inventory.claim, NEGATIVE_DISCLOSURE_CLAIM);
  assert.equal(inventory.fact_state, 'ABSENT');
  assert.equal(inventory.eligibility_state, 'PROPOSED');
  assert.equal(inventory.examiner_origin, 'MACHINE');
  assert.equal(inventory.source_scope.units.length, 2);
  assert.equal(f.snapshot.source_units.length, 3);
  assert.equal(Object.isFrozen(inventory), true);
  assert.equal(Object.isFrozen(inventory.source_scope.units[0]), true);
  assert.equal(assertOrdinaryNegativeDisclosureInventory(inventory, inputFor(f)), inventory);
});

test('projects only publication-safe identity and exact section scope', () => {
  const f = fixture();
  const inventory = createOrdinaryNegativeDisclosureInventory(inputFor(f));
  const projection = projectOrdinaryNegativeDisclosureInventory(inventory, inputFor(f));
  assert.deepEqual(projection.source_scope.examined_source_unit_ids,
    f.scope.units.map(unit => unit.source_unit_id));
  assert.equal(projection.source_scope.governance_basis, 'VERIFIED_LEGACY_LOCAL_BUNDLE');
  assert.equal(projection.source_scope.whole_filing_complete, false);
  assert.equal(projection.source_scope.sec_cutoff, null);
  assert.equal(projection.fact_state, 'ABSENT');
  assert.equal(Object.hasOwn(projection, 'model_run_ids'), false);
  assert.equal(Object.hasOwn(projection, 'source_unit_assessments'), false);
  assert.equal(Object.hasOwn(projection, 'examiner'), false);
  assert.equal(Object.hasOwn(projection.source_scope, 'canonical_sha256'), false);
  assert.equal(Object.isFrozen(projection.source_scope.examined_source_unit_ids), true);
});

test('accepts the same exhaustive result when a valid governed descriptor owns the exact section', () => {
  const f = fixture({ governed: true, processed: 'background' });
  const inventory = createOrdinaryNegativeDisclosureInventory(inputFor(f));
  assert.equal(inventory.source_scope.governance_basis, 'GOVERNED_DESCRIPTOR');
  assert.equal(inventory.source_scope.governed_source_descriptor_id,
    f.descriptor.ordinary_governed_source_descriptor_id);
});

test('accepts an exact Background subset governed by a larger selected-range descriptor', () => {
  const f = governedCollectionFixture();
  const inventory = createOrdinaryNegativeDisclosureInventory(inputFor(f));
  assert.equal(inventory.source_scope.units.length, 2);
  assert.equal(f.snapshot.governed_source_descriptor.governed_source_unit_ids.length, 3);
  assert.equal(inventory.source_scope.section_id, f.snapshot.section_manifest.ranges[0].range_id);
});

test('rejects generic or old audits even when they claim silence', () => {
  const f = fixture();
  for (const mutate of [
    audit => { audit.schema = 'storylines-candidate-source-audit/2.3.0';
      audit.audit_profile.contract_version = audit.schema; },
    audit => { delete audit.negative_disclosure_examination; },
    audit => { audit.audit_profile.candidate_selector = 'ALL_SNAPSHOT_CANDIDATES'; },
    audit => { audit.audit_profile.selector_version = 'other/1.0.0'; },
    audit => { audit.target_scope = 'ALL_EXAMINATION_SCOPE_UNITS'; },
    audit => { audit.candidates.push({ concept_id: 'exclusivity.entered' }); },
    audit => { audit.field_support_assessments.push({ state: 'SUPPORTED' }); },
    audit => { audit.audit_proposals.push({ state: 'ACCEPTED' }); },
    audit => { audit.issue_projection.candidate_issues.push({ review_state: 'ACCEPTED' }); },
    audit => { audit.review_state = 'CONFIRMED'; }
  ]) {
    const audit = structuredClone(f.audit);
    mutate(audit);
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f,
      resignAudit(audit))), /_AUDIT_INVALID/);
  }
});

test('pins proposition coverage and the exact batch-to-model lineage', () => {
  const f = fixture();
  for (const mutate of [
    audit => { audit.coverage.scope = 'CHECKED_SOURCE_UNITS_ONLY'; },
    audit => { audit.coverage.checked_source_unit_ids.reverse(); },
    audit => { audit.coverage.missing_source_unit_ids.push(f.units[0].source_unit_id); },
    audit => { audit.coverage.whole_filing_complete = true; },
    audit => { audit.batch_ids.push(`candidate-source-audit-batch:${hex('9')}`); },
    audit => { audit.producer_model_run_ids_by_batch[audit.batch_ids[0]] = modelRunId('9'); },
    audit => { audit.negative_disclosure_examination.model_run_ids[0] = modelRunId('9'); }
  ]) {
    const audit = structuredClone(f.audit);
    mutate(audit);
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f,
      resignAudit(audit))), /_(?:AUDIT_INVALID|AUDIT_EXECUTION_BINDING_MISMATCH)/);
  }
});

test('database object-key order does not change the ordered batch-to-model mapping', () => {
  const f = fixture();
  const body = structuredClone(f.audit);
  const secondBatch = `candidate-source-audit-batch:${hex('d')}`;
  body.batch_ids.push(secondBatch);
  body.producer_model_run_ids_by_batch[secondBatch] = modelRunId('c');
  body.negative_disclosure_examination.model_run_ids.push(modelRunId('c'));
  const original = resignAudit(body);
  assert.equal(assertOrdinaryNegativeDisclosureAudit(inputFor(f, original)), original);

  const saved = structuredClone(original);
  saved.producer_model_run_ids_by_batch = Object.fromEntries(
    Object.entries(saved.producer_model_run_ids_by_batch).reverse());
  assert.deepEqual(saved, original);
  assert.notDeepEqual(Object.keys(saved.producer_model_run_ids_by_batch), saved.batch_ids);
  assert.equal(resignAudit(saved).candidate_source_audit_id, original.candidate_source_audit_id);
  assert.equal(assertOrdinaryNegativeDisclosureAudit(inputFor(f, saved)), saved);

  for (const mutate of [
    audit => { delete audit.producer_model_run_ids_by_batch[secondBatch]; },
    audit => { audit.producer_model_run_ids_by_batch[`candidate-source-audit-batch:${hex('9')}`]
      = modelRunId('8'); },
    audit => { audit.producer_model_run_ids_by_batch[secondBatch] = modelRunId('8'); },
    audit => { audit.batch_ids.reverse(); }
  ]) {
    const changed = structuredClone(saved);
    mutate(changed);
    assert.throws(() => assertOrdinaryNegativeDisclosureAudit(inputFor(f,
      resignAudit(changed))), /_(?:AUDIT_INVALID|AUDIT_EXECUTION_BINDING_MISMATCH)/);
  }
});

test('requires exact saved snapshot, run, audit and source-scope bindings', () => {
  const f = fixture();
  const changes = [
    examination => { examination.source_scope.analysis_run_id = `analysis-run:${hex('9')}`; },
    examination => { examination.source_scope.transaction_id = hex('9'); },
    examination => { examination.source_scope.document_id = hex('9'); },
    examination => { examination.source_scope.section_manifest_id
      = `ordered-section-manifest:${hex('9')}`; },
    examination => { examination.source_scope.section_id = `structural-range:${hex('9')}`; },
    examination => { examination.source_scope.units[0].text_sha256 = hex('9'); }
  ];
  for (const change of changes) {
    const audit = replaceExamination(f, (examination) => {
      change(examination);
      examination.source_scope = resign(examination.source_scope,
        'background_examination_scope_id', 'background-examination-scope');
    });
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, audit)), /_(?:SOURCE_SCOPE_BINDING|DOCUMENT|SECTION_MANIFEST|SOURCE_UNIT)_MISMATCH/);
  }
});

test('requires complete processing and the exact ordered Background inventory', () => {
  const incomplete = fixture({ processed: 'partial' });
  assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(incomplete)), /_EXECUTION_INCOMPLETE/);
  const f = fixture();
  for (const mutate of [
    examination => { examination.source_unit_assessments.pop(); },
    examination => { examination.source_unit_assessments.reverse(); },
    examination => { examination.source_unit_assessments[0].text_sha256 = hex('9'); }
  ]) {
    const audit = replaceExamination(f, mutate);
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, audit)), /_ASSESSMENT_COVERAGE_MISMATCH/);
  }
});

test('positive, ambiguous and failed unit findings block the absence inventory', () => {
  const f = fixture();
  const cases = [
    ['ARRANGEMENT_DISCLOSURE', 'DISCLOSED'],
    ['AMBIGUOUS', 'AMBIGUOUS'],
    ['FAILED', 'FAILED']
  ];
  for (const [state, aggregate] of cases) {
    const audit = replaceExamination(f, (examination, auditValue) => {
      const row = examination.source_unit_assessments[0];
      row.state = state;
      row.reason = `Unit result: ${state}`;
      if (state !== 'FAILED') {
        const evidence = evidenceFor(f.units[0]);
        row.evidence_span_ids = [evidence.evidence_span_id];
        auditValue.evidence_spans = [evidence];
      }
      examination.aggregate_state = aggregate;
    });
    assert.equal(assertOrdinaryNegativeDisclosureAudit(inputFor(f, audit)), audit);
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, audit)), /_NEGATIVE_NOT_ESTABLISHED/);
  }
});

test('enforces aggregate precedence and exact evidence backing', () => {
  const f = fixture();
  const wrongAggregate = replaceExamination(f, examination => {
    examination.source_unit_assessments[0].state = 'FAILED';
    examination.aggregate_state = 'NOT_DISCLOSED_IN_EXAMINED_BACKGROUND_SECTION';
  });
  assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, wrongAggregate)), /_AGGREGATE_MISMATCH/);
  const missingEvidence = replaceExamination(f, examination => {
    examination.source_unit_assessments[0].state = 'ARRANGEMENT_DISCLOSURE';
    examination.aggregate_state = 'DISCLOSED';
  });
  assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, missingEvidence)), /_ASSESSMENT_INVALID/);
  const orphanEvidence = replaceExamination(f, (examination, audit) => {
    audit.evidence_spans = [evidenceFor(f.units[0])];
  });
  assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, orphanEvidence)), /_AUDIT_EVIDENCE_INVALID/);
});

test('accepts exact contextual citations only when one citation targets the assessed unit', () => {
  const f = fixture();
  const valid = replaceExamination(f, (examination, audit) => {
    const target = evidenceFor(f.units[0]);
    const context = evidenceFor(f.units[1]);
    examination.source_unit_assessments[0].state = 'ARRANGEMENT_DISCLOSURE';
    examination.source_unit_assessments[0].reason = 'The target and context disclose the arrangement.';
    examination.source_unit_assessments[0].evidence_span_ids
      = [target.evidence_span_id, context.evidence_span_id];
    examination.aggregate_state = 'DISCLOSED';
    audit.evidence_spans = [target, context];
  });
  assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, valid)), /_NEGATIVE_NOT_ESTABLISHED/);
  const contextOnly = replaceExamination(f, (examination, audit) => {
    const context = evidenceFor(f.units[1]);
    examination.source_unit_assessments[0].state = 'ARRANGEMENT_DISCLOSURE';
    examination.source_unit_assessments[0].reason = 'Only context was supplied.';
    examination.source_unit_assessments[0].evidence_span_ids = [context.evidence_span_id];
    examination.aggregate_state = 'DISCLOSED';
    audit.evidence_spans = [context];
  });
  assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, contextOnly)), /_ASSESSMENT_EVIDENCE_MISMATCH/);
});

test('rejects cited text or quotation hashes that do not re-slice from the saved unit', () => {
  const f = fixture();
  for (const change of [
    evidence => { evidence.quotation = 'xxxx'; },
    evidence => { evidence.quotation_sha256 = hex('9'); },
    evidence => { evidence.start_byte += 1; evidence.end_byte += 1; }
  ]) {
    const audit = replaceExamination(f, (examination, auditValue) => {
      let evidence = evidenceFor(f.units[0]);
      change(evidence);
      evidence = resign(evidence, 'evidence_span_id', 'candidate-source-audit-evidence');
      examination.source_unit_assessments[0].state = 'ARRANGEMENT_DISCLOSURE';
      examination.source_unit_assessments[0].reason = 'A claimed arrangement.';
      examination.source_unit_assessments[0].evidence_span_ids = [evidence.evidence_span_id];
      examination.aggregate_state = 'DISCLOSED';
      auditValue.evidence_spans = [evidence];
    });
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, audit)), /_AUDIT_EVIDENCE_INVALID/);
  }
});

test('rejects a repeated quotation even when its stated bytes and hash match one occurrence', () => {
  const f = fixture();
  const snapshot = structuredClone(f.snapshot);
  snapshot.source_units[0].text = 'BackBackxx';
  const resignedSnapshot = resign(snapshot, 'analysis_snapshot_id', 'analysis-snapshot');
  const backgroundSource = structuredClone(f.background_examination_source);
  backgroundSource.source_units[0].text = 'BackBackxx';
  backgroundSource.scope.analysis_snapshot_id = resignedSnapshot.analysis_snapshot_id;
  backgroundSource.scope = resign(backgroundSource.scope,
    'background_examination_scope_id', 'background-examination-scope');
  const audit = auditForScope(resignedSnapshot, backgroundSource);
  let evidence = evidenceFor(backgroundSource.source_units[0]);
  evidence = resign(evidence, 'evidence_span_id', 'candidate-source-audit-evidence');
  const changed = structuredClone(audit);
  const row = changed.negative_disclosure_examination.source_unit_assessments[0];
  row.state = 'ARRANGEMENT_DISCLOSURE';
  row.reason = 'Repeated citation.';
  row.evidence_span_ids = [evidence.evidence_span_id];
  changed.negative_disclosure_examination.aggregate_state = 'DISCLOSED';
  changed.evidence_spans = [evidence];
  changed.coverage.aggregate_state = 'DISCLOSED';
  assert.throws(() => createOrdinaryNegativeDisclosureInventory({
    analysis_snapshot: resignedSnapshot, candidate_source_audit: resignAudit(changed),
    background_examination_source: backgroundSource
  }), /_AUDIT_EVIDENCE_INVALID/);
});

test('rejects re-addressed changes to the approved claim and machine provenance', () => {
  const f = fixture();
  for (const mutate of [
    examination => { examination.claim.statement = 'No exclusivity is disclosed.'; },
    examination => { examination.claim.fact_state = 'ABSENT'; },
    examination => { examination.examiner.origin = 'HUMAN'; },
    examination => { examination.examiner.profile_version = '2.4.0'; },
    examination => { examination.model_run_ids = []; }
  ]) {
    const audit = replaceExamination(f, mutate);
    assert.throws(() => createOrdinaryNegativeDisclosureInventory(inputFor(f, audit)), /_(?:EXAMINATION|EXAMINER)_INVALID/);
  }
});

test('detects inventory tampering even when the changed body is re-addressed', () => {
  const f = fixture();
  const inventory = createOrdinaryNegativeDisclosureInventory(inputFor(f));
  const changed = structuredClone(inventory);
  changed.source_unit_assessments[0].reason = 'Changed after examination.';
  const readdressed = resign(changed, 'ordinary_negative_disclosure_inventory_id',
    'ordinary-negative-disclosure-inventory');
  assert.throws(() => assertOrdinaryNegativeDisclosureInventory(readdressed, inputFor(f)), /_BINDING_MISMATCH/);
});

test('does not project a forged content-addressed inventory', () => {
  const f = fixture();
  const inventory = createOrdinaryNegativeDisclosureInventory(inputFor(f));
  const forged = structuredClone(inventory);
  forged.fact_state = 'PRESENT';
  forged.ordinary_negative_disclosure_inventory_id = contentId(
    'ordinary-negative-disclosure-inventory',
    Object.fromEntries(Object.entries(forged)
      .filter(([key]) => key !== 'ordinary_negative_disclosure_inventory_id')));
  assert.throws(() => projectOrdinaryNegativeDisclosureInventory(forged, inputFor(f)), /_INVALID/);
});

test('receipt saves the exact validated audit and proposed negative inventory', () => {
  const f = fixture();
  const job = runningJob(f);
  const receipt = createOrdinaryNegativeDisclosureReceipt({ job,
    analysis_snapshot: f.snapshot, candidate_source_audit: f.audit,
    background_examination_source: f.background_examination_source });
  assert.deepEqual(receipt.request, job.request);
  assert.notEqual(receipt.request, job.request);
  assert.deepEqual(receipt.audit, f.audit);
  assert.equal(receipt.inventory.fact_state, 'ABSENT');
  assert.equal(Object.isFrozen(receipt), true);
  assert.equal(Object.isFrozen(receipt.request), true);
  assert.throws(() => { receipt.request.host_id = 'changed'; }, TypeError);
  assert.equal(job.request.host_id, 'host-one');
  assertOrdinaryNegativeDisclosureReceipt(receipt, { job,
    analysis_snapshot: f.snapshot,
    background_examination_source: f.background_examination_source });
});

function readyDriver(f, { audit = f.audit, tamperSaved = null, failedSave = null } = {}) {
  const running = runningJob(f);
  let current = createOrdinaryNegativeDisclosureJob({ request: running.request,
    clock: () => '2026-09-09T14:00:00.000Z' });
  const savedStatuses = [];
  const driver = createOrdinaryNegativeDisclosureDriver({
    store: { async listClaimable() { return [current]; },
      async compareAndSwap(input) {
        savedStatuses.push(input.nextState.status);
        if (input.nextState.status === 'FAILED' && failedSave === 'THROW') {
          failedSave = null;
          throw new Error('lost failed save');
        }
        if (input.nextState.status === 'FAILED' && failedSave === 'NULL') return null;
        current = input.nextState;
        if (tamperSaved && current.status === 'READY') current = tamperSaved(current);
        return current;
      } },
    workerId: 'worker-one', hostId: 'host-one', providerTimeoutMs: 1000,
    clock: (() => { let tick = 0; return () =>
      new Date(Date.parse('2026-09-09T14:00:01.000Z') + tick++).toISOString(); })(),
    randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    inspectAuditUsage: () => ({ total_durable_reserved_calls: 0, recovery_required: false }),
    loadJobContext: async () => ({ analysis_snapshot: f.snapshot,
      background_examination_source: f.background_examination_source }),
    runAudit: async () => ({ status: 'ready',
      audit_run_id: `candidate-source-audit-run:${hex('7')}`, audit }) });
  return { driver, savedStatuses, current: () => current };
}

test('driver validates the full receipt before READY and again after saved reopen', async () => {
  const f = fixture();
  const h = readyDriver(f);
  assert.deepEqual(await h.driver.runOneIteration({ maxTotalReservedCalls: 0 }), {
    state: 'PROGRESSED', ordinary_analysis_job_id: `ordinary-analysis-job:${hex('1')}` });
  assert.deepEqual(h.savedStatuses, ['RUNNING', 'READY']);
  assert.equal(h.current().status, 'READY');
  assertOrdinaryNegativeDisclosureReceipt(h.current().outcome.receipt, { job: h.current(),
    analysis_snapshot: f.snapshot,
    background_examination_source: f.background_examination_source });
});

test('driver refuses a forged semantic audit before any READY save', async () => {
  const f = fixture();
  const forged = structuredClone(f.audit);
  forged.negative_disclosure_examination.source_unit_assessments[0].reason = 'Forged';
  const h = readyDriver(f, { audit: forged });
  assert.equal((await h.driver.runOneIteration({ maxTotalReservedCalls: 0 })).state, 'FAILED');
  assert.deepEqual(h.savedStatuses, ['RUNNING', 'FAILED']);
  assert.equal(h.current().status, 'FAILED');
});

test('receipt-validation failure contains thrown and null FAILED saves', async () => {
  const f = fixture();
  const forged = structuredClone(f.audit);
  forged.negative_disclosure_examination.source_unit_assessments[0].reason = 'Forged';
  const thrown = readyDriver(f, { audit: forged, failedSave: 'THROW' });
  assert.equal((await thrown.driver.runOneIteration({ maxTotalReservedCalls: 0 })).state,
    'RECOVERY_REQUIRED');
  assert.deepEqual(thrown.savedStatuses, ['RUNNING', 'FAILED', 'RECOVERY_REQUIRED']);
  const denied = readyDriver(f, { audit: forged, failedSave: 'NULL' });
  assert.equal((await denied.driver.runOneIteration({ maxTotalReservedCalls: 0 })).state,
    'WAITING');
  assert.deepEqual(denied.savedStatuses, ['RUNNING', 'FAILED']);
});

test('driver refuses a semantically forged receipt returned after READY persistence', async () => {
  const f = fixture();
  const h = readyDriver(f, { tamperSaved(saved) {
    const changed = structuredClone(saved);
    changed.outcome.receipt.audit.negative_disclosure_examination
      .source_unit_assessments[0].reason = 'Forged after save';
    const auditBody = structuredClone(changed.outcome.receipt.audit);
    delete auditBody.candidate_source_audit_id;
    changed.outcome.receipt.audit.candidate_source_audit_id
      = contentId('candidate-source-audit', auditBody);
    const receiptBody = structuredClone(changed.outcome.receipt);
    delete receiptBody.receipt_id;
    changed.outcome.receipt.receipt_id
      = contentId('ordinary-negative-disclosure-receipt', receiptBody);
    return changed;
  } });
  await assert.rejects(h.driver.runOneIteration({ maxTotalReservedCalls: 0 }),
    /ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_(AUDIT|INVENTORY)_INVALID/);
  assert.deepEqual(h.savedStatuses, ['RUNNING', 'READY']);
});

test('receipt retains disclosed, ambiguous and failed audits with no absence inventory', () => {
  const f = fixture();
  const job = runningJob(f);
  for (const [state, aggregate] of [
    ['ARRANGEMENT_DISCLOSURE', 'DISCLOSED'], ['AMBIGUOUS', 'AMBIGUOUS'], ['FAILED', 'FAILED']
  ]) {
    const audit = replaceExamination(f, (examination, auditValue) => {
      const row = examination.source_unit_assessments[0];
      row.state = state;
      row.reason = `Unit result: ${state}`;
      if (state !== 'FAILED') {
        const evidence = evidenceFor(f.units[0]);
        row.evidence_span_ids = [evidence.evidence_span_id];
        auditValue.evidence_spans = [evidence];
      }
      examination.aggregate_state = aggregate;
    });
    const receipt = createOrdinaryNegativeDisclosureReceipt({ job,
      analysis_snapshot: f.snapshot, candidate_source_audit: audit,
      background_examination_source: f.background_examination_source });
    assert.equal(receipt.inventory, null);
    assert.equal(receipt.audit.negative_disclosure_examination.aggregate_state, aggregate);
    assertOrdinaryNegativeDisclosureReceipt(receipt, { job,
      analysis_snapshot: f.snapshot,
      background_examination_source: f.background_examination_source });
  }
});

test('protected READY reopen rejects a nested semantic forgery accepted by job shape', () => {
  const f = fixture();
  const running = runningJob(f);
  const receipt = structuredClone(createOrdinaryNegativeDisclosureReceipt({ job: running,
    analysis_snapshot: f.snapshot, candidate_source_audit: f.audit,
    background_examination_source: f.background_examination_source }));
  receipt.audit.negative_disclosure_examination.source_unit_assessments[0].reason
    = 'Forged semantic result';
  const receiptBody = structuredClone(receipt);
  delete receiptBody.receipt_id;
  receipt.receipt_id = contentId('ordinary-negative-disclosure-receipt', receiptBody);
  const savedReady = transitionOrdinaryNegativeDisclosureJob({ job: running, status: 'READY',
    outcome: { receipt }, clock: () => '2026-09-09T14:00:02.000Z' });
  assert.equal(savedReady.status, 'READY');
  assert.throws(() => assertOrdinaryNegativeDisclosureReceipt(savedReady.outcome.receipt, {
    job: savedReady, analysis_snapshot: f.snapshot,
    background_examination_source: f.background_examination_source
  }), /ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_AUDIT_INVALID/);
});

test('receipt rejects an audit-profile identity that differs from its job request', () => {
  const f = fixture();
  const job = runningJob(f);
  const receipt = structuredClone(createOrdinaryNegativeDisclosureReceipt({ job,
    analysis_snapshot: f.snapshot, candidate_source_audit: f.audit,
    background_examination_source: f.background_examination_source }));
  receipt.request.audit_profile_identity.digest = hex('9');
  const body = structuredClone(receipt);
  delete body.receipt_id;
  receipt.receipt_id = contentId('ordinary-negative-disclosure-receipt', body);
  assert.throws(() => assertOrdinaryNegativeDisclosureReceipt(receipt, { job,
    analysis_snapshot: f.snapshot,
    background_examination_source: f.background_examination_source
  }), /ORDINARY_NEGATIVE_DISCLOSURE_RECEIPT_INVALID/);
});
