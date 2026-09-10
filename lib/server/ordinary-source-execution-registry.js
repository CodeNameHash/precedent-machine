'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { DISCLOSURE_PROCESS_PROFILE } = require('../storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshotProfile }
  = require('../storylines/phase1c-candidate-source-audit');
const { contentId } = require('../storylines/phase0-analysis');
const { BUNDLE_FILENAME, BUNDLE_SCHEMA, BUNDLE_SCHEMA_V1_1, createLocalSourceBundle,
  createVerifiedLocalSourceBundleReader, saveLocalSourceBundle }
  = require('../storylines/local-source-bundle');
const { assertOrdinaryGovernedSourceDescriptor }
  = require('../storylines/ordinary-governed-source-descriptor');
const { assertOrdinarySourceIntakeRequest }
  = require('../storylines/ordinary-source-intake-request');
const { createSharedSourceRecordCodec }
  = require('../storylines/shared-source-record-codec');
const { LOCAL_ANALYSIS_RUNNER_VERSION, ordinaryAnalysisProfileIdentity,
  ordinaryAnalysisProviderSettingsDigest } = require('../storylines/ordinary-analysis-worker');
const { createCodexCliModelProvider } = require('../storylines/codex-cli-model-provider');
const { getProcessProfileDefinition } = require('../storylines/process-profile-runtime');

const INSTALLED_POLICY_SCHEMA = 'storylines-ordinary-source-installed-execution-policy/1.0.0';
const REGISTRY_RECORD_SCHEMA = 'storylines-ordinary-source-execution-registry-record/1.0.0';
const RECORD_FILE = 'execution.json';
const MAX_RECORD_BYTES = 512 * 1024;
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const DIGEST = /^[a-f0-9]{64}$/;
const JOURNAL_ID = /^ordinary-source-package-journal:[a-f0-9]{64}$/;
const SELECTION_KEY = /^intake\/([a-f0-9]{64})$/;
let recordCodec = null;

function failure(code) {
  return new Error(`ORDINARY_SOURCE_EXECUTION_REGISTRY_${code}`);
}

function sharedSourceRecordCodec() {
  if (recordCodec === null) recordCodec = createSharedSourceRecordCodec();
  return recordCodec;
}

function dataProperty(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable === true && Object.hasOwn(descriptor, 'value');
}

function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));
}

function exactEmptyArray(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== 1 || value.length !== 0) return false;
  const length = Object.getOwnPropertyDescriptor(value, 'length');
  return length && Object.hasOwn(length, 'value') && length.value === 0;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(stable(value));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function clone(value) {
  return JSON.parse(canonicalJson(value));
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function exactPrivateDirectory(value, code) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value
    || [path.parse(value).root, os.homedir(), process.cwd()].includes(value)) throw failure(code);
  let metadata;
  try { metadata = fs.lstatSync(value); } catch { throw failure(code); }
  if (!metadata.isDirectory() || metadata.isSymbolicLink() || fs.realpathSync(value) !== value
    || (metadata.mode & 0o077) !== 0) throw failure(code);
  return value;
}

function exactExecutable(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value) {
    throw failure('POLICY_INVALID');
  }
  let metadata;
  try { metadata = fs.lstatSync(value); } catch { throw failure('POLICY_INVALID'); }
  if (!metadata.isFile() || metadata.isSymbolicLink() || fs.realpathSync(value) !== value
    || (metadata.mode & 0o111) === 0) throw failure('POLICY_INVALID');
  return metadata;
}

function exactAuthenticationDirectory(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || path.resolve(value) !== value
    || [path.parse(value).root, os.homedir(), process.cwd()].includes(value)) {
    throw failure('POLICY_INVALID');
  }
  try {
    const directory = fs.lstatSync(value);
    if (!directory.isDirectory() || directory.isSymbolicLink() || fs.realpathSync(value) !== value
      || (directory.mode & 0o022) !== 0 || typeof process.getuid !== 'function'
      || directory.uid !== process.getuid()) throw failure('POLICY_INVALID');
    if ((directory.mode & 0o077) === 0) return value;
    const authFile = path.join(value, 'auth.json');
    const credential = fs.lstatSync(authFile);
    if (!credential.isFile() || credential.isSymbolicLink() || fs.realpathSync(authFile) !== authFile
      || credential.uid !== directory.uid || credential.nlink !== 1
      || (credential.mode & 0o077) !== 0) throw failure('POLICY_INVALID');
  } catch { throw failure('POLICY_INVALID'); }
  return value;
}

function validateProviderOptions(value) {
  const keys = ['model', 'reasoningEffort', 'binaryPath', 'parentEnv', 'maxInputBytes',
    'maxStdoutBytes', 'maxStderrBytes'];
  if (!exactObject(value, keys) || typeof value.model !== 'string' || value.model.length < 1
    || typeof value.reasoningEffort !== 'string' || value.reasoningEffort.length < 1
    || !exactObject(value.parentEnv, ['CODEX_HOME'])
    || ['maxInputBytes', 'maxStdoutBytes', 'maxStderrBytes']
      .some(key => !Number.isSafeInteger(value[key]) || value[key] < 1)) throw failure('POLICY_INVALID');
  exactExecutable(value.binaryPath);
  exactAuthenticationDirectory(value.parentEnv.CODEX_HOME);
  return clone(value);
}

function validateDurableIdentity(value, providerOptions) {
  let supplied;
  try { supplied = sharedSourceRecordCodec().cloneRecord(value); }
  catch { throw failure('POLICY_INVALID'); }
  let authoritative;
  try {
    authoritative = createCodexCliModelProvider(providerOptions).durableInvocationIdentity;
  } catch { throw failure('POLICY_INVALID'); }
  if (!isDeepStrictEqual(supplied, authoritative)) throw failure('POLICY_INVALID');
  return clone(authoritative);
}

function transactionMatchesBundle(bundle, input) {
  const identityPayload = { schema: 'PUBLIC_MA_DEAL/V1', payload: {
    target_cik: input.target_identity,
    transaction_anchor: input.transaction_anchor,
    announced_transaction_ordinal: input.announced_transaction_ordinal
  } };
  try {
    sharedSourceRecordCodec().transactionRecord({
      schema_version: 'SHARED_SOURCE_TRANSACTION/V1', transaction_id: bundle.transaction_id,
      target_identity: input.target_identity, transaction_anchor: input.transaction_anchor,
      announced_transaction_ordinal: input.announced_transaction_ordinal,
      identity_payload: identityPayload,
      component_version: bundle.package_document.component_version,
      component_digest: bundle.package_document.component_digest
    });
    return true;
  } catch { return false; }
}

function createOrdinarySourceInstalledExecutionPolicy({ policy_id: policyId, version,
  durable_invocation_identity: durableIdentity, provider_options: providerOptions } = {}) {
  if (typeof policyId !== 'string' || !SAFE_NAME.test(policyId)
    || typeof version !== 'string' || !SAFE_NAME.test(version)) throw failure('POLICY_INVALID');
  getProcessProfileDefinition(DISCLOSURE_PROCESS_PROFILE);
  assertCandidateSourceAuditProfile(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  assertCandidateSourceAuditSnapshotProfile({ extraction_profile: DISCLOSURE_PROCESS_PROFILE },
    PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  const checkedOptions = validateProviderOptions(providerOptions);
  const checkedIdentity = validateDurableIdentity(durableIdentity, checkedOptions);
  const extractionIdentity = ordinaryAnalysisProfileIdentity(DISCLOSURE_PROCESS_PROFILE);
  const sourceAuditIdentity = ordinaryAnalysisProfileIdentity(
    PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  const providerSettingsDigest = ordinaryAnalysisProviderSettingsDigest(
    checkedIdentity, checkedOptions);
  const body = {
    schema: INSTALLED_POLICY_SCHEMA,
    policy_id: policyId,
    version,
    extraction_profile_identity: extractionIdentity,
    source_audit_profile_identity: sourceAuditIdentity,
    runner_version: LOCAL_ANALYSIS_RUNNER_VERSION,
    durable_invocation_identity: checkedIdentity,
    provider_options: checkedOptions,
    provider_settings_digest: providerSettingsDigest
  };
  return deepFreeze({ ...body, identity: { policy_id: policyId, version,
    digest: contentId('ordinary-source-installed-execution-policy', body).split(':')[1] } });
}

function validateInstalledPolicy(value) {
  let supplied;
  try { supplied = sharedSourceRecordCodec().cloneRecord(value); }
  catch { throw failure('POLICY_INVALID'); }
  if (!exactObject(supplied, ['schema', 'policy_id', 'version', 'extraction_profile_identity',
    'source_audit_profile_identity', 'runner_version', 'durable_invocation_identity',
    'provider_options', 'provider_settings_digest', 'identity'])) throw failure('POLICY_INVALID');
  const rebuilt = createOrdinarySourceInstalledExecutionPolicy({ policy_id: supplied.policy_id,
    version: supplied.version, durable_invocation_identity: supplied.durable_invocation_identity,
    provider_options: supplied.provider_options });
  if (!isDeepStrictEqual(rebuilt, supplied)) throw failure('POLICY_INVALID');
  return rebuilt;
}

function validateStoredInstalledPolicy(value, current) {
  if (isDeepStrictEqual(value, current)) return current;
  const { identity: omitted, ...currentBody } = clone(current);
  const body = { ...currentBody,
    provider_settings_digest: ordinaryAnalysisProviderSettingsDigest(
      current.durable_invocation_identity,
      { ...current.provider_options,
        parserVersion: 'storylines-codex-cli-jsonl/1.0.0' }) };
  const historical = { ...body, identity: { policy_id: body.policy_id, version: body.version,
    digest: contentId('ordinary-source-installed-execution-policy', body).split(':')[1] } };
  if (!isDeepStrictEqual(value, historical)) throw failure('RECORD_INVALID');
  return historical;
}

function ensurePrivateChild(parent, name) {
  const selected = path.join(parent, name);
  try { fs.mkdirSync(selected, { mode: 0o700 }); } catch (error) {
    if (error.code !== 'EEXIST') throw failure('WRITE_FAILED');
  }
  return exactPrivateDirectory(selected, 'PATH_UNSAFE');
}

function recordPath(root, selectionKey) {
  const match = SELECTION_KEY.exec(selectionKey);
  if (!match) throw failure('SELECTION_KEY_INVALID');
  return path.join(root, 'intake', match[1], RECORD_FILE);
}

function existingEntryDirectory(root, selectionKey) {
  const file = recordPath(root, selectionKey);
  const intakeDirectory = path.dirname(path.dirname(file));
  let intakeMetadata;
  try { intakeMetadata = fs.lstatSync(intakeDirectory); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw failure('PATH_UNSAFE');
  }
  if (!intakeMetadata.isDirectory() || intakeMetadata.isSymbolicLink()
    || fs.realpathSync(intakeDirectory) !== intakeDirectory
    || (intakeMetadata.mode & 0o077) !== 0) throw failure('PATH_UNSAFE');
  const entryDirectory = path.dirname(file);
  let entryMetadata;
  try { entryMetadata = fs.lstatSync(entryDirectory); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw failure('PATH_UNSAFE');
  }
  if (!entryMetadata.isDirectory() || entryMetadata.isSymbolicLink()
    || fs.realpathSync(entryDirectory) !== entryDirectory
    || (entryMetadata.mode & 0o077) !== 0) throw failure('PATH_UNSAFE');
  return entryDirectory;
}

function readPrivateBundleFile(sourceDirectory) {
  try {
    fs.lstatSync(path.join(sourceDirectory, 'combined-source-bundle.json'));
    throw failure('COMBINED_SOURCE_NOT_SUPPORTED');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const file = path.join(sourceDirectory, BUNDLE_FILENAME);
  let before;
  try { before = fs.lstatSync(file); } catch { throw failure('RECORD_INVALID'); }
  if (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o077) !== 0
    || before.size < 1 || before.size > MAX_BUNDLE_BYTES) {
    throw failure('RECORD_INVALID');
  }
  let descriptor;
  try { descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch { throw failure('RECORD_INVALID'); }
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || (opened.mode & 0o077) !== 0) {
      throw failure('RECORD_INVALID');
    }
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    if (bytes.length !== opened.size || after.dev !== opened.dev || after.ino !== opened.ino
      || after.size !== opened.size || (after.mode & 0o077) !== 0) {
      throw failure('RECORD_INVALID');
    }
    return { bytes, identity: { dev: opened.dev, ino: opened.ino, size: opened.size } };
  } finally { fs.closeSync(descriptor); }
}

function readRecordFile(file) {
  let before;
  try { before = fs.lstatSync(file); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw failure('READ_FAILED');
  }
  if (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o077) !== 0
    || before.size < 1 || before.size > MAX_RECORD_BYTES) throw failure('READ_FAILED');
  let descriptor;
  try { descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch { throw failure('READ_FAILED'); }
  try {
    const opened = fs.fstatSync(descriptor);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size || (opened.mode & 0o077) !== 0) throw failure('READ_FAILED');
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    if (bytes.length !== opened.size || !after.isFile() || after.size !== opened.size
      || after.dev !== opened.dev || after.ino !== opened.ino
      || (after.mode & 0o077) !== 0) throw failure('READ_FAILED');
    let value;
    try { value = JSON.parse(bytes.toString('utf8')); } catch { throw failure('READ_FAILED'); }
    if (!Buffer.from(`${canonicalJson(value)}\n`, 'utf8').equals(bytes)) throw failure('READ_FAILED');
    return value;
  } finally { fs.closeSync(descriptor); }
}

function writeRecordFile(file, record) {
  const bytes = Buffer.from(`${canonicalJson(record)}\n`, 'utf8');
  if (bytes.length > MAX_RECORD_BYTES) throw failure('RECORD_TOO_LARGE');
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.linkSync(temporary, file);
    const parent = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  } catch (error) {
    if (error.code !== 'EEXIST') throw failure('WRITE_FAILED');
  } finally {
    if (descriptor !== null && descriptor !== undefined) fs.closeSync(descriptor);
    try { fs.unlinkSync(temporary); } catch (error) {
      if (error.code !== 'ENOENT') throw failure('WRITE_FAILED');
    }
  }
}

function createSuppliedBundle(value) {
  const governed = value?.schema === BUNDLE_SCHEMA_V1_1;
  const fields = ['bundle_id', 'schema', 'transaction_id', 'admission_set_id',
    'package_document', 'source_units', 'ordered_section', 'source_gaps',
    ...(governed ? ['governed_source_descriptor'] : [])];
  if (!exactObject(value, fields)
    || ![BUNDLE_SCHEMA, BUNDLE_SCHEMA_V1_1].includes(value.schema)
    || !exactEmptyArray(value.source_gaps)) {
    throw failure('BUNDLE_INVALID');
  }
  let rebuilt;
  try {
    rebuilt = createLocalSourceBundle({ transactionId: value.transaction_id,
      admissionSetId: value.admission_set_id, packageDocument: value.package_document,
      sourceUnits: value.source_units, orderedSection: value.ordered_section,
      sourceGaps: value.source_gaps,
      ...(governed ? { governedSourceDescriptor: value.governed_source_descriptor } : {}) });
  } catch { throw failure('BUNDLE_INVALID'); }
  if (!isDeepStrictEqual(rebuilt, value)) throw failure('BUNDLE_INVALID');
  return clone(rebuilt);
}

function assertBundleIntakeBinding(bundle, request, code) {
  if (bundle.schema !== BUNDLE_SCHEMA_V1_1) return;
  try {
    assertOrdinaryGovernedSourceDescriptor(bundle.governed_source_descriptor, {
      transactionId: bundle.transaction_id, admissionSetId: bundle.admission_set_id,
      sourceGaps: bundle.source_gaps,
      packageDocument: bundle.package_document, sourceUnits: bundle.source_units,
      orderedSection: bundle.ordered_section, intakeRequest: request
    });
  } catch { throw failure(code); }
}

function createOrdinarySourceExecutionRegistry({ directory, host_id: hostId,
  installed_policy: suppliedPolicy } = {}) {
  const root = exactPrivateDirectory(directory, 'DIRECTORY_INVALID');
  if (typeof hostId !== 'string' || !SAFE_NAME.test(hostId)) throw failure('CONFIG_INVALID');
  const installedPolicy = validateInstalledPolicy(suppliedPolicy);
  const bundleReaders = new Map();

  function loadBundle(sourceDirectory) {
    exactPrivateDirectory(sourceDirectory, 'RECORD_INVALID');
    const directory = fs.lstatSync(sourceDirectory);
    const file = fs.lstatSync(path.join(sourceDirectory, BUNDLE_FILENAME));
    const identity = { directory_dev: directory.dev, directory_ino: directory.ino,
      file_dev: file.dev, file_ino: file.ino, file_size: file.size };
    let cached = bundleReaders.get(sourceDirectory);
    if (!cached || !isDeepStrictEqual(cached.identity, identity)) {
      cached = { identity,
        reader: createVerifiedLocalSourceBundleReader({ directory: sourceDirectory }) };
      bundleReaders.set(sourceDirectory, cached);
    }
    return cached.reader.load();
  }

  function executionFor(sourceDirectory, assessmentPartition) {
    return { directory: sourceDirectory,
      extraction_profile: clone(DISCLOSURE_PROCESS_PROFILE),
      source_audit_profile: clone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
      runner_version: installedPolicy.runner_version,
      durable_invocation_identity: clone(installedPolicy.durable_invocation_identity),
      provider_options: clone(installedPolicy.provider_options),
      ...(assessmentPartition ? { assessment_partition: assessmentPartition } : {}) };
  }

  function validateRecord(value, selectionKey) {
    const recordPolicy = validateStoredInstalledPolicy(value?.installed_policy, installedPolicy);
    if (!exactObject(value, ['schema', 'selection_key', 'ordinary_source_intake_id',
      'intake_request', 'source_package_journal_id', 'host_id', 'source_bundle',
      'installed_policy', 'binding', 'record_sha256'])
      || value.schema !== REGISTRY_RECORD_SCHEMA || value.selection_key !== selectionKey
      || value.ordinary_source_intake_id !== `ordinary-source-intake:${selectionKey.slice(7)}`
      || value.host_id !== hostId) {
      throw failure('RECORD_INVALID');
    }
    const { record_sha256: recordSha256, ...recordBody } = value;
    if (recordSha256 !== sha256(canonicalJson(recordBody))) throw failure('RECORD_INVALID');
    let request;
    try { request = assertOrdinarySourceIntakeRequest(value.intake_request); }
    catch { throw failure('RECORD_INVALID'); }
    if (request.ordinary_source_intake_id !== value.ordinary_source_intake_id
      || !isDeepStrictEqual(request.binding.execution_policy, recordPolicy.identity)
      || value.source_package_journal_id !== contentId('ordinary-source-package-journal', {
        ordinary_source_intake_id: value.ordinary_source_intake_id
      })) throw failure('RECORD_INVALID');
    const entryDirectory = existingEntryDirectory(root, selectionKey);
    if (entryDirectory === null) throw failure('RECORD_INVALID');
    const sourceDirectory = path.join(entryDirectory, 'source');
    exactPrivateDirectory(sourceDirectory, 'RECORD_INVALID');
    const beforeBundle = readPrivateBundleFile(sourceDirectory);
    let loaded;
    try { loaded = loadBundle(sourceDirectory).bundle; }
    catch { throw failure('RECORD_INVALID'); }
    assertBundleIntakeBinding(loaded, request, 'RECORD_INVALID');
    const afterBundle = readPrivateBundleFile(sourceDirectory);
    if (!isDeepStrictEqual(afterBundle.identity, beforeBundle.identity)
      || !afterBundle.bytes.equals(beforeBundle.bytes)) {
      throw failure('RECORD_INVALID');
    }
    const summary = { directory: sourceDirectory, bundle_id: loaded.bundle_id,
      transaction_id: loaded.transaction_id, admission_set_id: loaded.admission_set_id,
      document_id: loaded.package_document.document_id,
      file_bytes: beforeBundle.bytes.length, file_sha256: sha256(beforeBundle.bytes) };
    const binding = { host_id: hostId, source_bundle_id: loaded.bundle_id,
      extraction_profile_identity: recordPolicy.extraction_profile_identity,
      source_audit_profile_identity: recordPolicy.source_audit_profile_identity,
      runner_version: recordPolicy.runner_version,
      provider_settings_digest: recordPolicy.provider_settings_digest,
      ...(request.binding.assessment_partition
        ? { assessment_partition: request.binding.assessment_partition } : {}) };
    if (!isDeepStrictEqual(value.source_bundle, summary)
      || !isDeepStrictEqual(value.binding, binding)
      || loaded.package_document.requested_url !== request.public.source_url
      || !transactionMatchesBundle(loaded, request.binding.transaction_input)
      || loaded.package_document.sec_identity.source_role !== request.binding.source_role
      || loaded.package_document.sec_identity.issuer_cik
        !== request.binding.transaction_input.transaction_anchor.issuer_cik) {
      throw failure('RECORD_INVALID');
    }
    return { record: clone(value), binding: clone(binding),
      execution: executionFor(sourceDirectory, request.binding.assessment_partition) };
  }

  function resolve(selectionKey) {
    const entryDirectory = existingEntryDirectory(root, selectionKey);
    if (entryDirectory === null) return null;
    const file = path.join(entryDirectory, RECORD_FILE);
    const value = readRecordFile(file);
    if (value === null) return null;
    return (({ binding, execution }) => ({ binding, execution }))(
      validateRecord(value, selectionKey));
  }

  function install({ intake_request: suppliedRequest,
    source_package_journal_id: journalId, source_bundle: suppliedBundle } = {}) {
    let request;
    try { request = clone(assertOrdinarySourceIntakeRequest(suppliedRequest)); }
    catch { throw failure('INPUT_INVALID'); }
    if (!isDeepStrictEqual(request.binding.execution_policy, installedPolicy.identity)) {
      throw failure('POLICY_BINDING_MISMATCH');
    }
    const expectedJournalId = contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: request.ordinary_source_intake_id
    });
    if (typeof journalId !== 'string' || !JOURNAL_ID.test(journalId)
      || journalId !== expectedJournalId) throw failure('INPUT_INVALID');
    const bundle = createSuppliedBundle(suppliedBundle);
    assertBundleIntakeBinding(bundle, request, 'BUNDLE_BINDING_MISMATCH');
    if (bundle.package_document.requested_url !== request.public.source_url
      || !transactionMatchesBundle(bundle, request.binding.transaction_input)
      || bundle.package_document.sec_identity.source_role !== request.binding.source_role
      || bundle.package_document.sec_identity.issuer_cik
        !== request.binding.transaction_input.transaction_anchor.issuer_cik) {
      throw failure('BUNDLE_BINDING_MISMATCH');
    }
    const digest = request.ordinary_source_intake_id.slice('ordinary-source-intake:'.length);
    const selectionKey = `intake/${digest}`;
    const intakeRoot = ensurePrivateChild(root, 'intake');
    const entryDirectory = ensurePrivateChild(intakeRoot, digest);
    const sourceDirectory = ensurePrivateChild(entryDirectory, 'source');
    try { saveLocalSourceBundle({ directory: sourceDirectory, bundle }); } catch (error) {
      if (!/LOCAL_SOURCE_BUNDLE_ALREADY_EXISTS/.test(error.message || '')) throw failure('WRITE_FAILED');
    }
    let loaded;
    try { loaded = loadBundle(sourceDirectory).bundle; }
    catch { throw failure('BUNDLE_READ_FAILED'); }
    if (!isDeepStrictEqual(loaded, bundle)) throw failure('BUNDLE_CONFLICT');
    const savedBundleFile = readPrivateBundleFile(sourceDirectory);
    const expectedBundleBytes = Buffer.from(`${JSON.stringify(bundle)}\n`, 'utf8');
    if (!savedBundleFile.bytes.equals(expectedBundleBytes)) throw failure('BUNDLE_CONFLICT');
    const sourceSummary = { directory: sourceDirectory, bundle_id: bundle.bundle_id,
      transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
      document_id: bundle.package_document.document_id,
      file_bytes: savedBundleFile.bytes.length, file_sha256: sha256(savedBundleFile.bytes) };
    const binding = { host_id: hostId, source_bundle_id: bundle.bundle_id,
      extraction_profile_identity: installedPolicy.extraction_profile_identity,
      source_audit_profile_identity: installedPolicy.source_audit_profile_identity,
      runner_version: installedPolicy.runner_version,
      provider_settings_digest: installedPolicy.provider_settings_digest,
      ...(request.binding.assessment_partition
        ? { assessment_partition: request.binding.assessment_partition } : {}) };
    const body = { schema: REGISTRY_RECORD_SCHEMA, selection_key: selectionKey,
      ordinary_source_intake_id: request.ordinary_source_intake_id, intake_request: request,
      source_package_journal_id: journalId, host_id: hostId, source_bundle: sourceSummary,
      installed_policy: clone(installedPolicy), binding: clone(binding) };
    const record = { ...body, record_sha256: sha256(canonicalJson(body)) };
    const file = path.join(entryDirectory, RECORD_FILE);
    writeRecordFile(file, record);
    const saved = readRecordFile(file);
    if (!isDeepStrictEqual(saved, record)) throw failure('RECORD_CONFLICT');
    const checked = validateRecord(saved, selectionKey);
    return { selection_key: selectionKey, binding: checked.binding };
  }

  const selectionCatalogue = Object.freeze({
    resolve: selectionKey => {
      const found = resolve(selectionKey);
      return found ? found.binding : null;
    },
    listSelections: () => {
      const intakeDirectory = path.join(root, 'intake');
      let metadata;
      try { metadata = fs.lstatSync(intakeDirectory); } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw failure('PATH_UNSAFE');
      }
      if (!metadata.isDirectory() || metadata.isSymbolicLink()
        || fs.realpathSync(intakeDirectory) !== intakeDirectory
        || (metadata.mode & 0o077) !== 0) throw failure('PATH_UNSAFE');
      const entries = fs.readdirSync(intakeDirectory, { withFileTypes: true });
      return entries.filter(entry => DIGEST.test(entry.name))
        .map(entry => ({ selection_key: `intake/${entry.name}`,
          label: `Source intake ${entry.name.slice(0, 12)}` }))
        .filter(row => resolve(row.selection_key) !== null)
        .sort((left, right) => left.selection_key.localeCompare(right.selection_key));
    }
  });
  const executionCatalogue = Object.freeze({
    resolve: selectionKey => {
      const found = resolve(selectionKey);
      return found ? found.execution : null;
    },
    bindingFor: selectionKey => {
      const found = resolve(selectionKey);
      return found ? found.binding : null;
    },
    assertSelectionCatalogue: selection => {
      if (!selection || typeof selection.resolve !== 'function'
        || typeof selection.listSelections !== 'function') {
        throw failure('CATALOGUE_BINDING_MISMATCH');
      }
      const suppliedRows = selection.listSelections();
      if (!Array.isArray(suppliedRows)) throw failure('CATALOGUE_BINDING_MISMATCH');
      for (const row of selectionCatalogue.listSelections()) {
        if (!suppliedRows.some(item => item?.selection_key === row.selection_key)
          || !isDeepStrictEqual(selection.resolve(row.selection_key),
            selectionCatalogue.resolve(row.selection_key))) {
          throw failure('CATALOGUE_BINDING_MISMATCH');
        }
      }
      return selection;
    }
  });
  return Object.freeze({ install, resolve, selectionCatalogue, executionCatalogue });
}

module.exports = { INSTALLED_POLICY_SCHEMA, REGISTRY_RECORD_SCHEMA,
  createOrdinarySourceExecutionRegistry, createOrdinarySourceInstalledExecutionPolicy };
