'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function loadView() {
  const filename = path.resolve(__dirname, '../components/storylines/OrdinaryDraftView.js');
  const previous = require.extensions['.css'];
  require.extensions['.css'] = value => { value.exports = new Proxy({}, { get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(fs.readFileSync(filename, 'utf8'), filename);
    return loaded.exports.OrdinaryDraftView;
  } finally {
    if (previous) require.extensions['.css'] = previous;
    else delete require.extensions['.css'];
  }
}

function scope(snapshot = 'analysis-snapshot:' + 'a'.repeat(64)) {
  return { scope_kind: 'ANALYSIS_RUN', analysis_snapshot_id: snapshot, status: 'READY',
    read_scope: { analysis_run_id: 'analysis-run:' + 'b'.repeat(64) },
    proposals: [{ candidate_id: 'candidate:' + 'c'.repeat(64), concept_id: 'meeting_label',
      value: { text: 'Synthetic proposal' }, evidence_span_ids: [] }],
    execution_coverage: { processed_source_unit_ids: [], failed_source_unit_ids: [] }, trust: {} };
}

test('ordinary draft remains rendered while optional review is loading', () => {
  const View = loadView();
  const html = renderToStaticMarkup(React.createElement(View, { jobId: 'ordinary-analysis-job:' + 'd'.repeat(64),
    scopeView: scope(), navigation: null }));
  assert.match(html, /Synthetic proposal/);
  assert.match(html, /Loading optional selected review/);
  assert.doesNotMatch(html, /Create selected review/);
  assert.doesNotMatch(html, /Decision/);
});

test('public wrapper key changes only when job or snapshot changes', () => {
  const View = loadView();
  const job = 'ordinary-analysis-job:' + 'd'.repeat(64);
  const first = View({ jobId: job, scopeView: scope() });
  const same = View({ jobId: job, scopeView: scope() });
  const nextSnapshot = View({ jobId: job, scopeView: scope('analysis-snapshot:' + 'e'.repeat(64)) });
  const nextJob = View({ jobId: 'ordinary-analysis-job:' + 'f'.repeat(64), scopeView: scope() });
  assert.equal(first.key, same.key);
  assert.notEqual(first.key, nextSnapshot.key);
  assert.notEqual(first.key, nextJob.key);
});
