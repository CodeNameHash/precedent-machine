const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');

const execFileAsync = promisify(execFile);

const PACKAGE_SCHEMA_VERSION = '1.2.0';
const PINNED_COORDINATION_COMMIT = '2a48acec0cfdf1a6f9d2d31df29df3b97ee4a750';
const DRAFT_BUNDLE_DIGESTS = Object.freeze({
  'CORPUS-MANIFEST-INPUT-CONTRACT.md': '425d6e01ab77e63b6f30a683ff4b6840251037104125ece2885bd67db054f6aa',
  'DEAL-TERMS-RELEASE-PACKAGE-CONTRACT.md': 'b5d1c851b2c1258a6a9d3608dd5acdbbda0b828abefb13391f74489b4c2cc659',
  'build-example.mjs': '771f6849bdfa89ccd99cdaa80d2cb0a2f04f4f28c33c6b94b41cd7586ae94876',
  'corpus-manifest.schema.json': '28e1c7ef54fabe84c3d648d4422bc6b5f486402546ebe51818485ad641329f34',
  'deal-terms-package.schema.json': '4326569860da9f5dab1db6987bd55813665f68ba666f628e0b1f474f8cdc60f9',
  'verify.mjs': 'c47f9254b5b3ef9da25903493701cead9034c5c0410bfd13ba12f79e8a9504e6'
});

function contentDigest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const DRAFT_BUNDLE_DIGEST = contentDigest(Object.entries(DRAFT_BUNDLE_DIGESTS).sort());

function dealTermsUnavailable(reason = 'NO_RELEASED_CONTENT_ADDRESSED_BUNDLE') {
  return Object.freeze({
    module_kind: 'DEAL_TERMS',
    state: 'UNAVAILABLE',
    reason,
    package_schema_version: PACKAGE_SCHEMA_VERSION,
    draft_coordination_commit: PINNED_COORDINATION_COMMIT,
    draft_bundle_digest: DRAFT_BUNDLE_DIGEST,
    module_release_ref: null
  });
}

function createModuleReleaseRef({ transaction_id, external_release_id, contract_version }) {
  for (const [field, value] of Object.entries({ transaction_id, external_release_id, contract_version })) {
    if (typeof value !== 'string' || value.length === 0) throw new TypeError(`${field} is required`);
  }
  if (contract_version !== PACKAGE_SCHEMA_VERSION) throw new Error('UNSUPPORTED_DEAL_TERMS_CONTRACT');
  return Object.freeze({
    transaction_id,
    module_kind: 'DEAL_TERMS',
    external_release_id,
    contract_version
  });
}

function inspectDealTermsAvailability(releasedBundle) {
  if (!releasedBundle) return dealTermsUnavailable();
  if (releasedBundle.package_schema_version !== PACKAGE_SCHEMA_VERSION) {
    return dealTermsUnavailable('UNSUPPORTED_DEAL_TERMS_CONTRACT');
  }
  if (releasedBundle.state !== 'RELEASED') return dealTermsUnavailable('BUNDLE_NOT_RELEASED');
  if (
    !/^[0-9a-f]{64}$/.test(releasedBundle.release_bundle_digest || '')
    || !/^[0-9a-f]{40}$/.test(releasedBundle.producer_commit || '')
    || !releasedBundle.members
  ) {
    return dealTermsUnavailable('INCOMPLETE_RELEASE_BUNDLE_PIN');
  }
  for (const member of ['schema', 'verifier', 'example_manifest']) {
    const pin = releasedBundle.members[member];
    if (!pin || typeof pin.path !== 'string' || !/^[0-9a-f]{64}$/.test(pin.sha256 || '')) {
      return dealTermsUnavailable('INCOMPLETE_RELEASE_BUNDLE_PIN');
    }
  }
  return Object.freeze({
    module_kind: 'DEAL_TERMS',
    state: 'PINNED_FOR_OFFLINE_VERIFICATION',
    package_schema_version: PACKAGE_SCHEMA_VERSION,
    release_bundle_digest: releasedBundle.release_bundle_digest,
    producer_commit: releasedBundle.producer_commit,
    verifier_digest: releasedBundle.members.verifier.sha256
  });
}

function resolveWithin(root, relativePath) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relativePath);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error('BUNDLE_PATH_ESCAPE');
  }
  return resolved;
}

async function realPathWithin(root, relativePath) {
  const rootReal = await fs.realpath(path.resolve(root));
  const targetReal = await fs.realpath(resolveWithin(root, relativePath));
  if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${path.sep}`)) {
    throw new Error('BUNDLE_PATH_SYMLINK_ESCAPE');
  }
  return targetReal;
}

async function assertTreeContained(root) {
  const rootReal = await fs.realpath(path.resolve(root));
  async function walk(directory) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const candidate = path.join(directory, entry.name);
      const targetReal = await fs.realpath(candidate);
      if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${path.sep}`)) {
        throw new Error('BUNDLE_PATH_SYMLINK_ESCAPE');
      }
      if (entry.isDirectory()) await walk(candidate);
    }
  }
  await walk(rootReal);
}

function bundleIdentity(pin) {
  return contentDigest({
    package_schema_version: pin.package_schema_version,
    producer_commit: pin.producer_commit,
    members: pin.members
  });
}

async function verifyMember(root, member) {
  const bytes = await fs.readFile(await realPathWithin(root, member.path));
  if (sha256(bytes) !== member.sha256) throw new Error(`BUNDLE_MEMBER_DIGEST_MISMATCH:${member.path}`);
}

async function runOfflineVerifier(verifierPath, packageRoot) {
  try {
    const result = await execFileAsync(process.execPath, [verifierPath, path.resolve(packageRoot)], {
      cwd: path.dirname(verifierPath),
      env: { PATH: process.env.PATH },
      timeout: 120000,
      maxBuffer: 4 * 1024 * 1024
    });
    return { stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    const detail = [error.stdout, error.stderr, error.message].filter(Boolean).join('\n').trim();
    throw new Error(`DEAL_TERMS_OFFLINE_VERIFIER_FAILED:${detail}`);
  }
}

async function verifyReleasedBundle(bundleRoot, pin) {
  const availability = inspectDealTermsAvailability(pin);
  if (availability.state === 'UNAVAILABLE') return availability;
  if (bundleIdentity(pin) !== pin.release_bundle_digest) {
    return dealTermsUnavailable('RELEASE_BUNDLE_DIGEST_MISMATCH');
  }
  try {
    await Promise.all(Object.values(pin.members).map((member) => verifyMember(bundleRoot, member)));
    const verifierPath = await realPathWithin(bundleRoot, pin.members.verifier.path);
    const exampleRoot = path.dirname(await realPathWithin(bundleRoot, pin.members.example_manifest.path));
    await assertTreeContained(exampleRoot);
    await runOfflineVerifier(verifierPath, exampleRoot);
  } catch (error) {
    return dealTermsUnavailable(String(error.message || error));
  }
  return Object.freeze({ ...availability, state: 'READY' });
}

function resolveDealTermsProductState(verification) {
  if (!verification || verification.verification_state !== 'VERIFIED') {
    return dealTermsUnavailable(verification?.reason || 'PACKAGE_NOT_VERIFIED');
  }
  if (verification.release_state !== 'PUBLIC' || verification.public !== true) {
    return dealTermsUnavailable('DEAL_TERMS_PACKAGE_NOT_PUBLIC');
  }
  return Object.freeze({
    module_kind: 'DEAL_TERMS',
    state: 'AVAILABLE',
    package_schema_version: verification.package_schema_version,
    release_manifest_id: verification.release_manifest_id,
    production_release_id: verification.production_release_id,
    module_release_refs: verification.module_release_refs
  });
}

async function verifyDealTermsPackage({ bundleRoot, packageRoot, pin, expectedTransactions }) {
  const bundle = await verifyReleasedBundle(bundleRoot, pin);
  if (bundle.state !== 'READY') return bundle;
  if (!expectedTransactions || typeof expectedTransactions !== 'object' || Array.isArray(expectedTransactions)) {
    return dealTermsUnavailable('EXPECTED_TRANSACTION_MAPPING_REQUIRED');
  }
  try {
    await assertTreeContained(packageRoot);
    const packageVerifierPath = await realPathWithin(packageRoot, 'verify.mjs');
    const packageVerifier = await fs.readFile(packageVerifierPath);
    if (sha256(packageVerifier) !== pin.members.verifier.sha256) {
      return dealTermsUnavailable('SAME_VERSION_VERIFIER_BYTES_CHANGED');
    }
    const manifest = JSON.parse(await fs.readFile(await realPathWithin(packageRoot, 'manifest.json'), 'utf8'));
    if (manifest.package_schema_version !== PACKAGE_SCHEMA_VERSION) {
      return dealTermsUnavailable('UNSUPPORTED_DEAL_TERMS_CONTRACT');
    }
    await runOfflineVerifier(await realPathWithin(bundleRoot, pin.members.verifier.path), await fs.realpath(packageRoot));
    const seenDealKeys = new Set();
    const releaseRefsByTransaction = new Map();
    for (const deal of manifest.deals || []) {
      if (!deal.deal_key || seenDealKeys.has(deal.deal_key)) throw new Error('DUPLICATE_OR_MISSING_DEAL_KEY');
      seenDealKeys.add(deal.deal_key);
      const document = JSON.parse(await fs.readFile(await realPathWithin(packageRoot, deal.path), 'utf8'));
      const transactionId = document.transaction_id;
      if (!/^[0-9a-f]{64}$/.test(transactionId || '')) throw new Error('MISSING_OR_INVALID_TRANSACTION_ID');
      if (expectedTransactions[deal.deal_key] !== transactionId) throw new Error('TRANSACTION_ID_MAPPING_MISMATCH');
      if (!releaseRefsByTransaction.has(transactionId)) {
        releaseRefsByTransaction.set(transactionId, createModuleReleaseRef({
          transaction_id: transactionId,
          external_release_id: manifest.production_release_id,
          contract_version: manifest.package_schema_version
        }));
      }
    }
    const expectedDealKeys = Object.keys(expectedTransactions);
    if (expectedDealKeys.length !== seenDealKeys.size || expectedDealKeys.some((key) => !seenDealKeys.has(key))) {
      throw new Error('TRANSACTION_MAPPING_CARDINALITY_MISMATCH');
    }
    return Object.freeze({
      module_kind: 'DEAL_TERMS',
      verification_state: 'VERIFIED',
      package_schema_version: PACKAGE_SCHEMA_VERSION,
      release_manifest_id: manifest.release_manifest_id,
      production_release_id: manifest.production_release_id,
      release_state: manifest.release_state,
      public: manifest.public,
      module_release_refs: Object.freeze([...releaseRefsByTransaction.values()])
    });
  } catch (error) {
    return dealTermsUnavailable(String(error.message || error));
  }
}

module.exports = {
  DRAFT_BUNDLE_DIGEST,
  DRAFT_BUNDLE_DIGESTS,
  PACKAGE_SCHEMA_VERSION,
  PINNED_COORDINATION_COMMIT,
  bundleIdentity,
  createModuleReleaseRef,
  dealTermsUnavailable,
  inspectDealTermsAvailability,
  resolveDealTermsProductState,
  verifyDealTermsPackage,
  verifyReleasedBundle
};
