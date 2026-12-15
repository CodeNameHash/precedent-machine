'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {
  bundleIdentity, inspectDealTermsAvailability, verifyDealTermsPackage,
  resolveDealTermsProductState, dealTermsUnavailable, createModuleReleaseRef
} = require('../storylines/deal-terms-adapter');

const LIMITS = Object.freeze({ files: 2048, entries: 4096, bytes: 64 * 1024 * 1024,
  fileBytes: 16 * 1024 * 1024, metadataBytes: 2 * 1024 * 1024, depth: 8 });
const HEX = /^[a-f0-9]{64}$/;
const INSTALL_SCHEMA = 'DEAL_TERMS_INSTALLATION/V1';
const POINTER_SCHEMA = 'DEAL_TERMS_CURRENT/V1';
const PUBLIC_CLAIM_STATES = new Set(['NORMAL', 'APPROVED_LIMITED', 'NO_COMPARISON']);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const encode = value => Buffer.from(`${JSON.stringify(stable(value))}\n`);
const id = value => sha(encode(value));
const fail = code => { throw new Error(code); };
const requireHex = value => { if (!HEX.test(value || '')) fail('DEAL_TERMS_DIGEST_INVALID'); };

function relative(value) {
  if (typeof value !== 'string' || value.length > 240 || !/^[A-Za-z0-9._/-]+$/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..')) fail('DEAL_TERMS_PATH_INVALID');
  return value;
}

async function rootLocation(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input)
    || input.split(path.sep).includes('..')) fail('DEAL_TERMS_ABSOLUTE_ROOT_REQUIRED');
  const resolved = path.resolve(input);
  if (resolved === path.parse(resolved).root) fail('DEAL_TERMS_STORE_ROOT_TOO_BROAD');
  let parent = path.parse(resolved).root;
  for (const part of path.dirname(resolved).slice(parent.length).split(path.sep).filter(Boolean)) {
    parent = path.join(parent, part);
    const stat = await fs.lstat(parent);
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('DEAL_TERMS_DIRECTORY_REQUIRED_NO_SYMLINK');
  }
  return path.join(parent, path.basename(resolved));
}

async function rootPath(input, create = false) {
  const root = await rootLocation(input);
  if (create) await fs.mkdir(root, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('DEAL_TERMS_DIRECTORY_REQUIRED_NO_SYMLINK');
  return root;
}

async function childDirectory(root, name, create = false) {
  relative(name);
  const target = path.join(root, name);
  if (create) await fs.mkdir(target, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
  const stat = await fs.lstat(target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('DEAL_TERMS_DIRECTORY_REQUIRED_NO_SYMLINK');
  return target;
}

async function readFile(file, maximum = LIMITS.fileBytes) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1) fail('DEAL_TERMS_REGULAR_FILE_REQUIRED');
    if (before.size > maximum) fail('DEAL_TERMS_FILE_LIMIT');
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) fail('DEAL_TERMS_FILE_CHANGED');
      offset += result.bytesRead;
    }
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      fail('DEAL_TERMS_FILE_CHANGED');
    }
    return bytes;
  } finally { await handle.close(); }
}

async function tree(root) {
  const files = [], directories = [], bytes = new Map();
  let entryCount = 0, byteCount = 0;
  async function walk(directory, prefix, depth) {
    if (depth > LIMITS.depth) fail('DEAL_TERMS_DEPTH_LIMIT');
    for await (const entry of await fs.opendir(directory)) {
      if (++entryCount > LIMITS.entries) fail('DEAL_TERMS_ENTRY_LIMIT');
      const name = relative(prefix ? `${prefix}/${entry.name}` : entry.name);
      const file = path.join(directory, entry.name);
      const stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) fail('DEAL_TERMS_SYMLINK_REFUSED');
      if (stat.isDirectory()) {
        directories.push(name);
        await walk(file, name, depth + 1);
      } else {
        if (!stat.isFile()) fail('DEAL_TERMS_REGULAR_FILE_REQUIRED');
        if (files.length >= LIMITS.files) fail('DEAL_TERMS_FILE_COUNT_LIMIT');
        if (byteCount + stat.size > LIMITS.bytes) fail('DEAL_TERMS_BYTE_LIMIT');
        const content = await readFile(file);
        byteCount += content.length;
        if (byteCount > LIMITS.bytes) fail('DEAL_TERMS_BYTE_LIMIT');
        files.push({ path: name, sha256: sha(content), byte_length: content.length });
        bytes.set(name, content);
      }
    }
  }
  await walk(root, '', 0);
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  directories.sort();
  return { files, directories, bytes };
}

function jsonFrom(snapshot, name) {
  relative(name);
  const bytes = snapshot.bytes.get(name);
  if (!bytes) fail('DEAL_TERMS_FILE_MISSING');
  return JSON.parse(bytes.toString('utf8'));
}

function verifyPin(pin, reviewedBundleDigest) {
  requireHex(reviewedBundleDigest);
  const available = inspectDealTermsAvailability(pin);
  if (available.state === 'UNAVAILABLE') fail(available.reason);
  if (pin.release_bundle_digest !== reviewedBundleDigest || bundleIdentity(pin) !== reviewedBundleDigest) {
    fail('DEAL_TERMS_UNREVIEWED_BUNDLE');
  }
  const paths = new Set();
  for (const member of Object.values(pin.members)) {
    relative(member.path);
    requireHex(member.sha256);
    if (paths.has(member.path)) fail('DEAL_TERMS_DUPLICATE_BUNDLE_MEMBER');
    paths.add(member.path);
  }
}

function verifyMapping(mapping) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)
    || !Object.keys(mapping).length || Object.keys(mapping).length > LIMITS.files) fail('EXPECTED_TRANSACTION_MAPPING_REQUIRED');
  for (const [key, transaction] of Object.entries(mapping)) { requireHex(key); requireHex(transaction); }
}

function verifyClosure(snapshot, manifest, prefix = '') {
  if (!Array.isArray(manifest.files) || manifest.files.length > LIMITS.files) fail('DEAL_TERMS_MANIFEST_FILES_INVALID');
  const allowed = new Set([`${prefix}manifest.json`]);
  for (const file of manifest.files) {
    relative(file.path);
    requireHex(file.sha256);
    if (file.path === 'manifest.json' || !Number.isSafeInteger(file.byte_length) || file.byte_length < 0) {
      fail('DEAL_TERMS_MANIFEST_FILE_INVALID');
    }
    const name = `${prefix}${file.path}`;
    if (allowed.has(name)) fail('DEAL_TERMS_DUPLICATE_MANIFEST_FILE');
    allowed.add(name);
    const bytes = snapshot.bytes.get(name);
    if (!bytes || bytes.length !== file.byte_length || sha(bytes) !== file.sha256) fail('DEAL_TERMS_MANIFEST_BYTES_CHANGED');
  }
  const actual = snapshot.files.filter(file => file.path.startsWith(prefix)).map(file => file.path);
  if (actual.length !== allowed.size || actual.some(file => !allowed.has(file))) fail('DEAL_TERMS_MANIFEST_CLOSURE_INVALID');
}

function verifyBundleBytes(snapshot, pin) {
  const allowed = new Set();
  for (const member of Object.values(pin.members)) {
    const bytes = snapshot.bytes.get(member.path);
    if (!bytes || sha(bytes) !== member.sha256) fail('DEAL_TERMS_BUNDLE_MEMBER_CHANGED');
    allowed.add(member.path);
  }
  const examplePrefix = `${path.posix.dirname(pin.members.example_manifest.path)}/`;
  if (examplePrefix === './') fail('DEAL_TERMS_SEPARATE_EXAMPLE_REQUIRED');
  const example = jsonFrom(snapshot, pin.members.example_manifest.path);
  verifyClosure(snapshot, example, examplePrefix);
  for (const file of snapshot.files) {
    if (!allowed.has(file.path) && !file.path.startsWith(examplePrefix)) fail('DEAL_TERMS_UNPINNED_BUNDLE_FILE');
  }
}

function packageMetadata(snapshot, mapping) {
  const manifest = jsonFrom(snapshot, 'manifest.json');
  verifyClosure(snapshot, manifest);
  if (manifest.package_schema_version !== '1.2.0') fail('UNSUPPORTED_DEAL_TERMS_CONTRACT');
  requireHex(manifest.release_manifest_id); requireHex(manifest.production_release_id);
  requireHex(manifest.corpus?.corpus_id);
  if (!Number.isSafeInteger(manifest.release_sequence) || manifest.release_sequence < 1
    || (manifest.release_sequence === 1) !== (manifest.supersedes_release_manifest_id === null)) fail('DEAL_TERMS_LINEAGE_INVALID');
  if (manifest.supersedes_release_manifest_id !== null) requireHex(manifest.supersedes_release_manifest_id);
  if (manifest.supersedes_release_manifest_id === manifest.release_manifest_id) fail('DEAL_TERMS_LINEAGE_INVALID');
  if (!['PUBLIC', 'REVIEW_ONLY_INTERNAL', 'LEGAL_GATE_PASSED_INTERNAL'].includes(manifest.release_state)
    || manifest.public !== (manifest.release_state === 'PUBLIC')) fail('DEAL_TERMS_PUBLIC_STATE_INVALID');
  if (!Array.isArray(manifest.deals) || manifest.deals.length !== Object.keys(mapping).length) fail('TRANSACTION_MAPPING_CARDINALITY_MISMATCH');
  const seen = new Set(), refs = new Map();
  for (const deal of manifest.deals) {
    requireHex(deal.deal_key);
    if (seen.has(deal.deal_key)) fail('DUPLICATE_OR_MISSING_DEAL_KEY');
    seen.add(deal.deal_key);
    if (deal.path !== `deals/${deal.deal_key}/deal.json`
      || deal.source_units_path !== `source_units/${deal.deal_key}.json`) fail('DEAL_TERMS_DOCUMENT_PATH_INVALID');
    const document = jsonFrom(snapshot, deal.path);
    if (document.deal_key !== deal.deal_key || mapping[deal.deal_key] !== document.transaction_id) fail('TRANSACTION_ID_MAPPING_MISMATCH');
    if (!refs.has(document.transaction_id)) refs.set(document.transaction_id, createModuleReleaseRef({
      transaction_id: document.transaction_id, external_release_id: manifest.production_release_id, contract_version: '1.2.0'
    }));
  }
  return { manifest, verification: {
    module_kind: 'DEAL_TERMS', verification_state: 'VERIFIED', package_schema_version: '1.2.0',
    release_manifest_id: manifest.release_manifest_id, production_release_id: manifest.production_release_id,
    release_state: manifest.release_state, public: manifest.public, module_release_refs: [...refs.values()]
  } };
}

async function writeNew(file, bytes) {
  const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
}

async function copySnapshot(snapshot, destination) {
  for (const directory of [...snapshot.directories].sort((a, b) => a.length - b.length || a.localeCompare(b))) {
    await fs.mkdir(path.join(destination, directory), { mode: 0o700 });
  }
  for (const file of snapshot.files) await writeNew(path.join(destination, file.path), snapshot.bytes.get(file.path));
}

async function withLock(root, action) {
  const file = path.join(root, '.write.lock');
  const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  const identity = await handle.stat();
  try { return await action(); } finally {
    await handle.close();
    const current = await fs.lstat(file).catch(() => null);
    if (current && current.ino === identity.ino && current.dev === identity.dev) await fs.unlink(file);
  }
}

function inventory(snapshot) { return { files: snapshot.files, directories: snapshot.directories }; }
function subset(snapshot, prefix) {
  return { files: snapshot.files.filter(file => file.path.startsWith(prefix)).map(file => ({ ...file, path: file.path.slice(prefix.length) })),
    directories: snapshot.directories.filter(name => name.startsWith(prefix)).map(name => name.slice(prefix.length)),
    bytes: new Map([...snapshot.bytes].filter(([name]) => name.startsWith(prefix)).map(([name, bytes]) => [name.slice(prefix.length), bytes])) };
}

async function installDealTermsPackage({ storeRoot, bundleRoot, packageRoot, pin, reviewedBundleDigest, expectedTransactions }) {
  verifyPin(pin, reviewedBundleDigest); verifyMapping(expectedTransactions);
  pin = JSON.parse(encode(pin)); expectedTransactions = JSON.parse(encode(expectedTransactions));
  const sourceRoots = [await rootPath(bundleRoot), await rootPath(packageRoot)];
  const destinationRoot = await rootLocation(storeRoot);
  if (sourceRoots.some(source => source === destinationRoot || source.startsWith(`${destinationRoot}${path.sep}`)
    || destinationRoot.startsWith(`${source}${path.sep}`))) fail('DEAL_TERMS_INPUT_STORE_OVERLAP');
  const bundle = await tree(sourceRoots[0]), supplied = await tree(sourceRoots[1]);
  verifyBundleBytes(bundle, pin);
  packageMetadata(supplied, expectedTransactions);
  if (bundle.files.length + supplied.files.length + 3 > LIMITS.files
    || [...bundle.files, ...supplied.files].reduce((total, file) => total + file.byte_length, 0)
      + encode(pin).length + encode(expectedTransactions).length + LIMITS.metadataBytes > LIMITS.bytes) fail('DEAL_TERMS_COMBINED_INPUT_LIMIT');
  const root = await rootPath(storeRoot, true);
  return withLock(root, async () => {
    const stagingRoot = await childDirectory(root, '.staging', true);
    const objectsRoot = await childDirectory(root, 'objects', true);
    const stage = await fs.mkdtemp(path.join(stagingRoot, 'install-'));
    const stageIdentity = await fs.lstat(stage);
    try {
      const stagedBundle = await childDirectory(stage, 'bundle', true);
      const stagedPackage = await childDirectory(stage, 'package', true);
      await copySnapshot(bundle, stagedBundle); await copySnapshot(supplied, stagedPackage);
      await writeNew(path.join(stage, 'pin.json'), encode(pin));
      await writeNew(path.join(stage, 'transactions.json'), encode(expectedTransactions));
      const before = await tree(stage);
      const verification = await verifyDealTermsPackage({ bundleRoot: stagedBundle, packageRoot: stagedPackage, pin, expectedTransactions });
      if (verification.verification_state !== 'VERIFIED') fail(verification.reason || 'DEAL_TERMS_VERIFICATION_FAILED');
      const after = await tree(stage);
      assert.deepEqual(inventory(after), inventory(before), 'DEAL_TERMS_VERIFIER_CHANGED_INPUT');
      const { manifest, verification: expectedVerification } = packageMetadata(subset(after, 'package/'), expectedTransactions);
      assert.deepEqual(verification, expectedVerification, 'DEAL_TERMS_VERIFICATION_CHANGED');
      const receipt = { schema_version: INSTALL_SCHEMA, bundle_digest: reviewedBundleDigest,
        corpus_id: manifest.corpus.corpus_id, release_sequence: manifest.release_sequence,
        supersedes_release_manifest_id: manifest.supersedes_release_manifest_id,
        verification, ...inventory(after) };
      const digest = id(receipt), destination = path.join(objectsRoot, digest);
      try { await fs.mkdir(destination, { mode: 0o700 }); } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const existing = await readInstalled(root, digest, [reviewedBundleDigest]);
        assert.deepEqual(existing.receipt, receipt, 'DEAL_TERMS_EXISTING_OBJECT_CONFLICT');
        return { package_digest: digest, installed: false, receipt };
      }
      // A partial object is never selected. Receipt is written last, and no existing path is replaced.
      await copySnapshot(after, destination);
      await writeNew(path.join(destination, 'receipt.json'), encode(receipt));
      await readInstalled(root, digest, [reviewedBundleDigest]);
      return { package_digest: digest, installed: true, receipt };
    } finally {
      const current = await fs.lstat(stage).catch(() => null);
      if (current && current.ino === stageIdentity.ino && current.dev === stageIdentity.dev && !current.isSymbolicLink()) {
        await fs.rm(stage, { recursive: true });
      }
    }
  });
}

async function readInstalled(root, digest, trustedBundleDigests) {
  requireHex(digest);
  if (!Array.isArray(trustedBundleDigests) || !trustedBundleDigests.length || trustedBundleDigests.some(value => !HEX.test(value))) {
    fail('DEAL_TERMS_TRUSTED_BUNDLE_REQUIRED');
  }
  const objects = await childDirectory(root, 'objects');
  const directory = await childDirectory(objects, digest);
  const snapshot = await tree(directory);
  const receipt = jsonFrom(snapshot, 'receipt.json');
  if (receipt.schema_version !== INSTALL_SCHEMA || id(receipt) !== digest
    || !encode(receipt).equals(snapshot.bytes.get('receipt.json'))) fail('DEAL_TERMS_RECEIPT_CHANGED');
  if (!trustedBundleDigests.includes(receipt.bundle_digest)) fail('DEAL_TERMS_UNREVIEWED_BUNDLE');
  const actual = { files: snapshot.files.filter(file => file.path !== 'receipt.json'), directories: snapshot.directories };
  assert.deepEqual(actual, { files: receipt.files, directories: receipt.directories }, 'DEAL_TERMS_INSTALLED_BYTES_CHANGED');
  const pin = jsonFrom(snapshot, 'pin.json'), mapping = jsonFrom(snapshot, 'transactions.json');
  verifyPin(pin, receipt.bundle_digest); verifyMapping(mapping);
  verifyBundleBytes(subset(snapshot, 'bundle/'), pin);
  const packageSnapshot = subset(snapshot, 'package/');
  const { manifest, verification } = packageMetadata(packageSnapshot, mapping);
  assert.deepEqual(verification, receipt.verification, 'DEAL_TERMS_RECEIPT_VERIFICATION_CHANGED');
  if (receipt.corpus_id !== manifest.corpus.corpus_id || receipt.release_sequence !== manifest.release_sequence
    || receipt.supersedes_release_manifest_id !== manifest.supersedes_release_manifest_id) fail('DEAL_TERMS_RECEIPT_LINEAGE_CHANGED');
  return { receipt, manifest, packageSnapshot };
}

async function inspectDealTermsPackage({ storeRoot, digest, trustedBundleDigests }) {
  const loaded = await readInstalled(await rootPath(storeRoot), digest, trustedBundleDigests);
  return { package_digest: digest, receipt: loaded.receipt };
}

function publicDocument(snapshot, entry) {
  const document = jsonFrom(snapshot, entry.path), sources = jsonFrom(snapshot, entry.source_units_path);
  const claims = document.claims.filter(claim => PUBLIC_CLAIM_STATES.has(claim.state?.review_state));
  const claimIds = new Set(claims.map(claim => claim.claim_occurrence_id));
  const sourceIds = new Set(claims.flatMap(claim => [
    ...(claim.source?.node_occurrence_ids || []),
    ...(claim.source?.spans || []).map(span => span.node_occurrence_id),
    ...claim.fields.flatMap(field => [field.examined_source_unit_id, ...field.evidence_spans.map(span => span.source_unit_id)]).filter(Boolean)
  ]));
  return { deal_key: document.deal_key, transaction_id: document.transaction_id,
    deal_identity: document.deal_identity, provenance: document.provenance, source_unit_set_id: document.source_unit_set_id,
    claims, category_summaries: document.category_summaries.filter(summary => PUBLIC_CLAIM_STATES.has(summary.summary_review_state)
      && summary.claim_occurrence_ids.every(claimId => claimIds.has(claimId))),
    source_units: sources.units.filter(unit => sourceIds.has(unit.node_occurrence_id)) };
}

async function loadDealTermsPackage({ storeRoot, digest, trustedBundleDigests }) {
  try {
    const { receipt, manifest, packageSnapshot } = await readInstalled(await rootPath(storeRoot), digest, trustedBundleDigests);
    const product = resolveDealTermsProductState(receipt.verification);
    if (product.state !== 'AVAILABLE') return product;
    return { ...product, package_digest: digest, corpus_id: receipt.corpus_id,
      release_sequence: receipt.release_sequence, supersedes_release_manifest_id: receipt.supersedes_release_manifest_id,
      documents: manifest.deals.map(deal => publicDocument(packageSnapshot, deal)) };
  } catch (error) { return dealTermsUnavailable(error.code === 'ENOENT' ? 'DEAL_TERMS_PACKAGE_NOT_INSTALLED' : 'DEAL_TERMS_PACKAGE_REVALIDATION_FAILED'); }
}

async function currentPointer(root) {
  let bytes;
  try { bytes = await readFile(path.join(root, 'current.json'), LIMITS.metadataBytes); } catch (error) {
    if (error.code === 'ENOENT') return { schema_version: POINTER_SCHEMA, selections: {} };
    throw error;
  }
  const pointer = JSON.parse(bytes.toString('utf8'));
  if (pointer.schema_version !== POINTER_SCHEMA || !pointer.selections || typeof pointer.selections !== 'object' || Array.isArray(pointer.selections)
    || Object.keys(pointer).sort().join(',') !== 'schema_version,selections'
    || !encode(pointer).equals(bytes)) fail('DEAL_TERMS_CURRENT_POINTER_INVALID');
  for (const [corpus, selection] of Object.entries(pointer.selections)) {
    requireHex(corpus); requireHex(selection.package_digest); requireHex(selection.release_manifest_id);
    if (Object.keys(selection).sort().join(',') !== 'package_digest,release_manifest_id') fail('DEAL_TERMS_CURRENT_POINTER_INVALID');
  }
  return pointer;
}

async function selectDealTermsPackage({ storeRoot, corpusId, digest, expectedCurrentDigest, action, trustedBundleDigests }) {
  requireHex(corpusId); requireHex(digest);
  if (expectedCurrentDigest !== null) requireHex(expectedCurrentDigest);
  if (!['initial', 'update', 'rollback'].includes(action)) fail('DEAL_TERMS_SELECTION_ACTION_INVALID');
  const root = await rootPath(storeRoot);
  return withLock(root, async () => {
    const pointer = await currentPointer(root), previous = pointer.selections[corpusId];
    if ((previous?.package_digest || null) !== expectedCurrentDigest) fail('DEAL_TERMS_CURRENT_SELECTION_CHANGED');
    const next = await readInstalled(root, digest, trustedBundleDigests);
    if (next.receipt.corpus_id !== corpusId) fail('DEAL_TERMS_CROSS_CORPUS_SELECTION');
    if (resolveDealTermsProductState(next.receipt.verification).state !== 'AVAILABLE') fail('DEAL_TERMS_PACKAGE_NOT_PUBLIC');
    if (previous?.package_digest === digest) {
      if (previous.release_manifest_id !== next.manifest.release_manifest_id) fail('DEAL_TERMS_CURRENT_BINDING_CHANGED');
      return { changed: false, corpus_id: corpusId, package_digest: digest };
    }
    if (action === 'initial') {
      if (previous || next.receipt.release_sequence !== 1 || next.receipt.supersedes_release_manifest_id !== null) fail('DEAL_TERMS_INITIAL_PREDECESSOR_REQUIRED');
    } else {
      if (!previous) fail('DEAL_TERMS_CURRENT_PREDECESSOR_REQUIRED');
      const current = await readInstalled(root, previous.package_digest, trustedBundleDigests);
      if (current.receipt.corpus_id !== corpusId || current.manifest.release_manifest_id !== previous.release_manifest_id) fail('DEAL_TERMS_CURRENT_BINDING_CHANGED');
      if (action === 'update' && (next.receipt.supersedes_release_manifest_id !== current.manifest.release_manifest_id
        || next.receipt.release_sequence <= current.receipt.release_sequence)) fail('DEAL_TERMS_UPDATE_LINEAGE_INVALID');
      if (action === 'rollback' && (current.receipt.supersedes_release_manifest_id !== next.manifest.release_manifest_id
        || next.receipt.release_sequence >= current.receipt.release_sequence)) fail('DEAL_TERMS_ROLLBACK_NOT_EXACT_PREDECESSOR');
    }
    const successor = { ...pointer, selections: { ...pointer.selections, [corpusId]: {
      package_digest: digest, release_manifest_id: next.manifest.release_manifest_id
    } } };
    const bytes = encode(successor);
    if (bytes.length > LIMITS.metadataBytes) fail('DEAL_TERMS_POINTER_LIMIT');
    const temporary = path.join(root, `.current-${crypto.randomUUID()}.tmp`);
    await writeNew(temporary, bytes);
    try {
      assert.deepEqual(await currentPointer(root), pointer, 'DEAL_TERMS_CURRENT_SELECTION_CHANGED');
      await fs.rename(temporary, path.join(root, 'current.json'));
    } finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    return { changed: true, corpus_id: corpusId, package_digest: digest, previous_package_digest: previous?.package_digest || null };
  });
}

async function loadCurrentDealTermsPackage({ storeRoot, corpusId, trustedBundleDigests }) {
  try {
    requireHex(corpusId);
    const root = await rootPath(storeRoot), pointer = await currentPointer(root), selection = pointer.selections[corpusId];
    if (!selection) return dealTermsUnavailable('DEAL_TERMS_NO_SELECTED_PACKAGE');
    const loaded = await loadDealTermsPackage({ storeRoot: root, digest: selection.package_digest, trustedBundleDigests });
    if (loaded.state === 'AVAILABLE' && (loaded.corpus_id !== corpusId || loaded.release_manifest_id !== selection.release_manifest_id)) {
      return dealTermsUnavailable('DEAL_TERMS_CURRENT_BINDING_CHANGED');
    }
    return loaded;
  } catch (error) { return dealTermsUnavailable(error.code === 'ENOENT' ? 'DEAL_TERMS_NO_SELECTED_PACKAGE' : 'DEAL_TERMS_CURRENT_REVALIDATION_FAILED'); }
}

module.exports = { LIMITS, installDealTermsPackage, inspectDealTermsPackage, selectDealTermsPackage,
  loadDealTermsPackage, loadCurrentDealTermsPackage };
