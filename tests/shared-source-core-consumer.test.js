const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fixture = require('@precedent-machine/shared-source-core/fixtures/metsera');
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

function fixtureCore() {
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
    })
  });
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

test('Storylines recomputes stored-byte and source-map digests before projection', async () => {
  const sourceCore = fixtureCore();
  const transactionId = await sourceCore.registerTransaction(transactionInput);
  await sourceCore.admitDealSources({ transaction_id: transactionId, sources: [sourceInput] });
  const packageDocument = [...sourceCore.store.documents.values()][0];
  const changed = JSON.parse(JSON.stringify(packageDocument));
  changed.canonical_utf8_base64 = Buffer.from('changed').toString('base64');
  assert.throws(() => projectDocument(changed), /SHARED_SOURCE_DOCUMENT_CONTENT_MISMATCH/);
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
