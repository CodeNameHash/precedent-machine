'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/phase2-recorded-metsera-mixed-references.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded Metsera draft projection does not state a projection version count', () => {
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');
  assert.equal(fixture.model_run_id,
    'model-run:3ec71de2b1d6ae565505fc923b3e439f4938fa161323fc3009f49d2da064c178');
  assert.equal(fixture.request_digest,
    'model-request:c3918d34e0851f4a946ada3628bb20a9d2d8465b7d0d185b2b82dc89962f783c');
  assert.equal(modelRequestDigest(fixture.request), fixture.request_digest);

  const source = fixture.request.source_unit;
  assert.equal(source.source_unit_id,
    'source-unit:f72ab72950ab235cef11a276f6b3b15545a98d46931e9884e418629c003158e6');
  assert.equal(sha256(source.text), source.text_sha256);
  assert.equal(Buffer.byteLength(source.text), source.end_byte - source.start_byte);
  const draftPhrase = 'reviewed a draft version of Metsera management’s projections for Metsera '
    + '(the “Forecasts”)';
  assert.equal(source.text.indexOf(draftPhrase), source.text.lastIndexOf(draftPhrase));
  assert.ok(source.text.includes(draftPhrase));

  assert.equal(contentId('recorded-response-output', fixture.response_output),
    'recorded-response-output:b80a4dc3d6a385c0eb5811b41423b81241dd9a4e2d5c611b5fbc04b462efa292');
  assert.deepEqual(fixture.response_output.candidates.map(row => row.concept_id), [
    'meeting.occurrence',
    'meeting.attendance',
    'meeting.attendance',
    'meeting.attendance',
    'process.material_event',
    'adviser.advice',
    'governance.decision',
    'governance.decision',
    'governance.decision',
    'governance.decision',
    'governance.decision',
    'governance.decision',
    'negotiation.event'
  ]);
  assert.ok(fixture.response_output.candidates.every(row =>
    row.concept_id !== 'projection.version_count'));
  assert.equal(JSON.stringify(fixture.response_output).includes('"version_count"'), false);
});
