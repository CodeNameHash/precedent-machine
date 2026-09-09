const { contentId } = require('../storylines/phase0-analysis');
const { isDeepStrictEqual } = require('node:util');
const { loadLocalSourceBundle } = require('../storylines/local-source-bundle');
const { buildOrderedSectionManifest } = require('../storylines/phase1a-section-context');
const { createVerifiedSourceContextReader } = require('../storylines/phase1b-source-context');

function createSavedProcessSourceContextReader({ snapshot, directory }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_CONTEXT_SERVER_ONLY');
  const saved = JSON.parse(JSON.stringify(snapshot));
  const { analysis_snapshot_id: snapshotId, ...body } = saved;
  if (snapshotId !== contentId('analysis-snapshot', body)) throw new Error('PROCESS_SOURCE_SNAPSHOT_ID_MISMATCH');
  let bundleId;
  const read = createVerifiedSourceContextReader({ snapshot: saved, loadSource: async () => {
    if (!directory) throw new Error('PROCESS_DRAFT_SAVED_SOURCE_NOT_AVAILABLE');
    const loaded = loadLocalSourceBundle({ directory });
    const { bundle, document } = loaded;
    const canonicalBytes = loaded.readCanonicalBytes();
    const manifest = buildOrderedSectionManifest({
      admission: { documents: [document], sourceUnits: bundle.source_units,
        documentBytes: new Map([[document.document_id, canonicalBytes]]) },
      admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section
    });
    const units = bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit);
    if (bundle.transaction_id !== saved.transaction_id || bundle.admission_set_id !== saved.admission_set_id
      || saved.documents.length !== 1 || saved.documents[0].document_id !== document.document_id
      || contentId('process-source-document', document) !== contentId('process-source-document', saved.documents[0])
      || contentId('process-source-gaps', bundle.source_gaps) !== contentId('process-source-gaps', saved.execution_coverage?.source_gaps)
      || contentId('process-source-units', units) !== contentId('process-source-units', saved.source_units)
      || contentId('process-source-section', manifest) !== contentId('process-source-section', saved.section_manifest)
      || !isDeepStrictEqual(bundle.governed_source_descriptor,
        saved.governed_source_descriptor)) {
      throw new Error('PROCESS_SOURCE_BUNDLE_SCOPE_MISMATCH');
    }
    bundleId = bundle.bundle_id;
    return { transactionId: bundle.transaction_id, document, canonicalBytes };
  } });
  return async function readSavedProcessSourceContext() {
    const context = await read();
    return { ...context, source_bundle_id: bundleId, source_origin: 'IMMUTABLE_SAVED_BUNDLE' };
  };
}

module.exports = { createSavedProcessSourceContextReader };
