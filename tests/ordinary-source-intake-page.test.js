'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

function loadPage() {
  const filename = path.resolve(__dirname, '../pages/admin/storyline-ingest.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' }, module: { type: 'commonjs' }
  });
  const previous = require.extensions['.css'];
  require.extensions['.css'] = value => { value.exports = new Proxy({}, { get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename; loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename); return loaded.exports;
  } finally {
    if (previous) require.extensions['.css'] = previous;
    else delete require.extensions['.css'];
  }
}
function props(patch = {}) {
  return { selections: [{ source_selection_key: 'proxy', label: 'Test deal proxy' }],
    selectionKey: 'proxy', sourceUrl: '', saved: null, intake: null, analysisJob: null,
    message: 'Ready to start.', error: '', choicesError: '', busy: false, stopped: false,
    storageReady: true, editingNew: false, onSelection() {}, onUrl() {}, onStart() {}, onCheck() {}, ...patch };
}
function render(patch) {
  return renderToStaticMarkup(React.createElement(loadPage().IntakePageView, props(patch)));
}

test('filing page has labelled source and URL fields with one submission action and no review controls', () => {
  const html = render();
  assert.match(html, /for="filing-source"/);
  assert.match(html, /for="filing-url"/);
  assert.match(html, /type="url"/);
  assert.match(html, /Test deal proxy/);
  assert.match(html, /href="\/admin\/storyline-analysis"/);
  assert.match(html, />Analyse filing</);
  assert.equal((html.match(/<button/g) || []).length, 1);
  for (const phrase of ['Accept', 'Reject', 'Review each fact', 'claim_token', 'source_policy', 'model']) {
    assert.doesNotMatch(html, new RegExp(phrase, 'i'));
  }
});

test('a ready URL intake opens a bounded progressive draft with optional review loading', () => {
  const { IntakeResult } = loadPage();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const scopeView = { schema: 'storylines-read-scope-partial/1.0.0',
    scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`,
    status: 'ready', read_scope: { analysis_run_id: `analysis-run:${'c'.repeat(64)}` },
    proposals: [{ candidate_id: `candidate:${'d'.repeat(64)}`, concept_id: 'meeting_label',
      value: { text: 'First loaded proposal' }, evidence_span_ids: [] }], facts: [], release: null,
    execution_coverage: null, trust: null, evidence_span_ids: [] };
  const html = renderToStaticMarkup(React.createElement(IntakeResult, { scopeView: null,
    assembly: { loaded: 1, total: 48, complete: false, result: scopeView },
    jobId, title: 'URL filing', busy: false,
    error: '', onChooseNew() {}, onLoadMore() {}, onLoadAll() {} }));
  assert.match(html, /Loaded 1 of 48 proposals/);
  assert.match(html, /First loaded proposal/);
  assert.match(html, /Loading optional selected review/);
  assert.match(html, /Load more/);
  assert.match(html, new RegExp(`href="/admin/storyline-analysis\\?job_id=${encodeURIComponent(jobId)}"`));
  assert.match(html, />Open saved analysis</);
});

test('uncertain and unreadable saved requests block new submissions and expose exact recovery actions', () => {
  const pending = { intake_id: null };
  const uncertain = render({ saved: pending, stopped: true, error: 'Submission uncertain.' });
  assert.match(uncertain, />Retry saved request</);
  assert.doesNotMatch(uncertain, />Analyse filing</);
  const acknowledged = render({ saved: { intake_id: 'saved-id' }, stopped: true,
    selections: [], selectionKey: 'removed-source' });
  assert.match(acknowledged, />Saved source</);
  assert.match(acknowledged, />Check saved progress</);
  assert.doesNotMatch(acknowledged, />Analyse filing</);
  const unreadable = render({ storageReady: false, error: 'Storage unavailable.', onRetryStorage() {} });
  assert.match(unreadable, />Retry saved state</);
  assert.doesNotMatch(unreadable, />Analyse filing</);
  const invalid = render({ storageReady: false, error: 'Invalid state.', onReset() {} });
  assert.match(invalid, />Reset invalid saved state</);
  assert.doesNotMatch(invalid, />Analyse filing</);
});

test('recovery requires checking saved progress and choosing another filing is explicit', () => {
  const recovering = render({ saved: { intake_id: 'saved-id' }, stopped: true,
    intake: { status: 'RECOVERY_REQUIRED' }, onChooseNew() {} });
  assert.match(recovering, />Check saved progress</);
  assert.doesNotMatch(recovering, />Choose another filing</);
  const failed = render({ saved: { intake_id: 'saved-id' }, stopped: true,
    intake: { status: 'SOURCE_UNSUPPORTED' }, onChooseNew() {} });
  assert.match(failed, />Choose another filing</);
  assert.doesNotMatch(failed, />Analyse filing</);
  const next = render({ saved: { intake_id: 'saved-id' }, editingNew: true, onBack() {} });
  assert.match(next, />Analyse filing</);
  assert.match(next, />Back to saved request</);
});

test('a failed analysis exposes the saved-response retry on the existing intake page', () => {
  const html = render({ saved: { intake_id: `ordinary-source-intake:${'a'.repeat(64)}` },
    stopped: true, analysisJob: { status: 'FAILED',
      outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
    onRetryFailed() {}, onChooseNew() {} });
  assert.match(html, />Retry saved response</);
  assert.match(html, />Choose another filing</);
  assert.doesNotMatch(html, />Analyse filing</);
});

test('reopen shows compact failed-attempt history and excludes ineligible failures', () => {
  const root = { ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`,
    status: 'FAILED' };
  const current = { ordinary_analysis_job_id: `ordinary-analysis-job:${'2'.repeat(64)}`,
    status: 'PAUSED' };
  const html = render({ saved: { intake_id: `ordinary-source-intake:${'a'.repeat(64)}` },
    analysisJob: current, recoveryHistory: [root, current] });
  assert.match(html, /Recovery history/);
  assert.match(html, /Prior attempt 1: failed/);
  assert.match(html, /Current attempt: paused/);
  const drift = render({ saved: { intake_id: `ordinary-source-intake:${'a'.repeat(64)}` },
    analysisJob: { status: 'FAILED', outcome: { code: 'ORDINARY_ANALYSIS_BINDING_DRIFT' } },
    onRetryFailed() {} });
  assert.doesNotMatch(drift, />Retry saved response</);
});

test('browser helper dependency graph contains no server modules or Node builtins', () => {
  const visited = new Set();
  function inspect(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      assert.ok(match[1].startsWith('.'), `browser import must be relative: ${match[1]}`);
      const target = require.resolve(path.resolve(path.dirname(file), match[1]));
      assert.doesNotMatch(target, /\/lib\/server\/|node_modules/);
      inspect(target);
    }
  }
  inspect(path.resolve(__dirname, '../lib/client/ordinary-analysis-client.js'));
  inspect(path.resolve(__dirname, '../lib/client/ordinary-source-intake-client.js'));
  assert.ok(visited.has(require.resolve('../lib/storylines/ordinary-draft-diagnostics-public')));
});
