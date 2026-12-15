'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const { resolveOrdinarySourceStructuralProfile,
  resolveOrdinarySourceStructuralProfileVersion }
  = require('../lib/storylines/ordinary-source-structural-profile');
const { getProcessStructuralRangeProfile }
  = require('../lib/storylines/process-structural-range-profiles');
const { projectDocument } = require('../lib/storylines/released-shared-source-core');
const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { createLocalSourceBundle, saveLocalSourceBundle, loadLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

test('unknown valid source content has no inherited structural profile', async () => {
  const fixture = await createBackgroundSourceFixture();
  const document = [...fixture.core.store.documents.values()][0];
  assert.throws(() => resolveOrdinarySourceStructuralProfile(document),
    { message: 'STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE' });
});

const supplementFile = path.resolve(__dirname, '..', '.extract-runs',
  'metsera-post-signing-supplement-source', 'preserved-shared-sec-source.json');

test('the exact Metsera supplement resolves only its pinned update profile',
  { skip: !fs.existsSync(supplementFile) }, (t) => {
    const saved = JSON.parse(fs.readFileSync(supplementFile));
    const document = saved.package_document;
    assert.equal(saved.transaction_id,
      '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a');
    assert.equal(saved.admission_set_id,
      'e9554023477fe3eb7456c0b98ddc237992e954619876bbb5561da4d23b4f0071');
    const profile = resolveOrdinarySourceStructuralProfileVersion(document, '1.0.0');
    assert.equal(profile.profile_id, 'metsera-post-signing-supplement-ranges');
    assert.equal(profile.document_id, document.document_id);
    assert.deepEqual(profile.ranges.map(range => range.scope_role),
      ['SUPPLEMENT_SIGNING_CONTEXT', 'SUPPLEMENT_UPDATE']);
    const collection = buildOrderedStructuralRangeCollection({ document: projectDocument(document),
      rawBytes: Buffer.from(document.exact_response_bytes_base64, 'base64'),
      canonicalBytes: Buffer.from(document.canonical_utf8_base64, 'base64'),
      selectionProfile: profile });
    const bundle = createLocalSourceBundle({ transactionId: saved.transaction_id,
      admissionSetId: saved.admission_set_id, packageDocument: document,
      sourceUnits: collection.source_units, orderedSection: collection.ordered_section });
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'metsera-supplement-bundle-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    saveLocalSourceBundle({ directory, bundle });
    const reopened = loadLocalSourceBundle({ directory });
    assert.equal(reopened.bundle.bundle_id, bundle.bundle_id);
    assert.equal(reopened.bundle.source_units.length, 47);
    assert.deepEqual(reopened.bundle.source_gaps, []);
    assert.deepEqual(reopened.bundle.ordered_section.ranges.map(range => range.scope_role),
      ['SUPPLEMENT_SIGNING_CONTEXT', 'SUPPLEMENT_UPDATE']);
    assert.equal(Object.hasOwn(reopened.bundle.ordered_section, 'whole_filing_complete'), false);
    assert.throws(() => resolveOrdinarySourceStructuralProfileVersion(document, '1.1.0'),
      { message: 'STRUCTURAL_RANGE_PROFILE_VERSION_NOT_AVAILABLE' });
    for (const mutate of [
      value => { value.sec_identity.source_role = 'MERGER_PROXY_DEFINITIVE'; },
      value => { value.sec_locator.accession_number = '0001193125-25-242494'; },
      value => { value.raw_sha256 = 'a'.repeat(64); }
    ]) {
      const changed = structuredClone(document);
      mutate(changed);
      assert.throws(() => resolveOrdinarySourceStructuralProfileVersion(changed, '1.0.0'));
    }
  });

for (const name of ['metsera-phase1c-process', 'secureworks-calibration-source']) {
  const file = path.resolve(__dirname, '..', '.extract-runs', name, 'local-source-bundle.json');
  test(`${name} exact recapture receives new bound ranges and a verifiable bundle`,
    { skip: !fs.existsSync(file) }, async t => {
      const legacyBytes = fs.readFileSync(file);
      const old = JSON.parse(legacyBytes).package_document;
      const original = getProcessStructuralRangeProfile(old.document_id);
      const originalJson = JSON.stringify(original);
      assert.equal(resolveOrdinarySourceStructuralProfile(old), original);
      const expanded = getProcessStructuralRangeProfile(old.document_id, '1.2.0');
      assert.equal(resolveOrdinarySourceStructuralProfileVersion(old, '1.2.0'), expanded);
      assert.throws(() => resolveOrdinarySourceStructuralProfileVersion(old, '9.9.9'),
        { message: 'STRUCTURAL_RANGE_PROFILE_VERSION_NOT_AVAILABLE' });
      assert.equal(resolveOrdinarySourceStructuralProfile(old, {
        profile_id: expanded.profile_id, version: expanded.version,
        profile_digest: expanded.profile_digest
      }), expanded);
      const otherDocumentId = old.document_id.startsWith('3d7aa015')
        ? 'a24a8acd78b412cd991fab6a10b68cea45371d9875f3b0bc5aa2a340c37e3ddf'
        : '3d7aa015e33327d27d15f8d0c2c2d25d96f28b6e7cd83f4c270f82a35dc96b0b';
      const crossDocument = getProcessStructuralRangeProfile(otherDocumentId, '1.2.0');
      for (const binding of [
        { profile_id: expanded.profile_id, version: '9.9.9', profile_digest: expanded.profile_digest },
        { profile_id: expanded.profile_id, version: expanded.version, profile_digest: 'f'.repeat(64) },
        { profile_id: 'other-profile', version: expanded.version, profile_digest: expanded.profile_digest },
        { profile_id: crossDocument.profile_id, version: crossDocument.version,
          profile_digest: crossDocument.profile_digest }
      ]) assert.throws(() => resolveOrdinarySourceStructuralProfile(old, binding),
        { message: 'STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE' });
      const rawBytes = Buffer.from(old.exact_response_bytes_base64, 'base64');
      const store = new MemoryStore();
      let fetches = 0;
      const core = createSharedSourceCore({ store,
        clock: () => new Date('2026-09-06T20:00:00.000Z'),
        lookup: async () => [{ address: '23.62.25.91', family: 4 }],
        transport: async () => {
          fetches += 1;
          return new Response(rawBytes, { status: 200, headers: old.response_metadata.headers });
        } });
      const transactionId = await core.registerTransaction({
        target_identity: old.sec_identity.issuer_cik,
        transaction_anchor: { issuer_cik: old.sec_identity.issuer_cik,
          accession_number: old.sec_identity.accession_number,
          document_role: old.sec_identity.source_role }, announced_transaction_ordinal: 0 });
      const admissionId = await core.admitDealSources({ transaction_id: transactionId,
        sources: [{ sec_url: old.validated_final_url, source_role: old.sec_identity.source_role }] });
      const saved = [...store.documents.values()][0];
      assert.notEqual(saved.document_id, old.document_id);
      for (const field of ['raw_sha256', 'canonical_sha256', 'source_map_digest']) {
        assert.equal(saved[field], old[field]);
      }
      const capturedBytes = JSON.stringify(saved);
      const profile = resolveOrdinarySourceStructuralProfile(saved);
      assert.equal(JSON.stringify(saved), capturedBytes);
      assert.equal(profile.document_id, saved.document_id);
      assert.notEqual(profile.profile_id, original.profile_id);
      assert.notEqual(profile.profile_digest, original.profile_digest);
      assert.equal(profile.version, original.version);
      assert.deepEqual(profile.ranges, original.ranges);
      assert.deepEqual(profile.exclusions, original.exclusions);
      const recaptureProfileId = contentId('recapture-structural-range-profile', {
        template_profile_digest: expanded.profile_digest,
        document_id: saved.document_id
      });
      const { profile_digest: omitted, ...expandedBody } = expanded;
      const reboundBody = { ...structuredClone(expandedBody),
        profile_id: recaptureProfileId, document_id: saved.document_id };
      const reboundExpanded = resolveOrdinarySourceStructuralProfile(saved, {
        profile_id: recaptureProfileId,
        version: expanded.version,
        profile_digest: contentId('structural-range-selection-profile', reboundBody)
      });
      assert.deepEqual(resolveOrdinarySourceStructuralProfileVersion(saved, '1.2.0'),
        reboundExpanded);
      assert.equal(reboundExpanded.version, '1.2.0');
      assert.equal(Object.isFrozen(profile.ranges), true);
      const collection = buildOrderedStructuralRangeCollection({ document: projectDocument(saved),
        rawBytes, canonicalBytes: Buffer.from(saved.canonical_utf8_base64, 'base64'), selectionProfile: profile });
      const bundle = createLocalSourceBundle({ transactionId, admissionSetId: admissionId,
        packageDocument: saved, sourceUnits: collection.source_units, orderedSection: collection.ordered_section });
      assert.equal(bundle.package_document.document_id, saved.document_id);
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-source-recapture-'));
      t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
      saveLocalSourceBundle({ directory, bundle });
      const reopened = loadLocalSourceBundle({ directory });
      assert.equal(reopened.bundle.bundle_id, bundle.bundle_id);
      assert.equal(reopened.readRawBytes().equals(rawBytes), true);
      assert.equal(fetches, 1);
      assert.equal(JSON.stringify(original), originalJson);
      assert.equal(fs.readFileSync(file).equals(legacyBytes), true);
      for (const mutate of [
        value => { value.sec_identity.source_role = 'OTHER'; },
        value => { value.sec_identity.issuer_cik = '0000000001'; },
        value => { value.sec_locator.document_name = 'other.htm'; },
        value => { value.validated_final_url += '?changed'; },
        value => { value.source_map_digest = 'a'.repeat(64); },
        value => { value.source_map_compressed_sha256 = 'a'.repeat(64); },
        value => { value.canonical_to_raw_source_map_base64 = 'AAAA'; },
        value => { value.raw_sha256 = 'a'.repeat(64); }
      ]) {
        const changed = structuredClone(saved);
        mutate(changed);
        assert.throws(() => resolveOrdinarySourceStructuralProfile(changed));
      }
    });
}
