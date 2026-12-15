'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { createStructuralRangeProjector }
  = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, loadLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { ORDINARY_SOURCE_PREPARATION_POLICY, resolveOrdinarySourcePreparation }
  = require('../lib/storylines/ordinary-source-preparation-policy');
const { resolveOrdinarySourceStructuralProfileVersion }
  = require('../lib/storylines/ordinary-source-structural-profile');
const { QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE }
  = require('../lib/storylines/process-structural-range-profiles');
const { OFFLINE_VERIFICATION_MODE, createReleasedSharedSourceCore, projectDocument }
  = require('../lib/storylines/released-shared-source-core');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createBackgroundSourceFixture }
  = require('./helpers/background-section-structure-fixture');

const TRANSACTION_INPUT = Object.freeze({
  target_identity: '0001577368',
  transaction_anchor: Object.freeze({
    issuer_cik: '0001577368',
    accession_number: '0001104659-21-077790',
    document_role: 'MERGER_AGREEMENT'
  }),
  announced_transaction_ordinal: 0
});
const EXPECTED_TRANSACTION_ID
  = '45362c30ac48292dc103365c0e733f88110a55a99de22b5c8043b00888e63117';
const EXPECTED_ADMISSION_ID
  = '2e010b4452b68d9a8d89a113b36095feaf05769b35cb5ce10d5fe28f041a8a59';
const SUPPLEMENT_DOCUMENT_ID
  = '9b1213aa2eb2374e3a425107da5e792d58f0c4bf64222785f1d81328be92ea46';
const CAPTURE_DIRECTORY = path.resolve(__dirname, '..', '.extract-runs',
  'qts-blackstone-2021-evaluation-first-pass-source-v1');
const SUPPLEMENT_RECORD = path.join(CAPTURE_DIRECTORY, 'records',
  `${SUPPLEMENT_DOCUMENT_ID}.json`);

function reSignProfile(value) {
  const body = structuredClone(value);
  delete body.profile_digest;
  return { ...body, profile_digest: contentId('structural-range-selection-profile', body) };
}

test('QTS supplement profile is one immutable Background amendment range', () => {
  assert.equal(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.profile_id,
    'qts-background-supplement-ranges');
  assert.equal(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.version, '1.2.0');
  assert.equal(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.document_id, SUPPLEMENT_DOCUMENT_ID);
  assert.deepEqual(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.ranges.map(range => ({
    range_key: range.range_key,
    scope_role: range.scope_role,
    start_byte: range.start_byte,
    end_byte: range.end_byte,
    boundary_kind: range.start_boundary.boundary_kind
  })), [{
    range_key: 'BACKGROUND_AMENDMENT',
    scope_role: 'SUPPLEMENT_UPDATE',
    start_byte: 6526,
    end_byte: 7166,
    boundary_kind: 'PROSE_BLOCK'
  }]);
  assert.deepEqual(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.exclusions, []);
  assert.equal(Object.isFrozen(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE), true);
  assert.equal(Object.isFrozen(QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE.ranges), true);
});

test('only supplement updates can use an exact validated prose start', async () => {
  const fixture = await createBackgroundSourceFixture();
  const startByte = fixture.canonicalBytes.indexOf(
    Buffer.from('On 3 September, Café Alpha made an initial approach.', 'utf8'));
  const endByte = fixture.canonicalBytes.indexOf(
    Buffer.from('Recommendation of the Board', 'utf8'));
  assert.ok(startByte > 0 && endByte > startByte);
  const projector = createStructuralRangeProjector(fixture);
  const body = {
    schema: 'storylines-structural-range-selection/1.1.0',
    profile_id: 'synthetic-supplement-update',
    version: '1.2.0',
    document_id: fixture.document.document_id,
    ranges: [{
      range_key: 'SUPPLEMENT_UPDATE',
      scope_role: 'SUPPLEMENT_UPDATE',
      start_byte: startByte,
      end_byte: endByte,
      text_sha256: crypto.createHash('sha256')
        .update(fixture.canonicalBytes.subarray(startByte, endByte)).digest('hex'),
      start_boundary: projector.rangeBoundaryAt(startByte),
      end_boundary: projector.rangeBoundaryAt(endByte)
    }],
    exclusions: []
  };
  const profile = reSignProfile(body);
  assert.equal(profile.ranges[0].start_boundary.boundary_kind, 'PROSE_BLOCK');
  assert.doesNotThrow(() => buildOrderedStructuralRangeCollection({
    document: fixture.document, rawBytes: fixture.rawBytes,
    canonicalBytes: fixture.canonicalBytes, selectionProfile: profile
  }));

  const wrongRole = structuredClone(profile);
  wrongRole.ranges[0].scope_role = 'BACKGROUND';
  assert.throws(() => buildOrderedStructuralRangeCollection({
    document: fixture.document, rawBytes: fixture.rawBytes,
    canonicalBytes: fixture.canonicalBytes, selectionProfile: reSignProfile(wrongRole)
  }), { message: 'STRUCTURAL_RANGE_PROFILE_BOUNDARY_INVALID' });
  const wrongBoundary = structuredClone(profile);
  wrongBoundary.ranges[0].start_boundary.raw_start_byte += 1;
  assert.throws(() => buildOrderedStructuralRangeCollection({
    document: fixture.document, rawBytes: fixture.rawBytes,
    canonicalBytes: fixture.canonicalBytes, selectionProfile: reSignProfile(wrongBoundary)
  }), { message: 'STRUCTURAL_RANGE_PROFILE_BOUNDARY_MISMATCH' });
  const wrongHash = structuredClone(profile);
  wrongHash.ranges[0].text_sha256 = 'a'.repeat(64);
  assert.throws(() => buildOrderedStructuralRangeCollection({
    document: fixture.document, rawBytes: fixture.rawBytes,
    canonicalBytes: fixture.canonicalBytes, selectionProfile: reSignProfile(wrongHash)
  }), { message: 'STRUCTURAL_RANGE_PROFILE_BYTES_MISMATCH' });
});

test('exact saved QTS supplement prepares three units and cold-reopens without transport',
  { skip: !fs.existsSync(SUPPLEMENT_RECORD) }, async t => {
    const packageDocument = JSON.parse(fs.readFileSync(SUPPLEMENT_RECORD, 'utf8'));
    const rawBytes = Buffer.from(packageDocument.exact_response_bytes_base64, 'base64');
    const canonicalBytes = Buffer.from(packageDocument.canonical_utf8_base64, 'base64');
    let activeDocument = null;
    let offlineReads = 0;
    const core = createReleasedSharedSourceCore({
      verificationMode: OFFLINE_VERIFICATION_MODE,
      lookup: async () => [{ address: '23.62.25.91', family: 4 }],
      clock: () => new Date(activeDocument.response_metadata.retrieved_at),
      transport: async url => {
        assert.equal(url, packageDocument.requested_url);
        activeDocument = packageDocument;
        offlineReads += 1;
        return new Response(rawBytes, { status: packageDocument.response_metadata.status,
          headers: packageDocument.response_metadata.headers });
      }
    });
    const transactionId = await core.registerTransaction(TRANSACTION_INPUT);
    const admissionSetId = await core.admitDealSources({ transaction_id: transactionId,
      sources: [{ sec_url: packageDocument.requested_url,
        source_role: packageDocument.sec_identity.source_role }] });
    const admission = await core.getAdmissionSet(admissionSetId);
    assert.equal(transactionId, EXPECTED_TRANSACTION_ID);
    assert.equal(admissionSetId, EXPECTED_ADMISSION_ID);
    assert.equal(admission.documents[0].document_id, SUPPLEMENT_DOCUMENT_ID);
    assert.equal(offlineReads, 1);

    const profile = resolveOrdinarySourceStructuralProfileVersion(packageDocument, '1.2.0');
    assert.equal(profile, QTS_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE);
    assert.deepEqual(resolveOrdinarySourcePreparation({ package_document: packageDocument,
      source_policy: ORDINARY_SOURCE_PREPARATION_POLICY.identity }), {
      kind: 'STRUCTURAL_PROFILE', selection_profile: profile
    });
    const collection = buildOrderedStructuralRangeCollection({
      document: projectDocument(packageDocument), rawBytes, canonicalBytes,
      selectionProfile: profile
    });
    assert.equal(collection.ordered_section.start_byte, 6526);
    assert.equal(collection.ordered_section.end_byte, 7166);
    assert.deepEqual(collection.ordered_section.ranges.map(range => range.scope_role),
      ['SUPPLEMENT_UPDATE']);
    assert.deepEqual(collection.ordered_section.exclusions, []);
    assert.equal(collection.source_units.length, 3);
    assert.deepEqual(collection.source_units.map(unit => [unit.start_byte, unit.end_byte]), [
      [6526, 6653], [6654, 6734], [6735, 7165]
    ]);
    assert.equal(collection.source_units.some(unit => unit.text === '2'), false);

    const bundle = createLocalSourceBundle({ transactionId, admissionSetId,
      packageDocument, sourceUnits: collection.source_units,
      orderedSection: collection.ordered_section });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qts-supplement-source-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    saveLocalSourceBundle({ directory, bundle });
    const reopened = loadLocalSourceBundle({ directory });
    assert.deepEqual(reopened.bundle, bundle);
    assert.equal(reopened.readRawBytes().equals(rawBytes), true);
    assert.equal(reopened.readCanonicalBytes().equals(canonicalBytes), true);
    assert.equal(offlineReads, 1);

    for (const mutate of [
      value => { value.sec_identity.source_role = 'MERGER_PROXY_DEFINITIVE'; },
      value => { value.validated_final_url += '?changed'; },
      value => { value.raw_sha256 = 'a'.repeat(64); },
      value => { value.canonical_sha256 = 'b'.repeat(64); },
      value => { value.source_map_digest = 'c'.repeat(64); }
    ]) {
      const changed = structuredClone(packageDocument);
      mutate(changed);
      assert.throws(() => resolveOrdinarySourceStructuralProfileVersion(changed, '1.2.0'));
    }
  });
