'use strict';

const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { loadOrdinaryAnalysisComparisonCollection, createOrdinaryAnalysisComparisonRuntime,
  COMPARISON_COLLECTION_RELATIVE_PATH } = require('./ordinary-analysis-comparison-runtime');
const { SCHEMA, COMPILER_VERSION, preparationInternals } = require('./compiled-comparison-availability');
const { checkedRoot, checkedPath, fingerprint, freeze, fail } = preparationInternals;

async function prepareCompiledComparisonAvailability({ rootDirectory, configSha256 }) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const root = checkedRoot(rootDirectory);
  const options = loadOrdinaryAnalysisComparisonCollection({ STORYLINES_COMPARISON_COLLECTION_SHA256: configSha256 },
    { rootDirectory: root });
  if (!options) fail('TRUST_REQUIRED');
  const configuration = options.savedReleaseMembers[0].configuration;
  function relative(file) { const value = path.relative(root, file); checkedPath(root, value); return value; }
  const source = relative(configuration.directory);
  const inputs = [COMPARISON_COLLECTION_RELATIVE_PATH, relative(configuration.workspace_file),
    `${source}/local-source-bundle.json`].sort();
  const absent = [`${source}/analysis`, `${source}/combined-source-bundle.json`].sort();
  const before = fingerprint(root, inputs, absent);
  if (before.inputs.find(row => row.path === COMPARISON_COLLECTION_RELATIVE_PATH)?.sha256 !== configSha256) fail('INPUT_CHANGED');
  const availability = await createOrdinaryAnalysisComparisonRuntime(options).getAvailability();
  const after = fingerprint(root, inputs, absent);
  if (!isDeepStrictEqual(before, after)) fail('INPUT_CHANGED');
  const body = { schema: SCHEMA, compiler_version: COMPILER_VERSION, ...before, availability };
  return freeze({ ...body, package_id: contentId('compiled-comparison-availability', body) });
}

module.exports = { prepareCompiledComparisonAvailability };
