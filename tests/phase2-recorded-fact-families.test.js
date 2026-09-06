const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const fixture = require('./fixtures/phase2-recorded-fact-families.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { PHASE2_PROCESS_PROFILE, isPhase2ProcessConcept, validatePhase2ProcessValue }
  = require('../lib/storylines/phase2-process-profile');

const CANDIDATE_IDENTITY_FIELDS = [
  'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
  'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence'
];
const CANDIDATE_FIELDS = [...CANDIDATE_IDENTITY_FIELDS, 'candidate_id', 'context_field_support',
  'disposition', 'disposition_reason', 'review_state', 'route_provenance', 'supporting_evidence',
  'supporting_evidence_span_ids'].sort();

function candidateIdentity(candidate) {
  return Object.fromEntries(CANDIDATE_IDENTITY_FIELDS.map(field => [field, candidate[field]]));
}

function evidenceRows(candidate) {
  return [candidate.evidence, ...(candidate.supporting_evidence || [])];
}

function references(value) {
  if (Array.isArray(value)) return value.flatMap(references);
  if (!value || typeof value !== 'object') return [];
  return [...(typeof value.kind === 'string' ? [value] : []),
    ...Object.values(value).flatMap(references)];
}

test('recorded Phase 2 fact families retain exact saved identities without legal adjudication', () => {
  assert.equal(fixture.fixture_schema, 'storylines-recorded-phase2-fact-families/1.0.0');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.deepEqual(fixture.selected_snapshots.map(row => [row.deal, row.analysis_run_id,
    row.analysis_snapshot_id, row.snapshot_candidate_count,
    row.snapshot_processed_source_unit_count, row.mutable_run_completed_source_unit_count_at_inventory]), [
    ['Metsera', 'analysis-run:2e5d44a64fc16a9b5f30122d9278b91d8c60ca8f26ed91afd9719cab10f68f01',
      'analysis-snapshot:1c0921fc5eb5eccca6657d3ad2406dc4c6befaa49219c1c5f9694e2335f57dca',
      197, 55, 67],
    ['SecureWorks', 'analysis-run:dd2368f188d4d1d01ea1519fe4e797b0a07d914bba48c4ddeedf791bf566fd9b',
      'analysis-snapshot:e8992700954fdafad2ee6cb605f84f2908f2d5a11e3c1fb26d89d763c2ff5b0e',
      153, 58, 65]
  ]);

  const phase2Families = Object.keys(PHASE2_PROCESS_PROFILE.concepts)
    .filter(isPhase2ProcessConcept).sort();
  const recordedFamilies = fixture.records.map(row => row.candidate.concept_id).sort();
  const notObservedFamilies = fixture.not_yet_observed_in_selected_snapshots.slice().sort();
  assert.equal(recordedFamilies.length, 8);
  assert.equal(notObservedFamilies.length, 6);
  assert.deepEqual([...recordedFamilies, ...notObservedFamilies].sort(), phase2Families);
  assert.equal(new Set(recordedFamilies).size, recordedFamilies.length);
  assert.equal(new Set(notObservedFamilies).size, notObservedFamilies.length);

  const sourceUnits = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of sourceUnits.values()) {
    assert.equal(crypto.createHash('sha256').update(unit.text).digest('hex'), unit.text_sha256);
  }
  const candidates = [...fixture.records.map(row => row.candidate), ...fixture.reference_endpoints];
  const allEvidenceRows = candidates.flatMap(evidenceRows)
    .concat(fixture.recurring_or_collapsed.map(row => row.evidence));
  const evidence = new Map(allEvidenceRows.map(row => [row.evidence_span_id, row]));
  const endpoints = new Map(fixture.reference_endpoints.map(row => [row.candidate_id, row]));
  for (const candidate of candidates) {
    assert.deepEqual(Object.keys(candidate).sort(), CANDIDATE_FIELDS);
    assert.equal(candidate.review_state, 'PROPOSED');
    assert.equal(contentId('candidate', candidateIdentity(candidate)), candidate.candidate_id);
    assert.deepEqual(validatePhase2ProcessValue(candidate.concept_id, candidate.value), candidate.value);
    for (const row of evidenceRows(candidate)) {
      const unit = sourceUnits.get(row.source_unit_id);
      assert.ok(unit, row.source_unit_id);
      assert.equal(row.document_id, unit.document_id);
      const start = row.start_byte - unit.start_byte;
      const end = row.end_byte - unit.start_byte;
      assert.equal(Buffer.from(unit.text).subarray(start, end).toString('utf8'), row.quotation);
      assert.equal(crypto.createHash('sha256').update(row.quotation).digest('hex'), row.quotation_sha256);
      const { evidence_span_id: evidenceSpanId, ...body } = row;
      assert.equal(contentId('evidence-span', body), evidenceSpanId);
    }
    for (const support of Object.values(candidate.field_evidence)) {
      for (const id of support.evidence_span_ids) assert.ok(evidence.has(id), id);
    }
    for (const reference of references(candidate.value)) {
      assert.ok(evidence.has(reference.evidence_span_id), reference.evidence_span_id);
      if (reference.kind === 'CANDIDATE' || reference.kind === 'PRIOR_CONTEXT') {
        const endpoint = endpoints.get(reference.candidate_id);
        assert.ok(endpoint, reference.candidate_id);
        assert.equal(endpoint.concept_id, reference.concept_id);
        assert.equal(endpoint.evidence.evidence_span_id, reference.evidence_span_id);
      }
    }
  }

  const representativeIds = new Set(fixture.records.map(row => row.candidate.candidate_id));
  assert.deepEqual(fixture.recorded_cautions.map(row => [row.candidate_id, row.code]), [
    ['candidate:b011d6273ee82ab04353e7dd116a76e64111c0124cbd9b7cb63fb40e528373f5',
      'RECORDED_FIELD_ORIGIN_NOT_ADJUDICATED'],
    ['candidate:8fb10445e058923173c4d6179fc2faaac197d0bde661de6a0b9eb69d6a45d7fd',
      'SPLIT_FROM_MULTI_EVENT_SENTENCE']
  ]);
  const recordedAdvice = fixture.records.find(row => row.candidate.candidate_id
    === fixture.recorded_cautions[0].candidate_id).candidate;
  assert.equal(recordedAdvice.field_evidence.advice_date.origin, 'CURRENT_EVIDENCE');
  assert.ok(recordedAdvice.supporting_evidence.some(row => row.evidence_span_id
    === 'evidence-span:3df1efdd1cade5dea2638d4d866ddfb549667e041a1ada38b70ba83b34b50143'));
  assert.ok(fixture.recurring_or_collapsed.length > 0);
  for (const row of fixture.recurring_or_collapsed) {
    assert.match(row.classification, /^(RECURRING_PATTERN|COLLAPSED_GROUP)$/);
    assert.equal(representativeIds.has(row.candidate_id), false);
    const unit = sourceUnits.get(row.source_unit_id);
    assert.ok(unit, row.source_unit_id);
    assert.deepEqual(evidence.get(row.evidence.evidence_span_id), row.evidence);
    const start = row.evidence.start_byte - unit.start_byte;
    const end = row.evidence.end_byte - unit.start_byte;
    assert.equal(Buffer.from(unit.text).subarray(start, end).toString('utf8'), row.evidence.quotation);
    const { evidence_span_id: evidenceSpanId, ...body } = row.evidence;
    assert.equal(contentId('evidence-span', body), evidenceSpanId);
  }
});
