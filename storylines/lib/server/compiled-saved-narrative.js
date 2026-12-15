'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');

const SCHEMA = 'storylines-compiled-saved-narrative/1.0.0';
const COMPILER_VERSION = 'saved-narrative-checked-package/1';
const MAX_BYTES = 256 * 1024 * 1024;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error(`COMPILED_SAVED_NARRATIVE_${code}`); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function rootPath(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || fs.realpathSync(root) !== root) fail('ROOT_INVALID');
  return root;
}
function relative(root, absolute) {
  if (typeof absolute !== 'string' || !path.isAbsolute(absolute)) fail('PATH_INVALID');
  const result = path.relative(root, absolute);
  checkedPath(root, result);
  return result;
}
function checkedPath(root, value) {
  if (typeof value !== 'string' || path.isAbsolute(value) || value.includes('\\')
    || value.split('/').some(part => !part || part === '.' || part === '..')) fail('PATH_INVALID');
  let current = root;
  for (const part of value.split('/')) {
    current = path.join(current, part);
    try { if (fs.lstatSync(current).isSymbolicLink()) fail('SYMLINK_REFUSED'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return current;
}
function read(root, file) {
  const target = checkedPath(root, file);
  const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > MAX_BYTES) fail('FILE_INVALID');
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (bytes.length !== before.size || after.size !== before.size || after.ino !== before.ino
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) fail('FILE_CHANGED');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function tree(root, directory) {
  const result = [];
  const target = checkedPath(root, directory);
  if (!fs.existsSync(target)) return null;
  if (!fs.lstatSync(target).isDirectory()) fail('DIRECTORY_INVALID');
  function visit(folder) {
    for (const name of fs.readdirSync(checkedPath(root, folder)).sort()) {
      const entry = `${folder}/${name}`, file = checkedPath(root, entry), stat = fs.lstatSync(file);
      if (stat.isDirectory()) visit(entry);
      else if (stat.isFile()) result.push(entry);
      else fail('FILE_INVALID');
      if (result.length > 10000) fail('INPUT_LIMIT');
    }
  }
  visit(directory);
  return result;
}
function dependencies(root, configuration) {
  const directory = relative(root, configuration.release.directory);
  const analysis = `${directory}/analysis`, combined = `${directory}/combined-source-bundle.json`;
  if (fs.existsSync(checkedPath(root, combined))) fail('COMBINED_SOURCE_NOT_SUPPORTED');
  const analysisFiles = tree(root, analysis);
  const files = [...new Set([
    relative(root, configuration.release.workspace_file), `${directory}/local-source-bundle.json`,
    relative(root, configuration.generated.path), ...configuration.edits.map(row => relative(root, row.path)),
    ...configuration.assessments.map(row => relative(root, row.path)), ...(analysisFiles || [])
  ])].sort();
  return { inputs: files.map(file => { const bytes = read(root, file);
    return { path: file, bytes: bytes.length, sha256: sha(bytes) }; }),
  analysis: { path: analysis, files: analysisFiles }, absent_paths: [combined] };
}
function checkInputs(root, value) {
  if (!Array.isArray(value.inputs) || !value.inputs.length || value.inputs.length > 10000
    || new Set(value.inputs.map(row => row?.path)).size !== value.inputs.length
    || !exact(value.analysis, ['path', 'files']) || !Array.isArray(value.absent_paths)
    || value.absent_paths.length !== 1) fail('INPUTS_INVALID');
  for (const input of value.inputs) {
    if (!exact(input, ['path', 'bytes', 'sha256']) || !Number.isSafeInteger(input.bytes)
      || input.bytes < 1 || input.bytes > MAX_BYTES || !/^[a-f0-9]{64}$/.test(input.sha256)) fail('INPUTS_INVALID');
    const bytes = read(root, input.path);
    if (bytes.length !== input.bytes || sha(bytes) !== input.sha256) fail('INPUT_CHANGED');
  }
  for (const absent of value.absent_paths) if (fs.existsSync(checkedPath(root, absent))) fail('INPUT_CHANGED');
  if (!isDeepStrictEqual(tree(root, value.analysis.path), value.analysis.files)) fail('INPUT_CHANGED');
  if ((value.analysis.files || []).some(file => !value.inputs.some(input => input.path === file))) fail('INPUTS_INVALID');
}
function loadCompiledSavedNarrative({ rootDirectory, compiled }) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  const root = rootPath(rootDirectory);
  if (!exact(compiled, ['path', 'sha256']) || !/^[a-f0-9]{64}$/.test(compiled.sha256)) fail('TRUST_REQUIRED');
  const bytes = read(root, compiled.path);
  if (sha(bytes) !== compiled.sha256) fail('PACKAGE_CHANGED');
  let value; try { value = JSON.parse(bytes.toString('utf8')); } catch { fail('JSON_INVALID'); }
  if (!exact(value, ['schema', 'compiler_version', 'inputs', 'analysis', 'absent_paths', 'narrative', 'package_id'])
    || value.schema !== SCHEMA || value.compiler_version !== COMPILER_VERSION) fail('VERSION_INVALID');
  const { package_id, ...body } = value;
  if (package_id !== contentId('compiled-saved-narrative', body)) fail('PACKAGE_CHANGED');
  checkInputs(root, value);
  const narrative = value.narrative;
  if (narrative?.schema !== 'storylines-saved-release-narrative/1.0.0'
    || narrative.source_scope !== 'SUPPLIED_ELIGIBLE_FACTS_ONLY' || narrative.read_only !== true
    || narrative.acceptance_changed !== false || narrative.publication !== false
    || narrative.whole_filing_complete !== false) fail('NARRATIVE_INVALID');
  return freeze(narrative);
}

module.exports = { SCHEMA, COMPILER_VERSION, loadCompiledSavedNarrative,
  preparationInternals: Object.freeze({ rootPath, dependencies, freeze, fail }) };
