'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const { resolveOrdinarySourceStructuralProfile }
  = require('../lib/storylines/ordinary-source-structural-profile');
const { getProcessStructuralRangeProfile }
  = require('../lib/storylines/process-structural-range-profiles');
const { projectDocument } = require('../lib/storylines/released-shared-source-core');
const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { createLocalSourceBundle, saveLocalSourceBundle, loadLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

test('unknown valid source content has no inherited structural profile', async () => {
  const fixture = await createBackgroundSourceFixture();
  const document = [...fixture.core.store.documents.values()][0];
  assert.throws(() => resolveOrdinarySourceStructuralProfile(document),
    { message: 'STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE' });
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
      const profile = resolveOrdinarySourceStructuralProfile(saved);
      assert.equal(profile.document_id, saved.document_id);
      assert.notEqual(profile.profile_id, original.profile_id);
      assert.notEqual(profile.profile_digest, original.profile_digest);
      assert.equal(profile.version, original.version);
      assert.deepEqual(profile.ranges, original.ranges);
      assert.deepEqual(profile.exclusions, original.exclusions);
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
        value => { value.raw_sha256 = 'a'.repeat(64); }
      ]) {
        const changed = structuredClone(saved);
        mutate(changed);
        assert.throws(() => resolveOrdinarySourceStructuralProfile(changed));
      }
    });
}
