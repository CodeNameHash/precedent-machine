const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-adviser-facts.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { validatePhase2ProcessValue } = require('../lib/storylines/phase2-process-profile');

test('recorded adviser fee and express non-delivery retain original proposals and byte evidence', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.source_scope, 'PARTIAL_BACKGROUND');
  assert.equal(fixture.processed_source_units, 85);
  assert.equal(fixture.total_source_units, 95);
  assert.equal(fixture.analysis_snapshot_id,
    'analysis-snapshot:ce54f56f0665be779c234db3e719dc40f1becb1aa022069ef155e880dc0f9c42');
  assert.deepEqual(fixture.candidates.map(candidate => candidate.candidate_id), [
    'candidate:ab7ca58ff14908bebfaa42ae8b95301241e4f66a1a2975300f2227073c57cc31',
    'candidate:7841d60ddacf4a8ccd3318ded456a31d51e8e9b4645456be537182f9d5dfd6cd'
  ]);
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of units.values()) assert.equal(sha256(unit.text), unit.text_sha256);
  for (const candidate of fixture.candidates) {
    assert.equal(candidate.review_state, 'PROPOSED');
    assert.deepEqual(validatePhase2ProcessValue(candidate.concept_id, candidate.value), candidate.value);
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version',
      'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    const evidence = [candidate.evidence, ...candidate.supporting_evidence];
    for (const row of evidence) {
      const unit = units.get(row.source_unit_id);
      assert.ok(unit);
      assert.equal(unit.document_id, row.document_id);
      assert.equal(Buffer.from(unit.text).subarray(row.start_byte - unit.start_byte,
        row.end_byte - unit.start_byte).toString('utf8'), row.quotation);
      assert.equal(sha256(row.quotation), row.quotation_sha256);
      const { evidence_span_id: evidenceId, ...body } = row;
      assert.equal(contentId('evidence-span', body), evidenceId);
    }
    for (const field of Object.values(candidate.field_evidence)) {
      for (const id of field.evidence_span_ids) {
        assert.ok(evidence.some(row => row.evidence_span_id === id));
      }
    }
  }
  const [fee, opinion] = fixture.candidates;
  assert.equal(fee.concept_id, 'adviser.fee');
  assert.equal(fee.value.amount, '10000000');
  assert.equal(fee.value.currency, 'USD');
  assert.equal(fee.value.client, null);
  assert.equal(fee.value.payment_timing, 'CONTINGENT');
  assert.deepEqual(fee.value.payment_conditions, ['Closing of the Merger']);
  assert.equal(fee.value.engagement_reference.evidence_span_id,
    fee.supporting_evidence[0].evidence_span_id);
  assert.equal(opinion.concept_id, 'adviser.opinion');
  assert.equal(opinion.value.delivery_state, 'EXPRESSLY_NOT_DELIVERED');
  assert.equal(opinion.value.opinion_date, null);
  assert.equal(opinion.value.disclosed_conclusion, null);
  assert.equal(opinion.value.opinion_form, null);
  assert.equal(opinion.value.written_opinion_date, null);
  assert.equal(opinion.value.recipient, null);
});
