'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/phase2-recorded-metsera-deal-jump-original.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const CANDIDATE_ID = 'candidate:c72114dc7209e4fe835c8dbc968931580d56ba1eb65337ea3446b0318756e0c7';
const MODEL_RUN_ID = 'model-run:056a12e643a52ced2340d018902772dc87df0dc3e0c5048195a825ec85a4915b';
const EVIDENCE_IDS = [
  'evidence-span:7cdcb38b44a93c8361bdad7b8ddddf6b3c33edb1fdbd3aafdaacd4017179e1e2',
  'evidence-span:22a40554761440e9c32b4de8bede78991623566884bffdcb200d6b54b15e90cd',
  'evidence-span:eedc6d33704a58e3f1cd8a607425d4bb3e6c9c0a0488b31d1dda5304825ed7c3'
];

function withoutId(value, key) {
  return Object.fromEntries(Object.entries(value).filter(([field]) => field !== key));
}

test('recorded original Deal jump binds the immutable candidate, revision and full model record', () => {
  assert.equal(fixture.fixture_schema, 'storylines-recorded-original-candidate/1.0.0');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.deepEqual(fixture.phase2_fact_group_item,
    { concept_id: 'process.deal_jump', display_name: 'Deal jump' });
  assert.equal(Object.hasOwn(fixture, 'analysis_snapshot_id'), false);
  assert.equal(Object.hasOwn(fixture, 'candidate_source_audit_id'), false);
  assert.equal(Object.hasOwn(fixture, 'current_projection'), false);

  const candidate = fixture.candidate;
  const identity = Object.fromEntries([
    'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
    'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence'
  ].map(key => [key, candidate[key]]));
  assert.equal(candidate.candidate_id, CANDIDATE_ID);
  assert.equal(contentId('candidate', identity), CANDIDATE_ID);
  assert.equal(candidate.review_state, 'PROPOSED');
  assert.equal(candidate.disposition, 'review_queue');
  assert.equal(candidate.disposition_reason, 'PROCESS_REFERENCE_UNRESOLVED');
  const revisionIdentity = Object.fromEntries([
    'occurrence_id', 'proposed_value', 'evidence_span_id', 'producer_model_run_id',
    'disposition', 'disposition_reason', 'review_state'
  ].map(key => [key, fixture.base_revision[key]]));
  assert.equal(contentId('revision', revisionIdentity), fixture.base_revision.revision_id);
  assert.equal(fixture.base_revision.candidate_id, CANDIDATE_ID);
  assert.equal(fixture.base_revision.producer_model_run_id, MODEL_RUN_ID);

  const model = fixture.extraction_model_record;
  assert.deepEqual(Object.keys(model), [
    'model_run_id', 'analysis_run_id', 'purpose', 'request_digest', 'response_digest',
    'prompt_template_digest', 'extraction_profile_version', 'source_unit_digest', 'status',
    'response', 'request', 'started_at_ms', 'completed_at_ms', 'elapsed_ms', 'cost_usd'
  ]);
  assert.equal(model.model_run_id, MODEL_RUN_ID);
  assert.equal(model.status, 'COMPLETED');
  assert.equal(modelRequestDigest(model.request), model.request_digest);
  assert.equal(contentId('model-response', model.response), model.response_digest);
  const modelBody = Object.fromEntries([
    'analysis_run_id', 'purpose', 'request_digest', 'response_digest', 'prompt_template_digest',
    'extraction_profile_version', 'source_unit_digest', 'status', 'response'
  ].map(key => [key, model[key]]));
  assert.equal(contentId('model-run', modelBody), MODEL_RUN_ID);
  assert.equal(model.request.source_unit.source_unit_id, candidate.source_unit_id);
  const output = model.response.output.candidates.find(row => row.concept_id === 'process.deal_jump');
  assert.ok(output);
  assert.deepEqual({ ...output.value, related_event_references: [] }, candidate.value);
  assert.deepEqual(output.value.related_event_references, [{
    kind: 'SOURCE_ANCHOR', concept_id: 'bid.proposal',
    quotation: 'On October 25, 2025, Novo Nordisk sent to Metsera an unsolicited non-binding proposal (which we refer to as the “October 25 Novo Nordisk Proposal”)'
  }]);
  assert.equal(output.quotation, candidate.evidence.quotation);
  for (const id of EVIDENCE_IDS.slice(1)) {
    assert.match(JSON.stringify(model.request), new RegExp(id));
  }
});

test('recorded original Deal jump binds all three exact source units and evidence spans', () => {
  const candidate = fixture.candidate;
  const evidence = [candidate.evidence, ...candidate.supporting_evidence];
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  assert.deepEqual(evidence.map(row => row.evidence_span_id), EVIDENCE_IDS);
  assert.equal(units.size, 3);
  assert.equal(fixture.source_units.length, 3);

  for (const unit of fixture.source_units) {
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(sha256(unit.text), unit.text_sha256);
  }
  for (const span of evidence) {
    assert.equal(contentId('evidence-span', withoutId(span, 'evidence_span_id')),
      span.evidence_span_id);
    assert.equal(span.verification_state, 'EXACT_UNIQUE_MATCH');
    const unit = units.get(span.source_unit_id);
    assert.ok(unit);
    assert.equal(Buffer.from(unit.text).subarray(span.start_byte - unit.start_byte,
      span.end_byte - unit.start_byte).toString('utf8'), span.quotation);
    assert.equal(unit.text.indexOf(span.quotation),
      Buffer.from(unit.text).subarray(0, span.start_byte - unit.start_byte).toString('utf8').length);
    assert.equal(unit.text.indexOf(span.quotation, unit.text.indexOf(span.quotation) + 1), -1);
  }
  assert.equal(candidate.value.signed_agreement_reference.evidence_span_id, EVIDENCE_IDS[1]);
  assert.deepEqual(candidate.supporting_evidence_span_ids, EVIDENCE_IDS.slice(1));
  assert.match(evidence[0].quotation, /unsolicited non-binding proposal/);
  assert.match(evidence[1].quotation, /executed and delivered the Merger Agreement/);
  assert.match(evidence[2].quotation,
    /Agreement and Plan of Merger, dated as of September 21, 2025/);
});
