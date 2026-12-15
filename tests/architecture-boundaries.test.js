'use strict';

// Architecture rules that are enforced, each with the failure it prevents.
// They read the real import graph from the syntax tree
// (tests/helpers/import-graph.js); no rule reads comments or string text.
// Decisions: docs/governance/adr/0001-governance-scope-and-enforcement.md.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { REPO_ROOT, buildImportGraph, collectSpecifiers, importCycles, parseFile, trackedSourceFiles } = require('./helpers/import-graph');

const SOURCE_ROOTS = ['lib', 'components', 'pages', 'scripts'];
const layerOf = (file) => file.split('/')[0];

let graphPromise;
const graph = () => { graphPromise ||= buildImportGraph(SOURCE_ROOTS); return graphPromise; };

// lib/ is the domain and infrastructure layer. It must not reach into the
// UI (components/, pages/) or into command-line entry points (scripts/):
// an API route importing lib/ would otherwise bundle a script's top-level
// side effects or React tables into the server build, and a change to a CLI
// or a component would silently change a domain rule.
// components/ may use lib/ but never pages/ or scripts/; pages/ never scripts/.
const FORBIDDEN_LAYER_EDGES = Object.freeze({
  lib: ['components', 'pages', 'scripts'],
  components: ['pages', 'scripts'],
  pages: ['scripts'],
});

// Upward imports inside the owner research workspace's pinned snapshot of the
// production review code (lib/research/native-*, components/research/native,
// from 4a701669 and cb2b2a54). They copy production's layering as it stood, so
// the copies render exactly what production rendered. The list may only
// shrink: a new upward import fails, and a fixed one must delete its line.
const RESEARCH_SNAPSHOT_LAYER_EDGES = Object.freeze([
  'lib/research/native-agreement-workspace.js -> components/research/native/review-v2/MaeSection.jsx',
  'lib/research/native-agreement-workspace.js -> components/review-v2/sectionList.js',
  'lib/research/native-shared/market-metrics/section-rows.js -> components/research/native/review/table-configs/conditions.config.js',
  'lib/research/native-shared/market-metrics/section-rows.js -> components/research/native/review/table-configs/ioc-exceptions.config.js',
  'lib/research/native-shared/market-metrics/section-rows.js -> components/research/native/review/table-configs/nosol-section.config.js',
  'lib/research/native-shared/market-metrics/section-rows.js -> components/review-v2/provisionIndexHelpers.js',
]);

test('dependency direction: lib never imports components, pages or scripts; components never pages or scripts; pages never scripts', async () => {
  const { edges } = await graph();
  const violations = [];
  for (const [file, list] of edges) {
    const forbidden = FORBIDDEN_LAYER_EDGES[layerOf(file)] || [];
    for (const edge of list) {
      if (edge.target && forbidden.includes(layerOf(edge.target))) violations.push(`${file} -> ${edge.target}`);
    }
  }
  const recorded = new Set(RESEARCH_SNAPSHOT_LAYER_EDGES);
  assert.deepEqual(violations.filter((edge) => !recorded.has(edge)).sort(), [], 'Move the shared logic down into lib/ instead of importing upward.');
  assert.deepEqual(RESEARCH_SNAPSHOT_LAYER_EDGES.filter((edge) => !violations.includes(edge)), [], 'stale research snapshot exception: delete it');
});

test('every relative import in lib, components, pages and scripts resolves to a tracked or present file', async () => {
  // Prevents a deletion or rename that leaves an importer behind: the build
  // only sees pages' import closure, so a dangling import in a script or an
  // unrouted module would otherwise surface only when someone runs it.
  const { edges } = await graph();
  const dangling = [];
  for (const [file, list] of edges) {
    for (const edge of list) if (edge.target === null) dangling.push(`${file} -> ${edge.specifier}`);
  }
  assert.deepEqual(dangling.sort(), []);
});

// The import cycles that existed when this rule was introduced, all in
// historical surfaces outside the active product path (lib/canonical-v2 is
// digest-pinned by its own tests; components/review-v2 is the retired V1
// review). Each is a lazy require or a function-only reference today. The
// list may only shrink: a new cycle anywhere fails, and removing one of
// these requires deleting its line. Tracked in docs/governance/TASK-POOL.md.
const HISTORICAL_CYCLES = Object.freeze([
  // The research workspace's pinned snapshot of production's evidence panel
  // (see RESEARCH_SNAPSHOT_LAYER_EDGES above) keeps production's cycle.
  'components/research/native/product/EvidenceSidebar.jsx | components/research/native/product/ProvisionTables.jsx | components/research/native/product/PublishedSummary.jsx',
  'components/review-v2/configDecorations.js | components/review-v2/sectionList.js',
  'lib/canonical-v2/candidate-metric-definition-policy.js | lib/canonical-v2/serving-projection.js',
]);

test('no import cycle beyond the shrinking list of historical ones', async () => {
  // A cycle makes module initialisation order decide whether a binding is
  // defined, forces lazy requires to break it, and means neither module can
  // be understood or changed alone.
  const cycles = importCycles(await graph(), () => true).map((component) => component.join(' | ')).sort();
  assert.deepEqual(cycles, [...HISTORICAL_CYCLES].sort());
});

test('tests install module loaders only through tests/helpers/jsx-loader.js', async () => {
  // Prevents the 22 hand-copied SWC loaders this replaced from returning:
  // one loader means one compiler configuration for every rendered component.
  const offenders = [];
  const visit = (node, file) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) visit(child, file); return; }
    if (node.type === 'AssignmentExpression') {
      let target = node.left;
      while (target && target.type === 'MemberExpression') {
        const object = target.object;
        if (object?.type === 'MemberExpression' && object.object?.type === 'Identifier' && object.object.value === 'require'
          && object.property?.value === 'extensions') { offenders.push(file); return; }
        if (object?.type === 'Identifier' && object.value === 'require' && target.property?.value === 'extensions') { offenders.push(file); return; }
        target = object;
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'span') continue;
      const value = node[key];
      if (value && typeof value === 'object') visit(value, file);
    }
  };
  for (const file of trackedSourceFiles(['tests'])) {
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    if (!source.includes('extensions')) continue;
    visit(await parseFile(file), file);
  }
  assert.deepEqual([...new Set(offenders)].sort(), []);
});

test('only lib/product/product-database-env.js reads the product database variables', async () => {
  // Prevents the product database rule drifting again: it was written five
  // times with three fallback orders, so the worker could be handed a
  // different database from the one the route read.
  const OWNED = new Set(['PRODUCT_SUPABASE_URL', 'PRODUCT_SUPABASE_SERVICE_ROLE_KEY']);
  const owner = 'lib/product/product-database-env.js';
  const readers = [];
  const visit = (node, file) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) visit(child, file); return; }
    if (node.type === 'MemberExpression') {
      const property = node.property || {};
      const name = property.type === 'Identifier' ? property.value
        : property.type === 'Computed' && property.expression?.type === 'StringLiteral' ? property.expression.value : null;
      if (OWNED.has(name)) readers.push(`${file}: ${name}`);
    }
    for (const key of Object.keys(node)) {
      if (key === 'span') continue;
      const value = node[key];
      if (value && typeof value === 'object') visit(value, file);
    }
  };
  for (const file of trackedSourceFiles(SOURCE_ROOTS)) {
    if (file === owner) continue;
    const source = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    if (!source.includes('PRODUCT_SUPABASE_')) continue;
    visit(await parseFile(file), file);
  }
  assert.deepEqual([...new Set(readers)].sort(), []);
});

test('the import-graph reader sees real edges and ignores comments and strings', async () => {
  const { parse } = require('next/dist/build/swc');
  const ast = await parse([
    "import a from './a';",
    "export { b } from './b';",
    "export * from './c';",
    "const d = require('./d');",
    "const e = () => import('./e');",
    "// require('./not-a-comment-edge')",
    "const s = \"require('./not-a-string-edge')\";",
  ].join('\n'), { filename: 'fixture.js', isModule: 'unknown', syntax: 'ecmascript', jsx: true });
  assert.deepEqual(collectSpecifiers(ast).sort(), ['./a', './b', './c', './d', './e']);
});
