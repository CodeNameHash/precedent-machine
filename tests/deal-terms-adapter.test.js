const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  bundleIdentity,
  resolveDealTermsProductState,
  verifyDealTermsPackage,
  verifyReleasedBundle
} = require('../lib/storylines/deal-terms-adapter');

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function write(root, relativePath, content) {
  const file = path.join(root, relativePath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return { path: relativePath, sha256: digest(Buffer.from(content)) };
}

async function makeBundle() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deal-terms-bundle-'));
  const verifier = `
import fs from 'node:fs';
import path from 'node:path';
const manifest = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'manifest.json'), 'utf8'));
if (manifest.pass !== true) process.exit(1);
console.log('PASS offline fixture');
`;
  const schema = await write(root, 'deal-terms-package.schema.json', '{"version":"1.2.0"}\n');
  const verifierMember = await write(root, 'verify.mjs', verifier);
  const exampleManifest = await write(root, 'example-one-deal-package/manifest.json', JSON.stringify({ pass: true }));
  const pin = {
    state: 'RELEASED',
    package_schema_version: '1.2.0',
    producer_commit: '1'.repeat(40),
    members: {
      schema,
      verifier: verifierMember,
      example_manifest: exampleManifest
    }
  };
  pin.release_bundle_digest = bundleIdentity(pin);
  return { root, pin, verifier };
}

async function makePackage(verifier, {
  pass = true,
  releaseState = 'PUBLIC',
  isPublic = true,
  transactionId = '2'.repeat(64),
  documentCount = 1
} = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deal-terms-package-'));
  const deals = [];
  const expectedTransactions = {};
  await write(root, 'verify.mjs', verifier);
  for (let index = 0; index < documentCount; index += 1) {
    const dealKey = String(5 + index).repeat(64);
    const dealPath = `deals/deal-${index}.json`;
    await write(root, dealPath, JSON.stringify({ transaction_id: transactionId }));
    deals.push({ deal_key: dealKey, path: dealPath });
    expectedTransactions[dealKey] = transactionId;
  }
  await write(root, 'manifest.json', JSON.stringify({
    pass,
    package_schema_version: '1.2.0',
    release_manifest_id: '3'.repeat(64),
    production_release_id: '4'.repeat(64),
    release_state: releaseState,
    public: isPublic,
    deals
  }));
  return { root, deals, expectedTransactions, transactionId };
}

test('Deal Terms adapter verifies the immutable bundle and package offline', async (t) => {
  const bundle = await makeBundle();
  const packageFixture = await makePackage(bundle.verifier);
  t.after(async () => {
    await fs.rm(bundle.root, { recursive: true, force: true });
    await fs.rm(packageFixture.root, { recursive: true, force: true });
  });

  const verification = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: packageFixture.root,
    pin: bundle.pin,
    expectedTransactions: packageFixture.expectedTransactions
  });
  const product = resolveDealTermsProductState(verification);

  assert.equal(verification.verification_state, 'VERIFIED');
  assert.equal(product.state, 'AVAILABLE');
  assert.equal(product.package_schema_version, '1.2.0');
  assert.equal(product.module_release_refs[0].transaction_id, '2'.repeat(64));
});

test('Deal Terms adapter refuses changed same-version bytes and verifier failures', async (t) => {
  const bundle = await makeBundle();
  const changedBundle = await makeBundle();
  const changedVerifierPackage = await makePackage(`${bundle.verifier}\n// changed`);
  const failingPackage = await makePackage(bundle.verifier, { pass: false });
  t.after(async () => {
    for (const root of [bundle.root, changedBundle.root, changedVerifierPackage.root, failingPackage.root]) {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  await fs.writeFile(path.join(changedBundle.root, 'deal-terms-package.schema.json'), '{"version":"1.2.0","changed":true}\n');
  const changed = await verifyReleasedBundle(changedBundle.root, changedBundle.pin);
  assert.equal(changed.state, 'UNAVAILABLE');
  assert.match(changed.reason, /BUNDLE_MEMBER_DIGEST_MISMATCH/);

  const sameVersionDifferentVerifier = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: changedVerifierPackage.root,
    pin: bundle.pin,
    expectedTransactions: changedVerifierPackage.expectedTransactions
  });
  assert.equal(sameVersionDifferentVerifier.state, 'UNAVAILABLE');
  assert.equal(sameVersionDifferentVerifier.reason, 'SAME_VERSION_VERIFIER_BYTES_CHANGED');

  const verifierFailed = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: failingPackage.root,
    pin: bundle.pin,
    expectedTransactions: failingPackage.expectedTransactions
  });
  assert.equal(verifierFailed.state, 'UNAVAILABLE');
  assert.match(verifierFailed.reason, /DEAL_TERMS_OFFLINE_VERIFIER_FAILED/);
});

test('Deal Terms product stays unavailable for verified non-public packages and rejects bad mappings', async (t) => {
  const bundle = await makeBundle();
  const internalPackage = await makePackage(bundle.verifier, {
    releaseState: 'REVIEW_ONLY_INTERNAL',
    isPublic: false
  });
  t.after(async () => {
    await fs.rm(bundle.root, { recursive: true, force: true });
    await fs.rm(internalPackage.root, { recursive: true, force: true });
  });

  const verifiedInternal = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: internalPackage.root,
    pin: bundle.pin,
    expectedTransactions: internalPackage.expectedTransactions
  });
  assert.equal(verifiedInternal.verification_state, 'VERIFIED');
  assert.equal(resolveDealTermsProductState(verifiedInternal).state, 'UNAVAILABLE');
  assert.equal(resolveDealTermsProductState(verifiedInternal).reason, 'DEAL_TERMS_PACKAGE_NOT_PUBLIC');

  const noMapping = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: internalPackage.root,
    pin: bundle.pin
  });
  assert.equal(noMapping.reason, 'EXPECTED_TRANSACTION_MAPPING_REQUIRED');

  const mismatch = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: internalPackage.root,
    pin: bundle.pin,
    expectedTransactions: { [internalPackage.deals[0].deal_key]: '6'.repeat(64) }
  });
  assert.match(mismatch.reason, /TRANSACTION_ID_MAPPING_MISMATCH/);
});

test('Deal Terms adapter accepts two documents for one mapped transaction and emits one module reference', async (t) => {
  const bundle = await makeBundle();
  const packageFixture = await makePackage(bundle.verifier, { documentCount: 2 });
  t.after(async () => {
    await fs.rm(bundle.root, { recursive: true, force: true });
    await fs.rm(packageFixture.root, { recursive: true, force: true });
  });

  const verification = await verifyDealTermsPackage({
    bundleRoot: bundle.root,
    packageRoot: packageFixture.root,
    pin: bundle.pin,
    expectedTransactions: packageFixture.expectedTransactions
  });

  assert.equal(verification.verification_state, 'VERIFIED');
  assert.equal(verification.module_release_refs.length, 1);
  assert.equal(verification.module_release_refs[0].transaction_id, packageFixture.transactionId);
});

test('Deal Terms adapter rejects bundle members that are symlinks outside the bundle', async (t) => {
  const bundle = await makeBundle();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'deal-terms-outside-'));
  const outsideSchema = path.join(outside, 'schema.json');
  await fs.writeFile(outsideSchema, '{"version":"1.2.0"}\n');
  await fs.unlink(path.join(bundle.root, 'deal-terms-package.schema.json'));
  await fs.symlink(outsideSchema, path.join(bundle.root, 'deal-terms-package.schema.json'));
  t.after(async () => {
    await fs.rm(bundle.root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });

  const result = await verifyReleasedBundle(bundle.root, bundle.pin);
  assert.equal(result.state, 'UNAVAILABLE');
  assert.match(result.reason, /BUNDLE_PATH_SYMLINK_ESCAPE/);
});
