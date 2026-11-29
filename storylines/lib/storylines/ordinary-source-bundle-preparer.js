'use strict';

const { assertOrdinarySourceIntakeRequest }
  = require('./ordinary-source-intake-request');
const { assertOrdinarySourcePackageJournalRecord }
  = require('./ordinary-source-package-journal');
const { createSharedSourceRecordCodec }
  = require('./shared-source-record-codec');
const { assessOrdinarySourceScope } = require('./ordinary-source-scope');
const { resolveOrdinarySourcePreparation }
  = require('./ordinary-source-preparation-policy');
const { buildOrderedStructuralRangeCollection }
  = require('./ordered-structural-range-source');
const { buildBackgroundSection }
  = require('./background-section-source');
const { createLocalSourceBundle } = require('./local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('./ordinary-governed-source-descriptor');
const { projectDocument } = require('./released-shared-source-core');

function failure(code) {
  return new Error(`ORDINARY_SOURCE_BUNDLE_PREPARER_${code}`);
}
function exactInput(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Reflect.ownKeys(value).length === 4
    && ['intake_request', 'requested_at', 'journal_record', 'core_store'].every(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
    });
}
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

async function prepareOrdinarySourceBundle(input = {}) {
  if (!exactInput(input)) throw failure('INPUT_INVALID');
  const { intake_request: intakeRequest, requested_at: requestedAt,
    journal_record: journalRecord, core_store: coreStore } = input;
  if (!coreStore || typeof coreStore.getTransaction !== 'function'
    || typeof coreStore.getAdmission !== 'function'
    || typeof coreStore.getDocument !== 'function') throw failure('INPUT_INVALID');
  let request;
  let journal;
  let codec;
  try {
    assertOrdinarySourceIntakeRequest(intakeRequest);
    codec = createSharedSourceRecordCodec();
    request = codec.cloneRecord(intakeRequest);
    journal = assertOrdinarySourcePackageJournalRecord(journalRecord, {
      intake_request: request, requested_at: requestedAt
    });
  } catch { throw failure('INPUT_INVALID'); }
  if (journal.state !== 'ADMISSION_CONFIRMED' || journal.version !== 1) {
    throw failure('INPUT_INVALID');
  }

  let transaction;
  let admission;
  let document;
  try {
    [transaction, admission, document] = await Promise.all([
      coreStore.getTransaction(journal.transaction_id),
      coreStore.getAdmission(journal.admission_set_id),
      coreStore.getDocument(journal.document_ids[0])
    ]);
  } catch { throw failure('COMMITTED_SOURCE_MISSING'); }
  if (transaction === null || admission === null || document === null) {
    throw failure('COMMITTED_SOURCE_MISSING');
  }

  let registered;
  let admitted;
  let committedDocument;
  try {
    registered = codec.transactionRecord(transaction);
    admitted = codec.admissionRecord(admission);
    committedDocument = codec.documentRecord(document);
    if (!codec.canonicalEqual(admitted, journal.registry_batch.admissions[0])
      || registered.transaction_id !== journal.transaction_id
      || admitted.admission_set_id !== journal.admission_set_id
      || committedDocument.document_id !== journal.document_ids[0]) {
      throw failure('COMMITTED_SOURCE_DRIFT');
    }
    const proposedDocument = codec.cloneRecord(committedDocument);
    const proposedMetadata = journal.registry_batch.documents[0].metadata;
    if (journal.registry_admission_basis === 'WHOLE_EXISTING_ADMISSION') {
      proposedDocument.version_ordinal = proposedMetadata.version_ordinal;
      proposedDocument.predecessor_document_id = proposedMetadata.predecessor_document_id;
    }
    const proposed = codec.documentDescriptor(proposedDocument);
    if (!codec.canonicalEqual(proposed.row, journal.registry_batch.documents[0])
      || journal.objects[0].document_id !== proposedDocument.document_id
      || journal.objects[0].key !== `objects/${proposed.row.object_sha256}.json`
      || journal.objects[0].sha256 !== proposed.row.object_sha256
      || journal.objects[0].byte_length !== proposed.row.object_byte_length) {
      throw failure('COMMITTED_SOURCE_DRIFT');
    }
  } catch { throw failure('COMMITTED_SOURCE_DRIFT'); }

  let scope;
  try {
    scope = assessOrdinarySourceScope({ intake_request: request, transaction: registered,
      admission: admitted, documents: [committedDocument] });
  } catch { throw failure('COMMITTED_SOURCE_DRIFT'); }
  if (scope.status === 'SOURCE_GAPS') throw failure('SOURCE_GAPS');
  if (scope.status !== 'SOURCE_SCOPE_SATISFIED') throw failure('COMMITTED_SOURCE_DRIFT');

  let collection;
  let bundle;
  let projected;
  let rawBytes;
  let canonicalBytes;
  let preparation;
  try {
    projected = projectDocument(committedDocument);
    rawBytes = Buffer.from(committedDocument.exact_response_bytes_base64, 'base64');
    canonicalBytes = Buffer.from(committedDocument.canonical_utf8_base64, 'base64');
  } catch { throw failure('COMMITTED_SOURCE_DRIFT'); }
  try {
    preparation = resolveOrdinarySourcePreparation({ package_document: committedDocument,
      source_policy: request.binding.source_policy });
  } catch (error) {
    if (/^ORDINARY_SOURCE_PREPARATION_POLICY_(IDENTITY_UNSUPPORTED|SELECTED_PROFILE_UNAVAILABLE)$/.test(
      error?.message || '')) {
      throw failure('SOURCE_POLICY_UNSUPPORTED');
    }
    if (error?.message === 'ORDINARY_SOURCE_PREPARATION_POLICY_SOURCE_VERIFICATION_FAILED') {
      throw failure('SOURCE_POLICY_VERIFICATION_FAILED');
    }
    throw failure('COMMITTED_SOURCE_DRIFT');
  }
  try {
    if (preparation.kind === 'STRUCTURAL_PROFILE') {
      collection = buildOrderedStructuralRangeCollection({ document: projected, rawBytes,
        canonicalBytes, selectionProfile: preparation.selection_profile });
    } else if (preparation.kind === 'GUARDED_BACKGROUND_SECTION') {
      collection = buildBackgroundSection({ document: projected, rawBytes, canonicalBytes });
    } else throw failure('COMMITTED_SOURCE_DRIFT');
  } catch (error) {
    if (preparation.kind === 'STRUCTURAL_PROFILE') throw failure('COMMITTED_SOURCE_DRIFT');
    if (['BACKGROUND_SECTION_STRUCTURE_MISSING', 'BACKGROUND_SECTION_STRUCTURE_AMBIGUOUS',
      'BACKGROUND_SECTION_HAS_NO_READ_TEXT'].includes(error?.message)) {
      throw failure('STRUCTURAL_PROFILE_UNSUPPORTED');
    }
    throw failure('COMMITTED_SOURCE_DRIFT');
  }
  try {
    const governedSourceDescriptor = createOrdinaryGovernedSourceDescriptor({ scope,
      packageDocument: committedDocument, sourceUnits: collection.source_units,
      orderedSection: collection.ordered_section });
    bundle = createLocalSourceBundle({ transactionId: registered.transaction_id,
      admissionSetId: admitted.admission_set_id, packageDocument: committedDocument,
      sourceUnits: collection.source_units, orderedSection: collection.ordered_section,
      sourceGaps: [], governedSourceDescriptor });
  } catch { throw failure('COMMITTED_SOURCE_DRIFT'); }
  return freeze({ bundle, scope });
}

module.exports = { prepareOrdinarySourceBundle };
