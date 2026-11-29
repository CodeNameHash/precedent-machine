#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { loadMetseraPhase1BSource } = require('../lib/storylines/metsera-phase1b-seed');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { getProcessStructuralRangeProfile }
  = require('../lib/storylines/process-structural-range-profiles');
const { BUNDLE_SCHEMA_V1_1, createLocalSourceBundle, loadLocalSourceBundle,
  saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const { readLocalStorylineStatus, runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { assertCandidateSourceAuditProfile, assertCandidateSourceAuditSnapshotProfile }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { isProcessProfileFamily } = require('../lib/storylines/process-profile-runtime');

function argumentsFrom(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (['--help', '--prepare-metsera', '--status'].includes(key)) options[key.slice(2)] = true;
    else if (['--directory', '--profile', '--audit-profile', '--retry-failed-attempt',
      '--prepare-structural-ranges-from', '--structural-profile-version',
      '--max-model-calls', '--binary', '--timeout-ms', '--extraction-prompt-version', '--persistent-source-evidence'].includes(key)) {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`);
      options[key.slice(2)] = value;
    } else throw new Error(`Unknown option ${key}`);
  }
  return options;
}

function readProfile(file, label) {
  const profilePath = path.resolve(file);
  const stat = fs.statSync(profilePath);
  if (!stat.isFile() || stat.size > 256 * 1024) throw new Error(`${label} profile file is invalid`);
  return JSON.parse(fs.readFileSync(profilePath, 'utf8'));
}

async function main(argv = process.argv.slice(2)) {
  const options = argumentsFrom(argv);
  if (options['persistent-source-evidence'] && (options.status || options['prepare-metsera'] || options['prepare-structural-ranges-from'])) {
    throw new Error('--persistent-source-evidence is only supported for explicit runs');
  }
  if (options.help) {
    console.log('Optional per-call time limit: --timeout-ms N (1 to 900000 milliseconds; default 120000). This does not change saved request identity.');
    console.log('Structural-range preparation defaults to version 1.1.0. Add --structural-profile-version 1.2.0 to include the Board recommendation and reasons without changing an existing bundle.');
    console.log('Optional audit selection for run or status: --audit-profile AUDIT_PROFILE.json. Extraction and audit profiles are separate.');
    console.log('Explicit 2.9 source context: --persistent-source-evidence SELECTION.json with --extraction-prompt-version 1.3.0. Reuse the same selection when resuming; passages are not selected automatically.');
    console.log('Optional extraction instructions for a new ordered-section run: --extraction-prompt-version 1.2.0 or 1.3.0. Omit to preserve the existing default. On --status, this checks the saved version without changing it. Source preparation does not accept this option.');
    console.log('Explicit recovery: --retry-failed-attempt CODEX_CLI_ATTEMPT_ID. This preserves the failed attempt and creates a separate linked attempt. It never retries a pending call.');
    console.log('Inspect saved progress without a model call:\n  node scripts/run-local-storyline-analysis.js --directory PATH --status [--audit-profile AUDIT_PROFILE.json]');
    console.log('Prepare the complete Metsera Background once:\n  node scripts/run-local-storyline-analysis.js --directory PATH --prepare-metsera\nPrepare pinned structural ranges from an existing verified bundle, without a network call:\n  node scripts/run-local-storyline-analysis.js --directory NEW_PATH --prepare-structural-ranges-from EXISTING_PATH\nRun or resume saved source with an ordered extraction profile:\n  node scripts/run-local-storyline-analysis.js --directory PATH --profile PROFILE.json [--max-model-calls N] [--binary ABSOLUTE_PATH]\nRuns locally through the saved Codex sign-in. Ctrl-C requests a pause after the current call is saved. No review decisions or online data are changed.');
    return;
  }
  if (!options.directory) throw new Error('--directory is required');
  const extractionPromptVersion = options['extraction-prompt-version'];
  if (extractionPromptVersion !== undefined && !['1.2.0', '1.3.0'].includes(extractionPromptVersion)) {
    throw new Error('--extraction-prompt-version supports only 1.2.0 or 1.3.0');
  }
  if (extractionPromptVersion !== undefined
    && (options['prepare-metsera'] || options['prepare-structural-ranges-from'])) {
    throw new Error('--extraction-prompt-version cannot be combined with source preparation');
  }
  const promptSelection = { ...(extractionPromptVersion === undefined ? {} : { extractionPromptVersion }),
    ...(options['persistent-source-evidence'] ? { persistentSourceEvidence: readProfile(options['persistent-source-evidence'], 'Persistent source evidence') } : {}) };
  const timeoutMs = options['timeout-ms'] === undefined ? undefined : Number(options['timeout-ms']);
  if (timeoutMs !== undefined && (!/^[1-9][0-9]*$/.test(options['timeout-ms'])
    || !Number.isSafeInteger(timeoutMs) || timeoutMs > 900000)) {
    throw new Error('--timeout-ms must be an integer between 1 and 900000');
  }
  if (options['structural-profile-version'] && !options['prepare-structural-ranges-from']) {
    throw new Error('--structural-profile-version requires --prepare-structural-ranges-from');
  }
  const directory = path.resolve(options.directory);
  const auditSelection = options['audit-profile']
    ? { sourceAuditProfile: readProfile(options['audit-profile'], 'Audit') } : {};
  if (auditSelection.sourceAuditProfile !== undefined) {
    assertCandidateSourceAuditProfile(auditSelection.sourceAuditProfile);
  }
  if (options.status) {
    if (['profile', 'binary', 'max-model-calls', 'prepare-metsera',
      'prepare-structural-ranges-from', 'retry-failed-attempt', 'timeout-ms']
      .some(key => options[key] != null)) {
      throw new Error('--status cannot be combined with run or preparation options');
    }
    console.log(JSON.stringify(readLocalStorylineStatus({ directory, ...auditSelection, ...promptSelection })));
    return;
  }
  if (options['prepare-metsera']) {
    if (timeoutMs !== undefined) throw new Error('--timeout-ms cannot be combined with source preparation');
    if (options['prepare-structural-ranges-from']) {
      throw new Error('Source preparation options cannot be combined');
    }
    if (options['audit-profile']) throw new Error('--audit-profile cannot be combined with source preparation');
    if (options['retry-failed-attempt']) throw new Error('--retry-failed-attempt cannot be combined with source preparation');
    if (fs.existsSync(directory)) throw new Error('Preparation requires a new directory; existing source is never replaced');
    const loaded = await loadMetseraPhase1BSource();
    const packageDocument = [...loaded.core.store.documents.values()]
      .find(document => document.document_id === loaded.document.document_id);
    if (!packageDocument) throw new Error('Released source document is missing');
    const rawBytes = Buffer.from(packageDocument.exact_response_bytes_base64, 'base64');
    const section = buildBackgroundSection({ document: loaded.document, canonicalBytes: loaded.canonicalBytes, rawBytes });
    const admission = await loaded.core.getAdmissionSet(loaded.admissionSetId);
    const bundle = createLocalSourceBundle({ transactionId: loaded.transactionId, admissionSetId: loaded.admissionSetId,
      packageDocument, sourceUnits: section.source_units, orderedSection: section.ordered_section,
      sourceGaps: admission.source_gaps || [] });
    const file = saveLocalSourceBundle({ directory, bundle });
    console.log(JSON.stringify({ stage: 'source-saved', source_bundle_id: bundle.bundle_id,
      source_units: bundle.source_units.length, file, model_calls: 0 }));
    return;
  }
  if (options['prepare-structural-ranges-from']) {
    if (options['audit-profile'] || options.profile || options.binary || options['max-model-calls'] || timeoutMs !== undefined) {
      throw new Error('--prepare-structural-ranges-from cannot be combined with run options');
    }
    if (options['retry-failed-attempt']) {
      throw new Error('--retry-failed-attempt cannot be combined with source preparation');
    }
    if (fs.existsSync(directory)) throw new Error('Preparation requires a new directory; existing source is never replaced');
    const sourceDirectory = path.resolve(options['prepare-structural-ranges-from']);
    if (sourceDirectory === directory) throw new Error('Preparation source and destination must differ');
    const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
    if (loaded.bundle.schema === BUNDLE_SCHEMA_V1_1) {
      throw new Error('LOCAL_SOURCE_BUNDLE_GOVERNED_RESCOPE_UNSUPPORTED');
    }
    const section = buildOrderedStructuralRangeCollection({
      document: loaded.document,
      canonicalBytes: loaded.readCanonicalBytes(),
      rawBytes: loaded.readRawBytes(),
      selectionProfile: getProcessStructuralRangeProfile(loaded.document.document_id,
        options['structural-profile-version'])
    });
    const bundle = createLocalSourceBundle({
      transactionId: loaded.bundle.transaction_id,
      admissionSetId: loaded.bundle.admission_set_id,
      packageDocument: loaded.bundle.package_document,
      sourceUnits: section.source_units,
      orderedSection: section.ordered_section,
      sourceGaps: loaded.bundle.source_gaps
    });
    const file = saveLocalSourceBundle({ directory, bundle });
    console.log(JSON.stringify({ stage: 'source-saved', source_bundle_id: bundle.bundle_id,
      collection_version: bundle.ordered_section.collection_version,
      selected_ranges: bundle.ordered_section.ranges.length,
      substantive_exclusions: bundle.ordered_section.exclusions.length,
      source_units: bundle.source_units.length, file, model_calls: 0 }));
    return;
  }
  if (!options.profile) throw new Error('--profile is required for a model run');
  const extractionProfile = readProfile(options.profile, 'Extraction');
  if (auditSelection.sourceAuditProfile !== undefined) {
    if (!isProcessProfileFamily(extractionProfile)) throw new Error('LOCAL_RUN_AUDIT_PROFILE_REQUIRES_PROCESS');
    assertCandidateSourceAuditSnapshotProfile({ extraction_profile: extractionProfile }, auditSelection.sourceAuditProfile);
  }
  const maxModelCalls = options['max-model-calls'] == null ? Infinity : Number(options['max-model-calls']);
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'cli-responses'),
      ...(options['retry-failed-attempt'] ? { retryFailedAttemptId: options['retry-failed-attempt'] } : {}) });
    const provider = createCodexCliModelProvider({ journal,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(options.binary ? { binaryPath: options.binary } : {}) });
    const result = await runLocalStorylineAnalysis({ directory, extractionProfile, ...auditSelection, ...promptSelection, provider, maxModelCalls,
      ...(options['retry-failed-attempt'] ? { sourceAuditRecovery: {
        journal, failed_attempt_id: options['retry-failed-attempt'] } } : {}),
      signal: abort.signal, onProgress: progress => console.log(JSON.stringify(progress)) });
    console.log(JSON.stringify(result));
    if (result.status !== 'ready' && !result.paused) process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { argumentsFrom, main };
