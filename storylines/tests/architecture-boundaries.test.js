'use strict';
// Architecture boundaries for the application source (lib/, components/,
// pages/ and top-level scripts/). See docs/governance/adr/0001-*.md.
//
// Each allowlist below records an existing deviation, not an approved design.
// The checks are ratchets: a new deviation fails, and an entry that no longer
// matches the code also fails so the list can only shrink and stays true.
// To remove a deviation, fix the code and delete its entry here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildImportGraph, cycles, edgesOf, peripheralFiles } = require('./helpers/import-graph');

const graph = buildImportGraph();
const fileEdges = [];
for (const [from, edges] of graph) for (const edge of edges) if (edge.kind === 'file') fileEdges.push([from, edge.file]);

// A literal specifier that is not an import: the text of a shell command.
const UNRESOLVED_ALLOWED = new Set(['scripts/verify-w0a-baseline-closeout.js -> ./package.json']);
// The older APIs under pages/api/storylines/legacy take the signed-in session
// identity from one host module (lib/auth/session-reviewer.js), which lies
// outside this module's graph. No other host import is allowed.
const HOST_IMPORT_ALLOWED = (from, specifier) => from.startsWith('pages/api/storylines/legacy/')
  && specifier === '../../../../lib/auth/session-reviewer';

// Layer rule: lib/ is below pages/, components/, scripts/ and tests/;
// components/ is below pages/; pages/ and components/ never import scripts/ or
// tests/; scripts/ never import pages/ or tests/.
const FORBIDDEN_LAYER = {
  lib: ['pages', 'components', 'scripts', 'tests'],
  components: ['pages', 'scripts', 'tests'],
  pages: ['scripts', 'tests'],
  scripts: ['pages', 'tests']
};
const LAYER_EXCEPTIONS = new Set([
  // A CSS module filed under pages/; owned by the design-unification work.
  'components/storylines/LawyerAuthoredFactPanel.js -> pages/storylines/admin/storyline-review.module.css',
  'components/storylines/ReadScopeView.js -> pages/storylines/admin/storyline-review.module.css',
  // Programme-register validation logic lives in the CLI script.
  'lib/admin/programme-page-props.js -> scripts/validate-programme-registers.js',
  // Saved-run loaders that live in experiment scripts.
  'lib/server/combined-question-cli.js -> scripts/experiments/run-metsera-output-pilot.cjs',
  'lib/server/combined-question-jobs.js -> scripts/experiments/run-metsera-output-pilot.cjs',
  'lib/server/combined-reading-search.js -> scripts/experiments/prepare-metsera-combined-search.cjs',
  'lib/server/registered-combined-meaning-answer.js -> scripts/experiments/prepare-current-metsera-meaning-answer.cjs',
  // Pure deal-page view-model kept under components/ (also imported by components/chrome).
  'lib/server/deal-page-data.js -> components/storylines/deal/lib.js',
  'lib/server/merger-brief-adapter.js -> components/storylines/deal/lib.js',
  // The admin prototype's example mode reads a test fixture.
  'lib/server/lawyer-reading-preview.js -> tests/fixtures/lawyer-reading-account.cjs'
]);

// Package dependency allowlist. A package is lib/<directory>, a root lib/<file>,
// or another top-level directory. server-data/ JSON reads count as one package.
function packageOf(file) {
  const parts = file.split('/');
  if (parts[0] === 'lib') return parts.length > 2 ? 'lib/' + parts[1] : file;
  return parts[0];
}
const LIB_PACKAGE_EDGES = new Set([
  // lib/root.js is the one resolver of this module's root on disk (see its
  // header); any package that reads a file from disk depends on it.
  'lib/draft -> lib/root.js', 'lib/env.js -> lib/root.js', 'lib/review -> lib/root.js', 'lib/server -> lib/root.js',
  'lib/admin -> lib/server', 'lib/admin -> scripts',
  'lib/canon -> lib/mining',
  'lib/client -> lib/storylines',
  'lib/db.js -> lib/server',
  'lib/draft -> lib/extract', 'lib/draft -> lib/ui',
  'lib/enrich -> lib/mapping',
  'lib/export -> lib/db.js', 'lib/export -> lib/ui',
  'lib/extract -> lib/classify-paragraphs.js', 'lib/extract -> lib/resolve', 'lib/extract -> lib/storage.js',
  'lib/ingest.js -> lib/classify-paragraphs.js', 'lib/ingest.js -> lib/edgar.js', 'lib/ingest.js -> lib/locate-sections.js',
  'lib/ingest.js -> lib/normalize.js', 'lib/ingest.js -> lib/storage.js',
  'lib/locate-sections.js -> lib/normalize.js',
  'lib/publish -> lib/mapping', 'lib/publish -> lib/query-exec', 'lib/publish -> lib/query-ir', 'lib/publish -> lib/resolve',
  'lib/publish -> lib/stats-semantics',
  'lib/query-exec -> lib/query-ir', 'lib/query-exec -> lib/resolve', 'lib/query-exec -> lib/stats-semantics',
  'lib/query-nl -> lib/query-ir',
  'lib/resolve -> lib/extract', 'lib/resolve -> lib/mapping', 'lib/resolve -> lib/stats-semantics',
  'lib/review -> lib/draft', 'lib/review -> lib/mining', 'lib/review -> lib/rules', 'lib/review -> lib/ui',
  'lib/server -> components', 'lib/server -> lib/client', 'lib/server -> lib/publish', 'lib/server -> lib/query-exec',
  'lib/server -> lib/storylines', 'lib/server -> lib/ui', 'lib/server -> scripts', 'lib/server -> server-data',
  'lib/server -> tests',
  'lib/storylines -> db', 'lib/storylines -> lib/query-ir', 'lib/storylines -> lib/server', 'lib/storylines -> server-data',
  'lib/ui -> exports', 'lib/ui -> lib/db.js', 'lib/ui -> lib/pm.js', 'lib/ui -> lib/storage.js',
  // lib/ui reads the canonical vocabulary and the canonical deal summary row.
  'lib/ui -> lib/extract', 'lib/ui -> lib/export'
]);

// Existing import cycles. Each entry is a strongly connected component as it
// stands; a current cycle must fit inside one entry.
const CYCLE_ALLOWANCES = [
  ['lib/storylines/phase2-oral-confirmation-profile.js', 'lib/storylines/phase2-premium-of-profile.js',
    'lib/storylines/process-profile-runtime.js'],
  ['lib/storylines/extraction-response-repair.js', 'lib/storylines/joint-attribution-response-repair.js',
    'lib/storylines/phase1a-analysis.js', 'lib/storylines/phase1a-section-context.js',
    'lib/storylines/reported-occurrence-candidate-disposition.js', 'lib/storylines/source-capacity-recovery-controller.js',
    'lib/storylines/source-capacity-recovery.js', 'lib/storylines/source-prefix-replay.js'],
  ['lib/client/ordinary-chronological-account.js', 'lib/server/combined-event-account.js',
    'lib/server/combined-event-grouping-generation.js', 'lib/server/combined-event-grouping-packet.js',
    'lib/server/combined-event-preparation.js', 'lib/server/combined-fact-account.js',
    'lib/server/combined-reviewed-fact-selection.js', 'lib/server/combined-semantic-review.js',
    'lib/server/dependency-only-draft-correction.js', 'lib/server/draft-correction-selection.js',
    'lib/server/ordinary-analysis-result-package.js', 'lib/server/ordinary-chronological-account-pages.js',
    'lib/server/phase1c-preview-source-package.js', 'lib/server/source-reviewed-negotiation-reference-correction.js',
    'lib/server/storyline-read-scope.js', 'lib/storylines/automated-source-correction.js',
    'lib/storylines/bounded-source-addition.js', 'lib/storylines/ordinary-reading-display-groups.js',
    'lib/storylines/ordinary-selected-review-batch.js', 'lib/storylines/phase1b-review.js',
    'lib/storylines/read-scope.js', 'lib/storylines/recorded-reference-correction.js',
    'lib/storylines/selected-reference-resolver.js'],
  ['lib/server/combined-adviser-work.js', 'lib/server/combined-board-topic-review.js', 'lib/server/combined-board-topics.js',
    'lib/server/combined-calculation-associations.js', 'lib/server/combined-document-activity-review.js',
    'lib/server/combined-event-detail-consolidation.js', 'lib/server/combined-lawyer-reading-draft.js',
    'lib/server/combined-process-participants.js', 'lib/server/combined-reading-classifications.js',
    'lib/server/combined-reading-delivery.js', 'lib/server/combined-reading-limitation-review.js',
    'lib/server/combined-reading-view-linking.js', 'lib/server/combined-reading-views.js'],
  ['lib/server/combined-reading-account-summary.js', 'lib/server/combined-reading-detail-correction.js',
    'lib/server/combined-reference-correction-history.js', 'lib/server/combined-summary-concision-plan.js'],
  ['lib/server/combined-reading-search.js', 'lib/server/registered-combined-reading-search.js'],
  ['lib/server/current-private-readings.js', 'lib/server/public-combined-preview-read-access.js'],
  ['lib/server/combined-search-candidates.js', 'lib/server/combined-search-meaning.js'],
  ['lib/server/ordinary-analysis-serving-artifact.js', 'lib/server/ordinary-analysis-serving-attachment-store.js',
    'lib/server/ordinary-analysis-serving-attachment.js', 'lib/server/ordinary-analysis-serving-read-runtime.js',
    'lib/server/scoped-trust-report.js']
];

test('every literal relative or @/ import resolves to a file', () => {
  const unresolved = [];
  for (const [from, edges] of graph) for (const edge of edges) {
    if (edge.kind === 'unresolved' && !UNRESOLVED_ALLOWED.has(`${from} -> ${edge.specifier}`)
      && !HOST_IMPORT_ALLOWED(from, edge.specifier)) unresolved.push(`${from} -> ${edge.specifier}`);
  }
  assert.deepEqual(unresolved, []);
});

test('imports respect the lib < components < pages layering, with only recorded exceptions', () => {
  const found = new Set();
  for (const [from, to] of fileEdges) {
    const forbidden = FORBIDDEN_LAYER[from.split('/')[0]];
    if (forbidden && forbidden.includes(to.split('/')[0])) found.add(`${from} -> ${to}`);
  }
  assert.deepEqual([...found].filter(edge => !LAYER_EXCEPTIONS.has(edge)).sort(), [], 'new cross-layer import');
  assert.deepEqual([...LAYER_EXCEPTIONS].filter(edge => !found.has(edge)).sort(), [], 'stale layer exception: delete it');
});

test('browser-side lib/client and components never import server modules', () => {
  const found = fileEdges.filter(([from, to]) => /^(lib\/client|components)\//.test(from) && to.startsWith('lib/server/'));
  assert.deepEqual(found, []);
});

test('lib package dependencies match the recorded allowlist', () => {
  const found = new Set();
  for (const [from, to] of fileEdges) {
    if (!from.startsWith('lib/')) continue;
    const a = packageOf(from), b = packageOf(to);
    if (a !== b) found.add(`${a} -> ${b}`);
  }
  assert.deepEqual([...found].filter(edge => !LIB_PACKAGE_EDGES.has(edge)).sort(), [], 'new package dependency: review its direction, then record it');
  assert.deepEqual([...LIB_PACKAGE_EDGES].filter(edge => !found.has(edge)).sort(), [], 'stale package allowance: delete it');
});

test('no new import cycle, and every recorded cycle still exists in full', () => {
  const current = cycles(graph);
  const allowed = CYCLE_ALLOWANCES.map(members => new Set(members));
  const unexplained = current.filter(component => !allowed.some(set => component.every(file => set.has(file))));
  assert.deepEqual(unexplained, [], 'new import cycle');
  const stale = CYCLE_ALLOWANCES.filter(members => !current.some(component =>
    component.length === members.length && members.every(file => component.includes(file))));
  assert.deepEqual(stale, [], 'a recorded cycle shrank or disappeared: update its entry');
});

test('Precedent Machine is reached only through the pinned shared-source-core package', () => {
  const found = [];
  for (const [from, edges] of graph) for (const edge of edges) {
    if (/precedent-machine/i.test(edge.specifier) && edge.specifier !== '@precedent-machine/shared-source-core') found.push(`${from} -> ${edge.specifier}`);
  }
  assert.deepEqual(found, []);
});

test('every lib/ and components/ module is imported by a page, script, test or another module', () => {
  const imported = new Set(fileEdges.map(([, to]) => to));
  for (const file of peripheralFiles()) for (const edge of edgesOf(file)) if (edge.kind === 'file') imported.add(edge.file);
  const orphans = [...graph.keys()].filter(file => /^(lib|components)\//.test(file) && !imported.has(file));
  assert.deepEqual(orphans, [], 'unreferenced module: delete it, or wire it to its caller');
});
