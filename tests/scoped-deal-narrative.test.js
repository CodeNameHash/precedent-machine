'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ScopedDealNarrative, NarrativeAssertions, narrativeStatus,
  shouldPollGeneration, retainedGenerationOperation }
  = require('../components/storylines/ScopedDealNarrative');

test('saved support control is lazy and does not claim a pass before a read', () => {
  const { NarrativeSupport } = require('../components/storylines/ScopedDealNarrative');
  let calls = 0;
  const html = renderToStaticMarkup(React.createElement(NarrativeSupport, {
    client: { loadSupport: async () => { calls++; } },
    revision: { narrative_revision_id: 'test-revision', assertions: [] } }));
  assert.match(html, /Saved wording check/);
  assert.doesNotMatch(html, /No issues found|Human-reviewed|test-revision/);
  assert.equal(calls, 0);
});

test('narrative sources remain lazy, scoped and safely rendered', () => {
  let loads = 0;
  const assertions = [{ assertion_id: 'test-assertion', text: '<script>not executable</script>',
    references: [{ evidence_span_ids: ['source1', 'source2'] }] }];
  const html = renderToStaticMarkup(React.createElement(NarrativeAssertions, {
    assertions, scopeView: { read_scope: { storyline_release_id: 'test-release' } },
    evidenceLoader: async () => { loads++; } }));
  assert.equal(loads, 0);
  assert.match(html, /&lt;script&gt;not executable&lt;\/script&gt;/);
  assert.match(html, /Sources \(2\)/);
  assert.equal((html.match(/Read checked evidence/g) || []).length, 2);
  assert.doesNotMatch(html, /source1|source2|test-release/);
});

test('initial summary render does not imply generation or review and does not write', () => {
  let calls = 0;
  const html = renderToStaticMarkup(React.createElement(ScopedDealNarrative, {
    jobId: 'test-job', scopeView: {}, evidenceLoader: async () => {},
    client: { load: async () => { calls++; }, save: async () => { calls++; } } }));
  assert.match(html, /Loading saved summary/);
  assert.doesNotMatch(html, /Mark wording as reviewed|Generated draft|Human-reviewed/);
  assert.equal(calls, 0);
});

test('narrative labels distinguish edited and generated drafts from explicit human review', () => {
  assert.equal(narrativeStatus({ support_status: 'DRAFT', revision_kind: 'GENERATED' }), 'Generated draft');
  assert.equal(narrativeStatus({ support_status: 'DRAFT', revision_kind: 'EDITED' }), 'Edited draft');
  assert.equal(narrativeStatus({ support_status: 'HUMAN_REVIEWED', revision_kind: 'ACCEPTED' }), 'Human-reviewed');
});

test('draft status checks are bounded and an uncertain admission keeps one operation', () => {
  assert.equal(shouldPollGeneration('QUEUED', 0), true);
  assert.equal(shouldPollGeneration('RUNNING', 29), true);
  assert.equal(shouldPollGeneration('RUNNING', 30), false);
  assert.equal(shouldPollGeneration('READY', 0), false);
  let generated = 0;
  const randomUUID = () => { generated++; return '11111111-1111-4111-8111-111111111111'; };
  const first = retainedGenerationOperation(null, randomUUID);
  assert.equal(retainedGenerationOperation(first, randomUUID), first);
  assert.equal(generated, 1);
});
