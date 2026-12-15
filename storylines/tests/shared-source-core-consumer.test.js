const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { once } = require('node:events');

const fixture = require('@precedent-machine/shared-source-core/fixtures/metsera');
const { MemoryStore } = require('@precedent-machine/shared-source-core');
const { createStorylineAnalysis } = require('../lib/storylines/phase0-analysis');
const {
  OFFLINE_VERIFICATION_MODE,
  RELEASED_SHARED_SOURCE_CORE,
  assertReleasedPackage,
  createReleasedSharedSourceCore,
  projectDocument
} = require('../lib/storylines/released-shared-source-core');
const { charRangeToByteRange, sha256 } = require('../lib/storylines/utf8-coordinates');

const packageRoot = path.dirname(require.resolve('@precedent-machine/shared-source-core'));
const fixtureBytes = fs.readFileSync(path.join(packageRoot, 'fixtures/metsera/response.htm'));
const publicLookup = async () => [{ address: '23.62.25.91', family: 4 }];

const transactionInput = {
  target_identity: fixture.target_identity,
  transaction_anchor: fixture.transaction_anchor,
  announced_transaction_ordinal: fixture.announced_transaction_ordinal
};
const sourceInput = {
  sec_url: fixture.source.sec_url,
  source_role: fixture.source.source_role
};

function fixtureCore(options = {}) {
  return createReleasedSharedSourceCore({
    verificationMode: OFFLINE_VERIFICATION_MODE,
    clock: () => new Date(fixture.source.retrieved_at),
    lookup: publicLookup,
    transport: async () => new Response(fixtureBytes, {
      status: 200,
      headers: {
        'content-type': fixture.source.content_type,
        'content-length': String(fixtureBytes.length),
        date: new Date(fixture.source.retrieved_at).toUTCString()
      }
    }),
    ...options
  });
}

function asyncStore() {
  const backing = new MemoryStore();
  const calls = [];
  async function later(value) { await Promise.resolve(); return value; }
  return {
    calls,
    async getTransaction(id) {
      calls.push('getTransaction'); return later(backing.getTransaction(id));
    },
    async getDocumentByLocator(locator) {
      calls.push('getDocumentByLocator'); return later(backing.getDocumentByLocator(locator));
    },
    async getLatestDocumentVersion(key) {
      calls.push('getLatestDocumentVersion'); return later(backing.getLatestDocumentVersion(key));
    },
    async writeBatch(batch) {
      calls.push('writeBatch'); await Promise.resolve(); return backing.writeBatch(batch);
    },
    async getDocument(id) {
      calls.push('getDocument'); await Promise.resolve();
      return [...backing.documents.values()].find(row => row.document_id === id) || null;
    },
    async getAdmission(id) {
      calls.push('getAdmission'); await Promise.resolve();
      return backing.admissions.get(id) || null;
    }
  };
}

async function compactInflationBomb() {
  const compressor = zlib.createDeflateRaw();
  const chunks = [];
  compressor.on('data', chunk => chunks.push(chunk));
  const input = Buffer.alloc(1024 * 1024);
  for (let count = 0; count < 65; count += 1) {
    if (!compressor.write(input)) await once(compressor, 'drain');
  }
  compressor.end();
  await once(compressor, 'end');
  return Buffer.concat(chunks);
}

test('Storylines consumes the exact released Shared Source Core package', () => {
  const installedPackage = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  const applicationPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.doesNotThrow(assertReleasedPackage);
  assert.doesNotThrow(() => createReleasedSharedSourceCore());
  assert.equal(installedPackage.name, '@precedent-machine/shared-source-core');
  assert.equal(installedPackage.version, '1.0.3');
  assert.equal(
    applicationPackage.dependencies['@precedent-machine/shared-source-core'],
    'github:CodeNameHash/precedent-machine#5f2ccafa277202b64231071783973135b9b0c894'
  );
  assert.deepEqual(RELEASED_SHARED_SOURCE_CORE, {
    package_name: '@precedent-machine/shared-source-core',
    package_version: '1.0.3',
    package_commit: '5f2ccafa277202b64231071783973135b9b0c894',
    component_version: 'SHARED_SEC_INGEST/V1.0.3',
    component_code_digest: '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4',
    canonicalisation_profile_version: 'SEC_HTML_CANONICAL_TEXT_CONVERSION/V2',
    canonicalisation_profile_digest: 'c6b6a93315fad0bc3e65be699c71e2fea4d98111ba701f72f19dfb96dfb5c85a',
    canonicalisation_config_digest: '5aa439406823ac17104228b41fcbf9f4fccbbe92623261b66147c2c680331055'
  });
});

test('Storylines reproduces the pinned Metsera conformance values and immutable analysis snapshot', async () => {
  const sourceCore = fixtureCore();
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  const admissionSetId = await sourceCore.admitDealSources({
    transaction_id: transactionId,
    sources: [sourceInput]
  });
  const admission = await sourceCore.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];

  assert.equal(transactionId, fixture.expected.transaction_id);
  assert.equal(document.document_id, fixture.expected.document_id);
  assert.equal(document.raw_sha256, fixture.expected.raw_sha256);
  assert.equal(document.canonical_sha256, fixture.expected.canonical_sha256);
  assert.equal(document.source_map.digest, fixture.expected.source_map_digest);
  assert.equal(document.source_map.compressed_sha256, fixture.expected.source_map_compressed_sha256);
  assert.equal(document.shared_component_version, RELEASED_SHARED_SOURCE_CORE.component_version);
  assert.equal(document.component_code_digest, RELEASED_SHARED_SOURCE_CORE.component_code_digest);
  assert.equal(
    document.canonicalisation_profile_version,
    RELEASED_SHARED_SOURCE_CORE.canonicalisation_profile_version
  );

  const canonicalBytes = await sourceCore.readCanonicalBytes(document.admitted_source_id);
  const canonicalText = canonicalBytes.toString('utf8');
  const unitText = 'WHEREAS the respective Boards of Directors of Parent, Merger Sub and the Company have approved and declared advisable the acquisition of the Company by Parent on the terms and subject to the conditions set forth in this Agreement;';
  const startChar = canonicalText.indexOf(unitText);
  assert.notEqual(startChar, -1);
  const range = charRangeToByteRange(canonicalText, startChar, startChar + unitText.length);
  sourceCore.attachSourceUnits(admissionSetId, [{
    source_unit_id: `source-unit:${sha256(Buffer.from(`${document.document_id}:${range.startByte}:${range.endByte}`))}`,
    document_id: document.document_id,
    start_byte: range.startByte,
    end_byte: range.endByte,
    text_sha256: sha256(Buffer.from(unitText)),
    text: unitText
  }]);

  const analysis = createStorylineAnalysis({ sourceCore });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: transactionId,
    admission_set_id: admissionSetId,
    extraction_profile_id: 'phase0-no-extraction',
    idempotency_key: 'metsera-shared-source-core-1.0.3'
  });
  const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot = analysis.store.getSnapshot(completed.analysis_snapshot_id);

  assert.equal(snapshot.status, 'completed');
  assert.equal(snapshot.documents[0].document_id, fixture.expected.document_id);
  assert.equal(snapshot.documents[0].source_map.digest, fixture.expected.source_map_digest);
  assert.equal(snapshot.source_units[0].text, unitText);
  assert.equal(snapshot.coverage.status, 'NOT_RUN');
  assert.equal(snapshot.trust_envelope.source_examination_state, 'NOT_EXAMINED');
  assert.deepEqual(snapshot.factual_output, []);
  assert.deepEqual(snapshot.candidates, []);
  assert.deepEqual(snapshot.model_runs, []);
});

test('released wrapper uses an asynchronous durable store for admission and document reads', async () => {
  const store = asyncStore();
  const sourceCore = fixtureCore({ store });
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  const admissionSetId = await sourceCore.admitDealSources({
    transaction_id: transactionId, sources: [sourceInput]
  });
  const admission = await sourceCore.getAdmissionSet(admissionSetId);
  const document = admission.documents[0];
  const bytes = await sourceCore.readCanonicalBytes(document.document_id);
  const text = bytes.toString('utf8');
  const unitText = 'WHEREAS the respective Boards of Directors of Parent, Merger Sub and the Company have approved and declared advisable the acquisition of the Company by Parent on the terms and subject to the conditions set forth in this Agreement;';
  const startChar = text.indexOf(unitText);
  const range = charRangeToByteRange(text, startChar, startChar + unitText.length);
  const unit = { source_unit_id: `source-unit:${sha256(Buffer.from(
    `${document.document_id}:${range.startByte}:${range.endByte}`))}`,
    document_id: document.document_id, start_byte: range.startByte, end_byte: range.endByte,
    text_sha256: sha256(Buffer.from(unitText)), text: unitText };
  assert.doesNotThrow(() => sourceCore.attachSourceUnits(admissionSetId, [unit]));
  assert.deepEqual((await sourceCore.getAdmissionSet(admissionSetId)).source_units, [unit]);

  const cold = fixtureCore({ store });
  assert.throws(() => cold.attachSourceUnits(admissionSetId, [unit]),
    /Unknown shared admission set/);
  assert.equal((await cold.getAdmissionSet(admissionSetId)).documents[0].document_id,
    fixture.expected.document_id);
  assert.equal((await cold.readCanonicalBytes(document.document_id)).equals(bytes), true);
  assert.deepEqual((await cold.getAdmissionSet(admissionSetId)).source_units, []);
  await assert.rejects(cold.getAdmissionSet('missing-admission'), /Unknown shared admission set/);
  await assert.rejects(cold.readCanonicalBytes('missing-document'), /Missing shared document/);
  assert.equal(store.calls.includes('getAdmission'), true);
  assert.equal(store.calls.includes('getDocument'), true);
});

test('custom reads refuse wrong identities and a foreign transaction before caching', async () => {
  const store = asyncStore();
  const sourceCore = fixtureCore({ store });
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  const admissionSetId = await sourceCore.admitDealSources({ transaction_id: transactionId,
    sources: [sourceInput] });
  const admission = await sourceCore.getAdmissionSet(admissionSetId);
  const documentId = admission.documents[0].document_id;
  const getAdmission = store.getAdmission.bind(store);
  const getDocument = store.getDocument.bind(store);

  store.getAdmission = async id => ({ ...await getAdmission(id), component_digest: '0'.repeat(64) });
  await assert.rejects(fixtureCore({ store }).getAdmissionSet(admissionSetId),
    /SHARED_SOURCE_ADMISSION_RELEASE_MISMATCH/);
  store.getAdmission = async id => ({ ...await getAdmission(id), admission_set_id: 'wrong' });
  await assert.rejects(fixtureCore({ store }).getAdmissionSet(admissionSetId),
    /SHARED_SOURCE_ADMISSION_ID_MISMATCH/);
  store.getAdmission = getAdmission;
  store.getDocument = async id => ({ ...await getDocument(id), document_id: 'wrong' });
  await assert.rejects(fixtureCore({ store }).getAdmissionSet(admissionSetId),
    /SHARED_SOURCE_DOCUMENT_ID_MISMATCH/);
  store.getDocument = async id => ({ ...await getDocument(id), transaction_id: 'foreign' });
  const foreignCore = fixtureCore({ store });
  await assert.rejects(foreignCore.getAdmissionSet(admissionSetId),
    /SHARED_SOURCE_DOCUMENT_TRANSACTION_MISMATCH/);
  assert.throws(() => foreignCore.attachSourceUnits(admissionSetId, [{
    source_unit_id: 'attacker-unit', document_id: documentId
  }]), /Unknown shared admission set/);
  assert.equal(typeof documentId, 'string');
});

test('custom store requires the complete asynchronous read contract before core construction', () => {
  const required = ['getTransaction', 'getDocumentByLocator', 'getLatestDocumentVersion',
    'writeBatch', 'getDocument', 'getAdmission'];
  for (const missing of required) {
    const store = asyncStore();
    delete store[missing];
    assert.throws(() => fixtureCore({ store }), /SHARED_SOURCE_CORE_STORE_INVALID/);
    assert.deepEqual(store.calls, []);
  }
});

test('Storylines recomputes stored-byte and source-map digests before projection', async () => {
  const sourceCore = fixtureCore();
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  await sourceCore.admitDealSources({ transaction_id: transactionId, sources: [sourceInput] });
  const packageDocument = [...sourceCore.store.documents.values()][0];
  const changed = JSON.parse(JSON.stringify(packageDocument));
  changed.canonical_utf8_base64 = Buffer.from('changed').toString('base64');
  assert.throws(() => projectDocument(changed), /SHARED_SOURCE_DOCUMENT_CONTENT_MISMATCH/);
});

test('persisted package bytes have bounded canonical base64 and source-map inflation', async () => {
  const sourceCore = fixtureCore();
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  await sourceCore.admitDealSources({ transaction_id: transactionId, sources: [sourceInput] });
  const document = [...sourceCore.store.documents.values()][0];
  const compressed = await compactInflationBomb();
  assert.ok(compressed.length < 128 * 1024);

  assert.throws(() => projectDocument({ ...document, canonical_utf8_base64: '!!!!' }),
    /SHARED_SOURCE_DOCUMENT_BASE64_INVALID/);
  assert.throws(() => projectDocument({ ...document,
    raw_byte_length: document.raw_byte_length + 1 }), /SHARED_SOURCE_DOCUMENT_CONTENT_MISMATCH/);
  assert.throws(() => projectDocument({ ...document,
    canonical_to_raw_source_map_base64: compressed.toString('base64'),
    source_map_compressed_sha256: sha256(compressed) }), /SHARED_SOURCE_DOCUMENT_SOURCE_MAP_TOO_LARGE/);
});

test('Storylines reaches the installed component hostile-fetch controls without creating an admission', async () => {
  const cases = [
    {
      code: 'UNAPPROVED_SEC_URL',
      source: { ...sourceInput, sec_url: 'https://example.com/not-sec' },
      options: { lookup: publicLookup, transport: async () => { throw new Error('must not fetch'); } }
    },
    {
      code: 'UNAPPROVED_SEC_URL',
      source: sourceInput,
      options: {
        lookup: publicLookup,
        transport: async () => new Response(null, {
          status: 302,
          headers: { location: 'https://example.com/redirect' }
        })
      }
    },
    {
      code: 'FORBIDDEN_DESTINATION',
      source: sourceInput,
      options: {
        lookup: async () => [{ address: '127.0.0.1', family: 4 }],
        transport: async () => { throw new Error('must not fetch'); }
      }
    },
    {
      code: 'RESPONSE_TOO_LARGE',
      source: sourceInput,
      options: {
        maxBytes: 100,
        lookup: publicLookup,
        transport: async () => new Response('x', {
          status: 200,
          headers: { 'content-type': 'text/html', 'content-length': '101' }
        })
      }
    },
    {
      code: 'CONTENT_TYPE_REJECTED',
      source: sourceInput,
      options: {
        lookup: publicLookup,
        transport: async () => new Response('pdf', {
          status: 200,
          headers: { 'content-type': 'application/pdf' }
        })
      }
    },
    {
      code: 'HTTP_STATUS_REJECTED',
      source: sourceInput,
      options: {
        lookup: publicLookup,
        transport: async () => new Response('missing', {
          status: 404,
          headers: { 'content-type': 'text/html' }
        })
      }
    }
  ];

  for (const item of cases) {
    const sourceCore = createReleasedSharedSourceCore({
      verificationMode: OFFLINE_VERIFICATION_MODE,
      ...item.options
    });
    const transactionId = await sourceCore.registerTransaction(transactionInput);
    const writesBefore = sourceCore.store.writeCount;
    await assert.rejects(
      sourceCore.admitDealSources({ transaction_id: transactionId, sources: [item.source] }),
      (error) => error.code === item.code
    );
    assert.equal(sourceCore.store.writeCount, writesBefore);
    assert.equal(sourceCore.store.documents.size, 0);
    assert.equal(sourceCore.store.admissions.size, 0);
  }
});
