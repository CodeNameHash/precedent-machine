'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { prepare } = require('../scripts/experiments/run-qts-aggregate-development.cjs');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { reviseSectionFieldSupportRequest } = require('../lib/storylines/phase1a-field-support-prompt');

test('aggregate development changes only the explicit prompt and request identity', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1')) return;
  const { parent, request, expected } = prepare();
  assert.equal(request.request_digest, modelRequestDigest(request));
  for (const field of Object.keys(parent).filter(key => !['prompt_template', 'request_digest'].includes(key))) {
    assert.deepEqual(request[field], parent[field], field);
  }
  assert(request.prompt_template.text.startsWith(parent.prompt_template.text));
  assert.equal(request.prompt_template.version, '1.0.0-aggregate-development.1');
  assert.equal(request.section_context.prior_source_evidence.sources.length, 1);
  assert.match(request.source_unit.text, /three parties \(including Blackstone\)/);
  assert.equal(expected.expected_sent_to_model, false);
  assert.equal(expected.required_meanings.length, 5);
  assert.throws(() => reviseSectionFieldSupportRequest(parent), /LEGACY_SECTION_PROMPT_REQUIRED/);
  assert.deepEqual(prepare().request, request);
});

test('saved one-call result retains all aggregate meaning as explicit limitations without invented events', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/qts-aggregate-development-20261018')) return;
  const directory = '.extract-runs/qts-aggregate-development-20261018/';
  const saved = JSON.parse(fs.readFileSync(directory + 'prepared.json'));
  const response = JSON.parse(fs.readFileSync(directory + 'response.json'));
  const result = JSON.parse(fs.readFileSync(directory + 'result.json'));
  assert.deepEqual(saved.request, prepare().request);
  assert.deepEqual(response.output.candidates, []);
  assert.equal(response.output.proposed_coverage.state, 'PARTIAL');
  assert.equal(response.output.unresolved_references.length, 2);
  for (const row of response.output.unresolved_references) assert(saved.request.source_unit.text.includes(row.quotation));
  const text = response.output.unresolved_references.map(row => row.reference_text).join(' ');
  for (const phrase of ['three parties, including Blackstone', 'late 2019 and early 2021',
    'customary standstill restrictions', 'None contained a “don’t-ask don’t-waive provision.”',
    'shared information and engaged in additional discussions with two other parties']) assert(text.includes(phrase), phrase);
  assert.equal(result.calls, 1);
  assert.equal(result.retries, 0);
  assert.equal(result.acceptance, false);
  assert.equal(result.publication, false);
  assert.equal(result.original_sources_unchanged, true);
});
