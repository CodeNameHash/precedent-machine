'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const harness = require('../scripts/experiments/run-local-ordinary-development.cjs');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const codec = require('../lib/storylines/shared-source-record-codec').createSharedSourceRecordCodec();
async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'governed-admission-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = await require('./helpers/background-section-structure-fixture').createBackgroundSourceFixture();
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(source);
  const document = [...source.core.store.documents.values()][0];
  const admission = [...source.core.store.admissions.values()][0];
  const transaction = [...source.core.store.transactions.values()][0];
  const binding = { transaction_input: { target_identity: '0000000001',
    transaction_anchor: { issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
      document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    source_policy: { policy_id: 'synthetic', version: '1', digest: 'a'.repeat(64) },
    assessment_partition: 'EVALUATION',
    execution_policy: { policy_id: 'synthetic-original', version: '1', digest: 'b'.repeat(64) } };
  const request = require('../lib/storylines/ordinary-source-intake-request').createOrdinarySourceIntakeRequest({
    request: { source_selection_key: 'synthetic-original', source_url: document.requested_url,
      request_nonce: crypto.randomUUID() }, catalogue: { resolve: () => binding } });
  const records = new Map(), bodies = new Map();
  const coreStore = Object.create(source.core.store);
  coreStore.getDocument = async id => id === document.document_id ? document : null;
  coreStore.getAdmission = async id => id === admission.admission_set_id ? admission : null;
  const journal = require('../lib/storylines/ordinary-source-package-journal').createOrdinarySourcePackageJournal({
    core_store: coreStore, intake_request: request, requested_at: '2026-10-20T12:00:00.000Z',
    journal_store: { get: async id => records.get(id) || null,
      putIfAbsent: async (id, value) => { if (!records.has(id)) records.set(id, value); },
      compareAndSwap: async (id, version, value) => { assert.equal(records.get(id).version, version); records.set(id, value); } },
    body_storage: { put: async ({ key, bytes }) => { bodies.set(key, bytes); return { key, sha256: sha(bytes), byte_length: bytes.length }; },
      read: async ({ key }) => bodies.get(key) } });
  await journal.store.writeBatch({ transactions: [transaction] });
  await journal.store.writeBatch({ documents: [document], admissions: [admission] });
  await journal.confirmCoreResult({ admission_set_id: admission.admission_set_id });
  const body = { schema: 'storylines-private-admitted-source-capture/1.0.0',
    intake_request: request, document, admission, transaction, journal_record: [...records.values()][0] };
  const artifact = { ...body, record_sha256: sha(codec.canonicalJson(body)) };
  const file = path.join(root, 'original.json'); fs.writeFileSync(file, JSON.stringify(artifact), { mode: 0o600 });
  const descriptor = require('../lib/storylines/ordinary-governed-source-descriptor').createOrdinaryGovernedSourceDescriptor({
    scope: { ordinary_source_intake_id: request.ordinary_source_intake_id, request_digest: request.request_digest,
      transaction_id: source.transactionId, admission_set_id: source.admissionSetId, source_policy: binding.source_policy,
      expected_source_roles: binding.expected_source_roles, present_source_roles: [binding.source_role], source_gaps: [],
      status: 'SOURCE_SCOPE_SATISFIED' },
    packageDocument: document, sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const bundle = require('../lib/storylines/local-source-bundle').createLocalSourceBundle({
    transactionId: source.transactionId, admissionSetId: source.admissionSetId, packageDocument: document,
    sourceUnits: section.source_units, orderedSection: section.ordered_section, governedSourceDescriptor: descriptor });
  const sourceDirectory = path.join(root, 'source');
  require('../lib/storylines/local-source-bundle').saveLocalSourceBundle({ directory: sourceDirectory, bundle });
  const binary = path.join(root, 'never-called');
  fs.writeFileSync(binary, '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  const auth = path.join(root, 'auth'); fs.mkdirSync(auth, { mode: 0o700 });
  const { execution_policy, ...sourceAdmission } = binding;
  const input = { directory: path.join(root, 'run'), sourceDirectory,
    executionProfile: 'phase2-meeting-owner-context/2.14',
    sourceAuditProfile: 'phase2-prose-support/development-six-candidate-96k-sixteen-source/2.7',
    originalAdmission: { file, sha256: sha(fs.readFileSync(file)) },
    sourceAdmission: { ...sourceAdmission, assessment_partition: 'DEVELOPMENT' },
    providerOptions: { binaryPath: binary, model: 'synthetic-never-called', reasoningEffort: 'medium',
      parentEnv: { CODEX_HOME: auth }, maxInputBytes: 262144, maxStdoutBytes: 1048576, maxStderrBytes: 65536 } };
  return { root, input, bundle, artifact };
}
test('explicit governed admission rebinds only intake identity and cold verifies without dispatch', async t => {
  const f = await fixture(t), before = fs.readFileSync(f.input.originalAdmission.file);
  const result = await harness.prepare(f.input);
  const cold = require(path.join(result.runtime, 'scripts/experiments/run-local-ordinary-development.cjs'));
  const verified = await cold.verify(result.directory, result.frozen_sha256);
  assert.equal(verified.job.status, 'QUEUED');
  const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({
    directory: verified.catalogues.resolve(verified.config.selection_key).execution.directory }).bundle;
  assert.notEqual(loaded.bundle_id, f.bundle.bundle_id);
  for (const key of ['package_document','source_units','ordered_section','source_gaps','transaction_id','admission_set_id'])
    assert.deepEqual(loaded[key], f.bundle[key]);
  const omit = value => Object.fromEntries(Object.entries(value).filter(([key]) =>
    !['ordinary_governed_source_descriptor_id','ordinary_source_intake_id','request_digest'].includes(key)));
  assert.deepEqual(omit(loaded.governed_source_descriptor), omit(f.bundle.governed_source_descriptor));
  assert(fs.readFileSync(f.input.originalAdmission.file).equals(before));
  const frozenFile = path.join(result.directory, 'frozen.json'), frozenBytes = fs.readFileSync(frozenFile);
  const changedConfig = JSON.parse(frozenBytes);
  changedConfig.governed_source_rebinding.original_bundle_id = 'local-source-bundle:' + '0'.repeat(64);
  fs.writeFileSync(frozenFile, JSON.stringify(changedConfig));
  await assert.rejects(cold.verify(result.directory, sha(fs.readFileSync(frozenFile))));
  fs.writeFileSync(frozenFile, frozenBytes);
  const installedFile = path.join(verified.catalogues.resolve(verified.config.selection_key).execution.directory, 'local-source-bundle.json');
  const installedBytes = fs.readFileSync(installedFile), altered = JSON.parse(installedBytes);
  altered.source_units[0].text += ' altered';
  fs.writeFileSync(installedFile, JSON.stringify(altered));
  await assert.rejects(cold.verify(result.directory, result.frozen_sha256));
  fs.writeFileSync(installedFile, installedBytes);
  fs.appendFileSync(f.input.originalAdmission.file, ' ');
  await assert.rejects(cold.verify(result.directory, result.frozen_sha256), /ORIGINAL_ADMISSION_CHANGED/);
});
test('governed missing, stale and foreign admission refuse before creating any run directory', async t => {
  const f = await fixture(t);
  for (const mutate of [
    value => { delete value.originalAdmission; },
    value => { value.originalAdmission.sha256 = '0'.repeat(64); },
    value => { value.sourceAdmission.source_policy.digest = '0'.repeat(64); },
    value => { value.sourceAdmission.transaction_input.announced_transaction_ordinal = 1; }
  ]) {
    const input = structuredClone(f.input); mutate(input);
    await assert.rejects(harness.prepare(input));
    assert.equal(fs.existsSync(input.directory), false);
  }
  const changed = structuredClone(f.artifact);
  changed.document.document_id = '0'.repeat(64);
  delete changed.record_sha256;
  changed.record_sha256 = sha(codec.canonicalJson(changed));
  fs.writeFileSync(f.input.originalAdmission.file, JSON.stringify(changed));
  const input = structuredClone(f.input);
  input.originalAdmission.sha256 = sha(fs.readFileSync(input.originalAdmission.file));
  await assert.rejects(harness.prepare(input));
  assert.equal(fs.existsSync(input.directory), false);
});
