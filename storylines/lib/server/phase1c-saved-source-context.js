const { contentId } = require('../storylines/phase0-analysis');
const { isDeepStrictEqual } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const { COMBINED_BUNDLE_FILENAME, loadCombinedLocalSourceBundle, loadLocalSourceBundle }
  = require('../storylines/local-source-bundle');
const { buildOrderedSectionManifest } = require('../storylines/phase1a-section-context');
const { createVerifiedSourceContextReader } = require('../storylines/phase1b-source-context');

function createSavedProcessSourceContextReader({ snapshot, directory }) {
  if (typeof window !== 'undefined') throw new Error('PROCESS_SOURCE_CONTEXT_SERVER_ONLY');
  const saved = JSON.parse(JSON.stringify(snapshot));
  const { analysis_snapshot_id: snapshotId, ...body } = saved;
  if (snapshotId !== contentId('analysis-snapshot', body)) throw new Error('PROCESS_SOURCE_SNAPSHOT_ID_MISMATCH');
  let bundleId;
  let combinedBundleId;
  const read = createVerifiedSourceContextReader({ snapshot: saved, loadSource: async () => {
    if (!directory) throw new Error('PROCESS_DRAFT_SAVED_SOURCE_NOT_AVAILABLE');
    const combined = fs.existsSync(path.join(directory, COMBINED_BUNDLE_FILENAME));
    const loaded = combined
      ? await loadCombinedLocalSourceBundle({ directory })
      : loadLocalSourceBundle({ directory });
    const { bundle, document } = loaded;
    const canonicalBytes = loaded.readCanonicalBytes();
    const admissionSetId = combined
      ? loaded.combinedSourceBundle.admission_set_id : bundle.admission_set_id;
    const admission = combined
      ? await loaded.sourceCore.getAdmissionSet(admissionSetId)
      : { documents: [document], source_units: bundle.source_units, source_gaps: bundle.source_gaps };
    const manifest = buildOrderedSectionManifest({
      admission: { documents: admission.documents, sourceUnits: admission.source_units,
        documentBytes: new Map([[document.document_id, canonicalBytes]]) },
      admissionSetId, orderedSection: bundle.ordered_section,
      ...(combined ? { priorSourceEvidence: loaded.projectedPriorSourceEvidence } : {})
    });
    const units = admission.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit);
    if (bundle.transaction_id !== saved.transaction_id || admissionSetId !== saved.admission_set_id
      || contentId('process-source-documents', admission.documents)
        !== contentId('process-source-documents', saved.documents)
      || contentId('process-source-gaps', admission.source_gaps)
        !== contentId('process-source-gaps', saved.execution_coverage?.source_gaps)
      || contentId('process-source-units', units) !== contentId('process-source-units', saved.source_units)
      || contentId('process-source-section', manifest) !== contentId('process-source-section', saved.section_manifest)
      || !isDeepStrictEqual(bundle.governed_source_descriptor,
        saved.governed_source_descriptor)
      || (combined && (!saved.prior_source_evidence_scope
        || !saved.section_manifest?.prior_source_evidence))) {
      throw new Error('PROCESS_SOURCE_BUNDLE_SCOPE_MISMATCH');
    }
    bundleId = bundle.bundle_id;
    combinedBundleId = combined
      ? loaded.combinedSourceBundle.combined_source_bundle_id : undefined;
    return { transactionId: bundle.transaction_id, document, canonicalBytes };
  } });
  return async function readSavedProcessSourceContext() {
    const context = await read();
    return { ...context, source_bundle_id: bundleId,
      ...(combinedBundleId ? { combined_source_bundle_id: combinedBundleId } : {}),
      source_origin: 'IMMUTABLE_SAVED_BUNDLE' };
  };
}

module.exports = { createSavedProcessSourceContextReader };
