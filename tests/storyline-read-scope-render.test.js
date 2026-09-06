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
  const filename = path.resolve(__dirname, '../pages/admin/storyline-review.js');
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
const releaseId = `storyline-release:${'b'.repeat(64)}`;
const evidenceId = `evidence-span:${'c'.repeat(64)}`;
const navigation = { analysis_run_id: runId, storyline_release_id: releaseId };

function draftView() {
  return {
    schema: 'storylines-read-scope/1.0.0', read_scope: { analysis_run_id: runId },
    scope_kind: 'ANALYSIS_RUN', transaction_id: 'transaction:metsera',
    analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`, status: 'ready', release: null,
    facts: [], proposals: [{ candidate_id: 'candidate:one', concept_id: 'meeting.occurrence',
      value: { meeting_date: '2025-09-21', meeting_body: 'Metsera Board' },
      disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [evidenceId],
      revisions: [] }], execution_coverage: { status: 'COMPLETE',
      processed_source_unit_ids: ['source-unit:one'], failed_source_unit_ids: [], source_gaps: [] },
    trust: { legal_meaning_state: 'PROPOSED' }, evidence_span_ids: [evidenceId]
  };
}

function releaseView() {
  return {
    schema: 'storylines-read-scope/1.0.0', read_scope: { storyline_release_id: releaseId },
    scope_kind: 'STORYLINE_RELEASE', transaction_id: 'transaction:metsera',
    analysis_snapshot_id: `analysis-snapshot:${'e'.repeat(64)}`, status: 'REVIEWED',
    release: { storyline_release_id: releaseId, release_state: 'REVIEWED' }, proposals: [],
    facts: [{ candidate_id: 'candidate:accepted', occurrence_id: 'occurrence:accepted',
      revision_id: 'reviewed-revision:accepted', concept_id: 'bid.proposal',
      value: { bidder: 'Pfizer', target: 'Metsera', consideration: '$47.50 cash' },
      evidence_span_id: evidenceId, evidence_span_ids: [evidenceId] }],
    execution_coverage: { status: 'PARTIAL', processed_source_unit_ids: ['source-unit:one'],
      failed_source_unit_ids: [], source_gaps: [] },
    trust: { confirmed_coverage: [{ coverage_state: 'PARTIAL' }], excluded_items: [{
      candidate_id: 'candidate:excluded' }] }, evidence_span_ids: [evidenceId]
  };
}

function diagnosticDraftView() {
  const view = draftView();
  view.proposals = ['First saved proposal', 'Second saved proposal'].map((label, index) => {
    const candidateId = `candidate:${String(index + 1).repeat(64)}`;
    const value = { meeting_date: '2025-09-21', meeting_body: label };
    return { candidate_id: candidateId, concept_id: 'meeting.occurrence', value,
      disposition: 'resolved', review_state: 'PROPOSED', evidence_span_ids: [evidenceId],
      revisions: [{ revision_id: `revision:${String(index + 3).repeat(64)}`,
        candidate_id: candidateId, proposed_value: structuredClone(value),
        disposition: 'resolved', review_state: 'PROPOSED' }] };
  });
  view.diagnostics = { schema: 'storylines-ordinary-draft-diagnostics/1.0.0',
    analysis_snapshot_id: view.analysis_snapshot_id,
    candidate_source_audit_id: `candidate-source-audit:${'e'.repeat(64)}`,
    items: view.proposals.map((proposal, index) => ({ candidate_id: proposal.candidate_id,
      selected_revision_id: proposal.revisions[0].revision_id,
      selected_value_id: `ordinary-draft-value:${String(index + 5).repeat(64)}`,
      qualification: 'UNQUALIFIED', stage: 'DRAFT',
      exception_state: index === 0 ? 'FLAGGED' : 'NONE_RECORDED',
      reason_codes: index === 0 ? ['CONCEPT_FIT_NOT_SUPPORTED'] : [] })) };
  return view;
}

test('ordinary diagnostics show unreviewed drafts, readable reasons and optional proposal filters', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const before = structuredClone(view);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null, displayTitle: 'Selected filing' })));
  assert.match($.root().text(), /Unqualified draft/);
  assert.match($.root().text(), /All proposals remain unreviewed/);
  assert.match($.root().text(), /has not confirmed that the passage fits this proposal type/);
  assert.match($.root().text(), /No exception recorded. Still an unreviewed draft/);
  assert.equal($('button[aria-pressed="true"]').text(), 'All proposals (2)');
  assert.equal($('button[aria-pressed="false"]').text(), 'Flagged only (1)');
  assert.equal($('[aria-label="Draft proposals"] article').length, 2);
  assert.equal($('[aria-label="Draft proposals"] article button').length, 2);
  assert.equal($('form, input, textarea').length, 0);
  assert.equal($('a[href*="storyline-review"]').length, 0);
  assert.doesNotMatch($.root().text(), /Accept calibration|Reject|Defer|Publish reviewed version|AUTO_CHECKED/);
  assert.deepEqual(view, before);
});

test('invalid draft checks never render an apparently clean proposal list', () => {
  const { ReadScopeView } = loadReviewPage();
  for (const change of [
    view => { view.diagnostics = null; },
    view => { view.diagnostics.items.pop(); },
    view => { view.diagnostics.items[0].reason_codes = ['UNKNOWN_REASON']; },
    view => { view.diagnostics.items[0].qualification = 'AUTO_CHECKED'; },
    view => { view.diagnostics.items[0].exception_state = 'NONE_RECORDED'; },
    view => { view.diagnostics.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`; }
  ]) {
    const view = diagnosticDraftView();
    change(view);
    const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
      { scopeView: view, navigation: null })));
    assert.match($('[role="alert"]').text(), /could not be verified/);
    assert.equal($('article, button[aria-pressed]').length, 0);
    assert.doesNotMatch($.root().text(), /No exception recorded|All proposals \(/);
  }
});

test('all public draft reasons have readable text and a different saved view resets local controls', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const reasons = ['ORIGINAL_EXTRACTION_FINDING', 'LATER_REVISIONS_NOT_DISPLAYED',
    'COMPETING_REVISIONS', 'UNVERIFIED_CANDIDATE', 'FIELD_SUPPORT_INCOMPLETE',
    'CONCEPT_FIT_NOT_SUPPORTED', 'ORIGINAL_AUDIT_FINDING', 'DEPENDENCY_AUDIT_FINDING',
    'CURRENT_REFERENCE_FINDING'].sort();
  view.diagnostics.items[0].reason_codes = reasons;
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null })));
  const messages = $('[aria-label="Saved draft checks"] li').toArray().map(element => $(element).text());
  assert.equal(messages.length, reasons.length);
  assert.equal(messages.every(message => message.length > 20), true);
  assert.equal(new Set(messages).size, reasons.length);
  for (const code of reasons) assert.doesNotMatch($.root().text(), new RegExp(code));
  assert.match($.root().text(), /Later revisions are saved. The original value is shown/);
  assert.match($.root().text(), /Saved later revisions conflict. No later version has been selected/);
  const current = ReadScopeView({ scopeView: view, navigation: null });
  const other = structuredClone(view);
  other.analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`;
  other.diagnostics.analysis_snapshot_id = other.analysis_snapshot_id;
  assert.notEqual(current.key, ReadScopeView({ scopeView: other, navigation: null }).key);
  other.analysis_snapshot_id = view.analysis_snapshot_id;
  other.diagnostics.analysis_snapshot_id = view.analysis_snapshot_id;
  other.diagnostics.candidate_source_audit_id = `candidate-source-audit:${'f'.repeat(64)}`;
  assert.notEqual(current.key, ReadScopeView({ scopeView: other, navigation: null }).key);
});

test('saved draft and release views stay separate and contain no review actions', () => {
  const { ReadScopeView, default: StorylineReview } = loadReviewPage();
  for (const [view, expected, absent, region] of [
    [draftView(), /Proposals from this saved analysis run/, /Reviewed facts from this immutable release/,
      'Draft proposals'],
    [releaseView(), /Reviewed facts from this immutable release/, /Proposals from this saved analysis run/,
      'Reviewed facts']
  ]) {
    const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
      { scopeView: view, navigation })));
    assert.match($.root().text(), expected);
    assert.doesNotMatch($.root().text(), absent);
    assert.equal($(`[aria-label="${region}"]`).length, 1);
    assert.equal($('nav[aria-label="Saved storyline views"] a').length, 3);
    assert.equal($(`a[href*="analysis_run_id=${encodeURIComponent(runId)}"]`).length, 1);
    assert.equal($(`a[href*="storyline_release_id=${encodeURIComponent(releaseId)}"]`).length, 1);
    for (const action of ['Accept calibration', 'Save calibrated edit', 'Reject', 'Defer',
      'Publish reviewed version']) assert.doesNotMatch($.root().text(), new RegExp(action));
  }
  const draftPage = StorylineReview({ readScopeView: draftView(), readScopeNavigation: navigation,
    readScopeWorkspaceKey: 'metsera-phase1c-process' });
  const releasePage = StorylineReview({ readScopeView: releaseView(), readScopeNavigation: navigation,
    readScopeWorkspaceKey: 'metsera-phase1c-process' });
  assert.notEqual(draftPage.key, releasePage.key);

  const release = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: releaseView(), navigation })));
  assert.match(release('[aria-label="Trust for selected saved view"]').text(), /Coverage: partial\./i);
  const withoutConfirmation = releaseView();
  withoutConfirmation.trust.confirmed_coverage = [];
  const unconfirmed = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: withoutConfirmation, navigation })));
  assert.match(unconfirmed('[aria-label="Trust for selected saved view"]').text(),
    /Coverage: not confirmed\./i);

  const ordinary = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: draftView(), navigation: null, displayTitle: 'Selected filing' })));
  assert.equal(ordinary('h1').text(), 'Selected filing');
  assert.equal(ordinary('nav[aria-label="Saved storyline views"]').length, 0);
  assert.doesNotMatch(ordinary.root().text(), /Back to calibration/);
});

test('checked evidence must return the same scope and evidence identity', async () => {
  const { loadScopedEvidence } = loadReviewPage();
  const readScope = { analysis_run_id: runId };
  let requested;
  const body = { schema: 'storylines-scoped-evidence/1.0.0', read_scope: readScope,
    evidence_span_id: evidenceId, quotation: 'Exact evidence.', context_text: 'Exact evidence.' };
  const fetcher = async (url, options) => {
    requested = { url, options };
    return { ok: true, json: async () => structuredClone(body) };
  };
  assert.deepEqual(await loadScopedEvidence({ readScope, evidenceSpanId: evidenceId, fetcher }), body);
  assert.match(requested.url, new RegExp(`analysis_run_id=${encodeURIComponent(runId)}`));
  assert.match(requested.url, new RegExp(`evidence_span_id=${encodeURIComponent(evidenceId)}`));
  assert.deepEqual(requested.options, { credentials: 'same-origin' });
  for (const changed of [
    { ...body, read_scope: { storyline_release_id: releaseId } },
    { ...body, evidence_span_id: `evidence-span:${'f'.repeat(64)}` },
    { ...body, context_text: null }
  ]) await assert.rejects(loadScopedEvidence({ readScope, evidenceSpanId: evidenceId,
    fetcher: async () => ({ ok: true, json: async () => changed }) }),
  /SCOPED_EVIDENCE_NOT_VERIFIED/);
});

test('saved draft visibly separates selected ranges from full-filing coverage', () => {
  const { ReadScopeView, SelectedSourceScope } = loadReviewPage();
  const view = draftView();
  const sourceScope = { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
    whole_filing_complete: false,
    selected_ranges: [{ range_id: 'range:background', range_key: 'BACKGROUND' },
      { range_id: 'range:adviser', range_key: 'GOLDMAN_SACHS_GENERAL' }],
    excluded_ranges: [{ exclusion_id: 'excluded:opinion', opening_heading: 'Opinion analysis' }] };
  view.trust.source_scope = sourceScope;
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation })));
  const region = $('[aria-label="Selected source ranges"]');
  assert.equal(region.length, 1);
  assert.match(region.text(), /Full-filing coverage is not confirmed/);
  assert.match(region.text(), /2 selected ranges/);
  assert.match(region.text(), /1 omitted range/);
  assert.match(region.text(), /Starts at: Opinion analysis/);
  assert.match(region.text(), /range labels, not filing headings/);
  assert.match(region.text(), /GOLDMAN SACHS GENERAL/);
  assert.equal(region.find('button, input').length, 0);
  assert.equal(renderToStaticMarkup(React.createElement(SelectedSourceScope, { scope: null })), '');
  const invalid = renderToStaticMarkup(React.createElement(SelectedSourceScope,
    { scope: { ...sourceScope, whole_filing_complete: true } }));
  assert.match(invalid, /Selected source scope could not be verified/);
  assert.doesNotMatch(invalid, /2 selected ranges/);
});
