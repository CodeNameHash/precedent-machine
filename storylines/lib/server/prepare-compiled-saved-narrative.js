'use strict';

const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { prepareSavedReleaseNarrative } = require('./saved-release-narrative');
const { SCHEMA, COMPILER_VERSION, preparationInternals }
  = require('./compiled-saved-narrative');
const { rootPath, dependencies, freeze, fail } = preparationInternals;

async function prepareCompiledSavedNarrative({ rootDirectory, configuration }) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const root = rootPath(rootDirectory), selected = structuredClone(configuration);
  const before = dependencies(root, selected);
  const narrative = await prepareSavedReleaseNarrative(selected);
  const after = dependencies(root, selected);
  if (!isDeepStrictEqual(before, after)) fail('INPUT_CHANGED');
  const body = { schema: SCHEMA, compiler_version: COMPILER_VERSION, ...before, narrative };
  return freeze({ ...body, package_id: contentId('compiled-saved-narrative', body) });
}

module.exports = { prepareCompiledSavedNarrative };
