'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

function loadReviewPage() {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-review.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const priorCssLoader = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
    else delete require.extensions['.css'];
  }
}

const runId = `analysis-run:${'a'.repeat(64)}`;
const candidateId = `candidate:${'b'.repeat(64)}`;
const baseRevisionId = `revision:${'c'.repeat(64)}`;
const firstLaterRevisionId = `revision:${'d'.repeat(64)}`;
const secondLaterRevisionId = `revision:${'e'.repeat(64)}`;
const firstEvidenceId = `evidence-span:${'f'.repeat(64)}`;
const secondEvidenceId = `evidence-span:${'1'.repeat(64)}`;

function baseView(scopeKind = 'ANALYSIS_RUN') {
  const proposal = { candidate_id: candidateId, concept_id: 'meeting.occurrence',
    value: { meeting_date: '2025-09-21', meeting_body: 'Original board meeting' },
    disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [firstEvidenceId],
    revisions: [{ revision_id: baseRevisionId, candidate_id: candidateId,
      proposed_value: { meeting_date: '2025-09-21', meeting_body: 'Original board meeting' },
      disposition: 'resolved', review_state: 'PROPOSED' }] };
  return { schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
    scope_kind: scopeKind, transaction_id: 'transaction:test',
    analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`, status: 'ready', release: null,
    facts: scopeKind === 'ANALYSIS_RUN' ? [] : [proposal],
    proposals: scopeKind === 'ANALYSIS_RUN' ? [proposal] : [],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: ['source-unit:one'],
      failed_source_unit_ids: [], source_gaps: [] },
    trust: scopeKind === 'ANALYSIS_RUN' ? { legal_meaning_state: 'PROPOSED' }
      : { confirmed_coverage: [] },
    evidence_span_ids: [firstEvidenceId, secondEvidenceId] };
}

function laterRevision(revisionId, priorRevisionId, meetingBody, evidenceSpanIds = []) {
  return { revision_id: revisionId, candidate_id: candidateId, prior_revision_id: priorRevisionId,
    proposed_value: { meeting_date: '2025-09-22', meeting_body: meetingBody },
    evidence_span_id: firstEvidenceId, evidence_span_ids: evidenceSpanIds,
    disposition: 'review_queue', disposition_reason: 'LATER_CONTEXT_CLARIFICATION_PROPOSED',
    review_state: 'PROPOSED' };
}

function render(view) {
  const { ReadScopeView } = loadReviewPage();
  return cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, evidenceLoader: async () => {
      throw new Error('STATIC_RENDER_MUST_NOT_LOAD');
    }
  })));
}

test('later proposed revisions are absent when the draft has only its base revision', () => {
  const $ = render(baseView());
  assert.equal($('[aria-label="Later proposed revisions"]').length, 0);
  assert.doesNotMatch($.root().text(), /Later proposed revision 1/);
});

test('a linear later revision is collapsed, complete, unselected and loads only saved evidence on request', () => {
  const view = baseView();
  view.proposals[0].revisions.push(laterRevision(firstLaterRevisionId, baseRevisionId,
    '<script>revised & board</script>', [firstEvidenceId, secondEvidenceId]));
  const $ = render(view);
  const history = $('[aria-label="Later proposed revisions"]');
  assert.equal(history.attr('open'), undefined);
  assert.equal(history.children('summary').text(), 'Later proposed revisions (1)');
  assert.match(history.text(), /original proposal above remains the displayed draft value/i);
  assert.match(history.text(), /unreviewed and has not been selected/i);
  assert.match(history.text(), new RegExp(firstLaterRevisionId));
  assert.match(history.text(), new RegExp(baseRevisionId));
  assert.match(history.text(), /<script>revised & board<\/script>/);
  assert.equal(history.find('script').length, 0);
  assert.equal(history.find('[aria-label="Later proposed revision 1"] dt').map((_index, element) =>
    $(element).text()).get().includes('meeting body'), true);
  const source = history.find('details').filter((_index, element) =>
    $(element).children('summary').text() === 'Source for this proposed revision');
  assert.equal(source.find('button').length, 2);
  assert.deepEqual(source.find('code').map((_index, element) => $(element).text()).get(),
    [firstEvidenceId, secondEvidenceId]);
});

test('competing later revisions remain separate and none is described as selected', () => {
  const view = baseView();
  view.proposals[0].revisions.push(
    laterRevision(firstLaterRevisionId, baseRevisionId, 'First possible correction'),
    laterRevision(secondLaterRevisionId, baseRevisionId, 'Second possible correction'));
  view.diagnostics = { schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
    analysis_snapshot_id: view.analysis_snapshot_id,
    candidate_source_audit_id: `candidate-source-audit:${'3'.repeat(64)}`,
    items: [{ candidate_id: candidateId, selected_revision_id: baseRevisionId,
      selected_value_id: `ordinary-draft-value:${'4'.repeat(64)}`,
      qualification: 'UNQUALIFIED', stage: 'DRAFT', exception_state: 'FLAGGED',
      reason_codes: ['COMPETING_REVISIONS', 'LATER_REVISIONS_NOT_DISPLAYED'] }] };
  const $ = render(view);
  const revisions = $('[aria-label^="Later proposed revision "]');
  assert.equal(revisions.length, 2);
  assert.match(revisions.eq(0).text(), /First possible correction/);
  assert.match(revisions.eq(1).text(), /Second possible correction/);
  revisions.each((_index, element) => assert.match($(element).text(),
    /one of multiple saved later proposals.*unreviewed and has not been selected/i));
});

test('reviewed releases do not expose draft revision history', () => {
  const view = baseView('STORYLINE_RELEASE');
  view.facts[0].revisions.push(laterRevision(firstLaterRevisionId, baseRevisionId,
    'Draft-only correction'));
  const $ = render(view);
  assert.equal($('[aria-label="Later proposed revisions"]').length, 0);
  assert.doesNotMatch($.root().text(), /Draft-only correction/);
});

test('a proposal with two prior revisions remains visible with both parents', () => {
  const view = baseView();
  const mergedId = `revision:${'9'.repeat(64)}`;
  const merged = laterRevision(mergedId, baseRevisionId, 'Combined proposed correction');
  delete merged.prior_revision_id;
  merged.prior_revision_ids = [firstLaterRevisionId, secondLaterRevisionId].sort();
  view.proposals[0].revisions.push(
    laterRevision(firstLaterRevisionId, baseRevisionId, 'First branch'),
    laterRevision(secondLaterRevisionId, baseRevisionId, 'Second branch'), merged);
  const $ = render(view);
  const history = $('[aria-label="Later proposed revisions"]');
  assert.equal(history.children('summary').text(), 'Later proposed revisions (3)');
  const combined = history.find('section').filter((_index, element) =>
    $(element).text().includes('Combined proposed correction'));
  assert.equal(combined.length, 1);
  assert.match(combined.text(), new RegExp(firstLaterRevisionId));
  assert.match(combined.text(), new RegExp(secondLaterRevisionId));
  assert.match(combined.text(), /unreviewed and has not been selected/);
});
