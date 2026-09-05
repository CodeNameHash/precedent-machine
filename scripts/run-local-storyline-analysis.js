#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { loadMetseraPhase1BSource } = require('../lib/storylines/metsera-phase1b-seed');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const { readLocalStorylineStatus, runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');

function argumentsFrom(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (['--help', '--prepare-metsera', '--status'].includes(key)) options[key.slice(2)] = true;
    else if (['--directory', '--profile', '--max-model-calls', '--binary'].includes(key)) {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${key}`);
      options[key.slice(2)] = value;
    } else throw new Error(`Unknown option ${key}`);
  }
  return options;
}

async function main(argv = process.argv.slice(2)) {
  const options = argumentsFrom(argv);
  if (options.help) {
    console.log('Inspect saved progress without a model call:\n  node scripts/run-local-storyline-analysis.js --directory PATH --status');
    console.log('Prepare the complete Metsera Background once:\n  node scripts/run-local-storyline-analysis.js --directory PATH --prepare-metsera\nRun or resume saved source with an ordered extraction profile:\n  node scripts/run-local-storyline-analysis.js --directory PATH --profile PROFILE.json [--max-model-calls N] [--binary ABSOLUTE_PATH]\nRuns locally through the saved Codex sign-in. Ctrl-C requests a pause after the current call is saved. No review decisions or online data are changed.');
    return;
  }
  if (!options.directory) throw new Error('--directory is required');
  const directory = path.resolve(options.directory);
  if (options.status) {
    if (['profile', 'binary', 'max-model-calls', 'prepare-metsera'].some(key => options[key] != null)) {
      throw new Error('--status cannot be combined with run or preparation options');
    }
    console.log(JSON.stringify(readLocalStorylineStatus({ directory })));
    return;
  }
  if (options['prepare-metsera']) {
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
  if (!options.profile) throw new Error('--profile is required for a model run');
  const profilePath = path.resolve(options.profile);
  const stat = fs.statSync(profilePath);
  if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('Extraction profile file is invalid');
  const extractionProfile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const maxModelCalls = options['max-model-calls'] == null ? Infinity : Number(options['max-model-calls']);
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const journal = createFileCodexCliResponseJournal({ directory: path.join(directory, 'cli-responses') });
    const provider = createCodexCliModelProvider({ journal, ...(options.binary ? { binaryPath: options.binary } : {}) });
    const result = await runLocalStorylineAnalysis({ directory, extractionProfile, provider, maxModelCalls,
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
