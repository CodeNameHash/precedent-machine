'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fixture = require('./fixtures/phase2-recorded-secureworks-opinion-split-84-85.json');
const { contentId } = require('../lib/storylines/phase0-analysis');

const candidateIds = [
  'candidate:9fcae1c60d973c75600226bd292365d7e38229233d7f482aa4668202e3fe0c9c',
  'candidate:4a60b27d4f1a7173fc853b2d537097034ddfd365fac5f3b17762cbbc99213e10',
];
const sourceUnitIds = [
  'source-unit:38a8d333e0448ba81613420c122b9ad31681b3bd89c4a1a05d7968eb047a5d45',
  'source-unit:92ad9b04ef28cfa5478d05b4765742404b2f7fd166fd92c2cee36789bc36bb54',
  'source-unit:7db45d8346b177c8d2bba95ef287bfa70a1baa525f4312bbc4223d5b94fc93c2',
  'source-unit:61db2c38dabc26a5edff83ba8c247ad208137128e63919f435f0b8b6548e05c5',
];

test('recorded split preserves authority and opposite historical outputs without adjudication', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.deepEqual(fixture.batches.map(row => row.index), [84, 85]);
  assert.deepEqual(fixture.batches.map(row => row.audit_batch_id), [
    'candidate-source-audit-batch:db7b0ff7b6457d0788860a6ae30078e49a577208f2d4f8da03f21d8dc46ff1f6',
    'candidate-source-audit-batch:0aead5a66a15bfd0c988cde5ddd4e01bd11d052d44ff76ea6dac46fb0754ed97',
  ]);
  assert.deepEqual(fixture.batches.map(row => row.recorded_concept_fit),
    ['SUPPORTED', 'UNSUPPORTED']);
});

test('two candidate identities retain one ordered split-sentence provenance', () => {
  assert.deepEqual(fixture.candidates.map(row => row.candidate_id), candidateIds);
  assert.deepEqual(fixture.candidates.map(row => row.evidence.evidence_span_id), [
    'evidence-span:229097a42b4cf009e0c6f45eeceb10d8068b5aa83255b10662bb0e41a175aa2f',
    'evidence-span:aff1da6a8c62a5f12f4282ff33fcdcb51073986e036c0740db6aa0d89d03495b',
  ]);
  assert.ok(fixture.candidates.every(row => row.concept_id === 'adviser.opinion'
    && row.value.adviser === 'Piper Sandler'
    && row.value.delivery_state === 'EXPRESSLY_NOT_DELIVERED'));
  for (const candidate of fixture.candidates) {
    const identity = Object.fromEntries([
      'concept_id', 'value', 'document_id', 'source_unit_id', 'evidence',
      'producer_model_run_id', 'extraction_profile_id', 'extraction_profile_version', 'field_evidence',
    ].map(key => [key, candidate[key]]));
    assert.equal(contentId('candidate', identity), candidate.candidate_id);
    const evidenceBody = Object.fromEntries(
      Object.entries(candidate.evidence).filter(([key]) => key !== 'evidence_span_id'),
    );
    assert.equal(contentId('evidence-span', evidenceBody), candidate.evidence.evidence_span_id);
  }
  const [first, page, contents, second] = fixture.source_units;
  assert.deepEqual(fixture.source_units.map(row => row.source_unit_id), sourceUnitIds);
  assert.deepEqual(fixture.source_units.map(row => row.sequence_index), [275, 276, 277, 278]);
  assert.equal(first.end_byte, page.start_byte - 1);
  assert.equal(page.end_byte, contents.start_byte - 1);
  assert.equal(contents.end_byte, second.start_byte - 1);
  assert.equal(first.text.endsWith('employee of any'), true);
  assert.equal(second.text.startsWith('party to the Merger'), true);
  assert.equal(`${first.text} ${second.text}`.includes(
    'employee of any party to the Merger'), true);
  assert.ok([page, contents].every(row => row.role === 'PAGE_ARTEFACT'));
});

test('source and evidence hashes and byte quotations derive from fixture content', () => {
  const units = new Map(fixture.source_units.map(unit => [unit.source_unit_id, unit]));
  for (const unit of fixture.source_units) {
    assert.equal(crypto.createHash('sha256').update(unit.text).digest('hex'), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
  }
  for (const candidate of fixture.candidates) {
    const evidence = candidate.evidence;
    const unit = units.get(evidence.source_unit_id);
    assert.ok(unit);
    const quotation = Buffer.from(unit.text).subarray(
      evidence.start_byte - unit.start_byte,
      evidence.end_byte - unit.start_byte,
    ).toString('utf8');
    assert.equal(quotation, evidence.quotation);
    assert.equal(crypto.createHash('sha256').update(quotation).digest('hex'), evidence.quotation_sha256);
  }
  for (const finding of fixture.audit_findings) {
    const citations = [
      ...finding.field_support.flatMap(support => support.citations),
      ...finding.concept_fit.citations,
    ];
    for (const citation of citations) {
      const unit = units.get(citation.source_unit_id);
      assert.ok(unit);
      const first = unit.text.indexOf(citation.quotation);
      assert.ok(first >= 0);
      assert.equal(unit.text.indexOf(citation.quotation, first + 1), -1);
    }
  }
});

test('batch windows record the missing continuation without imposing collapse', () => {
  const [firstWindow, secondWindow] = fixture.batches.map(batch => batch.window_sequence_indexes);
  assert.deepEqual(fixture.batches.map(batch => batch.target_candidate_id), candidateIds);
  assert.equal(fixture.batches[0].window_source_unit_ids.includes(sourceUnitIds[3]), false);
  assert.equal(fixture.batches[1].window_source_unit_ids.includes(sourceUnitIds[0]), true);
  assert.equal(fixture.batches[1].window_source_unit_ids.includes(sourceUnitIds[3]), true);
  assert.equal(firstWindow.includes(278), false);
  assert.equal(secondWindow.includes(275) && secondWindow.includes(278), true);
  assert.equal(Object.hasOwn(fixture, 'required_concept_fit'), false);
  assert.equal(Object.hasOwn(fixture, 'collapse_candidates'), false);
  assert.deepEqual(fixture.audit_findings.map(finding => finding.concept_fit.state),
    ['SUPPORTED', 'UNSUPPORTED']);
  assert.deepEqual(fixture.audit_proposals, []);
});
