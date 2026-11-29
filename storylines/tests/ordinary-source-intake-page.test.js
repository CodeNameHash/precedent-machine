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
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-ingest.js');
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
  return { selections: [{ source_selection_key: 'proxy', label: 'Test deal proxy',
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
    selection_revision: `ordinary-source-selection-revision:${'a'.repeat(64)}` }],
    selectionKey: 'proxy', sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
    saved: null, intake: null, analysisJob: null,
    message: 'Ready to start.', error: '', choicesError: '', busy: false, stopped: false,
    storageReady: true, editingNew: false, onSelection() {}, onUrl() {}, onStart() {}, onCheck() {}, ...patch };
}
function render(patch) {
  return renderToStaticMarkup(React.createElement(loadPage().IntakePageView, props(patch)));
}

test('filing page shows the exact source set to freeze with one submission action', () => {
  const html = render();
  assert.match(html, /for="filing-source"/);
  assert.match(html, /for="filing-url"/);
  assert.match(html, /type="url"/);
  assert.match(html, /Test deal proxy/);
  assert.match(html, /Source set to freeze/);
  assert.match(html, /A source set is the filing and document role/);
  assert.match(html, /000000000126000001\/source\.htm/);
  assert.match(html, /Document role:.*MERGER_PROXY_DEFINITIVE/s);
  assert.match(html, /Document role: definitive merger proxy/i);
  assert.match(html, /Expected document roles:.*MERGER_PROXY_DEFINITIVE/s);
  assert.match(html, /No configured expected source role is missing/);
  assert.match(html, /do not confirm legal completeness/i);
  assert.match(html, /admitted only after source capture succeeds/);
  assert.match(html, /href="\/storylines\/admin\/storyline-analysis"/);
  assert.match(html, />Freeze source set and analyse</);
  assert.equal((html.match(/<button/g) || []).length, 1);
  for (const phrase of ['Accept', 'Reject', 'Review each fact', 'claim_token', 'source_policy', 'model']) {
    assert.doesNotMatch(html, new RegExp(phrase, 'i'));
  }
});

test('offline processing is explicit without blocking a safely queued filing request', () => {
  const html = render({ workerHealthStatus: 'OFFLINE' });
  assert.match(html, /aria-label="Processing service"/);
  assert.match(html, /Processing is offline\. A saved request will wait until processing restarts\./);
  assert.match(html, />Freeze source set and analyse</);
});

test('processing health uses one protected same-origin GET and rejects an unknown state', async () => {
  const { loadOrdinaryAnalysisWorkerHealth } = require('../lib/client/ordinary-analysis-client');
  const value = { schema: 'storylines-ordinary-analysis-worker-health-public/1.0.0',
    status: 'SAFE_STOPPED', checked_at: '2026-09-10T12:00:00.000Z',
    expires_at: '2026-09-10T12:00:30.000Z', total_durable_reserved_calls: 4,
    absolute_call_ceiling: 10, stop_reason: 'SIGNAL' };
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200, json: async () => value };
  };
  assert.deepEqual(await loadOrdinaryAnalysisWorkerHealth({ fetcher }), value);
  assert.deepEqual(calls, [{ url: '/api/storylines/analysis-worker-health',
    options: { credentials: 'same-origin' } }]);
  await assert.rejects(loadOrdinaryAnalysisWorkerHealth({ fetcher: async () => ({
    ok: true, status: 200, json: async () => ({ ...value, status: 'UNKNOWN' })
  }) }), /WORKER_HEALTH_UNAVAILABLE/);
});

test('processing availability expires on time and schedules a fresh protected read', () => {
  const { currentProcessingServiceStatus, processingServiceRefreshDelay } = loadPage();
  const health = { status: 'AVAILABLE', expires_at: '2026-09-10T12:00:30.000Z' };
  assert.equal(currentProcessingServiceStatus(health,
    Date.parse('2026-09-10T12:00:29.999Z')), 'AVAILABLE');
  assert.equal(currentProcessingServiceStatus(health,
    Date.parse('2026-09-10T12:00:30.000Z')), 'UNAVAILABLE');
  assert.equal(processingServiceRefreshDelay(health,
    Date.parse('2026-09-10T12:00:20.000Z')), 10_000);
});

test('each processing state gives a precise queue-safe status', () => {
  const expected = new Map([
    ['AVAILABLE', 'Processing is available.'],
    ['CHECKING', 'Checking processing availability.'],
    ['BUDGET_EXHAUSTED', 'Processing has reached its saved call budget. A saved request will wait until processing restarts with available capacity.'],
    ['RECOVERY_REQUIRED', 'Processing needs recovery before it can continue. A saved request will wait until recovery is complete.'],
    ['SAFE_STOPPED', 'Processing stopped safely. A saved request will wait until processing restarts.'],
    ['UNAVAILABLE', 'Processing status is unavailable. You can save a request, but processing may not start immediately.'],
    ['UNKNOWN', 'Processing status is unavailable. You can save a request, but processing may not start immediately.']
  ]);
  for (const [status, message] of expected) {
    const html = render({ workerHealthStatus: status });
    assert.match(html, new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(html, />Freeze source set and analyse</);
  }
});

test('filing page shows each typed missing-role warning before freeze', () => {
  const html = render({ selections: [{ source_selection_key: 'proxy', label: 'Test deal proxy',
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: [
      'MERGER_PROXY_DEFINITIVE', 'MERGER_AGREEMENT', 'PROXY_SUPPLEMENT'
    ], selection_revision: `ordinary-source-selection-revision:${'b'.repeat(64)}` }] });
  assert.match(html, /Typed source gaps/);
  assert.match(html, /Configured source gap: missing expected document role, merger agreement.*MERGER_AGREEMENT/s);
  assert.match(html, /Configured source gap: missing expected document role, proxy supplement.*PROXY_SUPPLEMENT/s);
  assert.doesNotMatch(html, /No configured expected source role is missing/);
});

test('a reopened request shows its exact URL without claiming current role metadata was saved', () => {
  const savedUrl = 'https://www.sec.gov/Archives/edgar/data/2/000000000226000001/saved.htm';
  const html = render({ saved: { intake_id: 'saved-id', source_selection_key: 'proxy',
    source_url: savedUrl }, sourceUrl: savedUrl, stopped: true,
  selections: [{ source_selection_key: 'proxy', label: 'Current catalogue label',
    source_role: 'CURRENT_ROLE', expected_source_roles: ['CURRENT_ROLE', 'CURRENT_MISSING_ROLE'],
    selection_revision: `ordinary-source-selection-revision:${'c'.repeat(64)}` }] });
  assert.match(html, new RegExp(savedUrl.replaceAll('/', '\\/')));
  assert.doesNotMatch(html, /Current source configuration/);
  assert.doesNotMatch(html, /Current catalogue label|CURRENT_ROLE|CURRENT_MISSING_ROLE/);
  assert.match(html, />Saved source</);
  assert.match(html, /Current document-role configuration is not shown as the role saved/);
});

test('a revised saved request shows the frozen configuration only on an exact revision match', () => {
  const revision = `ordinary-source-selection-revision:${'a'.repeat(64)}`;
  const savedUrl = 'https://www.sec.gov/Archives/edgar/data/2/000000000226000001/saved.htm';
  const html = render({ saved: { intake_id: 'saved-id', source_selection_key: 'proxy',
    source_url: savedUrl, selection_revision: revision }, sourceUrl: savedUrl, stopped: true });
  assert.match(html, /Frozen source set/);
  assert.match(html, /saved request is bound to the displayed source configuration/i);
  assert.match(html, /definitive merger proxy/);
  assert.doesNotMatch(html, /Current document-role configuration is not shown/);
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
  assert.match(html, new RegExp(`href="/storylines/admin/storyline-analysis\\?job_id=${encodeURIComponent(jobId)}"`));
  assert.match(html, />Open saved analysis</);
});

test('uncertain and unreadable saved requests block new submissions and expose exact recovery actions', () => {
  const pending = { intake_id: null };
  const uncertain = render({ saved: pending, stopped: true, error: 'Submission uncertain.' });
  assert.match(uncertain, />Retry saved request</);
  assert.doesNotMatch(uncertain, />Freeze source set and analyse</);
  const acknowledged = render({ saved: { intake_id: 'saved-id' }, stopped: true,
    selections: [], selectionKey: 'removed-source' });
  assert.match(acknowledged, />Saved source</);
  assert.match(acknowledged, />Check saved progress</);
  assert.doesNotMatch(acknowledged, />Freeze source set and analyse</);
  assert.doesNotMatch(acknowledged, /Document role:/);
  assert.match(acknowledged, /Current document-role configuration is not shown as the role saved/);
  const unreadable = render({ storageReady: false, error: 'Storage unavailable.', onRetryStorage() {} });
  assert.match(unreadable, />Retry saved state</);
  assert.doesNotMatch(unreadable, />Freeze source set and analyse</);
  const invalid = render({ storageReady: false, error: 'Invalid state.', onReset() {} });
  assert.match(invalid, />Reset invalid saved state</);
  assert.doesNotMatch(invalid, />Freeze source set and analyse</);
});

test('recovery requires checking saved progress and choosing another filing is explicit', () => {
  const recovering = render({ saved: { intake_id: 'saved-id' }, stopped: true,
    intake: { status: 'RECOVERY_REQUIRED' }, onChooseNew() {} });
  assert.match(recovering, />Check saved progress</);
  assert.doesNotMatch(recovering, />Choose another filing</);
  assert.doesNotMatch(recovering, /Document role:/);
  const failed = render({ saved: { intake_id: 'saved-id' }, stopped: true,
    intake: { status: 'SOURCE_UNSUPPORTED' }, onChooseNew() {} });
  assert.match(failed, />Choose another filing</);
  assert.doesNotMatch(failed, />Freeze source set and analyse</);
  const next = render({ saved: { intake_id: 'saved-id' }, editingNew: true, onBack() {} });
  assert.match(next, />Freeze source set and analyse</);
  assert.match(next, />Back to saved request</);
});

test('confirmed selection drift keeps the old request locked until explicit replacement', () => {
  const saved = { intake_id: null, source_selection_key: 'proxy',
    source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
    selection_revision: `ordinary-source-selection-revision:${'a'.repeat(64)}` };
  const changed = render({ saved, stopped: true, intake: { status: 'SELECTION_CHANGED' },
    error: 'The source configuration changed.', onChooseNew() {} });
  assert.match(changed, />Choose another filing</);
  assert.doesNotMatch(changed, />Freeze source set and analyse</);
  const replacement = render({ saved, editingNew: true, stopped: true, onBack() {},
    selections: [{ source_selection_key: 'proxy', label: 'Updated source',
      source_role: 'MERGER_AGREEMENT', expected_source_roles: ['MERGER_AGREEMENT'],
      selection_revision: `ordinary-source-selection-revision:${'b'.repeat(64)}` }] });
  assert.match(replacement, /Updated source/);
  assert.match(replacement, />Freeze source set and analyse</);
  assert.match(replacement, />Back to saved request</);
});

test('a failed analysis exposes the saved-response retry on the existing intake page', () => {
  const html = render({ saved: { intake_id: `ordinary-source-intake:${'a'.repeat(64)}` },
    stopped: true, analysisJob: { status: 'FAILED',
      outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
    onRetryFailed() {}, onChooseNew() {} });
  assert.match(html, />Retry saved response</);
  assert.match(html, />Choose another filing</);
  assert.doesNotMatch(html, />Freeze source set and analyse</);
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
