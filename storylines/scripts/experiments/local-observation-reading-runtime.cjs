'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '../..');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function inventory(directory) {
  const result = {};
  function walk(file) {
    const stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink(), 'READING_RUNTIME_SYMLINK');
    if (stat.isDirectory()) for (const name of fs.readdirSync(file).sort()) walk(path.join(file, name));
    else {
      assert(stat.isFile(), 'READING_RUNTIME_FILE_INVALID');
      result[path.relative(directory, file)] = sha(fs.readFileSync(file));
    }
  }
  for (const folder of ['lib', 'scripts', 'node_modules']) walk(path.join(directory, folder));
  return result;
}
function save(file, bytes) {
  const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
}
function freezeObservationReadingRuntime({ directory }) {
  assert(path.isAbsolute(directory) && path.resolve(directory) === directory
    && path.dirname(directory) === fs.realpathSync(path.join(ROOT, '.extract-runs'))
    && !fs.existsSync(directory), 'READING_RUNTIME_NEW_SIBLING_REQUIRED');
  const sources = { lib: path.join(ROOT, 'lib'), scripts: path.join(ROOT, 'scripts'),
    'node_modules/@precedent-machine/shared-source-core':
      fs.realpathSync(path.dirname(require.resolve('@precedent-machine/shared-source-core'))) };
  const sourceFiles = {};
  function gather(file, name) {
    const stat = fs.lstatSync(file);
    assert(!stat.isSymbolicLink(), 'READING_RUNTIME_SYMLINK');
    if (stat.isDirectory()) for (const child of fs.readdirSync(file).sort()) gather(path.join(file, child), path.join(name, child));
    else { assert(stat.isFile()); sourceFiles[name] = { file, bytes: fs.readFileSync(file) }; }
  }
  for (const [name, source] of Object.entries(sources)) gather(source, name);
  fs.mkdirSync(directory, { mode: 0o700 });
  for (const [name, { bytes }] of Object.entries(sourceFiles)) {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    save(file, bytes);
  }
  for (const { file, bytes } of Object.values(sourceFiles)) assert(fs.readFileSync(file).equals(bytes), 'READING_RUNTIME_SOURCE_CHANGED');
  const receipt = { schema: 'local-observation-reading-runtime/1', directory,
    files: inventory(directory), node: { file: process.execPath, sha256: sha(fs.readFileSync(process.execPath)) },
    model_calls: 0, extraction_runtime_modified: false };
  const bytes = Buffer.from(JSON.stringify(receipt) + '\n');
  save(path.join(directory, 'reading-runtime.json'), bytes);
  return { directory, sha256: sha(bytes) };
}
function verifyObservationReadingRuntime(descriptor) {
  assert(descriptor && Object.keys(descriptor).sort().join(',') === 'directory,sha256'
    && /^[a-f0-9]{64}$/.test(descriptor.sha256 || ''), 'READING_RUNTIME_DESCRIPTOR_INVALID');
  const directory = descriptor.directory;
  assert(path.isAbsolute(directory) && fs.realpathSync(directory) === directory
    && path.dirname(directory) === fs.realpathSync(path.join(ROOT, '.extract-runs')), 'READING_RUNTIME_PATH_INVALID');
  const file = path.join(directory, 'reading-runtime.json');
  assert(!fs.lstatSync(file).isSymbolicLink(), 'READING_RUNTIME_SYMLINK');
  const bytes = fs.readFileSync(file);
  assert.equal(sha(bytes), descriptor.sha256, 'READING_RUNTIME_RECEIPT_CHANGED');
  const receipt = JSON.parse(bytes);
  assert.equal(receipt.schema, 'local-observation-reading-runtime/1');
  assert.equal(receipt.directory, directory);
  assert.equal(receipt.model_calls, 0);
  assert.equal(receipt.extraction_runtime_modified, false);
  assert.equal(receipt.node.file, process.execPath);
  assert.equal(receipt.node.sha256, sha(fs.readFileSync(process.execPath)), 'READING_RUNTIME_NODE_CHANGED');
  assert.deepEqual(inventory(directory), receipt.files, 'READING_RUNTIME_CODE_CHANGED');
  return receipt;
}
function groupingChild() {
  const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
  const assert = require('node:assert/strict'), Module = require('node:module');
  const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  function bytes(file) {
    const relative = path.relative(payload.directory, file);
    assert(Object.hasOwn(payload.files, relative) && fs.realpathSync(file) === file, 'READING_RUNTIME_UNPINNED');
    const value = fs.readFileSync(file);
    assert.equal(sha(value), payload.files[relative], 'READING_RUNTIME_CODE_CHANGED');
    return value;
  }
  const load = Module._load;
  Module._load = function (request, parent, main) {
    if (!Module.isBuiltin(request)) bytes(Module._resolveFilename(request, parent, main));
    return load.apply(this, arguments);
  };
  Module._extensions['.js'] = (module, file) => module._compile(bytes(file).toString('utf8'), file);
  Module._extensions['.cjs'] = Module._extensions['.js'];
  Module._extensions['.json'] = (module, file) => { module.exports = JSON.parse(bytes(file)); };
  const result = require(path.join(payload.directory, 'lib/server/combined-event-grouping-plan'))
    .prepareCombinedGroupingPlan(payload.input);
  process.stdout.write(JSON.stringify(result));
}
function prepareObservationGroupingPlan(descriptor, input) {
  const receipt = verifyObservationReadingRuntime(descriptor);
  const result = spawnSync(process.execPath, ['-e', `(${groupingChild.toString()})()`], {
    input: JSON.stringify({ ...receipt, input }), encoding: 'utf8', env: { PATH: process.env.PATH },
    maxBuffer: 128 * 1024 * 1024, timeout: 120000 });
  verifyObservationReadingRuntime(descriptor);
  assert(!result.error && result.status === 0 && result.signal === null,
    `READING_RUNTIME_GROUPING_REFUSED: ${result.error?.message || result.stderr}`);
  return JSON.parse(result.stdout);
}
function installObservationRuntimeLoader(descriptor) {
  const receipt = verifyObservationReadingRuntime(descriptor), Module = require('node:module');
  const prefix = descriptor.directory + path.sep;
  assert(!Object.keys(require.cache).some(file => file.startsWith(prefix)), 'READING_RUNTIME_ALREADY_LOADED');
  function bytes(file) {
    const relative = path.relative(descriptor.directory, file);
    assert(Object.hasOwn(receipt.files, relative) && fs.realpathSync(file) === file, 'READING_RUNTIME_UNPINNED');
    const value = fs.readFileSync(file);
    assert.equal(sha(value), receipt.files[relative], 'READING_RUNTIME_CODE_CHANGED');
    return value;
  }
  const load = Module._load;
  Module._load = function (request, parent, main) {
    if (!Module.isBuiltin(request)) {
      const file = Module._resolveFilename(request, parent, main);
      if (file.startsWith(prefix) || parent?.filename?.startsWith(prefix)) bytes(file);
    }
    return load.apply(this, arguments);
  };
  for (const extension of ['.js', '.cjs', '.json']) {
    const original = Module._extensions[extension] || Module._extensions['.js'];
    Module._extensions[extension] = (module, file) => {
      if (!file.startsWith(prefix)) return original(module, file);
      if (extension === '.json') module.exports = JSON.parse(bytes(file));
      else module._compile(bytes(file).toString('utf8'), file);
    };
  }
}
function checkedCodeBootstrap() {
  const fs = require('node:fs'), crypto = require('node:crypto');
  const assert = require('node:assert/strict'), Module = require('node:module'), path = require('node:path');
  const pins = JSON.parse(process.argv[1]), entry = process.argv[2], args = process.argv.slice(3);
  function bytes(file) {
    assert(Object.hasOwn(pins, file) && fs.realpathSync(file) === file
      && fs.lstatSync(file).isFile(), 'READING_ENTRY_UNPINNED');
    const value = fs.readFileSync(file);
    assert.equal(crypto.createHash('sha256').update(value).digest('hex'), pins[file], 'READING_ENTRY_CHANGED');
    return value;
  }
  for (const file of Object.keys(pins)) bytes(file);
  for (const extension of ['.js', '.cjs']) {
    const original = Module._extensions[extension] || Module._extensions['.js'];
    Module._extensions[extension] = (module, file) => Object.hasOwn(pins, file)
      ? module._compile(bytes(file).toString('utf8'), file) : original(module, file);
  }
  const module = new Module(entry);
  module.filename = entry;
  module.paths = Module._nodeModulePaths(path.dirname(entry));
  process.argv = [process.execPath, entry, ...args];
  process.mainModule = module;
  require.cache[entry] = module;
  module._compile(bytes(entry).toString('utf8'), entry);
}
module.exports = { freezeObservationReadingRuntime, verifyObservationReadingRuntime,
  prepareObservationGroupingPlan, installObservationRuntimeLoader, checkedCodeBootstrap };
if (require.main === module) console.log(JSON.stringify(freezeObservationReadingRuntime(JSON.parse(fs.readFileSync(process.argv[2])))));
