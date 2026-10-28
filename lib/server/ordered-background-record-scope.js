'use strict';
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { loadLocalSourceBundle } = require('../storylines/local-source-bundle');
const { buildOrderedSectionManifest } = require('../storylines/phase1a-section-context');

function classifyVerifiedOrderedBackground({ snapshot, directory, canonical_bytes: bytes }) {
  const fail = () => { throw Error('ORDERED_BACKGROUND_BINDING_INVALID'); };
  if (!snapshot || Object.hasOwn(snapshot, 'source_scope') || !Buffer.isBuffer(bytes)) fail();
  const source = loadLocalSourceBundle({ directory });
  const { bundle, document } = source, section = bundle.ordered_section;
  const admittedUnits = bundle.source_units.map(({ paragraph_ref, ...unit }) => unit);
  if (section.collection_version != null || !section.section_id.startsWith('background-section:')
    || snapshot.transaction_id !== bundle.transaction_id || snapshot.admission_set_id !== bundle.admission_set_id
    || !equal(snapshot.documents, [document]) || !equal(snapshot.source_units, admittedUnits)
    || !source.readCanonicalBytes().equals(bytes)) fail();
  const manifest = buildOrderedSectionManifest({
    admission: { documents: [document], sourceUnits: bundle.source_units,
      documentBytes: new Map([[document.document_id, bytes]]) },
    admissionSetId: bundle.admission_set_id, orderedSection: section
  });
  const { analysis_snapshot_id, ...snapshotBody } = snapshot;
  if (!equal(snapshot.section_manifest, manifest)
    || contentId('analysis-snapshot', snapshotBody) !== analysis_snapshot_id) fail();
  const unitIds = new Set(section.source_unit_ids), background = [], unknown = [];
  for (const candidate of snapshot.candidates) {
    (candidate.document_id === document.document_id && unitIds.has(candidate.source_unit_id)
      ? background : unknown).push(candidate.candidate_id);
  }
  if (new Set([...background, ...unknown]).size !== snapshot.candidates.length) fail();
  const body = {
    contract_version: 'storylines-ordered-background-record-scope/1.0.0',
    analysis_snapshot_id, analysis_run_id: snapshot.analysis_run_id, transaction_id: snapshot.transaction_id,
    document_id: document.document_id, section_manifest_id: manifest.section_manifest_id,
    provenance: { basis: 'VERIFIED_ORDERED_BACKGROUND_SECTION', source_bundle_id: bundle.bundle_id,
      section_id: section.section_id },
    background_range: { range_id: section.section_id, range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
      start_byte: section.start_byte, end_byte: section.end_byte,
      text_sha256: createHash('sha256').update(bytes.subarray(section.start_byte, section.end_byte)).digest('hex'),
      source_unit_ids: [...section.source_unit_ids] },
    background_candidate_ids: background, outside_background_ranges: [], outside_background_candidate_ids: [],
    unknown_scope_candidate_ids: unknown,
    candidate_counts: { all: snapshot.candidates.length, background: background.length,
      outside_background: 0, unknown_scope: unknown.length },
    disclosure_chain_state: 'SELECTED_BASE_FILING_ONLY', latest_disclosure_complete: false,
    whole_filing_complete: false
  };
  return { ordinary_background_record_scope_id: contentId('ordered-background-record-scope', body), ...body };
}
module.exports = { classifyVerifiedOrderedBackground };
