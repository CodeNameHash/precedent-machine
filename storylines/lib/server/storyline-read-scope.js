'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createStorylineReadScopeReader } = require('../storylines/read-scope');
const { COMBINED_BUNDLE_FILENAME, createVerifiedLocalSourceBundleReader,
  loadCombinedLocalSourceBundle } = require('../storylines/local-source-bundle');
const { sha256 } = require('../storylines/utf8-coordinates');

function assertServerSide() {
  if (typeof window !== 'undefined') throw new Error('STORYLINE_READ_SCOPE_SERVER_ONLY');
}

function createSavedStorylineReadScopeReader({ directory, reviewStore, pinnedSnapshot = null } = {}) {
  assertServerSide();
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new Error('STORYLINE_READ_SCOPE_ABSOLUTE_DIRECTORY_REQUIRED');
  }
  const savedAnalysisStore = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  if (pinnedSnapshot !== null && (!pinnedSnapshot || typeof pinnedSnapshot !== 'object'
    || Object.keys(pinnedSnapshot).sort().join(',') !== 'analysis_run_id,analysis_snapshot_id'
    || !/^analysis-run:[a-f0-9]{64}$/.test(pinnedSnapshot.analysis_run_id || '')
    || !/^analysis-snapshot:[a-f0-9]{64}$/.test(pinnedSnapshot.analysis_snapshot_id || ''))) {
    throw new Error('STORYLINE_READ_SCOPE_PIN_INVALID');
  }
  const pin = pinnedSnapshot && { ...pinnedSnapshot };
  const analysisStore = pin ? { ...savedAnalysisStore, getRun: async id => {
    if (id !== pin.analysis_run_id) throw new Error('STORYLINE_READ_SCOPE_PIN_RUN_MISMATCH');
    const run = await savedAnalysisStore.getRun(id);
    return run && { ...run, analysis_snapshot_id: pin.analysis_snapshot_id };
  } } : savedAnalysisStore;
  const combined = fs.existsSync(path.join(directory, COMBINED_BUNDLE_FILENAME));
  const sourceBundle = combined ? null : createVerifiedLocalSourceBundleReader({ directory });
  const reader = createStorylineReadScopeReader({ analysisStore, reviewStore,
    loadCandidateProofContext:({run,snapshot})=>require('./saved-candidate-proof-context').loadSavedCandidateProofContext({directory,run,snapshot}),
    loadCanonicalSource: async ({ snapshot, document_id: documentId }) => {
      const loaded = combined
        ? await loadCombinedLocalSourceBundle({ directory }) : sourceBundle.load();
      const savedDocuments = snapshot.documents.filter(document => document.document_id === documentId);
      const savedDocument = savedDocuments[0];
      const admissionSetId = combined
        ? loaded.combinedSourceBundle.admission_set_id : loaded.bundle.admission_set_id;
      const admission = combined
        ? await loaded.sourceCore.getAdmissionSet(admissionSetId)
        : { documents: [loaded.document], source_units: loaded.bundle.source_units };
      const loadedDocument = admission.documents.find(document => document.document_id === documentId);
      const canonicalBytes = loadedDocument
        ? await loaded.sourceCore.readCanonicalBytes(loadedDocument.admitted_source_id) : null;
      const documentUnits = snapshot.source_units.filter(unit => unit.document_id === documentId);
      if (loaded.bundle.transaction_id !== snapshot.transaction_id
        || admissionSetId !== snapshot.admission_set_id
        || savedDocuments.length !== 1 || !savedDocument || !loadedDocument || !canonicalBytes
        || (combined && (!isDeepStrictEqual(admission.documents, snapshot.documents)
          || !isDeepStrictEqual(admission.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
            snapshot.source_units)))
        || loadedDocument.canonical_sha256 !== savedDocument.canonical_sha256
        || loadedDocument.canonical_byte_derivation?.canonical_byte_length
          !== savedDocument.canonical_byte_derivation?.canonical_byte_length
        || loadedDocument.canonicalisation_profile_version
          !== savedDocument.canonicalisation_profile_version
        || documentUnits.length === 0
        || documentUnits.some(unit => !Number.isSafeInteger(unit.start_byte)
          || !Number.isSafeInteger(unit.end_byte) || unit.start_byte < 0
          || unit.end_byte <= unit.start_byte || unit.end_byte > canonicalBytes.length
          || canonicalBytes.subarray(unit.start_byte, unit.end_byte).toString('utf8') !== unit.text
          || sha256(canonicalBytes.subarray(unit.start_byte, unit.end_byte)) !== unit.text_sha256)) {
        throw new Error('STORYLINE_READ_SCOPE_SOURCE_BUNDLE_MISMATCH');
      }
      return { document: savedDocument, canonicalBytes };
    } });
  if (!pin) return reader;
  return Object.freeze(Object.fromEntries(Object.entries(reader).map(([name, read]) => [name, async (scope, ...args) => {
    if (!scope || Object.keys(scope).join(',') !== 'analysis_run_id' || scope.analysis_run_id !== pin.analysis_run_id) {
      throw new Error('STORYLINE_READ_SCOPE_PIN_RUN_MISMATCH');
    }
    return read(scope, ...args);
  }])));
}

module.exports = { createSavedStorylineReadScopeReader };
