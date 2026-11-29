'use strict';

// The repository's import graph, read from the syntax tree: each source
// file's real `import`, `export ... from`, `require('...')` and
// `import('...')` edges with a literal specifier. Comments and string
// contents are never read as edges. Parsed with the SWC build that `next`
// ships, the compiler `npm run build` uses.
//
// Used by tests/architecture-boundaries.test.js.

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { parse } = require('next/dist/build/swc');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SOURCE_FILE = /\.(?:[cm]?js|jsx)$/;
const RESOLVE_SUFFIXES = ['', '.js', '.jsx', '.mjs', '.cjs', '.json', '/index.js', '/index.jsx'];

// Tracked and new (untracked, not ignored) source files that exist in the
// working tree, so a file not yet added is checked and a deleted one is not.
function trackedSourceFiles(roots) {
  const out = childProcess.execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...roots], {
    cwd: REPO_ROOT, maxBuffer: 256 * 1024 * 1024,
  });
  const files = out.toString('utf8').split('\n').filter((file) => SOURCE_FILE.test(file) && fs.existsSync(path.join(REPO_ROOT, file)));
  return [...new Set(files)];
}

function literalOf(node) {
  if (!node) return null;
  const expression = node.expression || node;
  if (expression.type === 'StringLiteral') return expression.value;
  if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0 && expression.quasis.length === 1) {
    return expression.quasis[0].cooked ?? expression.quasis[0].raw;
  }
  return null;
}

function collectSpecifiers(ast) {
  const found = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) visit(child); return; }
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        if (node.source) found.push(node.source.value);
        break;
      case 'ExportNamedDeclaration':
        if (node.source) found.push(node.source.value);
        break;
      case 'CallExpression': {
        const callee = node.callee || {};
        const isRequire = callee.type === 'Identifier' && callee.value === 'require';
        const isRequireResolve = callee.type === 'MemberExpression' && callee.object?.type === 'Identifier'
          && callee.object.value === 'require' && callee.property?.value === 'resolve';
        if ((isRequire || isRequireResolve || callee.type === 'Import') && node.arguments?.length) {
          const specifier = literalOf(node.arguments[0]);
          if (specifier !== null) found.push(specifier);
        }
        break;
      }
      default:
        break;
    }
    for (const key of Object.keys(node)) {
      if (key === 'span' || key === 'type') continue;
      const value = node[key];
      if (value && typeof value === 'object') visit(value);
    }
  };
  visit(ast);
  return found;
}

async function parseFile(relativePath) {
  const source = fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
  // A leading shebang is not ECMAScript; blank it so offsets are unchanged.
  const text = source.startsWith('#!') ? `//${source.slice(2)}` : source;
  return parse(text, {
    filename: relativePath,
    isModule: 'unknown',
    syntax: 'ecmascript',
    jsx: true,
  });
}

function resolveRelative(fromFile, specifier) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = base + suffix;
    const absolute = path.join(REPO_ROOT, candidate);
    if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) return candidate;
  }
  return null;
}

// { files, edges: Map<file, [{ specifier, target }]> } where target is the
// repository-relative file a relative specifier resolves to, null when it
// resolves to nothing, and undefined for a package specifier.
async function buildImportGraph(roots) {
  const files = trackedSourceFiles(roots);
  const edges = new Map();
  await Promise.all(files.map(async (file) => {
    const ast = await parseFile(file);
    edges.set(file, collectSpecifiers(ast).map((specifier) => ({
      specifier,
      target: specifier.startsWith('.') ? resolveRelative(file, specifier) : undefined,
    })));
  }));
  return { files, edges };
}

// Strongly connected components of more than one file (Tarjan), over the
// edges whose source and target both satisfy `inScope`.
function importCycles(graph, inScope) {
  const adjacency = new Map();
  for (const [file, list] of graph.edges) {
    if (!inScope(file)) continue;
    adjacency.set(file, [...new Set(list.map((edge) => edge.target).filter((target) => target && inScope(target)))]);
  }
  let counter = 0;
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const cycles = [];
  const strongConnect = (file) => {
    index.set(file, counter); low.set(file, counter); counter += 1;
    stack.push(file); onStack.add(file);
    for (const next of adjacency.get(file) || []) {
      if (!index.has(next)) { strongConnect(next); low.set(file, Math.min(low.get(file), low.get(next))); }
      else if (onStack.has(next)) low.set(file, Math.min(low.get(file), index.get(next)));
    }
    if (low.get(file) === index.get(file)) {
      const component = [];
      let member;
      do { member = stack.pop(); onStack.delete(member); component.push(member); } while (member !== file);
      if (component.length > 1) cycles.push(component.sort());
    }
  };
  for (const file of [...adjacency.keys()].sort()) if (!index.has(file)) strongConnect(file);
  return cycles;
}

module.exports = { REPO_ROOT, buildImportGraph, collectSpecifiers, importCycles, parseFile, trackedSourceFiles };
