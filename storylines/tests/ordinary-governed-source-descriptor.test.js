'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createOrdinaryGovernedSourceDescriptor, assertOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

function descriptorFixture(fixture, section, packageDocument) {
  const role = packageDocument.sec_identity.source_role;
  const scope = {
    ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
    request_digest: '2'.repeat(64),
    transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
    expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
    status: 'SOURCE_SCOPE_SATISFIED'
  };
  return { scope, descriptor: createOrdinaryGovernedSourceDescriptor({ scope, packageDocument,
    sourceUnits: section.source_units, orderedSection: section.ordered_section }) };
}

function resign(value) {
  const changed = structuredClone(value);
  delete changed.ordinary_governed_source_descriptor_id;
  return { ordinary_governed_source_descriptor_id:
    contentId('ordinary-governed-source-descriptor', changed), ...changed };
}

test('creates one immutable descriptor for the exact governed source and no inferred SEC cut-off',
  async () => {
    const fixture = await createBackgroundSourceFixture();
    const packageDocument = structuredClone([...fixture.core.store.documents.values()][0]);
    const section = buildBackgroundSection(fixture);
    const { scope, descriptor } = descriptorFixture(fixture, section, packageDocument);
    assert.equal(descriptor.sec_cutoff, null);
    assert.equal(descriptor.source_limits.basis, 'GUARDED_BACKGROUND_SECTION');
    assert.equal(descriptor.source_limits.whole_filing_complete, false);
    assert.deepEqual(descriptor.governed_source_unit_ids,
      section.source_units.map(unit => unit.source_unit_id));
    assert.deepEqual(descriptor.source_limits.included_range_ids, []);
    assert.deepEqual(descriptor.source_limits.excluded_range_ids, []);
    assert.equal(Object.isFrozen(descriptor.source_limits), true);
    assert.equal(assertOrdinaryGovernedSourceDescriptor(descriptor, { scope, packageDocument,
      sourceUnits: section.source_units, orderedSection: section.ordered_section }), descriptor);
  });

test('rejects re-addressed descriptor tampering and wrong bundle bindings', async () => {
  const fixture = await createBackgroundSourceFixture();
  const packageDocument = structuredClone([...fixture.core.store.documents.values()][0]);
  const section = buildBackgroundSection(fixture);
  const { descriptor } = descriptorFixture(fixture, section, packageDocument);
  const changed = structuredClone(descriptor);
  changed.source_limits.end_byte -= 1;
  const readdressed = resign(changed);
  assert.throws(() => assertOrdinaryGovernedSourceDescriptor(readdressed, {
    sourceUnits: section.source_units, orderedSection: section.ordered_section
  }), /ORDERED_SECTION_MISMATCH/);
  assert.throws(() => assertOrdinaryGovernedSourceDescriptor(descriptor, {
    transactionId: 'f'.repeat(64)
  }), /BUNDLE_MISMATCH/);
  const missingExpectedRole = structuredClone(descriptor);
  missingExpectedRole.expected_source_roles.push('MERGER_AGREEMENT');
  assert.throws(() => assertOrdinaryGovernedSourceDescriptor(resign(missingExpectedRole)),
    /_INVALID/);
  const wrongBasis = structuredClone(descriptor);
  wrongBasis.source_limits.ordered_section_id
    = `ordered-structural-range-collection:${'4'.repeat(64)}`;
  assert.throws(() => assertOrdinaryGovernedSourceDescriptor(resign(wrongBasis)),
    /_INVALID/);
});
