'use strict';

const path = require('node:path');
const { createFilePhase1AStore } = require('../storylines/phase1a-store');
const { createStorylineReadScopeReader } = require('../storylines/read-scope');
const { createVerifiedLocalSourceBundleReader } = require('../storylines/local-source-bundle');
const { sha256 } = require('../storylines/utf8-coordinates');

function assertServerSide() {
  if (typeof window !== 'undefined') throw new Error('STORYLINE_READ_SCOPE_SERVER_ONLY');
}

function createSavedStorylineReadScopeReader({ directory, reviewStore } = {}) {
  assertServerSide();
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new Error('STORYLINE_READ_SCOPE_ABSOLUTE_DIRECTORY_REQUIRED');
  }
  const analysisStore = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true });
  const sourceBundle = createVerifiedLocalSourceBundleReader({ directory });
  return createStorylineReadScopeReader({ analysisStore, reviewStore,
    loadCanonicalSource: async ({ snapshot, document_id: documentId }) => {
      const loaded = sourceBundle.load();
      const savedDocuments = snapshot.documents.filter(document => document.document_id === documentId);
      const savedDocument = savedDocuments[0];
      const canonicalBytes = loaded.readCanonicalBytes();
      if (loaded.bundle.transaction_id !== snapshot.transaction_id
        || savedDocuments.length !== 1 || !savedDocument
        || loaded.document.canonical_sha256 !== savedDocument.canonical_sha256
        || loaded.document.canonical_byte_derivation?.canonical_byte_length
          !== savedDocument.canonical_byte_derivation?.canonical_byte_length
        || loaded.document.canonicalisation_profile_version
          !== savedDocument.canonicalisation_profile_version
        || snapshot.source_units.some(unit => !Number.isSafeInteger(unit.start_byte)
          || !Number.isSafeInteger(unit.end_byte) || unit.start_byte < 0
          || unit.end_byte <= unit.start_byte || unit.end_byte > canonicalBytes.length
          || canonicalBytes.subarray(unit.start_byte, unit.end_byte).toString('utf8') !== unit.text
          || sha256(canonicalBytes.subarray(unit.start_byte, unit.end_byte)) !== unit.text_sha256)) {
        throw new Error('STORYLINE_READ_SCOPE_SOURCE_BUNDLE_MISMATCH');
      }
      return { document: savedDocument, canonicalBytes };
    } });
}

module.exports = { createSavedStorylineReadScopeReader };
