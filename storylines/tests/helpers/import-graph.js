'use strict';
// Static import graph of the application source (lib/, components/, pages/ and
// the top-level scripts/ files). Used by tests/architecture-boundaries.test.js.
//
// Edges come from literal `require('…')`, `require.resolve('…')`, `import … from
// '…'`, `export … from '…'`, bare `import '…'` and literal `import('…')`
// specifiers. Specifiers built at run time (template literals, string
// concatenation, path.join) are not edges; nor are file reads by path. Only
// relative ('./', '../') and '@/' specifiers are resolved; anything else is a
// package import.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
// Inside the Precedent Machine repository this module's route files live in
// the host's pages/ directory, one level above ROOT. The graph keeps naming
// them `pages/...` (the layer they belong to); physical() says where each
// file is on disk, and PAGE_ROOTS limits the walk to this module's own routes.
// A hosted `*.live.js` file is not one of them: it is the host's owner-release
// entry for a bookmark path (see the host's lib/research/release-scope.js).
const HOSTED = fs.existsSync(path.join(ROOT, '..', 'pages', 'storylines'));
const PAGE_ROOTS = HOSTED ? ['pages/storylines', 'pages/api/storylines'] : ['pages'];
const PAGE_FILES = HOSTED ? ['pages/api/cron/storylines-retry-pm-misses.js'] : [];
const SOURCE_DIRECTORIES = ['lib', 'components', ...PAGE_ROOTS];

function physical(relative) {
  return HOSTED && (relative === 'pages' || relative.startsWith('pages/'))
    ? path.join(ROOT, '..', relative)
    : path.join(ROOT, relative);
}

// A specifier resolved from a hosted page reaches this module as
// `storylines/<path>`; one resolved from this module reaches a hosted page
// as `../pages/<path>`. Both are folded back to module-relative names.
function logical(base) {
  if (!HOSTED) return base;
  if (base.startsWith('storylines/')) return base.slice('storylines/'.length);
  if (base.startsWith('../pages/')) return base.slice('../'.length);
  return base;
}
const SOURCE_FILE = /\.(c|m)?jsx?$|\.tsx?$/;
const RESOLVE_SUFFIXES = ['', '.js', '.jsx', '.cjs', '.mjs', '.ts', '.tsx', '.json',
  '/index.js', '/index.jsx', '/index.ts', '/index.tsx'];
const SPECIFIER = /(?:\brequire(?:\.resolve)?\s*\(\s*|\bimport\s*\(\s*|\bfrom\s+|\bimport\s+)(['"])([^'"\n]+)\1/g;

function walk(relative, files) {
  const absolute = physical(relative);
  if (!fs.existsSync(absolute)) return files;
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const child = relative + '/' + entry.name;
    if (entry.isDirectory()) walk(child, files);
    else if (entry.isFile() && SOURCE_FILE.test(entry.name)
      && !(HOSTED && child.startsWith('pages/') && entry.name.endsWith('.live.js'))) files.push(child);
  }
  return files;
}

function sourceFiles() {
  const files = [];
  for (const directory of SOURCE_DIRECTORIES) walk(directory, files);
  for (const file of PAGE_FILES) if (fs.existsSync(physical(file))) files.push(file);
  for (const entry of fs.readdirSync(path.join(ROOT, 'scripts'), { withFileTypes: true })) {
    if (entry.isFile() && SOURCE_FILE.test(entry.name)) files.push('scripts/' + entry.name);
  }
  return files.sort();
}

// Remove comments so a path named in prose is not mistaken for an import.
// Strings are preserved; a `//` inside a string literal is left alone.
function stripComments(text) {
  let out = '', i = 0, quote = null;
  while (i < text.length) {
    const c = text[i], next = text[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += next || ''; i += 2; continue; }
      if (c === quote || (c === '\n' && quote !== '`')) quote = null;
      i++; continue;
    }
    if (c === '/' && next === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && next === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 2; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    out += c; i++;
  }
  return out;
}

function resolveSpecifier(from, specifier) {
  let base;
  if (specifier.startsWith('@/')) base = specifier.slice(2);
  else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    base = logical(path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier)));
  } else return { kind: 'package', specifier };
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = physical(base + suffix);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return { kind: 'file', specifier, file: base + suffix };
  }
  return { kind: 'unresolved', specifier, file: base };
}

function edgesOf(file) {
  const text = stripComments(fs.readFileSync(physical(file), 'utf8'));
  const edges = [];
  SPECIFIER.lastIndex = 0;
  let match;
  while ((match = SPECIFIER.exec(text))) edges.push(resolveSpecifier(file, match[2]));
  return edges;
}

function buildImportGraph() {
  const graph = new Map();
  for (const file of sourceFiles()) graph.set(file, edgesOf(file));
  return graph;
}

// Files outside the application graph that may import application modules:
// tests and experiment scripts.
function peripheralFiles() {
  return [...walk('tests', []), ...walk('scripts/experiments', [])].sort();
}

// Tarjan's strongly connected components over file edges inside the graph.
function cycles(graph) {
  let counter = 0;
  const index = new Map(), low = new Map(), stack = [], onStack = new Set(), found = [];
  function visit(node) {
    index.set(node, counter); low.set(node, counter); counter++;
    stack.push(node); onStack.add(node);
    for (const edge of graph.get(node)) {
      if (edge.kind !== 'file' || !graph.has(edge.file)) continue;
      if (!index.has(edge.file)) { visit(edge.file); low.set(node, Math.min(low.get(node), low.get(edge.file))); }
      else if (onStack.has(edge.file)) low.set(node, Math.min(low.get(node), index.get(edge.file)));
    }
    if (low.get(node) === index.get(node)) {
      const component = [];
      let member;
      do { member = stack.pop(); onStack.delete(member); component.push(member); } while (member !== node);
      const selfLoop = graph.get(node).some(edge => edge.file === node);
      if (component.length > 1 || selfLoop) found.push(component.sort());
    }
  }
  for (const node of graph.keys()) if (!index.has(node)) visit(node);
  return found;
}

module.exports = { ROOT, HOSTED, PAGE_ROOTS, physical, sourceFiles, buildImportGraph, cycles, edgesOf, peripheralFiles, stripComments, resolveSpecifier };
