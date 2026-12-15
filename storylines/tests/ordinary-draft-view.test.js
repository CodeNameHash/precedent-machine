'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function loadComponent(relativePath, exportName) {
  const filename = path.resolve(__dirname, relativePath);
  const previous = require.extensions['.css'];
  require.extensions['.css'] = value => { value.exports = new Proxy({}, { get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(fs.readFileSync(filename, 'utf8'), filename);
    return loaded.exports[exportName];
  } finally {
    if (previous) require.extensions['.css'] = previous;
    else delete require.extensions['.css'];
  }
}

function loadView() {
  return loadComponent('../components/storylines/OrdinaryDraftView.js', 'OrdinaryDraftView');
}

test('authored workspace failures and open complete drafts block publication transitions', () => {
  const blocks = loadComponent('../components/storylines/OrdinaryDraftView.js',
    'authoredWorkBlocksTransitions');
  assert.equal(blocks({ state: 'UNAVAILABLE', busy: false, drafts: [] }), true);
  assert.equal(blocks({ state: 'READY', busy: false, drafts: [{ closed: false, dirty: false,
    saving: false, pending: false, conflict: false, accepted: false, draft: { reason: 'Complete.' } }] }), true);
  assert.equal(blocks({ state: 'READY', busy: false, drafts: [{ closed: true, dirty: false,
    saving: false, pending: false, conflict: false, accepted: false, draft: { reason: 'Complete.' } }] }), false);
  assert.equal(blocks({ state: 'READY', busy: false, drafts: [{ closed: false, dirty: false,
    saving: false, pending: false, conflict: false, accepted: false, draft: { reason: '' } }] }), true);
});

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

test('saved review shows one publication action and the exact partial scope', () => {
  const ReadScopeView = loadComponent('../components/storylines/ReadScopeView.js', 'ReadScopeView');
  const candidateId = 'candidate:' + 'c'.repeat(64);
  const batchId = 'ordinary-selected-review-batch:' + 'e'.repeat(64);
  const currentValue = { text: 'Synthetic proposal' };
  const summary = { status: 'READY', blockers: [], included_accepted_facts: [{ candidate_id: candidateId,
    concept_id: 'meeting_label', value: currentValue }], selected_exclusions: [],
  unselected_candidate_count: 12, coverage_state: 'PARTIAL', legal_coverage_confirmation: 'NONE',
  absence_confirmation: 'NONE', source_scope: { basis: 'SELECTED_STRUCTURAL_RANGES',
    state: 'PARTIAL', whole_filing_complete: false, selected_ranges: [{ range_id: 'range:one',
      range_key: 'BACKGROUND' }], excluded_ranges: [{ exclusion_id: 'range:two',
      opening_heading: 'Other filing text' }] }, source_gaps: [], failed_source_unit_ids: [],
  relationship_outcomes: [], prior_version: null };
  const selectedReview = { state: 'SAVED', mode: 'CALIBRATION', selectedCandidateIds: [],
    busy: false, message: null, createPending: false, createConflict: false,
    activeSelectedReviewBatchId: batchId, displayedSelectedReviewBatchId: batchId,
    reviewGroups: [], reviewGroupNavigationBlocked: false, canRetainTerminalDrafts: false,
    batch: { mode: 'CALIBRATION', items: [{ candidate_id: candidateId,
      concept_id: 'meeting_label', current_value: currentValue, current_review_state: 'ACCEPTED',
      current_evidence_span_ids: [], original_selected_revision_id: 'revision:one',
      original_selected_value_id: 'ordinary-draft-value:one' }] },
    draftsByCandidateId: { [candidateId]: { decision: 'ACCEPT', reason: '', edited_value: null,
      dirty: false, conflict: false, pending: false, saving: false, editingTerminal: false,
      acknowledgement: null, pendingDraft: null } },
    publication: { state: 'READY', summary, acknowledgement: null, canPublish: true },
    onPublish() {}, onOpenRelease() {}, onEditTerminal() {}, onNewSelection() {} };
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, { scopeView: scope(),
    selectedReview, navigation: null }));
  assert.equal((html.match(/Publish reviewed version/g) || []).length, 1);
  assert.match(html, /1 accepted fact included/);
  assert.match(html, /12 unselected candidates remain outside this review group/);
  assert.match(html, /Coverage is partial\. Legal coverage is not confirmed\. Absence is not confirmed\./);
  assert.match(html, /Selected source ranges only\. Full-filing coverage is not confirmed\./);
  assert.doesNotMatch(html, /Retry saved publication|Load a new publication summary/);
  const offPage = scope();
  offPage.proposals = [];
  const offPageHtml = renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: offPage, selectedReview, navigation: null }));
  assert.match(offPageHtml,
    /verified by the server but is not loaded in the current draft pages/);
  assert.doesNotMatch(offPageHtml, /newer or different draft value/);
  selectedReview.publication.canPublish = false;
  const blockedHtml = renderToStaticMarkup(React.createElement(ReadScopeView, { scopeView: scope(),
    selectedReview, navigation: null }));
  assert.doesNotMatch(blockedHtml, /Publish reviewed version/);
  assert.match(blockedHtml, /Finish or close the current review work before publication/);
});

test('a reviewed release renders accepted lawyer facts with checked-source controls', () => {
  const ReadScopeView = loadComponent('../components/storylines/ReadScopeView.js', 'ReadScopeView');
  const evidence = `evidence-span:${'1'.repeat(64)}`;
  const release = { schema: 'storylines-read-scope/2.0.0', scope_kind: 'STORYLINE_RELEASE',
    analysis_snapshot_id: `analysis-snapshot:${'2'.repeat(64)}`, status: 'ready',
    read_scope: { storyline_release_id: `storyline-release:${'3'.repeat(64)}` },
    facts: [], proposals: [], execution_coverage: {}, trust: { confirmed_coverage: [], excluded_items: [] },
    evidence_span_ids: [evidence], lawyer_authored_facts: [{
      lawyer_fact_id: `lawyer-authored-fact:${'4'.repeat(64)}`, effect: 'ADD_MISSING_FACT',
      prior_lawyer_fact_id: null, reclassified_source: null, concept_id: 'entity.alias',
      value: { entity_name: 'Metsera', alias: 'the Company' }, occurrence_id: `occurrence:${'5'.repeat(64)}`,
      authored_revision_id: `lawyer-authored-revision:${'6'.repeat(64)}`,
      prior_authored_revision_id: null, primary_evidence_span_id: evidence,
      evidence_span_ids: [evidence], reviewed_at: '2026-09-09T12:00:00.000Z',
      reason: 'Confirmed from the source.', review_state: 'ACCEPTED' }] };
  const html = renderToStaticMarkup(React.createElement(ReadScopeView, { scopeView: release }));
  assert.match(html, /Lawyer-authored facts/);
  assert.match(html, /Disclosed alias/);
  assert.match(html, /Read checked evidence/);
  assert.doesNotMatch(html, /Add missing fact|Revise accepted fact/);
});
