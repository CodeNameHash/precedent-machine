'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { sha256 } = require('../storylines/utf8-coordinates');
const { loadLocalSourceBundle } = require('../storylines/local-source-bundle');
const { buildBackgroundSection } = require('../storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../storylines/phase1a-section-context');
const { createVerifiedSourceContextReader } = require('../storylines/phase1b-source-context');

const SCHEMA = 'storylines-ordinary-background-examination-scope/1.0.0';
const DIGEST = /^[a-f0-9]{64}$/;

function fail(code) { throw new Error(`ORDINARY_BACKGROUND_EXAMINATION_SOURCE_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function plainData(value, seen = new Set(), budget = { nodes: 0 }, depth = 0) {
  if (++budget.nodes > 1000000 || depth > 80) fail('INPUT_INVALID');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || seen.has(value)) fail('INPUT_INVALID');
  const array = Array.isArray(value);
  if (array ? Object.getPrototypeOf(value) !== Array.prototype
    : ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('INPUT_INVALID');
  const keys = Reflect.ownKeys(value);
  if (keys.some(key => typeof key !== 'string')) fail('INPUT_INVALID');
  if (array && keys.length !== value.length + 1) fail('INPUT_INVALID');
  seen.add(value);
  for (const key of keys) {
    if (array && key === 'length') continue;
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (!property.enumerable || !Object.hasOwn(property, 'value')) fail('INPUT_INVALID');
    plainData(property.value, seen, budget, depth + 1);
  }
  if (array && Array.from({ length: value.length }, (_, index) => index)
    .some(index => !Object.hasOwn(value, index))) fail('INPUT_INVALID');
  seen.delete(value);
}

function copyInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INPUT_INVALID');
  plainData(input);
  if (Object.keys(input).sort().join(',') !== 'directory,snapshot'
    || typeof input.directory !== 'string' || !input.directory || input.directory.includes('\0')
    || !input.snapshot || typeof input.snapshot !== 'object' || Array.isArray(input.snapshot)) {
    fail('INPUT_INVALID');
  }
  return clone(input);
}

function checkedSnapshot(snapshot) {
  const { analysis_snapshot_id: id, ...body } = snapshot;
  if (!/^analysis-snapshot:[a-f0-9]{64}$/.test(id || '')
    || id !== contentId('analysis-snapshot', body)
    || !/^analysis-run:[a-f0-9]{64}$/.test(snapshot.analysis_run_id || '')
    || !['completed', 'ready'].includes(snapshot.status)
    || !Array.isArray(snapshot.documents) || snapshot.documents.length !== 1
    || !Array.isArray(snapshot.source_units) || !snapshot.source_units.length
    || !Array.isArray(snapshot.candidates)) fail('SNAPSHOT_INVALID');
}

function checkedExecution(snapshot, unitIds) {
  const execution = snapshot.execution_coverage;
  if (!execution || execution.status !== 'COMPLETE'
    || !Array.isArray(execution.source_gaps) || execution.source_gaps.length
    || !Array.isArray(execution.failed_source_unit_ids) || execution.failed_source_unit_ids.length
    || !Array.isArray(execution.processed_source_unit_ids)
    || new Set(execution.processed_source_unit_ids).size !== execution.processed_source_unit_ids.length
    || !isDeepStrictEqual([...execution.processed_source_unit_ids].sort(),
      snapshot.source_units.map(unit => unit.source_unit_id).sort())
    || unitIds.some(id => !execution.processed_source_unit_ids.includes(id))) {
    fail('EXECUTION_INCOMPLETE');
  }
}

async function readOrdinaryBackgroundExaminationSource(input) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const { snapshot, directory } = copyInput(input);
  checkedSnapshot(snapshot);
  const loaded = loadLocalSourceBundle({ directory });
  const { bundle, document } = loaded;
  const canonicalBytes = loaded.readCanonicalBytes();
  const manifest = buildOrderedSectionManifest({
    admission: { documents: [document], sourceUnits: bundle.source_units,
      documentBytes: new Map([[document.document_id, canonicalBytes]]) },
    admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section
  });
  const units = bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit);
  if (bundle.transaction_id !== snapshot.transaction_id
    || bundle.admission_set_id !== snapshot.admission_set_id
    || !isDeepStrictEqual(snapshot.documents, [document])
    || !isDeepStrictEqual(snapshot.source_units, units)
    || !isDeepStrictEqual(snapshot.section_manifest, manifest)
    || !isDeepStrictEqual(snapshot.governed_source_descriptor, bundle.governed_source_descriptor)
    || bundle.source_gaps.length) fail('SNAPSHOT_SOURCE_MISMATCH');

  const background = buildBackgroundSection({ document, canonicalBytes,
    rawBytes: loaded.readRawBytes() });
  const section = background.ordered_section;
  let sectionId = section.section_id;
  if (bundle.ordered_section.collection_version == null) {
    if (!isDeepStrictEqual(bundle.ordered_section, section)) fail('BACKGROUND_SCOPE_MISMATCH');
  } else {
    const ranges = bundle.ordered_section.ranges.filter(range =>
      range.range_key === 'BACKGROUND' && range.scope_role === 'BACKGROUND');
    if (ranges.length !== 1) fail('BACKGROUND_SCOPE_MISMATCH');
    const range = ranges[0];
    if (range.start_byte !== section.start_byte || range.end_byte !== section.end_byte
      || range.text_sha256 !== sha256(canonicalBytes.subarray(section.start_byte, section.end_byte))
      || !isDeepStrictEqual(range.source_unit_ids, section.source_unit_ids)
      || !isDeepStrictEqual(range.structural_segments, section.structural_segments)) {
      fail('BACKGROUND_SCOPE_MISMATCH');
    }
    sectionId = range.range_id;
  }
  const selectedUnits = snapshot.source_units.filter(unit => section.source_unit_ids.includes(unit.source_unit_id));
  if (!isDeepStrictEqual(selectedUnits,
    background.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit))) {
    fail('BACKGROUND_SCOPE_MISMATCH');
  }
  checkedExecution(snapshot, section.source_unit_ids);
  await createVerifiedSourceContextReader({ snapshot,
    loadSource: async () => ({ transactionId: bundle.transaction_id, document, canonicalBytes }) })();
  const descriptor = bundle.governed_source_descriptor;
  if (descriptor && section.source_unit_ids.some(id => !descriptor.governed_source_unit_ids.includes(id))) {
    fail('BACKGROUND_SCOPE_MISMATCH');
  }
  if (!DIGEST.test(document.canonical_sha256) || typeof bundle.package_document.sec_identity?.source_role !== 'string') {
    fail('SOURCE_IDENTITY_INVALID');
  }
  const body = {
    schema: SCHEMA,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    analysis_run_id: snapshot.analysis_run_id,
    source_bundle_id: bundle.bundle_id,
    transaction_id: bundle.transaction_id,
    admission_set_id: bundle.admission_set_id,
    document_id: document.document_id,
    source_role: bundle.package_document.sec_identity.source_role,
    canonical_sha256: document.canonical_sha256,
    scope_kind: 'EXACT_BACKGROUND_SECTION',
    section_manifest_id: manifest.section_manifest_id,
    section_id: sectionId,
    start_byte: section.start_byte,
    end_byte: section.end_byte,
    text_sha256: sha256(canonicalBytes.subarray(section.start_byte, section.end_byte)),
    units: selectedUnits.map(unit => ({ source_unit_id: unit.source_unit_id, text_sha256: unit.text_sha256 })),
    structural_segments_digest: contentId('background-examination-structural-segments', section.structural_segments).split(':')[1],
    source_gaps: [],
    whole_background_section_complete: true,
    whole_filing_complete: false,
    sec_cutoff: null,
    governed_source_descriptor_id: descriptor?.ordinary_governed_source_descriptor_id || null,
    governance_basis: descriptor ? 'GOVERNED_DESCRIPTOR' : 'VERIFIED_LEGACY_LOCAL_BUNDLE'
  };
  const scope = { background_examination_scope_id: contentId('background-examination-scope', body), ...body };
  return freeze({ scope, source_units: selectedUnits });
}

module.exports = { readOrdinaryBackgroundExaminationSource };
