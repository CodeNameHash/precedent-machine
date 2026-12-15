'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');

// Reuse the existing fixture without registering or executing its test bodies.
const filename = path.resolve(__dirname, '../../tests/compiled-registered-reading.test.js');
const fixtureModule = new Module(filename, module);
fixtureModule.filename = filename;
fixtureModule.paths = Module._nodeModulePaths(path.dirname(filename));
const normalRequire = fixtureModule.require.bind(fixtureModule);
fixtureModule.require = id => id === 'node:test' ? () => {} : normalRequire(id);
fixtureModule._compile(fs.readFileSync(filename, 'utf8') + '\nmodule.exports = fixture;\n', filename);

const original = { read: fs.readFileSync, open: fs.openSync, close: fs.closeSync,
  lstat: fs.lstatSync, fstat: fs.fstatSync, parse: JSON.parse };
const descriptors = new Map();
let active = null;
let compiledSuffix = '/package.json';
fs.openSync = function(file, ...args) { const fd = original.open.call(this, file, ...args);
  if (active) { active.opens++; descriptors.set(fd, String(file)); } return fd; };
fs.closeSync = function(fd) { descriptors.delete(fd); return original.close.call(this, fd); };
fs.lstatSync = function(...args) { if (active) active.lstats++; return original.lstat.apply(this, args); };
fs.fstatSync = function(...args) { if (active) active.fstats++; return original.fstat.apply(this, args); };
fs.readFileSync = function(file, ...args) {
  const start = performance.now(), value = original.read.call(this, file, ...args);
  if (active) {
    const name = typeof file === 'number' ? descriptors.get(file) : String(file);
    const kind = name?.endsWith(compiledSuffix) ? 'compiled' : 'original';
    active[kind + '_reads']++; active[kind + '_bytes'] += Buffer.byteLength(value);
    active.read_ms += performance.now() - start;
  } return value;
};
JSON.parse = function(...args) { const start = performance.now();
  try { return original.parse.apply(this, args); } finally { if (active) { active.parse_calls++; active.parse_ms += performance.now() - start; } } };
function counters() { return { compiled_reads: 0, compiled_bytes: 0, original_reads: 0,
  original_bytes: 0, opens: 0, lstats: 0, fstats: 0, read_ms: 0, parse_calls: 0, parse_ms: 0 }; }
const mean = rows => Object.fromEntries(Object.keys(rows[0]).map(key => [key,
  rows.reduce((sum, row) => sum + row[key], 0) / rows.length]));
async function main() {
  if (process.argv[2] === '--metsera-documents-20261017') return actualMetsera();
  if (process.argv.length > 2) throw new Error('UNKNOWN_BENCHMARK_OPTION');
  const cleanup = [], reports = [];
  try {
    for (const scale of [false, true]) {
      const f = fixtureModule.exports({ after: fn => cleanup.push(fn) });
      if (scale) {
        const bytes = Buffer.alloc(256 * 1024, 'x');
        f.value.inputs = Array.from({ length: 16 }, (_, i) => {
          const name = '.extract-runs/input-' + i + '.txt';
          fs.writeFileSync(path.join(f.directory, name), bytes);
          return { path: name, bytes: bytes.length,
            sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
        });
        const text = 'Source '.repeat(32768);
        f.value.sources[0].text = text; f.value.preview.sourceUnits[0].text = text;
      }
      const compiled = f.write(), samples = [];
      let resolver;
      for (let i = 0; i < 25; i++) {
        active = counters(); const start = performance.now();
        resolver = f.load({ compiled });
        active.elapsed_ms = performance.now() - start; samples.push(active); active = null;
      }
      active = counters(); const start = performance.now();
      for (let i = 0; i < 1000; i++) {
        await resolver.resolvePreview(f.selection);
        await resolver.resolveEventDetail({ ...f.selection, event_id: f.eventId });
        await resolver.resolveSource({ ...f.selection, source_index: 0 });
      }
      active.elapsed_ms = performance.now() - start;
      reports.push({ fixture: scale ? 'synthetic-16-inputs-4MiB' : 'existing-one-event-fixture',
        cold_samples: 25, cold_mean: mean(samples), warm_iterations: 1000,
        warm_operations: 3000, warm_total: active }); active = null;
    }
    process.stdout.write(JSON.stringify({ node: process.version,
      limits: 'New resolver loads in one process; OS file cache is not cleared. Import/startup, HTTP, browser rendering and extraction are excluded. Read and parse timings are instrumented subsets, not total verification time.', reports }, null, 2) + '\n');
  } finally { active = null; cleanup.reverse().forEach(fn => fn()); }
}

async function actualMetsera() {
  const { METSERA_COMBINED_READING_DOCUMENTS_20261017: registration, selectionOf }
    = require('../../lib/server/registered-combined-reading-runtime');
  const { loadCompiledRegisteredReadingResolver: load } = require('../../lib/server/compiled-registered-reading');
  const compiled = { path: '.extract-runs/compiled-private-readers-20261018/metsera.json',
    sha256: '84431ef8ee90922cfc517237a37f43a8d609f2fcda3f95577ade95c5d60ccbbc' };
  compiledSuffix = '/' + compiled.path;
  const samples = []; let resolver;
  for (let i = 0; i < 3; i++) {
    active = counters(); const start = performance.now();
    resolver = load({ registration, compiled });
    active.elapsed_ms = performance.now() - start; samples.push(active); active = null;
  }
  const selection = selectionOf(registration), preview = await resolver.resolvePreview(selection);
  const eventId = preview.preview.draft.events[0].id, responses = [];
  active = counters(); const start = performance.now();
  for (let i = 0; i < 3; i++) {
    responses.push(await resolver.resolvePreview(selection));
    responses.push(await resolver.resolveEventDetail({ ...selection, event_id: eventId }));
    responses.push(await resolver.resolveSource({ ...selection, source_index: 0 }));
  }
  active.elapsed_ms = performance.now() - start; const warm = active; active = null;
  const serialStart = performance.now();
  const sizes = responses.slice(0, 3).map(value => Buffer.byteLength(JSON.stringify(value)));
  process.stdout.write(JSON.stringify({ registration_key: registration.registration_key,
    revision: registration.reading_revision, compiled, cold: samples, warm_9_operations: warm,
    response_bytes: { preview: sizes[0], first_detail: sizes[1], first_source: sizes[2] },
    serialize_three_ms: performance.now() - serialStart, events: preview.preview.draft.events.length,
    limits: 'Resolver only; module startup, HTTP and browser rendering excluded. OS cache not cleared. Three loads, no source writes.' }, null, 2) + '\n');
}
main().catch(error => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
