'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { assertControls, assertContinuationRequest } = require('../scripts/experiments/run-capacity-development-run.cjs');
test('capacity continuation has explicit provenance, bounded calls and a separate audit requirement', () => {
  const controls = { schema: 'capacity-development-run/1', maximum_calls_per_batch: 4, retries: 0,
    prompt: '1.4.0', profile_version: '2.11.0', boundary: 64, prefix_treatment: 'REPLAY_DERIVED',
    source_audit: 'SEPARATE_VERIFIED_STAGE_REQUIRED', publication: false, human_acceptance: false };
  assertControls(controls);
  for (const [key, value] of Object.entries({ schema: 'normal-development-run/1', maximum_calls_per_batch: 5,
    retries: 1, prompt: '1.3.0', profile_version: '2.10.0', boundary: 0, prefix_treatment: 'FRESH',
    source_audit: false, publication: true, human_acceptance: true })) {
    assert.throws(() => assertControls({ ...controls, [key]: value }), key);
  }
});
test('continuation refuses prefix calls, changed first request and unrelated call types', () => {
  const first = { purpose: 'source-unit-extraction', sequence_index: 64, source_unit: { text: 'Exact source.' } };
  assertContinuationRequest(structuredClone(first), 64, first);
  assertContinuationRequest({ ...first, sequence_index: 65 }, 64, first);
  assertContinuationRequest({ purpose: 'section-reconciliation' }, 64, first);
  for (const index of [-1, 0, 63, 64.5, undefined])
    assert.throws(() => assertContinuationRequest({ ...first, sequence_index: index }, 64, first));
  assert.throws(() => assertContinuationRequest({ ...first, source_unit: { text: 'Changed.' } }, 64, first));
  assert.throws(() => assertContinuationRequest({ purpose: 'candidate-source-audit' }, 64, first));
});
