'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { buildBackgroundSection } = require('../../lib/storylines/background-section-source');
const { contentId } = require('../../lib/storylines/phase0-analysis');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore } = require('../../lib/storylines/released-shared-source-core');
const { defaultHtml } = require('./background-section-structure-fixture');

const TRANSACTION_IDENTITY = Object.freeze({
  target_identity: '0000000001',
  transaction_anchor: {
    issuer_cik: '0000000001',
    accession_number: '0000000001-26-000001',
    document_role: 'MERGER_AGREEMENT'
  },
  announced_transaction_ordinal: 0
});

const SOURCES = Object.freeze([
  {
    sec_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/prior.htm',
    source_role: 'MERGER_PROXY_DEFINITIVE',
    retrieved_at: '2026-09-05T12:00:00.000Z'
  },
  {
    sec_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000002/current.htm',
    source_role: 'PROXY_SUPPLEMENT',
    retrieved_at: '2026-09-06T12:00:00.000Z'
  }
]);

function coreFor(source, rawBytes) {
  return createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date(source.retrieved_at),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(rawBytes, {
      status: 200,
      headers: { 'content-type': 'text/html', 'content-length': String(rawBytes.length) }
    })
  });
}

async function oneDocumentBundle(source, text) {
  const rawBytes = Buffer.from(defaultHtml().replace(
    'On 3 September, Café Alpha made an initial approach.', text), 'utf8');
  const core = coreFor(source, rawBytes);
  const transactionId = await core.registerTransaction(TRANSACTION_IDENTITY);
  const admissionSetId = await core.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: source.sec_url, source_role: source.source_role }]
  });
  const admission = await core.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const canonicalBytes = await core.readCanonicalBytes(document.document_id);
  const section = buildBackgroundSection({ core, transactionId, admissionSetId,
    document, canonicalBytes, rawBytes });
  const packageDocument = [...core.store.documents.values()][0];
  const bundle = createLocalSourceBundle({ transactionId, admissionSetId, packageDocument,
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  return { bundle, document, section };
}

async function combinedAdmission(primary, prior) {
  const packages = [prior.bundle.package_document, primary.bundle.package_document];
  const byUrl = new Map(packages.map(document => [document.requested_url, document]));
  let activeDocument = null;
  const core = createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    clock: () => new Date(activeDocument.response_metadata.retrieved_at),
    transport: async url => {
      activeDocument = byUrl.get(url);
      if (!activeDocument) throw new Error('NETWORK_MUST_NOT_RUN');
      return new Response(Buffer.from(activeDocument.exact_response_bytes_base64, 'base64'), {
        status: activeDocument.response_metadata.status,
        headers: activeDocument.response_metadata.headers
      });
    }
  });
  const transactionId = await core.registerTransaction(TRANSACTION_IDENTITY);
  const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
    sources: packages.map(document => ({ sec_url: document.requested_url,
      source_role: document.sec_identity.source_role })) });
  return { core, transactionId, admissionSetId,
    admission: await core.getAdmissionSet(admissionSetId) };
}

async function writeCombinedFixture(directory, primary, prior, unitIndex = 0,
  priorRelativePath = 'prior-source/local-source-bundle.json') {
  const genuine = await combinedAdmission(primary, prior);
  saveLocalSourceBundle({ directory, bundle: primary.bundle });
  saveLocalSourceBundle({ directory: path.join(directory,
    path.posix.dirname(priorRelativePath)), bundle: prior.bundle });
  const unit = prior.bundle.source_units[unitIndex];
  const body = {
    schema: 'storylines-combined-local-source-bundle/1.0.0',
    transaction_identity: TRANSACTION_IDENTITY,
    transaction_id: genuine.transactionId,
    admission_set_id: genuine.admissionSetId,
    primary_source_bundle: { bundle_id: primary.bundle.bundle_id, relative_path: 'local-source-bundle.json' },
    prior_source_bundles: [{ bundle_id: prior.bundle.bundle_id,
      relative_path: priorRelativePath }],
    prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0',
      sources: [{ transaction_id: genuine.transactionId, admission_set_id: genuine.admissionSetId,
        document_id: unit.document_id, source_unit_id: unit.source_unit_id,
        start_byte: unit.start_byte, end_byte: unit.end_byte, text_sha256: unit.text_sha256 }] }
  };
  const descriptor = { combined_source_bundle_id: contentId('combined-local-source-bundle', body), ...body };
  fs.writeFileSync(path.join(directory, 'combined-source-bundle.json'), JSON.stringify(descriptor)+'\n', {mode:0o600});
  return descriptor;
}
module.exports = { SOURCES, oneDocumentBundle, writeCombinedFixture };
