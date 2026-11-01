#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { createReleasedSharedSourceCore }
  = require('../lib/storylines/released-shared-source-core');
const { buildBackgroundSection }
  = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');

function argumentsFrom(argv) {
  const values = {};
  const allowed = new Set(['--output', '--target-cik', '--accession', '--url']);
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!allowed.has(key) || !value || value.startsWith('--')) {
      throw new Error('SEC_BACKGROUND_SOURCE_ARGUMENT_INVALID');
    }
    values[key.slice(2)] = value;
  }
  if (Object.keys(values).length !== allowed.size) {
    throw new Error('SEC_BACKGROUND_SOURCE_ARGUMENT_REQUIRED');
  }
  return values;
}

async function prepare(options) {
  const output = path.resolve(options.output);
  if (fs.existsSync(output)) throw new Error('SEC_BACKGROUND_SOURCE_OUTPUT_EXISTS');
  if (!/^\d{10}$/.test(options['target-cik'])
    || !/^\d{10}-\d{2}-\d{6}$/.test(options.accession)) {
    throw new Error('SEC_BACKGROUND_SOURCE_IDENTITY_INVALID');
  }
  const core = createReleasedSharedSourceCore({
    userAgent: process.env.SEC_USER_AGENT
      || 'Deal Storylines internal research bengoodchild@gmail.com'
  });
  const transactionInput = {
    target_identity: options['target-cik'],
    transaction_anchor: {
      issuer_cik: options['target-cik'],
      accession_number: options.accession,
      document_role: 'MERGER_PROXY_DEFINITIVE'
    },
    announced_transaction_ordinal: 0
  };
  const transactionId = await core.registerTransaction(transactionInput);
  const admissionSetId = await core.admitDealSources({
    transaction_id: transactionId,
    sources: [{ sec_url: options.url, source_role: 'MERGER_PROXY_DEFINITIVE' }]
  });
  const admission = await core.getAdmissionSet(admissionSetId);
  if (admission.documents.length !== 1) throw new Error('SEC_BACKGROUND_SOURCE_DOCUMENT_INVALID');
  const document = admission.documents[0];
  const canonicalBytes = await core.readCanonicalBytes(document.admitted_source_id);
  const packageDocument = [...core.store.documents.values()]
    .find(row => row.document_id === document.document_id);
  if (!packageDocument) throw new Error('SEC_BACKGROUND_SOURCE_PACKAGE_DOCUMENT_MISSING');
  const rawBytes = Buffer.from(packageDocument.exact_response_bytes_base64, 'base64');
  const section = buildBackgroundSection({
    document,
    canonicalBytes,
    rawBytes,
    locatorVersion: 'background-section-structure/1.6.0'
  });
  const bundle = createLocalSourceBundle({
    transactionId,
    admissionSetId,
    packageDocument,
    sourceUnits: section.source_units,
    orderedSection: section.ordered_section,
    sourceGaps: []
  });
  const file = saveLocalSourceBundle({ directory: output, bundle });
  return {
    output,
    file,
    transaction_input: transactionInput,
    transaction_id: transactionId,
    admission_set_id: admissionSetId,
    document_id: document.document_id,
    source_units: section.source_units.length,
    background_label: section.ordered_section.label,
    model_calls: 0
  };
}

async function main(argv = process.argv.slice(2)) {
  const result = await prepare(argumentsFrom(argv));
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { argumentsFrom, prepare };
