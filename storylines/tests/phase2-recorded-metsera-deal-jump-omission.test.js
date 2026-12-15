'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/phase2-recorded-metsera-deal-jump-omission.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

const SOURCE_UNIT_IDS = [
  'source-unit:e79797a7ec6fb258b30726532857d0b7564bb9588b369443d6d7672b48de9353',
  'source-unit:d22c512a331799bdff20bd81df1b9449ac4d1c8bdeff3801e157e8428365c4d5',
  'source-unit:7b2082e4cd2a749561e80843a7a259b8bd173fd70a6ed921936e4c6b3baaf18f',
];
const MODEL_RUN_IDS = [
  'model-run:39a3180f63c3ed575102e1b636507f060bf5a0bf7b26149f5613d0e7097a1bdd',
  'model-run:5fea3d1f6099aefdbdf6ab1aa1302f39194c25213c180e145e53be0e42cf716a',
  'model-run:c3674e1e8f4198ec42a96adeb773a1f49b9d0559f59615c16426ccf0c86d1d17',
];
const REQUEST_DIGESTS = [
  'model-request:66bb6fa671a7d5d1628fd8b1dca7714a64ccd5464861442bd9d4cc0555ff3760',
  'model-request:80483fd4ee1fa1a95d18bee570aacb26c02ea9e68c2235eb6b128a053048380f',
  'model-request:631bce4d8ad755d2835b3a08e3e9aae71044bca161ddcd44d808c80b3b1eb4b0',
];
const RESPONSE_DIGESTS = [
  'model-response:a681b97b29e029360fd46a932eed52d8ee1bf5484e81a3c70ec0f7c55276fb53',
  'model-response:d0c6c45a2b9822042ebfe59325b3f7cfb060eec94e5333e6c2de5205cfa5dcb6',
  'model-response:2436029d0ffb32d16b611d1f5d47d23ac214a568dc99120f87e3a1ce4ae0bc1b',
];

function concepts(record) {
  return record.response.output.candidates.map(candidate => candidate.concept_id);
}

test('recorded Metsera deal-jump omission binds the exact source and completed model records', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.analysis_snapshot_id,
    'analysis-snapshot:dc52063ee8a9a5d491a2faab6c62dd5e6d7e2a098439e6ae9786bc120e54a348');
  assert.deepEqual(fixture.source_units.map(unit => unit.source_unit_id), SOURCE_UNIT_IDS);
  assert.deepEqual(fixture.extraction_model_records.map(record => record.model_run_id), MODEL_RUN_IDS);

  for (const [index, unit] of fixture.source_units.entries()) {
    assert.equal(sha256(unit.text), unit.text_sha256);
    assert.equal(Buffer.byteLength(unit.text), unit.end_byte - unit.start_byte);
    assert.equal(unit.sequence_index, 42 + index);
  }
  for (const [index, record] of fixture.extraction_model_records.entries()) {
    const modelRunId = record.model_run_id;
    const modelBody = Object.fromEntries([
      'analysis_run_id', 'purpose', 'request_digest', 'response_digest', 'prompt_template_digest',
      'extraction_profile_version', 'source_unit_digest', 'status', 'response',
    ].map(key => [key, record[key]]));
    assert.equal(contentId('model-run', modelBody), modelRunId);
    assert.equal(record.status, 'COMPLETED');
    assert.equal(record.request_digest, REQUEST_DIGESTS[index]);
    assert.equal(modelRequestDigest(record.request), record.request_digest);
    assert.equal(record.response_digest, RESPONSE_DIGESTS[index]);
    assert.equal(contentId('model-response', record.response), record.response_digest);
    assert.equal(record.request.source_unit.source_unit_id, SOURCE_UNIT_IDS[index]);
    assert.deepEqual(Object.fromEntries([
      'source_unit_id', 'document_id', 'start_byte', 'end_byte', 'text_sha256', 'text',
      'paragraph_ref',
    ].map(key => [key, record.request.source_unit[key]])), Object.fromEntries([
      'source_unit_id', 'document_id', 'start_byte', 'end_byte', 'text_sha256', 'text',
      'paragraph_ref',
    ].map(key => [key, fixture.source_units[index][key]])));
    assert.equal(record.analysis_run_id, fixture.analysis_run_id);
  }
});

test('the three recorded outputs omit process.deal_jump', () => {
  assert.deepEqual(fixture.extraction_model_records.map(concepts), [
    ['contact.event', 'negotiation.event', 'exclusivity.termination'],
    ['meeting.occurrence', 'meeting.attendance', 'meeting.attendance', 'meeting.attendance',
      'process.material_event', 'process.material_event', 'governance.decision',
      'governance.decision'],
    ['contact.event'],
  ]);
  assert.equal(fixture.extraction_model_records
    .flatMap(record => record.response.output.candidates)
    .some(candidate => candidate.concept_id === 'process.deal_jump'), false);
});


test('the expected path change stays separate from the recorded omitted outputs', () => {
  assert.deepEqual(fixture.expected_semantic_target, {
    concept_id: 'process.deal_jump',
    value: {
      jump_date: '2025-09-04', relative_time: null, actor: 'Metsera',
      from_subject: 'exclusive discussions with Party 2 concerning a potential stock transaction',
      to_subject: 'renewed discussions with Pfizer and Party 1',
      disclosed_reason: 'Party 2 could not continue because an unanticipated recent internal development made it impossible to issue Party 2 stock; Metsera needed clarity on a potential strategic transaction by its September data release so it could preserve the possibility of promptly raising capital after a positive market reaction.',
      conditions: [], related_event_references: [],
    },
  });
  assert.deepEqual(fixture.expected_semantic_constraints, {
    event_count: 1, event_date: '2025-09-04', board_role: 'DIRECTED_PATH_CHANGE',
    executed_path: 'RENEWED_DISCUSSIONS_WITH_PFIZER_AND_PARTY_1',
    other_counterparty_assessment: 'BOARD_DIRECTION_ONLY_NOT_PROVED_EXECUTED',
    excluded_inferences: ['COMPLETED_ALTERNATE_DEAL', 'ACCEPTED_OFFER', 'NEW_EXCLUSIVITY', 'WINNER'],
  });
  assert.equal(fixture.extraction_model_records.some(record =>
    record.response.output.candidates.some(candidate =>
      candidate.concept_id === fixture.expected_semantic_target.concept_id)), false);
  assert.match(fixture.source_units[0].text, /exclusivity agreement should be terminated/);
  assert.match(fixture.source_units[1].text, /determined to .*renew discussions with Pfizer and Party 1/s);
  assert.match(fixture.source_units[2].text,
    /representatives of Metsera and its advisors engaged in various conversations/);
});
