'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/phase2-recorded-secureworks-projection-horizon.json');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

test('recorded SecureWorks projection horizon does not state a projection version count', () => {
  assert.equal(fixture.fixture_schema,
    'storylines-phase2-recorded-secureworks-projection-horizon/1.0.0');
  assert.equal(fixture.use, 'DEVELOPMENT_RECORDED_NOT_LEGALLY_ADJUDICATED');
  assert.equal(fixture.qualification_eligibility, 'INELIGIBLE_FOR_QUALIFICATION');
  assert.equal(fixture.human_adjudication, 'NO_HUMAN_ADJUDICATION');

  const model = fixture.completed_model_record;
  assert.equal(model.model_run_id,
    'model-run:dcc5466a9bd8285008fc030be6f5497bf63a149d2595c0ef9c1e44717034a579');
  const stableModel = Object.fromEntries(['analysis_run_id', 'purpose', 'request_digest',
    'response_digest', 'prompt_template_digest', 'extraction_profile_version',
    'source_unit_digest', 'status', 'response'].map(key => [key, model[key]]));
  assert.equal(contentId('model-run', stableModel), model.model_run_id);
  assert.equal(model.request_digest,
    'model-request:0da98fc156bee8d196f8b4b23b91840262b7c18bdcb0bcd835cd781a92f477a3');
  assert.equal(modelRequestDigest(model.request), model.request_digest);
  assert.equal(model.response_digest,
    'model-response:392c2379886fab10b39991625c704ef2c21216c4061c5344b2c84588a1e72a99');
  assert.equal(contentId('model-response', model.response), model.response_digest);

  const source = model.request.source_unit;
  assert.equal(source.source_unit_id,
    'source-unit:e1d1a6aae48340ff7f8d7e527cf6db984f0327a33064d6a6cabe6478ae80d6b8');
  assert.equal(source.start_byte, 251879);
  assert.equal(source.end_byte, 253159);
  assert.equal(sha256(source.text), '078051478f4fc0108806871741358373743ef01e156b4a1c4a73e43c0119d6ae');
  assert.equal(Buffer.byteLength(source.text), source.end_byte - source.start_byte);
  const horizon = 'for the fiscal years ending 2025, 2026 and 2027 '
    + '(and extrapolations therefrom through the fiscal year ending 2035)';
  assert.ok(source.text.includes(horizon));

  assert.deepEqual(model.response.output.candidates.map(row => row.concept_id), [
    'process.material_event', 'governance.decision', 'contact.event', 'contact.event'
  ]);
  const recordedHorizon = model.response.output.candidates[0];
  assert.match(recordedHorizon.value.description,
    /fiscal years ending 2025, 2026 and 2027, with extrapolations through fiscal year ending 2035/);
  assert.ok(model.response.output.candidates.every(row =>
    row.concept_id !== 'projection.version_count'));
  assert.equal(JSON.stringify(model.response.output).includes('"version_count"'), false);
});
