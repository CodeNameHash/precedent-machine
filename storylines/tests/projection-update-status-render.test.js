const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const cheerio = require('cheerio');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ProcessValue, ReadScopeView } = require('../components/storylines/ReadScopeView');

const candidateId = 'candidate:62678a17b1a8a68b9d5301e75a71a8e0d8056416b3c17c95e75256fb74bd0c37';
const negationEvidenceId = 'evidence-span:4e706f84f5224d8079c52de14cd725ddf1cc4245970b78aa7981c45ee28d3646';
const continuationEvidenceId = 'evidence-span:9243792ecb912970844b3a8a0fefa583577d067ef51f9d8a854a171373e3eefe';

test('projection update status shows the negative value and keeps both source spans available', () => {
  const scopeView = {
    schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: `analysis-run:${'a'.repeat(64)}` },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:secureworks',
    analysis_snapshot_id: `analysis-snapshot:${'b'.repeat(64)}`, status: 'ready', release: null,
    facts: [], proposals: [{ candidate_id: candidateId, concept_id: 'projection.update_status',
      value: { subject: 'the Projections', updated: false,
        update_purpose: 'to reflect the management’s current views of the Company or the Company’s future financial performance' },
      disposition: 'open_world', review_state: 'PROPOSED',
      evidence_span_ids: [negationEvidenceId, continuationEvidenceId], revisions: [] }],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: [],
      failed_source_unit_ids: [], source_gaps: [] },
    trust: { legal_meaning_state: 'PROPOSED' },
    evidence_span_ids: [negationEvidenceId, continuationEvidenceId]
  };
  const before = structuredClone(scopeView);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView, navigation: null, selectedReview: null })));
  const proposal = $('article').first();
  const updated = proposal.find('dt').filter((_index, element) => $(element).text() === 'updated').first();
  assert.equal(updated.next('dd').text(), 'No');
  const source = $('details').filter((_index, element) =>
    $(element).children('summary').text() === 'Source').first();
  assert.match(source.text(), /2 checked source spans.*read them together/i);
  assert.deepEqual(source.find('code').map((_index, element) => $(element).text()).get(),
    [negationEvidenceId, continuationEvidenceId]);
  assert.equal(source.find('button').filter((_index, element) =>
    $(element).text() === 'Read checked evidence').length, 2);
  const single = structuredClone(scopeView);
  single.proposals[0].evidence_span_ids = [negationEvidenceId];
  single.evidence_span_ids = [negationEvidenceId];
  const singleSource = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: single, navigation: null, selectedReview: null })))('details')
    .filter((_index, element) => cheerio.load(element).text().startsWith('Source')).first();
  assert.doesNotMatch(singleSource.text(), /checked source spans.*read them together/i);
  assert.deepEqual(scopeView, before);
});

test('plain values distinguish booleans, null and zero', () => {
  const render = value => cheerio.load(renderToStaticMarkup(
    React.createElement(ProcessValue, { value }))).root().text();
  assert.equal(render(true), 'Yes');
  assert.equal(render(false), 'No');
  assert.equal(render(null), 'Not stated');
  assert.equal(render(0), '0');
});
