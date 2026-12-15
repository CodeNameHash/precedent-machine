'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { createRequire, isBuiltin } = require('node:module');
const { createLocalDevelopmentJobStore } = require('./local-development-job-store.cjs');
const { writeLauncher } = require('./local-single-attempt-launcher.cjs');
const { createOrdinaryRecentMeetingParserExecutionPolicy, createOrdinaryMeetingOwnerContextExecutionPolicy,
  createOrdinaryProseSupportExecutionPolicy, PROSE_SUPPORT_AUDIT_KEY,
  createOrdinarySourceExecutionRegistry, DEVELOPMENT_PARSER_VERSION }
  = require('../../lib/server/ordinary-source-execution-registry');
const { createOrdinarySourceIntakeRequest } = require('../../lib/storylines/ordinary-source-intake-request');
const { createOrdinaryAnalysisCoordinator } = require('../../lib/storylines/ordinary-analysis-coordinator');
const { createOrdinaryAnalysisWorker } = require('../../lib/storylines/ordinary-analysis-worker');
const { createCodexCliModelProvider, parseCodexJsonLinesV1_2 } = require('../../lib/storylines/codex-cli-model-provider');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createSharedSourceRecordCodec } = require('../../lib/storylines/shared-source-record-codec');
const { contentId } = require('../../lib/storylines/phase0-analysis');
const { acquirePrivateKernelLock } = require('../../lib/storylines/private-kernel-lock');
const root = path.resolve(__dirname, '../..');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file));
const DEPENDENCIES = ['@precedent-machine/shared-source-core'];
function dependencyRoots(entry) {
  const visited = new Set(), packages = new Set();
  function scan(file) {
    file = fs.realpathSync(file);
    if (visited.has(file)) return;
    visited.add(file);
    const resolver = createRequire(file);
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      if (isBuiltin(match[1])) continue;
      if (!match[1].startsWith('.')) { packages.add(match[1]); continue; }
      const selected = resolver.resolve(match[1]);
      if (/\.c?js$/.test(selected)) scan(selected);
    }
  }
  scan(entry);
  return [...packages].sort();
}
function copyDependencies(runtime) {
  function copy(name, from, destination, ancestors = []) {
    const resolver = createRequire(path.join(from, 'package.json'));
    let packageFile;
    try { packageFile = resolver.resolve(`${name}/package.json`); }
    catch {
      let current = path.dirname(resolver.resolve(name));
      while (current !== path.dirname(current)) {
        const candidate = path.join(current, 'package.json');
        if (fs.existsSync(candidate) && read(candidate).name === name) { packageFile = candidate; break; }
        current = path.dirname(current);
      }
    }
    assert(packageFile, 'DEPENDENCY_NOT_FOUND');
    const source = fs.realpathSync(path.dirname(packageFile)), metadata = read(packageFile);
    assert(!ancestors.includes(source), 'DEPENDENCY_CYCLE_UNSUPPORTED');
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    fs.cpSync(source, destination, { recursive: true, dereference: true, errorOnExist: true, force: false,
      filter: file => file === source || !path.relative(source, file).split(path.sep).includes('node_modules') });
    for (const file of files(destination)) {
      assert.equal(sha(fs.readFileSync(file)), sha(fs.readFileSync(path.join(source, path.relative(destination, file)))), 'DEPENDENCY_CHANGED_DURING_COPY');
    }
    for (const dependency of Object.keys({ ...metadata.dependencies, ...metadata.optionalDependencies }).sort()) {
      try { copy(dependency, source, path.join(destination, 'node_modules', dependency), [...ancestors, source]); }
      catch (error) {
        if (metadata.optionalDependencies?.[dependency] && error.code === 'MODULE_NOT_FOUND') continue;
        throw error;
      }
    }
  }
  for (const dependency of DEPENDENCIES) copy(dependency, root, path.join(runtime, 'node_modules', dependency));
}
function save(file, value) {
  const descriptor = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(descriptor, `${JSON.stringify(value)}\n`); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    assert(!entry.isSymbolicLink(), 'SYMLINK_REFUSED');
    if (entry.isDirectory()) return files(file);
    assert(entry.isFile(), 'NON_FILE_REFUSED'); return [file];
  });
}
function inventory(directory) {
  return Object.fromEntries(['registry', 'jobs', 'worker'].flatMap(name => {
    const selected = path.join(directory, name); return fs.existsSync(selected) ? files(selected) : [];
  }).sort().map(file => [path.relative(directory, file), sha(fs.readFileSync(file))]));
}
function batchInventory(directory) {
  return Object.fromEntries(files(directory).filter(file => !['result.json', 'failure.json'].includes(path.basename(file)))
    .sort().map(file => [path.relative(directory, file), sha(fs.readFileSync(file))]));
}
function registry(directory, config) {
  return createOrdinarySourceExecutionRegistry({ directory: path.join(directory, 'registry'),
    host_id: config.host_id, installed_policy: config.policy });
}
function configuration(profile = 'phase2-recent-meeting-occurrence/2.13', auditProfile) {
  assert(['phase2-recent-meeting-occurrence/2.13', 'phase2-meeting-owner-context/2.14'].includes(profile), 'EXPLICIT_PROFILE_INVALID');
  const ownerContext = profile === 'phase2-meeting-owner-context/2.14';
  if (auditProfile !== undefined) {
    assert(ownerContext && auditProfile === PROSE_SUPPORT_AUDIT_KEY, 'EXPLICIT_AUDIT_PROFILE_INVALID');
    return { profile, schema: 'local-ordinary-development/3',
      policySchema: 'storylines-ordinary-source-installed-execution-policy/1.10.0',
      jobSchema: 'storylines-ordinary-analysis-job/1.10.0',
      prefix: 'local-ordinary-development-214-audit27-', factory: createOrdinaryProseSupportExecutionPolicy };
  }
  return { profile, schema: `local-ordinary-development/${ownerContext ? 2 : 1}`,
    policySchema: `storylines-ordinary-source-installed-execution-policy/1.${ownerContext ? 9 : 8}.0`,
    jobSchema: `storylines-ordinary-analysis-job/1.${ownerContext ? 9 : 8}.0`,
    prefix: `local-ordinary-development-${ownerContext ? 214 : 213}-`,
    factory: ownerContext ? createOrdinaryMeetingOwnerContextExecutionPolicy : createOrdinaryRecentMeetingParserExecutionPolicy };
}
function originalGovernedAdmission(pin, bundle, admission) {
  assert(bundle.schema === 'storylines-local-source-bundle/1.1.0', 'GOVERNED_SOURCE_REQUIRED');
  assert(pin && Object.keys(pin).sort().join(',') === 'file,sha256'
    && path.isAbsolute(pin.file) && fs.realpathSync(pin.file) === pin.file
    && fs.lstatSync(pin.file).isFile() && !fs.lstatSync(pin.file).isSymbolicLink()
    && /^[a-f0-9]{64}$/.test(pin.sha256), 'ORIGINAL_ADMISSION_PIN_INVALID');
  const bytes = fs.readFileSync(pin.file);
  assert.equal(sha(bytes), pin.sha256, 'ORIGINAL_ADMISSION_CHANGED');
  const value = JSON.parse(bytes), codec = createSharedSourceRecordCodec();
  assert.equal(value.schema, 'storylines-private-admitted-source-capture/1.0.0');
  const { record_sha256, ...body } = value;
  assert.equal(record_sha256, sha(codec.canonicalJson(body)), 'ORIGINAL_ADMISSION_RECORD_CHANGED');
  require('../../lib/storylines/ordinary-source-intake-request').assertOrdinarySourceIntakeRequest(value.intake_request);
  codec.transactionRecord(value.transaction); codec.admissionRecord(value.admission);
  require('../../lib/storylines/ordinary-source-package-journal').assertOrdinarySourcePackageJournalRecord(
    value.journal_record, { intake_request: value.intake_request, requested_at: value.journal_record.requested_at });
  assert.equal(value.transaction.transaction_id, bundle.transaction_id);
  assert.equal(value.admission.admission_set_id, bundle.admission_set_id);
  assert.deepEqual(value.document, bundle.package_document);
  assert.equal(value.journal_record.transaction_id, bundle.transaction_id);
  assert.equal(value.journal_record.admission_set_id, bundle.admission_set_id);
  assert.deepEqual(value.journal_record.document_ids, [bundle.package_document.document_id]);
  for (const key of ['transaction_input', 'source_policy', 'source_role', 'expected_source_roles'])
    assert.deepEqual(value.intake_request.binding[key], admission[key], 'ORIGINAL_ADMISSION_BINDING_MISMATCH');
  require('../../lib/storylines/ordinary-governed-source-descriptor').assertOrdinaryGovernedSourceDescriptor(
    bundle.governed_source_descriptor, { intakeRequest: value.intake_request,
      transactionId: bundle.transaction_id, admissionSetId: bundle.admission_set_id,
      packageDocument: bundle.package_document, sourceUnits: bundle.source_units,
      orderedSection: bundle.ordered_section, sourceGaps: bundle.source_gaps });
  return value.intake_request;
}
function reboundGovernedBundle(bundle, request) {
  require('../../lib/storylines/ordinary-source-intake-request').assertOrdinarySourceIntakeRequest(request);
  assert.equal(request.binding.assessment_partition, 'DEVELOPMENT');
  const { ordinary_governed_source_descriptor_id, ...body } = bundle.governed_source_descriptor;
  const next = { ...body, ordinary_source_intake_id: request.ordinary_source_intake_id,
    request_digest: request.request_digest };
  const descriptor = { ...next, ordinary_governed_source_descriptor_id:
    contentId('ordinary-governed-source-descriptor', next) };
  require('../../lib/storylines/ordinary-governed-source-descriptor').assertOrdinaryGovernedSourceDescriptor(
    descriptor, { intakeRequest: request });
  return require('../../lib/storylines/local-source-bundle').createLocalSourceBundle({
    transactionId: bundle.transaction_id, admissionSetId: bundle.admission_set_id,
    packageDocument: bundle.package_document, sourceUnits: bundle.source_units,
    orderedSection: bundle.ordered_section, sourceGaps: bundle.source_gaps,
    governedSourceDescriptor: descriptor });
}
async function prepare({ directory, sourceDirectory, sourceAdmission, providerOptions,
  executionProfile, sourceAuditProfile, originalAdmission, providerTimeoutMs = 900000, leaseMs = 960000 } = {}) {
  const selectedConfiguration = configuration(executionProfile, sourceAuditProfile);
  directory = path.resolve(directory); assert(!fs.existsSync(directory), 'DESTINATION_EXISTS');
  sourceDirectory = fs.realpathSync(sourceDirectory);
  const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
  assert.deepEqual(loaded.bundle.source_gaps, []);
  assert(!fs.existsSync(path.join(sourceDirectory, 'combined-source-bundle.json')), 'COMBINED_REFUSED');
  assert.equal(sourceAdmission.assessment_partition, 'DEVELOPMENT');
  const admitted = loaded.bundle.package_document.sec_identity;
  const transactionInput = structuredClone(sourceAdmission.transaction_input);
  assert.equal(transactionInput.target_identity, admitted.issuer_cik, 'ADMISSION_SOURCE_IDENTITY_MISMATCH');
  createSharedSourceRecordCodec().transactionRecord({
    schema_version: 'SHARED_SOURCE_TRANSACTION/V1', transaction_id: loaded.bundle.transaction_id,
    ...transactionInput, identity_payload: { schema: 'PUBLIC_MA_DEAL/V1', payload: {
      target_cik: transactionInput.target_identity, transaction_anchor: transactionInput.transaction_anchor,
      announced_transaction_ordinal: transactionInput.announced_transaction_ordinal } },
    component_version: loaded.bundle.package_document.component_version,
    component_digest: loaded.bundle.package_document.component_digest
  });
  assert.equal(sourceAdmission.source_role, admitted.source_role, 'ADMISSION_SOURCE_ROLE_MISMATCH');
  assert.deepEqual(sourceAdmission.expected_source_roles, [admitted.source_role], 'ADMISSION_SOURCE_ROLE_MISMATCH');
  const originalRequest = loaded.bundle.schema === 'storylines-local-source-bundle/1.1.0'
    ? originalGovernedAdmission(originalAdmission, loaded.bundle, sourceAdmission) : null;
  assert(originalRequest || originalAdmission === undefined, 'ORIGINAL_ADMISSION_OPTION_INVALID');
  const originalSourceSha = sha(fs.readFileSync(path.join(sourceDirectory, 'local-source-bundle.json')));
  assert(Number.isSafeInteger(providerTimeoutMs) && providerTimeoutMs > 0);
  assert(Number.isSafeInteger(leaseMs) && leaseMs > providerTimeoutMs + 1000);
  fs.mkdirSync(directory, { mode: 0o700 });
  for (const name of ['registry', 'jobs', 'worker', 'batches']) fs.mkdirSync(path.join(directory, name), { mode: 0o700 });
  const executable = writeLauncher(path.join(directory, 'single-attempt'), providerOptions.binaryPath);
  const options = { ...providerOptions, binaryPath: executable.launcher, parserVersion: DEVELOPMENT_PARSER_VERSION };
  const executableIdentity = sha(JSON.stringify({ binary_sha256: executable.binary_sha256,
    launcher_sha256: executable.launcher_sha256 }));
  const policy = selectedConfiguration.factory({
    policy_id: selectedConfiguration.prefix + executableIdentity, version: '1.0.0',
    provider_options: options, durable_invocation_identity: createCodexCliModelProvider(options).durableInvocationIdentity,
    assessment_partition: 'DEVELOPMENT', extraction_profile_key: selectedConfiguration.profile,
    extraction_prompt_version: '1.5.0', role_source_policy: { version: 'ordinary-role-source-selection/2' },
    source_audit_profile_key: sourceAuditProfile || 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
    candidate_proof_processing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' }
  });
  const config = { schema: selectedConfiguration.schema, host_id: 'local-development',
    worker_id: 'local-development-worker', policy, provider_timeout_ms: providerTimeoutMs, lease_ms: leaseMs,
    maximum_calls_per_batch: 4, retries: 0, response_parser_version: DEVELOPMENT_PARSER_VERSION, assessment_partition: 'DEVELOPMENT',
    source_capture: 'PREVIOUSLY_ADMITTED_LOCAL_SOURCE', hosted_database_coverage: false,
    human_acceptance: false, publication: false, ...executable };
  const request = createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'local-admitted-source', source_url: loaded.bundle.package_document.requested_url,
    request_nonce: crypto.randomUUID()
  }, catalogue: { resolve: () => ({ ...sourceAdmission, transaction_input: transactionInput, execution_policy: policy.identity }) } });
  const catalogues = registry(directory, config);
  const installedBundle = originalRequest ? reboundGovernedBundle(loaded.bundle, request) : loaded.bundle;
  if (originalRequest) config.governed_source_rebinding = {
    schema: 'local-governed-source-rebinding/1', original_admission: structuredClone(originalAdmission),
    original_intake_request: originalRequest, original_bundle_id: loaded.bundle.bundle_id,
    new_intake_request: request, new_bundle_id: installedBundle.bundle_id };
  const installed = catalogues.install({ intake_request: request, source_bundle: installedBundle,
    source_package_journal_id: contentId('ordinary-source-package-journal', {
      ordinary_source_intake_id: request.ordinary_source_intake_id }) });
  const store = createLocalDevelopmentJobStore({ directory: path.join(directory, 'jobs') });
  const coordinator = createOrdinaryAnalysisCoordinator({ store, catalogue: catalogues.selectionCatalogue });
  const job = await coordinator.enqueue({ selection_key: installed.selection_key, request_nonce: crypto.randomUUID() });
  const initial = await store.readJob(job.ordinary_analysis_job_id);
  assert.equal(initial.schema, selectedConfiguration.jobSchema);
  config.job_id = job.ordinary_analysis_job_id;
  config.request = initial.request;
  config.initial_job_record_sha256 = sha(fs.readFileSync(path.join(directory, 'jobs', '00000000.json')));
  config.source_bundle_id = installedBundle.bundle_id;
  config.canonical_sha256 = sha(loaded.readCanonicalBytes());
  config.source_file = path.join(sourceDirectory, 'local-source-bundle.json');
  config.source_sha256 = sha(fs.readFileSync(config.source_file));
  assert.equal(config.source_sha256, originalSourceSha, 'SOURCE_CHANGED_DURING_PREPARATION');
  if (originalRequest) originalGovernedAdmission(originalAdmission, loaded.bundle, sourceAdmission);
  config.selection_key = installed.selection_key;
  config.runtime = path.join(directory, 'runtime');
  fs.mkdirSync(config.runtime, { mode: 0o700 });
  for (const folder of ['lib', 'scripts']) fs.cpSync(path.join(root, folder), path.join(config.runtime, folder), { recursive: true, errorOnExist: true, force: false });
  copyDependencies(config.runtime);
  assert.deepEqual(dependencyRoots(path.join(config.runtime, 'scripts/experiments/run-local-ordinary-development.cjs')), DEPENDENCIES);
  config.dependency_roots = DEPENDENCIES;
  config.runtime_files = Object.fromEntries(['lib', 'scripts', 'node_modules'].flatMap(folder => files(path.join(config.runtime, folder)))
    .sort().map(file => [path.relative(config.runtime, file), sha(fs.readFileSync(file))]));
  for (const [file, hash] of Object.entries(config.runtime_files).filter(([file]) => !file.startsWith('node_modules/'))) assert.equal(sha(fs.readFileSync(path.join(root, file))), hash, 'RUNTIME_CHANGED_DURING_COPY');
  config.external_files = Object.fromEntries([process.execPath]
    .map(file => [file, sha(fs.readFileSync(file))]));
  config.initial_files = inventory(directory);
  if (originalRequest) {
    originalGovernedAdmission(originalAdmission, loaded.bundle, sourceAdmission);
    assert.equal(sha(fs.readFileSync(config.source_file)), originalSourceSha, 'SOURCE_CHANGED_DURING_PREPARATION');
  }
  save(path.join(directory, 'frozen.json'), config);
  const hash = sha(fs.readFileSync(path.join(directory, 'frozen.json')));
  await verify(directory, hash);
  return { directory, frozen_sha256: hash, runtime: config.runtime, job_id: config.job_id, provider_calls: 0 };
}
async function verify(directory, hash) {
  directory = fs.realpathSync(directory);
  assert.match(hash || '', /^[a-f0-9]{64}$/);
  assert.equal(sha(fs.readFileSync(path.join(directory, 'frozen.json'))), hash, 'FROZEN_CHANGED');
  const config = read(path.join(directory, 'frozen.json'));
  const selectedConfiguration = configuration(config.policy.extraction_profile_key,
    config.schema === 'local-ordinary-development/3' ? config.policy.source_audit_profile_key : undefined);
  assert.equal(config.schema, selectedConfiguration.schema);
  assert.equal(config.maximum_calls_per_batch, 4); assert.equal(config.retries, 0);
  assert.equal(config.response_parser_version, DEVELOPMENT_PARSER_VERSION);
  assert.equal(createCodexCliModelProvider({ ...config.policy.provider_options, responseParser: parseCodexJsonLinesV1_2 }).responseParserVersion, config.response_parser_version);
  assert.equal(config.assessment_partition, 'DEVELOPMENT');
  assert.equal(config.policy.schema, selectedConfiguration.policySchema);
  assert.equal(config.policy.policy_id, selectedConfiguration.prefix + sha(JSON.stringify({
    binary_sha256: config.binary_sha256, launcher_sha256: config.launcher_sha256 })));
  assert.equal(config.runtime, path.join(directory, 'runtime'));
  assert.deepEqual(config.dependency_roots, DEPENDENCIES);
  assert.deepEqual(dependencyRoots(path.join(config.runtime, 'scripts/experiments/run-local-ordinary-development.cjs')), DEPENDENCIES);
  assert.deepEqual(['lib', 'scripts', 'node_modules'].flatMap(folder => files(path.join(config.runtime, folder)))
    .map(file => path.relative(config.runtime, file)).sort(), Object.keys(config.runtime_files).sort());
  for (const [file, expected] of Object.entries(config.runtime_files)) {
    assert(!path.isAbsolute(file) && !file.split(path.sep).includes('..'));
    assert.equal(fs.realpathSync(path.join(config.runtime, file)), path.join(config.runtime, file));
    assert.equal(sha(fs.readFileSync(path.join(config.runtime, file))), expected, file);
  }
  for (const [file, expected] of Object.entries(config.external_files)) assert.equal(sha(fs.readFileSync(file)), expected, file);
  for (const [file, expected] of [[config.binary, config.binary_sha256], [config.launcher, config.launcher_sha256],
    [config.source_file, config.source_sha256], [path.join(directory, 'jobs', '00000000.json'), config.initial_job_record_sha256]]) {
    assert.equal(fs.realpathSync(file), file);
    assert.equal(sha(fs.readFileSync(file)), expected, file);
  }
  const catalogues = registry(directory, config);
  const selected = catalogues.resolve(config.selection_key);
  assert.deepEqual(selected.binding, config.request.binding);
  const loaded = loadLocalSourceBundle({ directory: selected.execution.directory });
  assert.equal(loaded.bundle.bundle_id, config.source_bundle_id);
  if (loaded.bundle.schema === 'storylines-local-source-bundle/1.1.0')
    assert(config.governed_source_rebinding, 'GOVERNED_SOURCE_LINEAGE_REQUIRED');
  if (config.governed_source_rebinding !== undefined) {
    const lineage = config.governed_source_rebinding;
    assert.deepEqual(Object.keys(lineage).sort(), ['schema', 'original_admission', 'original_intake_request',
      'original_bundle_id', 'new_intake_request', 'new_bundle_id'].sort());
    assert.equal(lineage.schema, 'local-governed-source-rebinding/1');
    const original = loadLocalSourceBundle({ directory: path.dirname(config.source_file) }).bundle;
    assert.equal(original.bundle_id, lineage.original_bundle_id);
    assert.deepEqual(originalGovernedAdmission(lineage.original_admission, original,
      lineage.new_intake_request.binding), lineage.original_intake_request);
    assert.deepEqual(lineage.new_intake_request.binding.execution_policy, config.policy.identity);
    assert.equal(config.selection_key, 'intake/' + lineage.new_intake_request.ordinary_source_intake_id.split(':')[1]);
    assert.equal(lineage.new_bundle_id, config.source_bundle_id);
    assert.deepEqual(reboundGovernedBundle(original, lineage.new_intake_request), loaded.bundle,
      'GOVERNED_SOURCE_REBINDING_CHANGED');
  }
  assert.equal(sha(loaded.readCanonicalBytes()), config.canonical_sha256);
  const job = await createLocalDevelopmentJobStore({ directory: path.join(directory, 'jobs') }).readJob(config.job_id);
  assert.equal(job.schema, selectedConfiguration.jobSchema);
  assert.deepEqual(job.request, config.request);
  return { config, catalogues, job };
}
async function execute(directory, hash, number, reviewedResultHash) {
  directory = fs.realpathSync(directory);
  const { config, catalogues } = await verify(directory, hash);
  assert.equal(fs.realpathSync(root), fs.realpathSync(config.runtime), 'COPIED_RUNTIME_REQUIRED');
  assert(Number.isSafeInteger(number) && number > 0);
  const release = acquirePrivateKernelLock({ directory, name: '.batch.kernel-lock', legacy_name: '.batch.legacy-lock' });
  let batch;
  try {
    const existing = fs.readdirSync(path.join(directory, 'batches')).sort((a, b) => Number(a) - Number(b));
    assert.deepEqual(existing, Array.from({ length: number - 1 }, (_, i) => String(i + 1)), 'BATCH_REUSE_OR_GAP');
    if (number > 1) {
      const priorFile = path.join(directory, 'batches', String(number - 1), 'result.json');
      assert.equal(sha(fs.readFileSync(priorFile)), reviewedResultHash, 'PRIOR_REVIEW_REQUIRED');
      const prior = read(priorFile);
      assert.equal(prior.frozen_sha256, hash);
      assert.equal(prior.result.status, 'PAUSED', 'PRIOR_NOT_RESUMABLE');
      assert.deepEqual(inventory(directory), prior.saved_files, 'PRIOR_STATE_CHANGED');
      assert.deepEqual(batchInventory(path.dirname(priorFile)), prior.batch_files, 'PRIOR_BATCH_CHANGED');
    } else {
      assert.equal(reviewedResultHash, undefined);
      assert.deepEqual(inventory(directory), config.initial_files, 'INITIAL_STATE_CHANGED');
    }
    batch = path.join(directory, 'batches', String(number));
    fs.mkdirSync(batch, { mode: 0o700 });
    const store = createLocalDevelopmentJobStore({ directory: path.join(directory, 'jobs') });
    const worker = createOrdinaryAnalysisWorker({ store, catalogue: catalogues.selectionCatalogue,
      executionCatalogue: catalogues.executionCatalogue, hostId: config.host_id, workerId: config.worker_id,
      providerTimeoutMs: config.provider_timeout_ms, leaseMs: config.lease_ms, stateDirectory: path.join(directory, 'worker') });
    return await worker.withExclusiveSession(async session => {
      const before = session.inspect(), ceiling = before.total_durable_reserved_calls + 4;
      save(path.join(batch, 'reservation.json'), { frozen_sha256: hash, batch: number,
        reviewed_result_sha256: reviewedResultHash || null, initial_reserved: before.total_durable_reserved_calls, maximum_total_reserved_calls: ceiling });
      let result, iterations = 0;
      while (iterations < 12) {
        await verify(directory, hash);
        const current = session.inspect();
        if (current.terminal_result) {
          assert.equal(current.terminal_result.status, 'PAUSED', 'TERMINAL_NOT_RESUMABLE');
          session.acknowledgeFinalised(current.terminal_result);
        }
        if (session.inspect().total_durable_reserved_calls >= ceiling && !await session.canRunWithoutReservation()) break;
        result = await session.runOneIteration({ maxTotalReservedCalls: ceiling });
        save(path.join(batch, `iteration-${String(iterations++).padStart(2, '0')}.json`), result);
        assert(session.inspect().total_durable_reserved_calls <= ceiling, 'CALL_CEILING_EXCEEDED');
        if (result.status !== 'PAUSED' || session.inspect().total_durable_reserved_calls >= ceiling) break;
      }
      assert(result, 'NO_BATCH_RESULT');
      assert(iterations < 12, 'ZERO_CALL_LOOP_REFUSED');
      await verify(directory, hash);
      const receipt = { schema: 'local-ordinary-development-batch/1', frozen_sha256: hash,
        batch: number, result, initial_reserved: before.total_durable_reserved_calls,
        final_reserved: session.inspect().total_durable_reserved_calls,
        saved_files: inventory(directory), batch_files: batchInventory(batch),
        human_acceptance: false, publication: false };
      save(path.join(batch, 'result.json'), receipt);
      return receipt;
    });
  } catch (error) {
    if (batch) save(path.join(batch, 'failure.json'), { message: error.message, frozen_sha256: hash });
    throw error;
  } finally { release(); }
}
if (require.main === module) {
  const [action, directory, hash, number, reviewed] = process.argv.slice(2);
  assert(['prepare', 'verify', 'execute'].includes(action));
  Promise.resolve(action === 'prepare' ? prepare(read(path.resolve(directory)))
    : action === 'verify' ? verify(directory, hash).then(({ job }) => ({ job_id: job.ordinary_analysis_job_id, status: job.status }))
      : execute(directory, hash, Number(number), reviewed))
    .then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.stack); process.exitCode = 1; });
}
module.exports = { prepare, verify, execute, inventory, originalGovernedAdmission, reboundGovernedBundle };
