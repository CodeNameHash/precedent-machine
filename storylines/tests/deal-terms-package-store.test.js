'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { bundleIdentity } = require('../lib/storylines/deal-terms-adapter');
const { LIMITS, installDealTermsPackage, inspectDealTermsPackage, selectDealTermsPackage,
  loadDealTermsPackage, loadCurrentDealTermsPackage } = require('../lib/server/deal-terms-package-store');
const { main: cli } = require('../scripts/install-deal-terms-package.cjs');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const hex = value => sha(String(value));
const json = value => Buffer.from(`${JSON.stringify(value)}\n`);
const dealKey = hex('synthetic deal'), transactionId = hex('synthetic transaction'), corpusId = hex('synthetic corpus');
const unitId = hex('synthetic source unit');
const verifier = `import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')));
if (manifest.fixture_valid !== true) process.exit(1);
if (manifest.fixture_mutate) fs.writeFileSync(path.join(root, 'unexpected.json'), '{}');
`;

async function write(root, file, bytes) {
  const target = path.join(root, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, bytes);
  return { path: file, sha256: sha(bytes), byte_length: Buffer.byteLength(bytes) };
}

function claim(name, reviewState = 'NORMAL') {
  const text = 'The invented fee is zero.';
  return { claim_occurrence_id: hex(name), claim_revision_id: hex(`${name} revision`), family_key: 'TERMINATION_FEE',
    state: { extraction_state: 'COMPLETE', source_quality: 'SUFFICIENT', review_state: reviewState },
    reason_codes: [], limitation: reviewState === 'APPROVED_LIMITED' ? { code: 'SYNTHETIC_LIMIT', text: 'Exact unmodified limitation.', ruling_id: hex('ruling') } : null,
    fields: [{ field_key: 'synthetic_fee', label: 'Invented fee', fact_state: 'PRESENT', value_type: 'MONEY',
      typed_value: { amount: 0, currency: 'USD' }, unit: 'USD', sort_value: 0, rendered_value: '$0',
      evidence_spans: [{ source_unit_id: unitId, start_byte: 0, end_byte: Buffer.byteLength(text), excerpt_text: text, text_sha256: sha(text) }],
      examined_source_unit_id: null, reason_code: null }],
    source: { node_occurrence_ids: [unitId], coordinate_system: 'UTF8_BYTES', spans: [{ node_occurrence_id: unitId,
      start_byte: 0, end_byte: Buffer.byteLength(text), excerpt_text: text, text_sha256: sha(text) }] } };
}

async function fixture(t) {
  const temporary = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'deal-terms-store-test-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const bundleRoot = path.join(temporary, 'bundle'), storeRoot = path.join(temporary, 'store');
  await fs.mkdir(bundleRoot);
  const members = {
    schema: await write(bundleRoot, 'schema.json', json({ version: '1.2.0' })),
    verifier: await write(bundleRoot, 'verify.mjs', verifier),
    example_manifest: await write(bundleRoot, 'example/manifest.json', json({ fixture_valid: true, files: [] }))
  };
  const pin = { state: 'RELEASED', package_schema_version: '1.2.0', producer_commit: 'a'.repeat(40), members };
  pin.release_bundle_digest = bundleIdentity(pin);
  let serial = 0;
  async function makePackage({ sequence = 1, predecessor = null, corpus = corpusId, releaseState = 'PUBLIC',
    claims = [claim('normal'), claim('limited', 'APPROVED_LIMITED'), claim('no comparison', 'NO_COMPARISON'),
      claim('review', 'REVIEW_ONLY'), claim('no output', 'NO_OUTPUT')], valid = true, mutate = false } = {}) {
    const packageRoot = path.join(temporary, `package-${++serial}`);
    await fs.mkdir(packageRoot);
    const releaseId = hex(`release ${serial}`), productionId = hex(`production ${serial}`);
    const document = { deal_key: dealKey, transaction_id: transactionId, deal_identity: { source_system: 'SEC_EDGAR',
      issuer_cik: '0000000000', accession: '0000000000-00-000000', document_role_key: 'MERGER_AGREEMENT' },
      provenance: { source: 'Synthetic test only' }, source_unit_set_id: hex('source set'), claims,
      category_summaries: claims.map(item => ({ category_summary_id: hex(item.claim_occurrence_id), family_key: item.family_key,
        claim_occurrence_ids: [item.claim_occurrence_id], summary_review_state: item.state.review_state })) };
    const sourceUnits = { source_unit_set_id: document.source_unit_set_id, deal_key: dealKey, units: [{
      node_occurrence_id: unitId, text: 'The invented fee is zero.', context_spans: [
        { kind: 'GOVERNING_CHAPEAU', node_occurrence_id: hex('source qualifier'), text: 'Except as expressly stated here.' }
      ] }, { node_occurrence_id: hex('unreferenced unit'), text: 'Not part of an allowed claim.', context_spans: [] }] };
    const files = await Promise.all([
      write(packageRoot, 'verify.mjs', verifier),
      write(packageRoot, 'corpus/corpus-manifest.json', json({ corpus_id: corpus })),
      write(packageRoot, `deals/${dealKey}/deal.json`, json(document)),
      write(packageRoot, `source_units/${dealKey}.json`, json(sourceUnits))
    ]);
    files.sort((a, b) => a.path.localeCompare(b.path));
    const manifest = { fixture_valid: valid, fixture_mutate: mutate, package_schema_version: '1.2.0',
      release_manifest_id: releaseId, production_release_id: productionId, release_sequence: sequence,
      supersedes_release_manifest_id: predecessor, release_state: releaseState, public: releaseState === 'PUBLIC',
      released_at: '2000-01-01T00:00:00Z', corpus: { corpus_id: corpus, corpus_manifest_path: 'corpus/corpus-manifest.json' },
      deals: [{ deal_key: dealKey, path: `deals/${dealKey}/deal.json`, source_units_path: `source_units/${dealKey}.json` }], files };
    await write(packageRoot, 'manifest.json', json(manifest));
    return { packageRoot, releaseId, manifest, document, input: { storeRoot, bundleRoot, packageRoot,
      pin, reviewedBundleDigest: pin.release_bundle_digest, expectedTransactions: { [dealKey]: transactionId } } };
  }
  const trust = { storeRoot, trustedBundleDigests: [pin.release_bundle_digest] };
  const select = (digest, expectedCurrentDigest = null, action = 'initial', corpus = corpusId) =>
    selectDealTermsPackage({ ...trust, corpusId: corpus, digest, expectedCurrentDigest, action });
  return { temporary, bundleRoot, storeRoot, pin, trust, makePackage, select };
}

test('immutable install is deterministic, inactive by default and preserves catalogue transaction identity', async t => {
  const f = await fixture(t), p = await f.makePackage();
  const first = await installDealTermsPackage(p.input), second = await installDealTermsPackage(p.input);
  assert.equal(first.installed, true); assert.equal(second.installed, false);
  assert.deepEqual(first.receipt, second.receipt); assert.equal(first.package_digest, second.package_digest);
  assert.deepEqual(await fs.readdir(path.join(f.storeRoot, '.staging')), []);
  await assert.rejects(fs.stat(path.join(f.storeRoot, 'current.json')), { code: 'ENOENT' });
  assert.equal((await loadCurrentDealTermsPackage({ ...f.trust, corpusId })).state, 'UNAVAILABLE');
  const otherStore = path.join(f.temporary, 'other-store');
  const elsewhere = await installDealTermsPackage({ ...p.input, storeRoot: otherStore });
  assert.equal(elsewhere.package_digest, first.package_digest);
  await f.select(first.package_digest);
  const current = await loadCurrentDealTermsPackage({ ...f.trust, corpusId });
  assert.equal(current.state, 'AVAILABLE'); assert.equal(current.documents[0].transaction_id, transactionId);
  assert.equal(current.module_release_refs[0].transaction_id, transactionId);
  assert.equal(current.module_release_refs[0].external_release_id, p.manifest.production_release_id);
  assert.equal((await inspectDealTermsPackage({ ...f.trust, digest: first.package_digest })).receipt.corpus_id, corpusId);
});

test('public view excludes held claims, preserves field states, exact limitations, producer labels and sources', async t => {
  const f = await fixture(t);
  const states = claim('all fact states');
  states.fields = ['PRESENT', 'ABSENT', 'NOT_APPLICABLE', 'NOT_EXAMINED'].map(factState => ({
    ...states.fields[0], field_key: `state_${factState}`, fact_state: factState, value_type: 'BOOLEAN',
    typed_value: factState === 'PRESENT' ? false : null, sort_value: factState === 'PRESENT' ? 0 : null, unit: null,
    evidence_spans: factState === 'PRESENT' ? states.fields[0].evidence_spans : [],
    examined_source_unit_id: factState === 'ABSENT' ? unitId : null,
    reason_code: factState === 'NOT_APPLICABLE' ? 'SYNTHETIC_REASON' : null
  }));
  const held = claim('review', 'REVIEW_ONLY'); held.fields[0].fact_state = 'FAILED';
  const p = await f.makePackage({ claims: [claim('normal'), claim('limited', 'APPROVED_LIMITED'),
    claim('no comparison', 'NO_COMPARISON'), states, held, claim('no output', 'NO_OUTPUT')] });
  const installed = await installDealTermsPackage(p.input);
  const result = await loadDealTermsPackage({ ...f.trust, digest: installed.package_digest });
  const doc = result.documents[0];
  assert.deepEqual(doc.claims, p.document.claims.slice(0, 4));
  assert.equal(doc.claims[0].fields[0].typed_value.amount, 0);
  assert.equal(doc.claims[1].limitation.text, 'Exact unmodified limitation.');
  assert.equal(doc.claims[2].state.review_state, 'NO_COMPARISON');
  assert.deepEqual(doc.claims[3].fields.map(field => field.typed_value), [false, null, null, null]);
  assert.deepEqual(doc.claims[3].fields.map(field => field.fact_state), ['PRESENT', 'ABSENT', 'NOT_APPLICABLE', 'NOT_EXAMINED']);
  assert.equal(doc.category_summaries.length, 4); assert.equal(doc.source_units[0].node_occurrence_id, unitId);
  assert.equal(doc.source_units.length, 1);
  assert.equal(doc.source_units[0].context_spans[0].text, 'Except as expressly stated here.');
  assert.equal(doc.counts, undefined); assert.equal(JSON.stringify(result).includes(hex('review')), false);
});

test('internal releases never activate or serve publicly, and cannot disturb an existing selection', async t => {
  const f = await fixture(t), first = await installDealTermsPackage((await f.makePackage()).input);
  await f.select(first.package_digest);
  const before = await fs.readFile(path.join(f.storeRoot, 'current.json'));
  for (const releaseState of ['REVIEW_ONLY_INTERNAL', 'LEGAL_GATE_PASSED_INTERNAL']) {
    const p = await f.makePackage({ releaseState }), installed = await installDealTermsPackage(p.input);
    assert.equal((await loadDealTermsPackage({ ...f.trust, digest: installed.package_digest })).state, 'UNAVAILABLE');
    await assert.rejects(f.select(installed.package_digest, first.package_digest, 'update'), /NOT_PUBLIC/);
  }
  assert.deepEqual(await fs.readFile(path.join(f.storeRoot, 'current.json')), before);
});

test('update uses a full snapshot and rollback selects only the exact predecessor', async t => {
  const f = await fixture(t), p1 = await f.makePackage(), one = await installDealTermsPackage(p1.input);
  const p2 = await f.makePackage({ sequence: 2, predecessor: p1.releaseId, claims: [claim('new replacement')] });
  const two = await installDealTermsPackage(p2.input);
  await assert.rejects(f.select(two.package_digest), /INITIAL_PREDECESSOR/);
  await f.select(one.package_digest);
  await f.select(two.package_digest, one.package_digest, 'update');
  const current = await loadCurrentDealTermsPackage({ ...f.trust, corpusId });
  assert.deepEqual(current.documents[0].claims.map(c => c.claim_occurrence_id), [hex('new replacement')]);
  await assert.rejects(f.select(one.package_digest, two.package_digest, 'update'), /UPDATE_LINEAGE/);
  const p3 = await f.makePackage({ sequence: 3, predecessor: p2.releaseId }), three = await installDealTermsPackage(p3.input);
  await f.select(three.package_digest, two.package_digest, 'update');
  await assert.rejects(f.select(one.package_digest, three.package_digest, 'rollback'), /EXACT_PREDECESSOR/);
  await f.select(two.package_digest, three.package_digest, 'rollback');
  await f.select(one.package_digest, two.package_digest, 'rollback');
  assert.equal((await loadCurrentDealTermsPackage({ ...f.trust, corpusId })).release_sequence, 1);
  assert.equal((await inspectDealTermsPackage({ ...f.trust, digest: three.package_digest })).receipt.release_sequence, 3);
});

test('selection rejects cross-corpus packages, forked lineage, stale writers and changed current binding', async t => {
  const f = await fixture(t), p1 = await f.makePackage(), one = await installDealTermsPackage(p1.input);
  await f.select(one.package_digest);
  const p2 = await f.makePackage({ sequence: 2, predecessor: p1.releaseId }), two = await installDealTermsPackage(p2.input);
  await assert.rejects(f.select(two.package_digest, null, 'update'), /CURRENT_SELECTION_CHANGED/);
  const other = await installDealTermsPackage((await f.makePackage({ corpus: hex('other corpus') })).input);
  await assert.rejects(f.select(other.package_digest, one.package_digest, 'update'), /CROSS_CORPUS/);
  const fork = await installDealTermsPackage((await f.makePackage({ sequence: 2, predecessor: hex('wrong release') })).input);
  await assert.rejects(f.select(fork.package_digest, one.package_digest, 'update'), /UPDATE_LINEAGE/);
  const attempts = await Promise.allSettled([f.select(two.package_digest, one.package_digest, 'update'), f.select(two.package_digest, one.package_digest, 'update')]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  const pointerPath = path.join(f.storeRoot, 'current.json');
  const bytes = await fs.readFile(pointerPath, 'utf8');
  await fs.writeFile(pointerPath, bytes.replace(p2.releaseId, p1.releaseId));
  assert.equal((await loadCurrentDealTermsPackage({ ...f.trust, corpusId })).state, 'UNAVAILABLE');
  await assert.rejects(f.select(two.package_digest, two.package_digest, 'update'), /CURRENT_BINDING_CHANGED/);
});

test('absence is read-only and trust must come from the caller, never from installed bytes', async t => {
  const f = await fixture(t);
  const absent = await loadCurrentDealTermsPackage({ ...f.trust, corpusId });
  assert.equal(absent.state, 'UNAVAILABLE');
  await assert.rejects(fs.stat(f.storeRoot), { code: 'ENOENT' });
  const p = await f.makePackage();
  await assert.rejects(installDealTermsPackage({ ...p.input, reviewedBundleDigest: hex('not reviewed') }), /UNREVIEWED_BUNDLE/);
  const installed = await installDealTermsPackage(p.input);
  for (const trustedBundleDigests of [undefined, [], [hex('other verifier')]]) {
    assert.equal((await loadDealTermsPackage({ storeRoot: f.storeRoot, digest: installed.package_digest, trustedBundleDigests })).state, 'UNAVAILABLE');
  }
});

test('complete byte validation catches changed package, source, verifier, pin, mapping, receipt and extra files', async t => {
  const f = await fixture(t), p = await f.makePackage(), installed = await installDealTermsPackage(p.input);
  const object = path.join(f.storeRoot, 'objects', installed.package_digest);
  const files = ['package/manifest.json', `package/deals/${dealKey}/deal.json`, `package/source_units/${dealKey}.json`,
    'bundle/verify.mjs', 'bundle/schema.json', 'pin.json', 'transactions.json', 'receipt.json'];
  for (const file of files) {
    const target = path.join(object, file), before = await fs.readFile(target);
    await fs.writeFile(target, Buffer.concat([before, Buffer.from(' ')]));
    assert.equal((await loadDealTermsPackage({ ...f.trust, digest: installed.package_digest })).state, 'UNAVAILABLE', file);
    await assert.rejects(installDealTermsPackage(p.input));
    assert.deepEqual(await fs.readFile(target), Buffer.concat([before, Buffer.from(' ')]), 'reinstall never overwrites');
    await fs.writeFile(target, before);
  }
  await fs.writeFile(path.join(object, 'unlisted.json'), '{}');
  assert.equal((await loadDealTermsPackage({ ...f.trust, digest: installed.package_digest })).state, 'UNAVAILABLE');
});

test('all symlinks, hard links and unsafe package paths are refused', async t => {
  const f = await fixture(t), p = await f.makePackage();
  await assert.rejects(installDealTermsPackage({ ...p.input, storeRoot: p.packageRoot }), /INPUT_STORE_OVERLAP/);
  await assert.rejects(installDealTermsPackage({ ...p.input, storeRoot: path.join(p.packageRoot, 'nested-store') }), /INPUT_STORE_OVERLAP/);
  await assert.rejects(fs.stat(path.join(p.packageRoot, 'nested-store')), { code: 'ENOENT' });
  await fs.symlink('verify.mjs', path.join(p.packageRoot, 'link.mjs'));
  await assert.rejects(installDealTermsPackage(p.input), /SYMLINK/);
  await fs.unlink(path.join(p.packageRoot, 'link.mjs'));
  await fs.link(path.join(p.packageRoot, 'verify.mjs'), path.join(p.packageRoot, 'hard.mjs'));
  await assert.rejects(installDealTermsPackage(p.input), /REGULAR_FILE/);
  await fs.unlink(path.join(p.packageRoot, 'hard.mjs'));
  const rootLink = path.join(f.temporary, 'root-link'); await fs.symlink(p.packageRoot, rootLink);
  await assert.rejects(installDealTermsPackage({ ...p.input, packageRoot: rootLink }), /NO_SYMLINK/);
  const ancestorLink = path.join(f.temporary, 'ancestor-link'); await fs.symlink(f.temporary, ancestorLink);
  await assert.rejects(installDealTermsPackage({ ...p.input, packageRoot: path.join(ancestorLink, path.basename(p.packageRoot)) }), /NO_SYMLINK/);
  const badPin = structuredClone(f.pin); badPin.members.schema.path = '../schema.json'; badPin.release_bundle_digest = bundleIdentity(badPin);
  await assert.rejects(installDealTermsPackage({ ...p.input, pin: badPin, reviewedBundleDigest: badPin.release_bundle_digest }), /PATH_INVALID/);
  p.manifest.deals[0].path = '../outside.json'; await write(p.packageRoot, 'manifest.json', json(p.manifest));
  await assert.rejects(installDealTermsPackage(p.input), /DOCUMENT_PATH/);
});

test('store child and current-pointer symlinks are not followed or overwritten', async t => {
  const f = await fixture(t), p = await f.makePackage(), installed = await installDealTermsPackage(p.input);
  const outside = path.join(f.temporary, 'outside.json'); await fs.writeFile(outside, '{}');
  await fs.symlink(outside, path.join(f.storeRoot, 'current.json'));
  await assert.rejects(f.select(installed.package_digest));
  assert.equal(await fs.readFile(outside, 'utf8'), '{}');
  assert.equal((await fs.lstat(path.join(f.storeRoot, 'current.json'))).isSymbolicLink(), true);
  await fs.unlink(path.join(f.storeRoot, 'current.json'));
  await fs.rename(path.join(f.storeRoot, 'objects'), path.join(f.temporary, 'other-objects'));
  await fs.symlink(path.join(f.temporary, 'other-objects'), path.join(f.storeRoot, 'objects'));
  assert.equal((await loadDealTermsPackage({ ...f.trust, digest: installed.package_digest })).state, 'UNAVAILABLE');
  await assert.rejects(installDealTermsPackage(p.input), /NO_SYMLINK/);
});

test('selection preserves other corpora and refuses malformed pointers or another writer’s lock', async t => {
  const f = await fixture(t), one = await installDealTermsPackage((await f.makePackage()).input);
  const otherCorpus = hex('independent corpus');
  const other = await installDealTermsPackage((await f.makePackage({ corpus: otherCorpus })).input);
  await f.select(one.package_digest); await f.select(other.package_digest, null, 'initial', otherCorpus);
  assert.equal((await loadCurrentDealTermsPackage({ ...f.trust, corpusId })).package_digest, one.package_digest);
  assert.equal((await loadCurrentDealTermsPackage({ ...f.trust, corpusId: otherCorpus })).package_digest, other.package_digest);
  const lock = path.join(f.storeRoot, '.write.lock'); await fs.writeFile(lock, 'Owned by another writer.');
  await assert.rejects(f.select(one.package_digest, one.package_digest, 'update'), { code: 'EEXIST' });
  assert.equal(await fs.readFile(lock, 'utf8'), 'Owned by another writer.'); await fs.unlink(lock);
  const pointer = path.join(f.storeRoot, 'current.json');
  await fs.writeFile(pointer, '{"schema_version":"DEAL_TERMS_CURRENT/V1","selections":1}\n');
  const badBytes = await fs.readFile(pointer);
  assert.equal((await loadCurrentDealTermsPackage({ ...f.trust, corpusId })).state, 'UNAVAILABLE');
  await assert.rejects(f.select(one.package_digest), /POINTER_INVALID/);
  assert.deepEqual(await fs.readFile(pointer), badBytes);
});

test('bad mappings, unpinned files, verifier failure and verifier mutations fail before publication', async t => {
  const f = await fixture(t), p = await f.makePackage();
  await assert.rejects(installDealTermsPackage({ ...p.input, expectedTransactions: { [dealKey]: hex('different') } }), /MAPPING/);
  await write(f.bundleRoot, 'unreviewed.mjs', 'throw new Error("unreviewed")');
  await assert.rejects(installDealTermsPackage(p.input), /UNPINNED_BUNDLE_FILE/);
  await fs.unlink(path.join(f.bundleRoot, 'unreviewed.mjs'));
  await assert.rejects(installDealTermsPackage((await f.makePackage({ valid: false })).input), /OFFLINE_VERIFIER_FAILED/);
  const mutating = await f.makePackage({ mutate: true });
  await assert.rejects(installDealTermsPackage(mutating.input), /VERIFIER_CHANGED_INPUT/);
  await assert.rejects(fs.stat(path.join(mutating.packageRoot, 'unexpected.json')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(path.join(f.storeRoot, 'objects')), []);
  assert.deepEqual(await fs.readdir(path.join(f.storeRoot, '.staging')), []);
});

test('bounded files and metadata refuse oversized and excessively numerous inputs', async t => {
  const f = await fixture(t), p = await f.makePackage();
  const large = path.join(p.packageRoot, 'large.bin'), handle = await fs.open(large, 'wx');
  await handle.truncate(LIMITS.fileBytes + 1); await handle.close();
  await assert.rejects(installDealTermsPackage(p.input), /FILE_LIMIT/);
  await fs.unlink(large);
  await Promise.all(Array.from({ length: LIMITS.files + 1 }, (_, index) => write(p.packageRoot, `extra-${index}.json`, '{}')));
  await assert.rejects(installDealTermsPackage(p.input), /FILE_COUNT_LIMIT/);
  await assert.rejects(fs.stat(f.storeRoot), { code: 'ENOENT' });
});

test('CLI install, explicit select, inspect and rollback use the same checked store', async t => {
  const f = await fixture(t), p = await f.makePackage(), input = path.join(f.temporary, 'command.json');
  await fs.writeFile(input, json(p.input));
  const installed = await cli(['install', input]);
  await fs.writeFile(input, json({ ...f.trust, corpusId, digest: installed.package_digest, expectedCurrentDigest: null }));
  assert.equal((await cli(['select', input])).changed, true);
  assert.equal((await cli(['inspect', input])).package_digest, installed.package_digest);
  assert.equal((await cli(['current', input])).state, 'AVAILABLE');
  await assert.rejects(cli(['rollback', input]), /CURRENT_SELECTION_CHANGED/);
  await assert.rejects(cli(['unknown', input]), /Usage/);
});
