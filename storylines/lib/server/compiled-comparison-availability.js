'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../storylines/phase0-analysis');

const SCHEMA = 'storylines-compiled-comparison-availability/1.0.0';
const COMPILER_VERSION = 'checked-one-member-availability/1';
const CONFIG_PATH = 'server-data/ordinary-analysis-comparison/release-collection.json';
const MAX_BYTES = 64 * 1024 * 1024;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error(`COMPILED_COMPARISON_AVAILABILITY_${code}`); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function checkedRoot(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || fs.realpathSync(root) !== root) fail('ROOT_INVALID');
  return root;
}
function checkedPath(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)
    || relative.includes('\\') || relative.includes('\0')
    || relative.split('/').some(part => !part || part === '.' || part === '..')) fail('PATH_INVALID');
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    try { if (fs.lstatSync(current).isSymbolicLink()) fail('SYMLINK_REFUSED'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return current;
}
function read(root, relative) {
  const fd = fs.openSync(checkedPath(root, relative), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > MAX_BYTES) fail('FILE_INVALID');
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (bytes.length !== before.size || before.size !== after.size || before.ino !== after.ino
      || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) fail('FILE_CHANGED');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function fingerprint(root, paths, absentPaths) {
  const inputs = paths.map(relative => { const bytes = read(root, relative);
    return { path: relative, bytes: bytes.length, sha256: sha(bytes) }; });
  for (const relative of absentPaths) {
    if (fs.existsSync(checkedPath(root, relative))) fail('INPUT_CHANGED');
  }
  return { inputs, absent_paths: absentPaths };
}
function assertAvailability(value) {
  if (!exact(value, ['schema', 'state', 'collection_id', 'comparison_enabled', 'corpus_read_scope',
    'comparison_universe', 'search_index', 'eligible_releases', 'missing_inputs'])
    || value.schema !== 'storylines-ordinary-analysis-comparison-availability/1.0.0'
    || value.state !== 'INSUFFICIENT_ELIGIBLE_DEALS' || value.comparison_enabled !== false
    || value.corpus_read_scope !== null || !/^ordinary-analysis-release-collection:[a-f0-9]{64}$/.test(value.collection_id)
    || !Array.isArray(value.eligible_releases) || value.eligible_releases.length !== 1
    || value.eligible_releases[0]?.member_kind !== 'SAVED_RELEASE'
    || !Number.isSafeInteger(value.eligible_releases[0].eligible_positive_fact_count)
    || value.eligible_releases[0].eligible_positive_fact_count < 1
    || JSON.stringify(value.missing_inputs) !== '["SECOND_ELIGIBLE_DEAL"]') fail('AVAILABILITY_INVALID');
}
function assertConfigurationBinding(root, value) {
  if (!value.inputs.some(row => row.path === CONFIG_PATH)) fail('INPUTS_INVALID');
  const config = JSON.parse(read(root, CONFIG_PATH).toString('utf8'));
  const member = config.saved_release_members?.[0];
  const collection = config.release_collection;
  const indexed = collection?.search_index?.releases?.[0];
  if (!member || config.saved_release_members.length !== 1
    || collection?.search_index?.releases?.length !== 1 || !indexed
    || member.member_id !== indexed.saved_release_member_id
    || config.collection_id !== collection.collection_id) fail('BINDING_INVALID');
  const configuration = member.configuration, base = path.dirname(CONFIG_PATH);
  for (const field of ['directory', 'workspace_file']) checkedPath(root, configuration[field]);
  const source = `${base}/${configuration.directory}`;
  const workspace = `${base}/${configuration.workspace_file}`;
  const expectedInputs = [CONFIG_PATH, workspace, `${source}/local-source-bundle.json`].sort();
  if (JSON.stringify(value.inputs.map(row => row.path).sort()) !== JSON.stringify(expectedInputs)
    || JSON.stringify([...value.absent_paths].sort()) !== JSON.stringify([`${source}/analysis`, `${source}/combined-source-bundle.json`].sort())
    || value.inputs.find(row => row.path === workspace)?.sha256 !== configuration.binding.workspace_sha256
    || value.inputs.find(row => row.path === `${source}/local-source-bundle.json`)?.sha256 !== configuration.binding.source_bundle_sha256) fail('BINDING_INVALID');
  const { facts, release_coverage, ...identity } = indexed;
  const expected = { schema: 'storylines-ordinary-analysis-comparison-availability/1.0.0',
    state: 'INSUFFICIENT_ELIGIBLE_DEALS', collection_id: config.collection_id,
    comparison_enabled: false, corpus_read_scope: null,
    comparison_universe: { name: collection.name, version: collection.version },
    search_index: { search_index_id: collection.search_index.search_index_id, version: collection.search_index.version },
    eligible_releases: [{ ...identity, eligible_positive_fact_count: facts.length, release_coverage }],
    missing_inputs: ['SECOND_ELIGIBLE_DEAL'] };
  if (contentId('comparison-availability-binding', expected)
    !== contentId('comparison-availability-binding', value.availability)) fail('BINDING_INVALID');
}
function loadCompiledComparisonAvailability({ rootDirectory, compiled }) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const root = checkedRoot(rootDirectory);
  if (!exact(compiled, ['path', 'sha256']) || !/^[a-f0-9]{64}$/.test(compiled.sha256)) fail('TRUST_REQUIRED');
  const bytes = read(root, compiled.path);
  if (sha(bytes) !== compiled.sha256) fail('PACKAGE_CHANGED');
  let value; try { value = JSON.parse(bytes.toString('utf8')); } catch { fail('JSON_INVALID'); }
  if (!exact(value, ['schema', 'compiler_version', 'inputs', 'absent_paths', 'availability', 'package_id'])
    || value.schema !== SCHEMA || value.compiler_version !== COMPILER_VERSION) fail('VERSION_INVALID');
  const { package_id, ...body } = value;
  if (package_id !== contentId('compiled-comparison-availability', body)) fail('PACKAGE_CHANGED');
  if (!Array.isArray(value.inputs) || value.inputs.length !== 3
    || new Set(value.inputs.map(row => row?.path)).size !== 3
    || !Array.isArray(value.absent_paths) || value.absent_paths.length !== 2
    || new Set(value.absent_paths).size !== 2
    || value.inputs.some(row => !exact(row, ['path', 'bytes', 'sha256'])
      || !Number.isSafeInteger(row.bytes) || row.bytes < 1 || row.bytes > MAX_BYTES
      || !/^[a-f0-9]{64}$/.test(row.sha256))) fail('INPUTS_INVALID');
  const actual = fingerprint(root, value.inputs.map(row => row.path), value.absent_paths);
  if (JSON.stringify(actual.inputs) !== JSON.stringify(value.inputs)) fail('INPUT_CHANGED');
  assertAvailability(value.availability);
  assertConfigurationBinding(root, value);
  return freeze(value.availability);
}
function createCompiledComparisonAvailabilityRuntime(options) {
  const selected = structuredClone(options);
  return Object.freeze({
    getAvailability: () => loadCompiledComparisonAvailability(selected),
    async compare() { throw Error('ORDINARY_ANALYSIS_COMPARISON_RUNTIME_NOT_AVAILABLE'); },
    async readSaved() { throw Error('ORDINARY_ANALYSIS_COMPARISON_RUNTIME_QUERY_INVALID'); }
  });
}

module.exports = { SCHEMA, COMPILER_VERSION, loadCompiledComparisonAvailability,
  createCompiledComparisonAvailabilityRuntime,
  preparationInternals: Object.freeze({ checkedRoot, checkedPath, fingerprint, freeze, fail }) };
