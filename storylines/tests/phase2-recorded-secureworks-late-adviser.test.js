const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-secureworks-late-adviser.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded SecureWorks late adviser packet preserves exact candidate identities and source bytes', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.deepEqual(fixture.candidates.map(row => row.candidate_id), [
    'candidate:9bba149c2b743df9a7ca5adacb9c8cbcba24a4428763f006677bf8ca49742090',
    'candidate:a2662590a0d8ffd8b1fe5ca42df219b4d2cc3d42cb70a6e0b791efdecbc34e42',
    'candidate:0f26e25c50e8775fbcc7419e9089e41d7526e7f30aef4a810c96e1c90a535e9a',
    'candidate:218800b1322b306977b37e5771a4857808ea87e2fd54dcedc438e71805c200f8',
    'candidate:fe3389bd9680973b7450bf7a1247bd41de00dfe810a48f794467289f480a9011'
  ]);
  assert.equal(fixture.source_units.length, 2);
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries(['concept_id', 'value', 'document_id', 'source_unit_id',
      'evidence', 'producer_model_run_id', 'extraction_profile_id',
      'extraction_profile_version', 'field_evidence'].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    assert.equal(candidate.review_state, 'PROPOSED');
    const unit = units.get(candidate.source_unit_id);
    assert.ok(unit);
    assert.equal(candidate.document_id, unit.document_id);
    const evidence = candidate.evidence;
    const { evidence_span_id: evidenceId, ...evidenceBody } = evidence;
    assert.equal(contentId('evidence-span', evidenceBody), evidenceId);
    assert.equal(evidence.source_unit_id, unit.source_unit_id);
    assert.equal(evidence.document_id, unit.document_id);
    assert.ok(evidence.start_byte >= unit.start_byte);
    assert.ok(evidence.end_byte > evidence.start_byte && evidence.end_byte <= unit.end_byte);
    assert.equal(Buffer.from(unit.text).subarray(evidence.start_byte - unit.start_byte,
      evidence.end_byte - unit.start_byte).toString('utf8'), evidence.quotation);
    assert.equal(sha256(evidence.quotation), evidence.quotation_sha256);
  }
});

test('recorded late adviser values retain exact modalities and conditions', () => {
  const by = new Map(fixture.candidates.map(candidate => [candidate.candidate_id, candidate.value]));
  const totalFee = by.get('candidate:9bba149c2b743df9a7ca5adacb9c8cbcba24a4428763f006677bf8ca49742090');
  assert.equal(totalFee.adviser, 'Morgan Stanley');
  assert.equal(totalFee.client, 'the Company');
  assert.equal(totalFee.amount, '7500000');
  assert.equal(totalFee.payment_timing, 'MIXED');
  assert.match(totalFee.formula, /Approximately \$7\.5 million in total/);
  assert.match(totalFee.formula, /approximately \$1\.0 million was earned/);
  assert.match(totalFee.formula, /remainder is contingent upon consummation of the Merger/);
  assert.deepEqual(totalFee.payment_conditions, [
    'Approximately $1.0 million was earned following delivery of the opinion.',
    'The remainder is contingent upon the consummation of the Merger.'
  ]);
  const dell = by.get('candidate:a2662590a0d8ffd8b1fe5ca42df219b4d2cc3d42cb70a6e0b791efdecbc34e42');
  assert.equal(dell.client, 'Dell');
  assert.equal(dell.amount, null);
  assert.match(dell.formula, /Between approximately \$2 million and \$5 million/);
  assert.match(dell.formula, /two years prior to the date of Morgan Stanley’s opinion/);
  const thoma = by.get('candidate:0f26e25c50e8775fbcc7419e9089e41d7526e7f30aef4a810c96e1c90a535e9a');
  assert.equal(thoma.client, 'certain Thoma Bravo Related Entities');
  assert.equal(thoma.amount, null);
  assert.match(thoma.formula, /Between approximately \$5 million and \$15 million/);
  assert.match(thoma.formula, /two years prior to the date of Morgan Stanley’s opinion/);
  const engagement = by.get('candidate:218800b1322b306977b37e5771a4857808ea87e2fd54dcedc438e71805c200f8');
  assert.match(engagement.disclosed_role, /unrelated to the Merger/);
  assert.deepEqual(engagement.conditions, ['Morgan Stanley expects to receive fees if such transactions are completed.']);
  const future = by.get('candidate:fe3389bd9680973b7450bf7a1247bd41de00dfe810a48f794467289f480a9011');
  assert.match(future.interest_description, /in the future/);
  assert.deepEqual(future.conditions, [
    'Morgan Stanley may seek to provide these services in the future.',
    'Fees would be expected for rendering these services.'
  ]);
});
