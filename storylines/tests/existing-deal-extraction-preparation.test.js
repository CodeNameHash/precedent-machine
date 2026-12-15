'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepareExistingDeal } = require('../scripts/experiments/prepare-existing-deal-extraction.cjs');
const baseline = require('../.extract-runs/extraction-combined-20260913/inputs.json');
const { SETTINGS } = require('../scripts/experiments/run-metsera-output-pilot.cjs');
const cases = require('./fixtures/secureworks-background-extraction-cases.json');
const sourceLayout = require('./fixtures/secureworks-background-source-layout.json');
const { buildSourceEventSkeletonRequest } = require('../scripts/experiments/source-event-skeleton.cjs');

test('SecureWorks preparation preserves unchanged rules and Background-only complete ownership', () => {
  const { input, requests } = prepareExistingDeal({ sourceDirectory: path.resolve('.extract-runs/secureworks-continuation-root-SQAgpu'), baseline, sourceLayout });
  assert.equal(input.source_units.length, 121);
  assert.equal(input.provider_calls, 0); assert.equal(input.fact_acceptance, false);
  assert.deepEqual(input.extraction_profile, baseline.extraction_profile);
  assert.deepEqual(input.output_contract, baseline.output_contract);
  assert.equal(input.instructions, baseline.instructions);
  assert(input.source_units.every(unit => unit.start_byte >= 104847 && unit.end_byte <= 161346));
  assert.deepEqual(input.windows.flatMap(window => window.owned_indices), Array.from({ length: 121 }, (_, i) => i));
  const fingerprint = createHash('sha256').update(JSON.stringify(input.source_units.map((unit, source_index) => ({
    source_index, source_unit_id: unit.source_unit_id, text_sha256: unit.text_sha256 })))).digest('hex');
  assert.equal(fingerprint, 'f1c865d58aa417146f85221649b405632a1d7349bf90fa68553aa417aa0bea36');
  assert.equal(fingerprint, cases.ordered_source_sha256);
  assert.equal(input.source_bundle_id, cases.source_bundle_id);
  assert(cases.excluded_source_ranges.every(range => range.start_byte >= cases.background_range.end_byte));
  assert(requests.every(request => Buffer.byteLength(JSON.stringify(request)) <= SETTINGS.max_input_bytes));
  const split = input.windows.find(window => window.owned_indices.includes(89));
  assert(split.owned_indices.includes(86));
  const proposals = input.windows.find(window => window.owned_indices.includes(36));
  assert([25,36,39].every(index => proposals.owned_indices.includes(index)));
  const october = input.windows.find(window => window.owned_indices.includes(100));
  assert(october.owned_indices.includes(94));
  const opinions = input.windows.find(window => window.owned_indices.includes(112));
  assert(opinions.owned_indices.includes(113)); assert(opinions.indices.includes(111));
  assert(requests.every(request => request.groups.every(group => group.source_units.every(unit =>
    unit.document_id === input.source_units[0].document_id))));
  const outline = buildSourceEventSkeletonRequest(input, { expectedUnitCount: 121 });
  assert.equal(outline.source_units.length, 121);
  assert(outline.instructions.includes('all 121 supplied passages'));
  assert(outline.instructions.includes('from 0 to 120'));
  assert.equal(Object.hasOwn(outline, 'expected_checks'), false);
});

test('larger explicit window groups reduce repeated prompt overhead without changing ownership', () => {
  const standard = prepareExistingDeal({
    sourceDirectory: path.resolve('.extract-runs/secureworks-continuation-root-SQAgpu'),
    baseline,
    sourceLayout
  });
  const widened = prepareExistingDeal({
    sourceDirectory: path.resolve('.extract-runs/secureworks-continuation-root-SQAgpu'),
    baseline,
    sourceLayout: { ...sourceLayout, window_group_size: 16 }
  });
  assert(widened.input.windows.length < standard.input.windows.length);
  assert.deepEqual(widened.input.windows.flatMap(window => window.owned_indices),
    Array.from({ length: 121 }, (_, index) => index));
  assert(widened.requests.every(request => Buffer.byteLength(JSON.stringify(request)) <= SETTINGS.max_input_bytes));
});
