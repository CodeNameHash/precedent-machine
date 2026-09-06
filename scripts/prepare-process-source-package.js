#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { prepareProcessSourcePackage } = require('../lib/server/phase1c-preview-source-package');

const OPTIONS = new Map([
  ['--source-directory', 'sourceDirectory'],
  ['--analysis-snapshot-id', 'analysisSnapshotId'],
  ['--output-directory', 'outputDirectory']
]);

function argumentsFrom(argv) {
  if (argv.length === 1 && argv[0] === '--help') return { help: true };
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    const field = OPTIONS.get(option);
    if (!field || values[field] != null) throw new Error('PROCESS_SOURCE_PACKAGE_ARGUMENT_INVALID');
    const value = argv[++index];
    if (!value || value.startsWith('--')) throw new Error('PROCESS_SOURCE_PACKAGE_ARGUMENT_REQUIRED');
    values[field] = value;
  }
  if ([...OPTIONS.values()].some(field => !values[field])) {
    throw new Error('PROCESS_SOURCE_PACKAGE_ARGUMENT_REQUIRED');
  }
  return values;
}

function exactDirectory(value, errorCode) {
  if (!path.isAbsolute(value) || path.resolve(value) !== value) throw new Error(errorCode);
  try {
    const metadata = fs.lstatSync(value);
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || fs.realpathSync(value) !== value) {
      throw new Error(errorCode);
    }
  } catch (error) {
    if (error.message === errorCode) throw error;
    throw new Error(errorCode);
  }
  return value;
}

function exactOutput(value) {
  if (!path.isAbsolute(value) || path.resolve(value) !== value) {
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_PATH_INVALID');
  }
  let parent;
  try {
    parent = fs.realpathSync(path.dirname(value));
  } catch {
    throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_PATH_INVALID');
  }
  if (parent !== path.dirname(value)) throw new Error('PROCESS_SOURCE_PACKAGE_OUTPUT_PATH_INVALID');
  return value;
}

function mode(file) {
  return (fs.statSync(file).mode & 0o777).toString(8).padStart(4, '0');
}

async function main(argv = process.argv.slice(2)) {
  const options = argumentsFrom(argv);
  if (options.help) {
    process.stdout.write('Usage: node scripts/prepare-process-source-package.js --source-directory ABSOLUTE_PATH --analysis-snapshot-id ID --output-directory NEW_ABSOLUTE_PATH\n');
    return;
  }
  const sourceDirectory = exactDirectory(options.sourceDirectory,
    'PROCESS_SOURCE_PACKAGE_SOURCE_PATH_INVALID');
  const outputDirectory = exactOutput(options.outputDirectory);
  if (!/^analysis-snapshot:[a-f0-9]{64}$/.test(options.analysisSnapshotId)) {
    throw new Error('PROCESS_SOURCE_PACKAGE_SNAPSHOT_ID_INVALID');
  }
  const store = createFilePhase1AStore({ directory: path.join(sourceDirectory, 'analysis'), readOnly: true });
  const analysisSnapshot = store.getSnapshot(options.analysisSnapshotId);
  if (!analysisSnapshot) throw new Error('PROCESS_SOURCE_PACKAGE_SNAPSHOT_NOT_FOUND');
  const result = await prepareProcessSourcePackage({ sourceDirectory, analysisSnapshot, outputDirectory });
  const metadata = {
    analysis_run_id: result.analysis_run_id,
    analysis_snapshot_id: result.analysis_snapshot_id,
    source_bundle_id: result.source_bundle_id,
    candidate_source_audit_id: result.candidate_source_audit_id,
    output_directory: result.directory,
    output_directory_mode: mode(result.directory),
    files: result.files.map(file => ({ ...file,
      mode: mode(path.join(result.directory, file.relative_path)) }))
  };
  process.stdout.write(`${JSON.stringify(metadata)}\n`);
}

function safeError(error) {
  const message = error && typeof error.message === 'string' ? error.message : '';
  return /^(PROCESS_SOURCE_PACKAGE|PHASE1A_STORE)_[A-Z0-9_:.-]+$/.test(message)
    ? message : 'PROCESS_SOURCE_PACKAGE_FAILED';
}

if (require.main === module) main().catch(error => {
  process.stderr.write(`${safeError(error)}\n`);
  process.exitCode = 1;
});

module.exports = { argumentsFrom, main };
