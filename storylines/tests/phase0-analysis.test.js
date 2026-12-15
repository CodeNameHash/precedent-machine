const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const {
  ADMITTED_SOURCE_PROVENANCE_FIELDS,
  bindSharedSourceCore,
  unavailableSharedSourceCore
} = require('../lib/storylines/shared-source-core-adapter');
const { createStorylineAnalysis } = require('../lib/storylines/phase0-analysis');
const { readLegacyCharacterSpan } = require('../lib/storylines/legacy-coordinate-adapter');
const { charRangeToByteRange, convertUnitRange, sha256, sliceUtf8 } = require('../lib/storylines/utf8-coordinates');
const {
  PACKAGE_SCHEMA_VERSION,
  createModuleReleaseRef,
  inspectDealTermsAvailability
} = require('../lib/storylines/deal-terms-adapter');

function fakeSharedCore() {
  const text = 'Before\nMetsera’s board reviewed the Background.\nAfter';
  const bytes = Buffer.from(text, 'utf8');
  const start = Buffer.byteLength('Before\n', 'utf8');
  const end = start + Buffer.byteLength('Metsera’s board reviewed the Background.', 'utf8');
  const document = {
    document_id: 'sec-document:test',
    admitted_source_id: 'admitted-source:test',
    requested_sec_url: 'https://www.sec.gov/Archives/edgar/data/2038397/test.htm',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/2038397/test.htm',
    retrieval_headers: {
      'content-type': 'text/html; charset=utf-8',
      etag: '"metsera-test"'
    },
    retrieved_at: '2026-09-04T12:00:00.000Z',
    raw_sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    canonical_sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    canonical_byte_derivation: 'identity-utf8/test',
    source_map: [{ raw_start_byte: 0, canonical_start_byte: 0, byte_length: bytes.length }],
    shared_component_version: 'shared-source-core/test',
    component_code_digest: 'a'.repeat(64),
    canonicalisation_profile_version: 'identity/test'
  };
  return bindSharedSourceCore({
    componentVersion: document.shared_component_version,
    componentCodeDigest: document.component_code_digest,
    canonicalisationProfileVersion: document.canonicalisation_profile_version,
    registerTransaction() {},
    admitDealSources() {},
    async getAdmissionSet(id) {
      assert.equal(id, 'admission-set:test');
      return {
        admission_set_id: id,
        transaction_id: 'transaction:metsera',
        documents: [{
          ...document,
          retrieval_headers: { ...document.retrieval_headers },
          source_map: document.source_map.map((entry) => ({ ...entry }))
        }],
        source_units: [{
          source_unit_id: 'source-unit:background',
          document_id: document.document_id,
          start_byte: start,
          end_byte: end,
          text_sha256: sha256(bytes.subarray(start, end)),
          text: bytes.subarray(start, end).toString('utf8')
        }],
        source_gaps: []
      };
    },
    async readCanonicalBytes() {
      return bytes;
    }
  });
}

test('Phase 0 analysis creates an immutable exact-byte snapshot without facts or model calls', async () => {
  const analysis = createStorylineAnalysis({ sourceCore: fakeSharedCore() });
  const input = {
    transaction_id: 'transaction:metsera',
    admission_set_id: 'admission-set:test',
    extraction_profile_id: 'phase0-no-extraction',
    idempotency_key: 'metsera-phase0'
  };
  const started = await analysis.startStorylineAnalysis(input);

  assert.deepEqual(analysis.getStorylineAnalysis(started.analysis_run_id), { status: 'queued' });
  const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  assert.deepEqual(analysis.getStorylineAnalysis(started.analysis_run_id), {
    status: 'ready',
    analysis_snapshot_id: completed.analysis_snapshot_id
  });

  const snapshot = analysis.store.getSnapshot(completed.analysis_snapshot_id);
  assert.equal(snapshot.status, 'completed');
  assert.equal(snapshot.coverage.status, 'NOT_RUN');
  assert.equal(snapshot.trust_envelope.source_examination_state, 'NOT_EXAMINED');
  assert.deepEqual(snapshot.factual_output, []);
  assert.deepEqual(snapshot.candidates, []);
  assert.deepEqual(snapshot.model_runs, []);
  assert.equal(snapshot.source_units[0].text, 'Metsera’s board reviewed the Background.');
  assert.deepEqual(snapshot.documents[0], {
    document_id: 'sec-document:test',
    admitted_source_id: 'admitted-source:test',
    requested_sec_url: 'https://www.sec.gov/Archives/edgar/data/2038397/test.htm',
    validated_final_url: 'https://www.sec.gov/Archives/edgar/data/2038397/test.htm',
    retrieval_headers: {
      'content-type': 'text/html; charset=utf-8',
      etag: '"metsera-test"'
    },
    retrieved_at: '2026-09-04T12:00:00.000Z',
    raw_sha256: crypto.createHash('sha256').update(Buffer.from('Before\nMetsera’s board reviewed the Background.\nAfter')).digest('hex'),
    canonical_sha256: crypto.createHash('sha256').update(Buffer.from('Before\nMetsera’s board reviewed the Background.\nAfter')).digest('hex'),
    canonical_byte_derivation: 'identity-utf8/test',
    source_map: [{
      raw_start_byte: 0,
      canonical_start_byte: 0,
      byte_length: Buffer.byteLength('Before\nMetsera’s board reviewed the Background.\nAfter')
    }],
    shared_component_version: 'shared-source-core/test',
    component_code_digest: 'a'.repeat(64),
    canonicalisation_profile_version: 'identity/test'
  });
  snapshot.documents[0].retrieval_headers.etag = 'changed-after-read';
  snapshot.documents[0].source_map[0].canonical_start_byte = 42;
  assert.equal(
    analysis.store.getSnapshot(completed.analysis_snapshot_id).documents[0].retrieval_headers.etag,
    '"metsera-test"'
  );
  assert.equal(
    analysis.store.getSnapshot(completed.analysis_snapshot_id).documents[0].source_map[0].canonical_start_byte,
    0
  );

  await assert.rejects(
    analysis.startStorylineAnalysis({ ...input, transaction_id: 'transaction:other' }),
    /IDEMPOTENCY_KEY_CONFLICT/
  );
});

test('analysis refuses to run without the released shared component', () => {
  assert.throws(
    () => createStorylineAnalysis({ sourceCore: unavailableSharedSourceCore() }),
    /Shared Source Core unavailable/
  );
});

test('shared component binding validates its digest and owns the ready state', () => {
  const component = fakeSharedCore();

  assert.throws(
    () => bindSharedSourceCore({ ...component, componentCodeDigest: 'not-a-sha256' }),
    /componentCodeDigest must be a SHA-256 digest/
  );

  const bound = bindSharedSourceCore({ ...component, state: 'UNAVAILABLE' });
  assert.equal(bound.state, 'READY');
});

test('one UTF-8 owner converts local and legacy coordinates and re-slices exact bytes', () => {
  const text = 'A £5 bid for Metsera’s shares';
  const charStart = text.indexOf('£');
  const charEnd = text.length;
  const byteRange = charRangeToByteRange(text, charStart, charEnd);
  const exact = sliceUtf8(text, byteRange.startByte, byteRange.endByte);
  const local = convertUnitRange({
    canonicalBytes: Buffer.from(text),
    unitStartByte: byteRange.startByte,
    unitEndByte: byteRange.endByte,
    localStartByte: 0,
    localEndByte: byteRange.endByte - byteRange.startByte,
    expectedText: exact.text
  });
  const legacy = readLegacyCharacterSpan({
    canonicalText: text,
    charStart,
    charEnd,
    expectedText: exact.text
  });

  assert.equal(exact.text, '£5 bid for Metsera’s shares');
  assert.equal(local.sha256, exact.sha256);
  assert.equal(legacy.startByte, byteRange.startByte);
  assert.equal(legacy.compatibilityMode, 'LEGACY_UTF16_CHARACTER_OFFSETS');
  assert.throws(() => sliceUtf8('£', 1, 2), /splits a UTF-8 code point/);
  assert.throws(() => convertUnitRange({
    canonicalBytes: Buffer.from(text),
    unitStartByte: byteRange.startByte,
    unitEndByte: byteRange.endByte,
    localStartByte: 0,
    localEndByte: byteRange.endByte - byteRange.startByte + 1
  }), /escapes its source unit/);
});

test('analysis rejects unknown and duplicate admission identities', async () => {
  const base = fakeSharedCore();
  const cases = [
    {
      expected: /ADMISSION_SET_ID_MISMATCH/,
      mutate(admission) { admission.admission_set_id = 'admission-set:other'; }
    },
    {
      expected: /SOURCE_UNIT_DOCUMENT_NOT_ADMITTED/,
      mutate(admission) { admission.source_units[0].document_id = 'document:unknown'; }
    },
    {
      expected: /DUPLICATE_ADMISSION_DOCUMENT_ID/,
      mutate(admission) { admission.documents.push({ ...admission.documents[0], admitted_source_id: 'source:two' }); }
    },
    {
      expected: /DUPLICATE_SOURCE_UNIT_ID/,
      mutate(admission) { admission.source_units.push({ ...admission.source_units[0] }); }
    },
    {
      expected: /ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH/,
      mutate(admission) { admission.documents[0].component_code_digest = 'b'.repeat(64); }
    }
  ];

  for (const [index, item] of cases.entries()) {
    const sourceCore = bindSharedSourceCore({
      ...base,
      async getAdmissionSet(id) {
        const admission = await base.getAdmissionSet(id);
        item.mutate(admission);
        return admission;
      }
    });
    const analysis = createStorylineAnalysis({ sourceCore });
    const started = await analysis.startStorylineAnalysis({
      transaction_id: 'transaction:metsera',
      admission_set_id: 'admission-set:test',
      extraction_profile_id: 'phase0-no-extraction',
      idempotency_key: `hostile-${index}`
    });
    await assert.rejects(analysis.resumeStorylineAnalysis(started.analysis_run_id), item.expected);
    assert.equal(analysis.getStorylineAnalysis(started.analysis_run_id).status, 'failed');
    assert.equal(analysis.store.getRun(started.analysis_run_id).analysis_snapshot_id, null);
  }
});

test('analysis rejects missing or invalid admitted-source provenance', async () => {
  const cases = ADMITTED_SOURCE_PROVENANCE_FIELDS.map((field) => ({
    expected: new RegExp(`ADMISSION_PROVENANCE_MISSING_FIELD:${field}`),
    mutate(admission) { delete admission.documents[0][field]; }
  }));
  cases.push(
    {
      expected: /ADMISSION_PROVENANCE_INVALID_FIELD:raw_sha256/,
      mutate(admission) { admission.documents[0].raw_sha256 = 'not-a-digest'; }
    },
    {
      expected: /ADMISSION_PROVENANCE_INVALID_FIELD:retrieval_headers/,
      mutate(admission) { admission.documents[0].retrieval_headers = {}; }
    },
    {
      expected: /ADMISSION_PROVENANCE_INVALID_FIELD:source_map/,
      mutate(admission) { admission.documents[0].source_map = []; }
    },
    {
      expected: /ADMISSION_PROVENANCE_INVALID_FIELD:source_map/,
      mutate(admission) { admission.documents[0].source_map = {}; }
    },
    {
      expected: /ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH/,
      mutate(admission) { admission.documents[0].canonicalisation_profile_version = 'other-profile'; }
    }
  );

  for (const [index, item] of cases.entries()) {
    const base = fakeSharedCore();
    const sourceCore = bindSharedSourceCore({
      ...base,
      async getAdmissionSet(id) {
        const admission = await base.getAdmissionSet(id);
        item.mutate(admission);
        return admission;
      }
    });
    const analysis = createStorylineAnalysis({ sourceCore });
    const started = await analysis.startStorylineAnalysis({
      transaction_id: 'transaction:metsera',
      admission_set_id: 'admission-set:test',
      extraction_profile_id: 'phase0-no-extraction',
      idempotency_key: `provenance-hostile-${index}`
    });
    await assert.rejects(analysis.resumeStorylineAnalysis(started.analysis_run_id), item.expected);
    assert.equal(analysis.getStorylineAnalysis(started.analysis_run_id).status, 'failed');
    assert.equal(analysis.store.getRun(started.analysis_run_id).analysis_snapshot_id, null);
  }
});

test('Deal Terms remains unavailable until a complete released 1.2.0 bundle exists', () => {
  const unavailable = inspectDealTermsAvailability(null);
  assert.equal(unavailable.state, 'UNAVAILABLE');
  assert.equal(unavailable.package_schema_version, PACKAGE_SCHEMA_VERSION);
  assert.equal(unavailable.module_release_ref, null);

  const incomplete = inspectDealTermsAvailability({ package_schema_version: '1.2.0' });
  assert.equal(incomplete.state, 'UNAVAILABLE');
  assert.equal(incomplete.reason, 'BUNDLE_NOT_RELEASED');

  assert.deepEqual(createModuleReleaseRef({
    transaction_id: 'transaction:metsera',
    external_release_id: 'deal-terms-release:test',
    contract_version: '1.2.0'
  }), {
    transaction_id: 'transaction:metsera',
    module_kind: 'DEAL_TERMS',
    external_release_id: 'deal-terms-release:test',
    contract_version: '1.2.0'
  });
});
