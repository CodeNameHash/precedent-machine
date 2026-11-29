const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createOrderedSectionFixture } = require('./helpers/phase1c-ordered-section-fixture');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');

function setup() {
  const fixture = createOrderedSectionFixture();
  const section = structuredClone(fixture.orderedSection);
  section.unit_provenance = fixture.source_units.map((unit) => ({
    source_unit_id: unit.source_unit_id,
    paragraph_ref: { paragraph_id: `paragraph:${unit.source_unit_id}`, start_byte: unit.start_byte,
      end_byte: unit.end_byte, fragment_index: 0, fragment_count: 1, text_kind: 'paragraph' }
  }));
  return { section, build: () => buildOrderedSectionManifest({
    admission: { documents: [fixture.document], sourceUnits: fixture.source_units,
      documentBytes: new Map([[fixture.document.document_id, fixture.bytes]]) },
    admissionSetId: fixture.admissionSetId, orderedSection: section
  }) };
}

test('manifest retains and binds paragraph provenance without changing source unit identities', () => {
  const { section, build } = setup();
  const first = build();
  assert.deepEqual(first.unit_provenance, section.unit_provenance);
  section.unit_provenance[0].paragraph_ref.paragraph_id = 'paragraph:other';
  const second = build();
  assert.notEqual(first.section_manifest_id, second.section_manifest_id);
  assert.deepEqual(first.units, second.units);
  assert.notDeepEqual(first.unit_provenance, second.unit_provenance);
});

test('manifest refuses missing, repeated or incomplete paragraph fragments', () => {
  const missing = setup();
  missing.section.unit_provenance.pop();
  assert.throws(missing.build, /UNIT_PROVENANCE_INVALID/);
  const duplicate = setup();
  duplicate.section.unit_provenance[1] = duplicate.section.unit_provenance[0];
  assert.throws(duplicate.build, /UNIT_PROVENANCE_INVALID/);
  const incomplete = setup();
  incomplete.section.unit_provenance[0].paragraph_ref.fragment_count = 2;
  assert.throws(incomplete.build, /PARAGRAPH_FRAGMENTS_INCOMPLETE/);
  const invalidKind = setup();
  invalidKind.section.unit_provenance[0].paragraph_ref.text_kind = 'fact';
  assert.throws(invalidKind.build, /PARAGRAPH_PROVENANCE_INVALID/);
});

test('manifest refuses structural heading provenance which does not match the source bytes', () => {
  const { section, build } = setup();
  section.structural_provenance = { locator_version: 'test/1', start_heading: {
    label: 'Invented heading', canonical_start_byte: 0, canonical_end_byte: 10
  } };
  assert.throws(build, /HEADING_PROVENANCE_INVALID/);
});

test('manifest retains verified structural headings and binds locator changes to its identity', async () => {
  const fixture = await createBackgroundSourceFixture();
  const result = buildBackgroundSection(fixture);
  const section = structuredClone(result.ordered_section);
  const build = () => buildOrderedSectionManifest({
    admission: { documents: [fixture.document], sourceUnits: result.source_units,
      documentBytes: new Map([[fixture.document.document_id, fixture.canonicalBytes]]) },
    admissionSetId: fixture.admissionSetId, orderedSection: section
  });
  const first = build();
  assert.deepEqual(first.structural_provenance, section.structural_provenance);
  section.structural_provenance.locator_version = 'background-section-structure/next';
  assert.notEqual(first.section_manifest_id, build().section_manifest_id);
});
