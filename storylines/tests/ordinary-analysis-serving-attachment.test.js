'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { deriveOrdinaryAnalysisResultReceiptId }
  = require('../lib/server/ordinary-analysis-result-package');
const { DERIVATION_VERSION, DERIVATION_DIGEST,
  DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1 }
  = require('../lib/server/ordinary-analysis-serving-artifact');
const { ATTACHMENT_SCHEMA, createOrdinaryAnalysisServingAttachment,
  validateOrdinaryAnalysisServingAttachment }
  = require('../lib/server/ordinary-analysis-serving-attachment');

function readyJob() {
  const binding = {
    host_id: 'test-host', source_bundle_id: `local-source-bundle:${'1'.repeat(64)}`,
    extraction_profile_identity: { profile_id: 'process', version: '2.0.0',
      contract_version: 'process/2.0.0', digest: '2'.repeat(64) },
    source_audit_profile_identity: { profile_id: 'audit', version: '2.1.0',
      contract_version: 'audit/2.1.0', digest: '3'.repeat(64) },
    runner_version: 'runner/1.0.0', provider_settings_digest: '4'.repeat(64),
    assessment_partition: 'DEVELOPMENT'
  };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'fixture',
    request_nonce: '11111111-1111-4111-8111-111111111111' },
  catalogue: { resolve: () => binding }, clock: () => '2026-09-06T10:00:00.000Z' });
  return { ...structuredClone(queued), status: 'READY', version: 3,
    updated_at: '2026-09-06T10:05:00.000Z', outcome: {
      analysis_run_id: `analysis-run:${'5'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'6'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'7'.repeat(64)}`,
      completed_source_units: 120, total_source_units: 120 } };
}

function packageFiles() {
  return [
    { relative_path: 'local-source-bundle.json', byte_length: 100, sha256: '8'.repeat(64) },
    { relative_path: 'analysis/phase1a-analysis.json', byte_length: 200,
      sha256: '9'.repeat(64) },
    { relative_path: 'analysis/candidate-source-audit.json', byte_length: 300,
      sha256: 'a'.repeat(64) }
  ];
}

function authority(job, version = DERIVATION_VERSION, digest = DERIVATION_DIGEST) {
  return { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, job_version: job.version,
    request_binding: structuredClone(job.request.binding), ready_outcome: structuredClone(job.outcome),
    derivation_version: version, derivation_digest: digest, package_files: packageFiles() };
}

function descriptor() {
  return { serving_manifest_id: `ordinary-analysis-serving-manifest:${'b'.repeat(64)}`,
    byte_length: 4096, sha256: 'c'.repeat(64) };
}

function validInput(version = DERIVATION_VERSION, digest = DERIVATION_DIGEST) {
  const job = readyJob();
  const selectedAuthority = authority(job, version, digest);
  return { job, authority: selectedAuthority,
    result_package_receipt_id: deriveOrdinaryAnalysisResultReceiptId({ job,
      files: selectedAuthority.package_files }), manifest_descriptor: descriptor() };
}

function deeplyFrozen(value) {
  if (!value || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true);
  Object.values(value).forEach(deeplyFrozen);
}

test('exact READY job creates one detached immutable attachment for serving 1.0 and 1.1', () => {
  for (const [version, digest] of [[DERIVATION_VERSION, DERIVATION_DIGEST],
    [DERIVATION_VERSION_1_1, DERIVATION_DIGEST_1_1]]) {
    const input = validInput(version, digest);
    const attachment = createOrdinaryAnalysisServingAttachment(input);
    assert.equal(attachment.schema, ATTACHMENT_SCHEMA);
    assert.match(attachment.attachment_id,
      /^ordinary-analysis-serving-attachment:[a-f0-9]{64}$/);
    assert.deepEqual(Object.keys(attachment).sort(), ['attachment_id', 'authority',
      'manifest_descriptor', 'result_package_receipt_id', 'schema']);
    assert.deepEqual(validateOrdinaryAnalysisServingAttachment({ job: input.job, attachment }),
      attachment);
    deeplyFrozen(attachment);
    input.authority.package_files[0].byte_length = 999;
    input.manifest_descriptor.byte_length = 999;
    assert.equal(attachment.authority.package_files[0].byte_length, 100);
    assert.equal(attachment.manifest_descriptor.byte_length, 4096);
  }
});

test('attachment refuses a different job, version, request binding, outcome or receipt', () => {
  const input = validInput();
  const attachment = createOrdinaryAnalysisServingAttachment(input);
  const changed = value => validateOrdinaryAnalysisServingAttachment({ job: value, attachment });
  assert.throws(() => changed({ ...input.job, status: 'PAUSED', outcome: {
    code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
    total_source_units: 120 } }), /ATTACHMENT_JOB_INVALID/);
  assert.throws(() => changed({ ...input.job, version: 4 }), /ATTACHMENT_JOB_MISMATCH/);
  assert.throws(() => createOrdinaryAnalysisServingAttachment({ ...input,
    authority: { ...input.authority, request_binding: { ...input.authority.request_binding,
      host_id: 'other-host' } } }), /ATTACHMENT_JOB_MISMATCH/);
  assert.throws(() => createOrdinaryAnalysisServingAttachment({ ...input,
    authority: { ...input.authority, ready_outcome: { ...input.authority.ready_outcome,
      analysis_run_id: `analysis-run:${'d'.repeat(64)}` } } }), /ATTACHMENT_JOB_MISMATCH/);
  assert.throws(() => createOrdinaryAnalysisServingAttachment({ ...input,
    result_package_receipt_id: `ordinary-analysis-result-package-receipt:${'e'.repeat(64)}` }),
  /ATTACHMENT_RECEIPT_MISMATCH/);
});

test('attachment refuses wrong manifest metadata, unsupported derivation and changed identity', () => {
  const input = validInput();
  assert.throws(() => createOrdinaryAnalysisServingAttachment({ ...input,
    manifest_descriptor: { ...input.manifest_descriptor, byte_length: 0 } }),
  /ATTACHMENT_METADATA_INVALID/);
  for (const key of ['serving_manifest_id', 'sha256']) {
    assert.throws(() => createOrdinaryAnalysisServingAttachment({ ...input,
      manifest_descriptor: { ...input.manifest_descriptor,
        [key]: [input.manifest_descriptor[key]] } }), /ATTACHMENT_METADATA_INVALID/);
  }
  assert.throws(() => createOrdinaryAnalysisServingAttachment({ ...input,
    authority: { ...input.authority, derivation_version: '__proto__',
      derivation_digest: undefined } }), /ATTACHMENT_INPUT_INVALID/);
  const attachment = createOrdinaryAnalysisServingAttachment(input);
  assert.throws(() => validateOrdinaryAnalysisServingAttachment({ job: input.job,
    attachment: { ...attachment, manifest_descriptor: { ...attachment.manifest_descriptor,
      sha256: 'f'.repeat(64) } } }), /ATTACHMENT_ID_INVALID/);
});

test('attachment rejects inherited keys, hidden properties, symbols and accessors without invoking them', () => {
  const input = validInput();
  const inherited = Object.create({ extra: true });
  Object.assign(inherited, input);
  assert.throws(() => createOrdinaryAnalysisServingAttachment(inherited),
    /ATTACHMENT_INPUT_INVALID/);
  const hidden = { ...input };
  Object.defineProperty(hidden, 'hidden', { value: true });
  assert.throws(() => createOrdinaryAnalysisServingAttachment(hidden),
    /ATTACHMENT_INPUT_INVALID/);
  const symbol = { ...input, [Symbol('hidden')]: true };
  assert.throws(() => createOrdinaryAnalysisServingAttachment(symbol),
    /ATTACHMENT_INPUT_INVALID/);
  let invoked = false;
  const accessor = { ...input };
  Object.defineProperty(accessor, 'authority', { enumerable: true, get() {
    invoked = true; throw new Error('MUST_NOT_RUN');
  } });
  assert.throws(() => createOrdinaryAnalysisServingAttachment(accessor),
    /ATTACHMENT_INPUT_INVALID/);
  assert.equal(invoked, false);
  const cyclic = { ...input }; cyclic.self = cyclic;
  assert.throws(() => createOrdinaryAnalysisServingAttachment(cyclic),
    /ATTACHMENT_INPUT_INVALID/);
  const shared = validInput();
  shared.authority.request_binding = shared.job.request.binding;
  shared.authority.ready_outcome = shared.job.outcome;
  assert.match(createOrdinaryAnalysisServingAttachment(shared).attachment_id,
    /^ordinary-analysis-serving-attachment:[a-f0-9]{64}$/);
  let toJSONCalls = 0;
  const active = validInput();
  active.job.toJSON = () => { toJSONCalls += 1; return readyJob(); };
  assert.throws(() => createOrdinaryAnalysisServingAttachment(active),
    /ATTACHMENT_INPUT_INVALID/);
  assert.equal(toJSONCalls, 0);
});
