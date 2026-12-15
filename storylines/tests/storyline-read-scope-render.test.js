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

test('saved source gaps show bounded typed coverage limits without claiming absence', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = draftView();
  view.execution_coverage.source_gaps = [
    { code: 'MISSING_REQUIRED_SOURCE_ROLE', source_role: 'MERGER_AGREEMENT' },
    { type: 'SOURCE_SECTION_INCOMPLETE', document_role: 'MERGER_PROXY_DEFINITIVE',
      document_name: 'metsera-defm14a.htm', document_id: '1'.repeat(64) },
    { unexpected_private_detail: 'must not render' },
    { reason: 'PRIVATE_DETAIL' },
    { code: 'UNKNOWN_GAP', source_role: 'PRIVATE_ROLE', document_name: 'private.htm' },
    { code: 'SOURCE_SECTION_INCOMPLETE', source_unit_id: 'source-unit:private_path' }
  ];
  const before = structuredClone(view);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null })));
  const gaps = $('[aria-label="Saved source gaps"]');
  assert.equal(gaps.length, 1);
  assert.equal(gaps.find('li').length, 6);
  assert.match(gaps.text(), /Code: MISSING_REQUIRED_SOURCE_ROLE/);
  assert.match(gaps.text(), /merger agreement \(MERGER_AGREEMENT\)/);
  assert.match(gaps.text(), /Type: SOURCE_SECTION_INCOMPLETE/);
  assert.match(gaps.text(), /merger proxy definitive \(MERGER_PROXY_DEFINITIVE\)/);
  assert.match(gaps.text(), /Affected document: metsera-defm14a\.htm/);
  assert.match(gaps.text(), /do not confirm that an event or fact is absent/);
  for (const row of gaps.find('li').slice(2, 5).toArray()) {
    assert.match($(row).text(), /^A source coverage gap is recorded\.$/);
  }
  assert.match(gaps.find('li').last().text(), /SOURCE_SECTION_INCOMPLETE/);
  assert.doesNotMatch(gaps.text(),
    /must not render|unexpected_private_detail|PRIVATE_DETAIL|UNKNOWN_GAP|PRIVATE_ROLE|private\.htm|private_path/);
  assert.deepEqual(view, before);
  const reviewed = releaseView();
  reviewed.execution_coverage.source_gaps = [
    { code: 'MISSING_REQUIRED_SOURCE_ROLE', source_role: 'MERGER_AGREEMENT' }
  ];
  const reviewedPage = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: reviewed, navigation: null })));
  const reviewedGaps = reviewedPage('[aria-label="Saved source gaps"]').text();
  assert.match(reviewedGaps, /MISSING_REQUIRED_SOURCE_ROLE/);
  assert.match(reviewedGaps, /do not confirm that an event or fact is absent/);
});

test('the short account avoids duplicate fields but keeps timing limits and conditions visible', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = draftView();
  view.proposals[0].concept_id = 'governance.decision';
  view.proposals[0].value = { decision_date: null, relative_time: 'Following discussion',
    decision_body: 'the Board', decision_action: 'Continue discussions', subject: 'the proposal',
    conditions: ['Only if value improved.'], related_event_references: [] };
  const before = structuredClone(view);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null })));
  const account = $('section[aria-labelledby^="saved-item-"]').first();
  assert.match(account.find('p').text(), /the Board.*Continue discussions.*the proposal/);
  assert.deepEqual(account.find('dt').map((_index, element) => $(element).text()).get(),
    ['decision date', 'conditions']);
  assert.match(account.text(), /Exact date not stated/);
  assert.match(account.text(), /Only if value improved/);
  const details = $('details').filter((_index, element) =>
    $(element).children('summary').text() === 'Fully labelled details').first();
  assert.equal(details.attr('open'), undefined);
  for (const field of Object.keys(view.proposals[0].value)) {
    assert.ok(details.find('dt').toArray().some(element =>
      $(element).text() === field.replaceAll('_', ' ')), field);
  }
  assert.deepEqual(view, before);
});

test('a dated short account also keeps separate relative ordering visible', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = draftView();
  view.proposals[0].concept_id = 'contact.event';
  view.proposals[0].value = { contact_date: '2025-09-21', relative_time: 'After the Board meeting',
    actors: ['Pfizer'], contact_form: 'Call', subject: 'the proposal' };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null })));
  const account = $('section[aria-labelledby^="saved-item-"]').first();
  assert.match(account.find('p').text(), /2025-09-21/);
  assert.match(account.find('dd').text(), /After the Board meeting/);
  assert.equal(account.find('dt').text(), 'relative time');
});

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

function selectedReview(overrides = {}) {
  return {
    state: 'UNSAVED', mode: 'CALIBRATION', selectedCandidateIds: [], batch: null,
    busy: false, createPending: false, createConflict: false, message: null, draftsByCandidateId: {},
    onToggle() {}, onModeChange() {}, onCreate() {}, onRetryCreate() {}, onDraftChange() {},
    onDecide() {}, onRetry() {}, onRefresh() {}, onBeginNewIntent() {}, onNewSelection() {},
    onNewCreateIntent() {}, onEditTerminal() {}, onCloseTerminal() {}, onOpenReviewGroup() {},
    onShowCurrentReview() {}, reviewGroups: [], activeSelectedReviewBatchId: null,
    displayedSelectedReviewBatchId: null, canRetainTerminalDrafts: false,
    reviewGroupNavigationBlocked: false,
    ...overrides
  };
}

test('a confirmed selected group with a failed local read offers refresh, not a new create', () => {
  const { ReadScopeView } = loadReviewPage();
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: diagnosticDraftView(), navigation: null,
    selectedReview: selectedReview({ state: 'REFRESH_REQUIRED', batch: null,
      message: 'Review group saved. Refresh to load it.' })
  })));
  const panel = $('[aria-label="Selected review decisions"]');
  assert.match(panel.text(), /Review group saved/);
  assert.equal(panel.find('button').text(), 'Refresh saved review');
  assert.doesNotMatch(panel.text(), /Create selected review|Retry saved selection/);
});

test('ordinary diagnostics show unreviewed drafts, readable reasons and optional proposal filters', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const before = structuredClone(view);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null, displayTitle: 'Selected filing' })));
  assert.match($.root().text(), /Unqualified draft/);
  assert.match($.root().text(), /All proposals remain unreviewed/);
  assert.match($.root().text(), /has not confirmed that the passage fits this event type/);
  assert.match($.root().text(), /No exception recorded. Still an unreviewed draft/);
  assert.equal($('button[aria-pressed="true"]').text(), 'All proposals (2)');
  assert.equal($('button[aria-pressed="false"]').text(), 'Flagged only (1)');
  assert.equal($('[aria-label="Draft proposals"] article').length, 2);
  assert.equal($('[aria-label="Draft proposals"] section[aria-labelledby^="saved-item-"]').length, 2);
  assert.match($('section[aria-labelledby^="saved-item-"]').first().text(), /Meeting:/);
  assert.equal($('[aria-label="Draft proposals"] details > summary')
    .filter((_index, element) => $(element).text() === 'Fully labelled details').length, 2);
  assert.equal($('[aria-label="Draft proposals"] details > summary')
    .filter((_index, element) => $(element).text() === 'Source').length, 2);
  assert.equal($('[aria-label="Draft proposals"] details[open]').length, 0);
  assert.equal($('[aria-label="Draft proposals"] details dl').length > 0, true);
  assert.equal($('[aria-label="Draft proposals"] details dl:not(.acceptedValue)').length, 0);
  assert.equal($('[aria-label="Draft proposals"] article button').length, 2);
  assert.equal($('form, input, textarea').length, 0);
  assert.equal($('a[href*="storyline-review"]').length, 0);
  assert.doesNotMatch($.root().text(), /Accept calibration|Reject|Defer|Publish reviewed version|AUTO_CHECKED/);
  assert.deepEqual(view, before);
});

test('optional selected review adds explicit source-bounded selection without changing the draft default', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const first = view.proposals[0].candidate_id;
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({
      mode: 'EXCEPTION', selectedCandidateIds: [first]
    })
  })));
  const controls = $('[aria-label="Optional selected review"]');
  assert.equal(controls.length, 1);
  assert.match(controls.text(), /Optional selected review/);
  assert.match(controls.text(), /does not change the required review count/i);
  assert.equal($('[aria-label="Draft proposals"] input[type="checkbox"]').length, 2);
  assert.equal($(`[aria-label="Select ${first} for optional review"]`).attr('checked'), 'checked');
  assert.equal($('[aria-label="Draft proposals"] input[type="checkbox"]').eq(1).attr('disabled'), 'disabled');
  assert.equal(controls.find('select').val(), 'EXCEPTION');
  assert.equal(controls.find('button').filter((_index, element) =>
    $(element).text() === 'Create selected review').length, 1);
  assert.doesNotMatch(controls.text(), /mandatory queue|review queue/i);

  const unresolved = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({
      state: 'UNSAVED', mode: 'EXCEPTION', selectedCandidateIds: [first], createPending: true
    })
  })));
  const unresolvedControls = unresolved('[aria-label="Optional selected review"]');
  assert.equal(unresolvedControls.find('button').filter((_index, element) =>
    unresolved(element).text() === 'Retry saved selection').length, 1);
  assert.equal(unresolvedControls.find('button').filter((_index, element) =>
    unresolved(element).text() === 'Create selected review').length, 0);
  assert.equal(unresolvedControls.find('select').length, 0);
  assert.equal(unresolved('[aria-label="Draft proposals"] input[type="checkbox"]').length, 2);
  assert.equal(unresolved('[aria-label="Draft proposals"] input[type="checkbox"]')
    .filter((_index, element) => unresolved(element).attr('disabled') === 'disabled').length, 2);

  const conflicted = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({
      state: 'UNSAVED', mode: 'EXCEPTION', createConflict: true,
      message: 'The saved selection conflicts with current review state.'
    })
  })));
  const conflictedControls = conflicted('[aria-label="Optional selected review"]');
  assert.match(conflictedControls.text(), /saved selection conflicts/);
  assert.equal(conflictedControls.find('button').filter((_index, element) =>
    conflicted(element).text() === 'Choose a new selection').length, 1);
  assert.equal(conflictedControls.find('button').filter((_index, element) =>
    /Create selected review|Retry saved selection/.test(conflicted(element).text())).length, 0);
  assert.equal(conflicted('[aria-label="Draft proposals"] input[type="checkbox"]')
    .filter((_index, element) => conflicted(element).attr('disabled') === 'disabled').length, 2);
});

test('an empty browser with several saved groups shows an explicit group picker', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const review = selectedReview({ state: 'DISCOVERY_REQUIRED', batch: null, busy: false,
    selectedCandidateIds: [], message: 'Choose a saved review group to open on this browser.',
    discoveredReviewGroups: [{ selected_review_batch_id: `ordinary-selected-review-batch:${'1'.repeat(64)}`,
      mode: 'CALIBRATION', created_at: '2026-09-08T14:30:00.000Z',
      counts: { selected: 2, proposed: 1, accepted: 1, rejected: 0, deferred: 0 } }],
    discoveredReviewGroupsNextCursor: null, onOpenDiscoveredReviewGroup() {} });
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation, selectedReview: review
  })));
  assert.equal($('[aria-label="Saved review groups"]').length, 1);
  assert.equal($('button').filter((_, element) => $(element).text() === 'Open review group').length, 1);
  assert.equal($('button').filter((_, element) => $(element).text() === 'Open review group').attr('aria-label'),
    'Open review group 1: calibration review saved 2026-09-08T14:30:00.000Z');
  assert.match($.text(), /2 findings, 1 proposed, 1 accepted/);
  assert.equal($('time').attr('datetime'), '2026-09-08T14:30:00.000Z');
});

test('saved selected review shows evidence, dirty conflicts, pending retry and terminal replacement controls', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  const base = view.diagnostics.items[0];
  const savedItem = {
    candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
    original_selected_revision_id: base.selected_revision_id,
    original_selected_value_id: base.selected_value_id,
    current_displayed_revision_id: base.selected_revision_id,
    current_displayed_value_id: base.selected_value_id,
    current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
    current_review_state: 'PROPOSED'
  };
  const batch = { selected_review_batch_id: `ordinary-selected-review-batch:${'9'.repeat(64)}`,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    store_version: 2, overlay_head_id: null, items: [savedItem] };
  const edited = { ...proposal.value, meeting_date: '2025-09-22' };
  const pending = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'EDIT', reason: 'Keep this note.',
        edited_value: edited, dirty: true, conflict: true, pending: true } }
    })
  })));
  const panel = pending('[aria-label="Selected review decisions"]');
  assert.match(panel.text(), /Unsaved changes/);
  assert.match(panel.text(), /latest saved value/i);
  assert.match(panel.text(), /Keep this note/);
  assert.equal(panel.find('input[value="2025-09-22"]').length, 1);
  assert.equal(panel.find('input[value="2025-09-22"]').attr('disabled'), undefined);
  assert.equal(panel.find('textarea').attr('disabled'), undefined);
  assert.match(panel.text(), /Retry unchanged decision/);
  assert.equal(panel.find('button').filter((_index, element) =>
    pending(element).text() === 'Retry unchanged decision').length, 1);
  assert.equal(panel.find('button').filter((_index, element) =>
    pending(element).text() === 'Read checked evidence').length, 1);

  const terminalItem = { ...savedItem, current_displayed_revision_id: `reviewed-revision:${'8'.repeat(64)}`,
    current_review_state: 'DEFERRED' };
  const terminal = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED',
      batch: { ...batch, items: [terminalItem] }, draftsByCandidateId: {
        [proposal.candidate_id]: { decision: 'EDIT', reason: 'Later local note.',
          edited_value: edited, dirty: true, conflict: false, pending: false, saving: false,
          editingTerminal: false,
          acknowledgement: { overlay: { reason: 'Confirmed saved note.' } } }
      } })
  })));
  const terminalPanel = terminal('[aria-label="Selected review decisions"]');
  assert.match(terminalPanel.text(), /Deferred/);
  assert.match(terminalPanel.text(), /Newer local changes were not submitted/);
  assert.match(terminalPanel.text(), /Confirmed saved note/);
  assert.match(terminalPanel.text(), /Later local note/);
  assert.match(terminalPanel.text(), /2025-09-22/);
  assert.equal(terminalPanel.find('input, textarea, select').length, 0);
  assert.equal(terminalPanel.find('button').filter((_index, element) =>
    terminal(element).text() === 'Edit decision').length, 1);

  const terminalEditor = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED',
      batch: { ...batch, items: [terminalItem] }, draftsByCandidateId: {
        [proposal.candidate_id]: { decision: 'EDIT', reason: 'Later local note.',
          edited_value: edited, dirty: true, conflict: false, pending: false, saving: false,
          editingTerminal: true, acknowledgement: { overlay: { reason: 'Confirmed saved note.' } } }
      } })
  })));
  const terminalEditorPanel = terminalEditor('[aria-label="Selected review decisions"]');
  assert.match(terminalEditorPanel.text(), /Saved decision/);
  assert.match(terminalEditorPanel.text(), /Confirmed saved note/);
  assert.equal(terminalEditorPanel.find('input[value="2025-09-22"]').length, 1);
  assert.equal(terminalEditorPanel.find('textarea').val(), 'Later local note.');
  assert.equal(terminalEditorPanel.find('button').filter((_index, element) =>
    terminalEditor(element).text() === 'Save new decision').length, 1);
  assert.equal(terminalEditorPanel.find('button').filter((_index, element) =>
    terminalEditor(element).text() === 'Close editor').length, 1);

  const unresolvedTerminal = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'REFRESH_REQUIRED',
      batch: { ...batch, items: [terminalItem] }, draftsByCandidateId: {
        [proposal.candidate_id]: { decision: 'EDIT', reason: 'Exact pending note.',
          edited_value: edited, dirty: false, conflict: false, pending: true, saving: false,
          acknowledgement: null, pendingDraft: { decision: 'EDIT', reason: 'Exact pending note.',
            edited_value: edited } }
      } })
  })));
  const unresolvedTerminalPanel = unresolvedTerminal('[aria-label="Selected review decisions"]');
  assert.match(unresolvedTerminalPanel.text(), /Deferred/);
  assert.match(unresolvedTerminalPanel.text(), /Pending saved request/);
  assert.match(unresolvedTerminalPanel.text(), /Exact pending note/);
  assert.match(unresolvedTerminalPanel.text(), /2025-09-22/);
  assert.doesNotMatch(unresolvedTerminalPanel.text(), /Newer local changes were not submitted/);
  assert.equal(unresolvedTerminalPanel.find('button').filter((_index, element) =>
    unresolvedTerminal(element).text() === 'Retry unchanged decision').length, 1);
  assert.equal(unresolvedTerminalPanel.find('input, textarea, select').length, 0);

  const newerTerminal = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'REFRESH_REQUIRED',
      batch: { ...batch, items: [terminalItem] }, draftsByCandidateId: {
        [proposal.candidate_id]: { decision: 'DEFER', reason: 'Newer local note.',
          edited_value: null, dirty: true, conflict: false, pending: true, saving: false,
          acknowledgement: null, pendingDraft: { decision: 'EDIT', reason: 'Exact pending note.',
            edited_value: edited } }
      } })
  })));
  const newerTerminalPanel = newerTerminal('[aria-label="Selected review decisions"]');
  assert.match(newerTerminalPanel.text(), /Pending saved request/);
  assert.match(newerTerminalPanel.text(), /Exact pending note/);
  assert.match(newerTerminalPanel.text(), /2025-09-22/);
  assert.match(newerTerminalPanel.text(), /Newer local changes were not submitted/);
  assert.match(newerTerminalPanel.text(), /Newer local note/);

  const conflictedTerminal = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED',
      batch: { ...batch, items: [terminalItem] }, draftsByCandidateId: {
        [proposal.candidate_id]: { decision: 'DEFER', reason: 'Retained replacement note.',
          edited_value: null, dirty: true, conflict: true, pending: false, saving: false,
          editingTerminal: false, acknowledgement: null }
      } })
  })));
  const conflictedTerminalPanel = conflictedTerminal('[aria-label="Selected review decisions"]');
  assert.match(conflictedTerminalPanel.text(), /new explicit decision intent/i);
  assert.equal(conflictedTerminalPanel.find('button').filter((_index, element) =>
    conflictedTerminal(element).text() === 'Use this draft for a new decision').length, 1);
  assert.equal(conflictedTerminalPanel.find('button').filter((_index, element) =>
    conflictedTerminal(element).text() === 'Save new decision').length, 0);
});

test('a saved review group renders the server-backed decision note without local acknowledgement', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  const diagnostic = view.diagnostics.items[0];
  const item = {
    candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
    original_selected_revision_id: diagnostic.selected_revision_id,
    original_selected_value_id: diagnostic.selected_value_id,
    current_displayed_revision_id: `reviewed-revision:${'8'.repeat(64)}`,
    current_displayed_value_id: diagnostic.selected_value_id,
    current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
    current_review_state: 'DEFERRED', current_decision: {
      review_overlay_id: `review-overlay:${'7'.repeat(64)}`, decision: 'DEFER',
      reason: 'Server saved decision note.', reviewed_at: '2026-09-06T15:00:00.000Z'
    }
  };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED',
      batch: { selected_review_batch_id: `ordinary-selected-review-batch:${'9'.repeat(64)}`,
        mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
        store_version: 2, overlay_head_id: item.current_decision.review_overlay_id, items: [item] },
      draftsByCandidateId: { [proposal.candidate_id]: { decision: null, reason: '',
        edited_value: null, dirty: false, conflict: false, pending: false, saving: false,
        editingTerminal: false, acknowledgement: null, pendingDraft: null } }
    })
  })));
  const panel = $('[aria-label="Selected review decisions"]');
  assert.match(panel.text(), /Saved decision note/);
  assert.match(panel.text(), /Server saved decision note/);
  assert.doesNotMatch(panel.text(), /Confirmed saved note/);

  const acknowledged = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED',
      batch: { selected_review_batch_id: `ordinary-selected-review-batch:${'9'.repeat(64)}`,
        mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
        store_version: 2, overlay_head_id: item.current_decision.review_overlay_id, items: [item] },
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'DEFER',
        reason: 'Server saved decision note.', edited_value: null, dirty: false, conflict: false,
        pending: false, saving: false, editingTerminal: false, pendingDraft: null,
        acknowledgement: { overlay: structuredClone(item.current_decision) } } }
    })
  })));
  assert.equal((acknowledged.root().text().match(/Server saved decision note\./g) || []).length, 1);
  assert.doesNotMatch(acknowledged.root().text(), /Confirmed saved note/);

  const staleAcknowledgement = structuredClone(item.current_decision);
  staleAcknowledgement.review_overlay_id = `review-overlay:${'6'.repeat(64)}`;
  staleAcknowledgement.reason = 'Stale local acknowledgement note.';
  const stale = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED',
      batch: { selected_review_batch_id: `ordinary-selected-review-batch:${'9'.repeat(64)}`,
        mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
        store_version: 2, overlay_head_id: item.current_decision.review_overlay_id, items: [item] },
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'DEFER',
        reason: staleAcknowledgement.reason, edited_value: null, dirty: false, conflict: false,
        pending: false, saving: false, editingTerminal: false, pendingDraft: null,
        acknowledgement: { overlay: staleAcknowledgement } } }
    })
  })));
  assert.match(stale.root().text(), /Server saved decision note/);
  assert.doesNotMatch(stale.root().text(), /Stale local acknowledgement note/);
});

test('a refresh-required pending decision keeps its exact retry and editable draft visible', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  const diagnostic = view.diagnostics.items[0];
  const batch = { selected_review_batch_id: `ordinary-selected-review-batch:${'6'.repeat(64)}`,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    store_version: 2, overlay_head_id: null, items: [{
      candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
      original_selected_revision_id: diagnostic.selected_revision_id,
      original_selected_value_id: diagnostic.selected_value_id,
      current_displayed_revision_id: diagnostic.selected_revision_id,
      current_displayed_value_id: diagnostic.selected_value_id,
      current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
      current_review_state: 'PROPOSED'
    }] };
  const edited = { ...proposal.value, meeting_date: '2025-09-22' };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({
      state: 'REFRESH_REQUIRED', batch, message: 'The save could not be fully confirmed.',
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'EDIT', reason: 'Later note.',
        edited_value: edited, dirty: true, conflict: false, pending: true, saving: false,
        acknowledgement: null } }
    })
  })));
  const panel = $('[aria-label="Selected review decisions"]');
  assert.match(panel.text(), /The save could not be fully confirmed/);
  assert.equal(panel.find('input[value="2025-09-22"]').attr('disabled'), undefined);
  assert.equal(panel.find('textarea').attr('disabled'), undefined);
  assert.equal(panel.find('button').filter((_index, element) =>
    $(element).text() === 'Refresh saved review').length, 1);
  assert.equal(panel.find('button').filter((_index, element) =>
    $(element).text() === 'Retry unchanged decision').length, 1);
  assert.equal(panel.find('button').filter((_index, element) =>
    $(element).text() === 'Save edit and accept').length, 0);

  const acknowledged = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({
      state: 'REFRESH_REQUIRED', batch,
      message: 'The decision was saved, but the current review could not be refreshed.',
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'DEFER',
        reason: 'Confirmed local note.', edited_value: null, dirty: false, conflict: false,
        pending: false, saving: false,
        acknowledgement: { overlay: { reason: 'Confirmed local note.' } } } }
    })
  })));
  const acknowledgedPanel = acknowledged('[aria-label="Selected review decisions"]');
  assert.match(acknowledgedPanel.text(), /Decision save is confirmed/);
  assert.match(acknowledgedPanel.text(), /Confirmed saved note/);
  assert.match(acknowledgedPanel.text(), /Confirmed local note/);
  assert.doesNotMatch(acknowledgedPanel.text(), /Retry unchanged decision/);
  assert.equal(acknowledgedPanel.find('button').filter((_index, element) =>
    acknowledged(element).text() === 'Refresh saved review').length, 1);
});

test('a refreshed conflict needs explicit new decision intent before it can submit', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  const diagnostic = view.diagnostics.items[0];
  const batch = { selected_review_batch_id: `ordinary-selected-review-batch:${'6'.repeat(64)}`,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    store_version: 3, overlay_head_id: `review-overlay:${'5'.repeat(64)}`, items: [{
      candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
      original_selected_revision_id: diagnostic.selected_revision_id,
      original_selected_value_id: diagnostic.selected_value_id,
      current_displayed_revision_id: diagnostic.selected_revision_id,
      current_displayed_value_id: diagnostic.selected_value_id,
      current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
      current_review_state: 'PROPOSED'
    }] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'DEFER', reason: 'Keep this note.',
        edited_value: null, dirty: true, conflict: true, pending: false, saving: false,
        acknowledgement: null } }
    })
  })));
  const panel = $('[aria-label="Selected review decisions"]');
  assert.equal(panel.find('button').filter((_index, element) =>
    $(element).text() === 'Use this draft for a new decision').length, 1);
  assert.equal(panel.find('button').filter((_index, element) =>
    $(element).text() === 'Defer').length, 0);
  assert.doesNotMatch(panel.text(), /Retry unchanged decision/);
  assert.doesNotMatch(panel.text(), /Start another review group/);
});

test('fresh decisions and a new group wait for all local review work to settle', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const batchItems = view.proposals.map((proposal, index) => ({
    candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
    original_selected_revision_id: view.diagnostics.items[index].selected_revision_id,
    original_selected_value_id: view.diagnostics.items[index].selected_value_id,
    current_displayed_revision_id: view.diagnostics.items[index].selected_revision_id,
    current_displayed_value_id: view.diagnostics.items[index].selected_value_id,
    current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
    current_review_state: 'PROPOSED'
  }));
  const batch = { selected_review_batch_id: `ordinary-selected-review-batch:${'4'.repeat(64)}`,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    store_version: 2, overlay_head_id: null, items: batchItems };
  const first = view.proposals[0].candidate_id;
  const second = view.proposals[1].candidate_id;
  const saving = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: {
        [first]: { decision: 'ACCEPT', reason: '', edited_value: null, dirty: false,
          conflict: false, pending: false, saving: true, acknowledgement: null },
        [second]: { decision: 'ACCEPT', reason: '', edited_value: null, dirty: false,
          conflict: false, pending: false, saving: false, acknowledgement: null }
      } })
  })));
  const savingPanel = saving('[aria-label="Selected review decisions"]');
  assert.equal(savingPanel.find('button').filter((_index, element) =>
    saving(element).text() === 'Accept as shown').length, 2);
  assert.equal(savingPanel.find('button').filter((_index, element) =>
    saving(element).text() === 'Accept as shown' && saving(element).attr('disabled') === 'disabled').length, 2);
  assert.doesNotMatch(savingPanel.text(), /Start another review group/);

  const settled = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      activeSelectedReviewBatchId: batch.selected_review_batch_id,
      displayedSelectedReviewBatchId: batch.selected_review_batch_id,
      draftsByCandidateId: Object.fromEntries([first, second].map(candidateId => [candidateId,
        { decision: 'ACCEPT', reason: '', edited_value: null, dirty: false,
          conflict: false, pending: false, saving: false, acknowledgement: null }]))
    })
  })));
  assert.equal(settled('[aria-label="Selected review decisions"] button')
    .filter((_index, element) => settled(element).text() === 'Start another review group').length, 1);
});

test('previous review groups and retained-terminal action are explicit without raw identities', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  const diagnostic = view.diagnostics.items[0];
  const currentId = `ordinary-selected-review-batch:${'8'.repeat(64)}`;
  const previousId = `ordinary-selected-review-batch:${'9'.repeat(64)}`;
  const terminalItem = { candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
    original_selected_revision_id: diagnostic.selected_revision_id,
    original_selected_value_id: diagnostic.selected_value_id,
    current_displayed_revision_id: `reviewed-revision:${'7'.repeat(64)}`,
    current_displayed_value_id: diagnostic.selected_value_id,
    current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
    current_review_state: 'DEFERRED' };
  const common = { state: 'SAVED', batch: { selected_review_batch_id: currentId,
    mode: 'CALIBRATION', items: [terminalItem] }, reviewGroups: [
    { selected_review_batch_id: currentId, mode: 'CALIBRATION', selectedCandidateCount: 1,
      isCurrent: true, isDisplayed: true },
    { selected_review_batch_id: previousId, mode: 'EXCEPTION', selectedCandidateCount: 2,
      isCurrent: false, isDisplayed: false }
  ], activeSelectedReviewBatchId: currentId, displayedSelectedReviewBatchId: currentId,
  canRetainTerminalDrafts: true, draftsByCandidateId: { [proposal.candidate_id]: {
    decision: 'EDIT', reason: 'Retained later note.', edited_value: proposal.value,
    dirty: true, conflict: false, pending: false, saving: false, editingTerminal: true,
    acknowledgement: { overlay: { reason: 'Saved note.' } }
  } } };
  const current = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview(common)
  })));
  const navigation = current('[aria-label="Saved review groups"]');
  assert.match(navigation.text(), /Current group/);
  assert.match(navigation.text(), /Previous group/);
  assert.match(navigation.text(), /Calibration, 1 finding/);
  assert.match(navigation.text(), /Exception, 2 findings/);
  assert.doesNotMatch(navigation.text(), /ordinary-selected-review-batch|create_batch|request_json/);
  assert.equal(navigation.find('button').filter((_index, element) =>
    current(element).text() === 'Open previous group').length, 1);
  assert.equal(current('[aria-label="Selected review decisions"] button')
    .filter((_index, element) => current(element).text()
      === 'Retain unsent terminal drafts and start another group').length, 1);

  const previous = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ ...common,
      batch: { ...common.batch, selected_review_batch_id: previousId },
      reviewGroups: common.reviewGroups.map(group => ({ ...group,
        isDisplayed: group.selected_review_batch_id === previousId })),
      displayedSelectedReviewBatchId: previousId, canRetainTerminalDrafts: false })
  })));
  assert.equal(previous('[aria-label="Saved review groups"] button')
    .filter((_index, element) => previous(element).text() === 'Return to current group').length, 1);
  assert.match(previous('[aria-label="Selected review decisions"]').text(), /Previous review group/);
  assert.doesNotMatch(previous('[aria-label="Selected review decisions"]').text(),
    /Retain unsent terminal drafts and start another group|Start another review group/);

  const noActiveGroup = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ ...common,
      activeSelectedReviewBatchId: null, displayedSelectedReviewBatchId: previousId,
      reviewGroups: [{ ...common.reviewGroups[1], isDisplayed: true }],
      batch: { ...common.batch, selected_review_batch_id: previousId },
      canRetainTerminalDrafts: false })
  })));
  assert.equal(noActiveGroup('[aria-label="Saved review groups"] button')
    .filter((_index, element) => noActiveGroup(element).text()
      === 'Return to new review group').length, 1);
});

test('correction reuse shows readable saved choices, exact retry and persistent non-match reasons without raw IDs', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  const diagnostic = view.diagnostics.items[0];
  const batchId = `ordinary-selected-review-batch:${'7'.repeat(64)}`;
  const sourceBatchId = `ordinary-selected-review-batch:${'8'.repeat(64)}`;
  const overlayId = `review-overlay:${'9'.repeat(64)}`;
  const item = { candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
    original_selected_revision_id: diagnostic.selected_revision_id,
    original_selected_value_id: diagnostic.selected_value_id,
    current_displayed_revision_id: diagnostic.selected_revision_id,
    current_displayed_value_id: diagnostic.selected_value_id,
    current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
    current_review_state: 'PROPOSED', current_decision: null };
  const batch = { selected_review_batch_id: batchId, mode: 'CALIBRATION',
    assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE', store_version: 3,
    overlay_head_id: null, replay_issues: [{ replay_issue_id: `correction-replay-issue:${'6'.repeat(64)}`,
      source_review_overlay_id: overlayId, source_candidate_id: proposal.candidate_id,
      source_evidence_span_id: evidenceId, match_count: 1, admission_lineage_match: true,
      reason: 'MATCH_OUTSIDE_SELECTED_BATCH', disposition: 'review_queue',
      source_selected_review_batch_id: sourceBatchId, target_selected_review_batch_id: batchId }],
    items: [item] };
  const correction = { candidate_id: `candidate:${'5'.repeat(64)}`,
    concept_id: 'process.material_event', current_value: { subject: 'Corrected disclosure' },
    current_review_state: 'ACCEPTED', current_decision: { review_overlay_id: overlayId,
      decision: 'EDIT', reason: 'Earlier lawyer correction.', reviewed_at: '2026-09-08T15:00:00.000Z' } };
  const rendered = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: { [proposal.candidate_id]: { decision: null, reason: '', edited_value: null,
        dirty: false, conflict: false, pending: false, saving: false, editingTerminal: false } },
      correctionReuse: { state: 'CORRECTIONS_READY', sourceLink: '', groups: [],
        corrections: [correction], message: 'Choose a saved correction.' }
    })
  })));
  const picker = rendered('[aria-label="Reuse an earlier correction"]');
  assert.match(picker.text(), /Material process event/);
  assert.match(picker.text(), /Corrected disclosure/);
  assert.match(picker.text(), /Earlier lawyer correction/);
  assert.equal(picker.find('button').filter((_index, element) =>
    rendered(element).text() === 'Reuse this correction').length, 1);
  assert.match(rendered('[aria-label="Corrections that need review"]').text(),
    /exact result is outside this review group/i);
  assert.doesNotMatch(rendered.root().text(), /ordinary-selected-review-batch:|review-overlay:|candidate:/);

  const pending = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      activeSelectedReviewBatchId: batchId, displayedSelectedReviewBatchId: batchId,
      correctionReuseTransitionBlocked: true,
      publication: { state: 'READY', canPublish: false, message: '', summary: {
        included_accepted_facts: [], selected_exclusions: [], unselected_candidate_count: 1,
        source_gaps: [], failed_source_unit_ids: [], relationship_outcomes: [], prior_version: null,
        source_scope: null } },
      draftsByCandidateId: { [proposal.candidate_id]: { decision: null, reason: '', edited_value: null,
        dirty: false, conflict: false, pending: false, saving: false, editingTerminal: false } },
      correctionReuse: { state: 'PENDING', sourceLink: '', groups: [], corrections: [],
        message: 'The correction result is uncertain. Retry the same saved request.' }
    })
  })));
  assert.equal(pending('[aria-label="Reuse an earlier correction"] button').text(),
    'Retry the same saved request');
  assert.doesNotMatch(pending('[aria-label="Reuse an earlier correction"]').text(),
    /Choose another correction|Reload and choose/);
  assert.equal(pending('button').filter((_index, element) =>
    /Start another review group|Publish reviewed version/.test(pending(element).text())).length, 0);

  const acknowledged = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: { [proposal.candidate_id]: { decision: null, reason: '', edited_value: null,
        dirty: false, conflict: false, pending: false, saving: false, editingTerminal: false } },
      correctionReuse: { state: 'ACKNOWLEDGED', sourceLink: '', groups: [], corrections: [correction],
        message: 'The saved correction needs review in this extraction.' }
    })
  })));
  assert.equal(acknowledged('[aria-label="Reuse an earlier correction"] button').text(),
    'Choose another correction');

  const rebased = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: { [proposal.candidate_id]: { decision: null, reason: '', edited_value: null,
        dirty: false, conflict: false, pending: false, saving: false, editingTerminal: false } },
      correctionReuse: { state: 'REBASE_REQUIRED', sourceLink: '', groups: [], corrections: [],
        message: 'The source or target review changed.' }
    })
  })));
  assert.equal(rebased('[aria-label="Reuse an earlier correction"] button').text(),
    'Reload and choose a correction');
});

test('selected review editor supports a newer saved process category without server profile data', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = diagnosticDraftView();
  const proposal = view.proposals[0];
  proposal.concept_id = 'contact.event';
  proposal.value = { contact_date: '2025-09-21', relative_time: null,
    actors: ['Party 1'], contact_form: 'Telephone', subject: 'Potential transaction',
    conditions: [], related_event_references: [] };
  proposal.revisions[0].proposed_value = structuredClone(proposal.value);
  const diagnostic = view.diagnostics.items[0];
  const batch = { selected_review_batch_id: `ordinary-selected-review-batch:${'7'.repeat(64)}`,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT', qualification_effect: 'NONE',
    store_version: 2, overlay_head_id: null, items: [{
      candidate_id: proposal.candidate_id, concept_id: proposal.concept_id,
      original_selected_revision_id: diagnostic.selected_revision_id,
      original_selected_value_id: diagnostic.selected_value_id,
      current_displayed_revision_id: diagnostic.selected_revision_id,
      current_displayed_value_id: diagnostic.selected_value_id,
      current_value: structuredClone(proposal.value), current_evidence_span_ids: [evidenceId],
      current_review_state: 'PROPOSED'
    }] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView: view, navigation: null, selectedReview: selectedReview({ state: 'SAVED', batch,
      draftsByCandidateId: { [proposal.candidate_id]: { decision: 'EDIT', reason: '',
        edited_value: structuredClone(proposal.value), dirty: false, conflict: false, pending: false } }
    })
  })));
  const panel = $('[aria-label="Selected review decisions"]');
  assert.equal(panel.find('input[value="Potential transaction"]').length, 1);
  assert.equal(panel.find('textarea').filter((_index, element) =>
    $(element).val() === 'Party 1').length, 1);
  assert.doesNotMatch(panel.text(), /Source citation needs review/);
  const item = batch.items[0];
  batch.field_origin_comparison = {notices:[{candidate_id:item.candidate_id,
    revision_id:item.current_displayed_revision_id,value_id:item.current_displayed_value_id,json_pointer:'/subject'}]};
  const renderNotice = () => renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView:view,navigation:null,selectedReview:selectedReview({state:'SAVED',batch,
      draftsByCandidateId:{[proposal.candidate_id]:{decision:'DEFER',reason:'',dirty:false,conflict:false,pending:false}}})}));
  assert.match(renderNotice(), /Source citation needs review/);
  assert.match(renderNotice(), /does not by itself show that the fact is wrong/);
  assert.match(renderNotice(), />subject</);
  assert.doesNotMatch(renderNotice(), /\/subject/);
  batch.field_origin_comparison.notices[0].candidate_id = 'candidate:foreign';
  assert.doesNotMatch(renderNotice(), /Source citation needs review/);
  batch.field_origin_comparison.notices[0].candidate_id = item.candidate_id;
  batch.field_origin_comparison.notices[0].revision_id = 'revision:stale';
  assert.doesNotMatch(renderNotice(), /Source citation needs review/);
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
  const draftContent = React.Children.toArray(draftPage.props.children)
    .find(child => child.type === ReadScopeView);
  const releaseContent = React.Children.toArray(releasePage.props.children)
    .find(child => child.type === ReadScopeView);
  assert.ok(draftContent);
  assert.ok(releaseContent);
  assert.notEqual(draftContent.key, releaseContent.key);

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

test('ordinary draft shows source-backed correction exceptions through its evidence loader', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = draftView();
  view.reference_followup = { schema: 'storylines-public-reference-followup/1.0.0',
    process_reference_followup_id: `process-reference-followup:${'1'.repeat(64)}`,
    status: 'partial', successor_revision_ids: [`revision:${'2'.repeat(64)}`],
    unresolved_results: [{ candidate_id: view.proposals[0].candidate_id,
      prior_revision_ids: [`revision:${'3'.repeat(64)}`], reason: 'AMBIGUOUS_SOURCE_SUPPORT',
      source_unit_id: 'source-unit:one', evidence_span_id: evidenceId }] };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation: null, evidenceLoader: async () => {
      throw new Error('STATIC_RENDER_MUST_NOT_LOAD');
    } })));
  const panel = $('[aria-label="Source-backed correction status"]');
  assert.match(panel.text(), /Some saved source-backed corrections remain unresolved/);
  assert.match(panel.text(), /more than one possible correction/);
  assert.match(panel.text(), /not accepted facts/);
  assert.match(panel.text(), /does not claim that the draft is complete/);
  assert.equal(panel.find('button').text(), 'Read checked evidence');
  assert.equal(panel.find('a').length, 0);
});

test('a saved draft shows pre-candidate exclusions as read-only partial semantic coverage', () => {
  const { ReadScopeView } = loadReviewPage();
  const view = draftView();
  view.candidate_exclusions = [{ candidate_exclusion_id: `candidate-exclusion:${'f'.repeat(64)}`,
    output_candidate_index: 3, concept_id: 'adviser.opinion',
    validation_error: 'PHASE2_PROCESS_VALUE_INVALID:adviser.opinion',
    validation_stage: 'PROFILE_VALUE_VALIDATION', raw_value: {
      adviser: 'Morgan Stanley', delivery_state: 'EXPRESSLY_NOT_DELIVERED',
      relative_time: 'during these negotiations'
    }, evidence_span_id: evidenceId, source_unit_id: 'source-unit:one',
  candidate_identity_state: 'NOT_MINTED', occurrence_identity_state: 'NOT_MINTED',
  source_audit_scope: 'NOT_AUDITED' }];
  view.semantic_coverage = { state: 'PARTIAL', basis: 'PROFILE_VALUE_EXCLUSIONS' };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView,
    { scopeView: view, navigation })));
  const panel = $('[aria-label="Excluded before candidate creation"]');
  assert.equal(panel.length, 1);
  assert.match(panel.text(), /saved diagnostics, not proposals or reviewed facts/i);
  assert.match(panel.text(), /model row failed the saved value rules/i);
  assert.match(panel.text(), /No fact was created/i);
  assert.match(panel.text(), /not checked by the later source audit/i);
  assert.match(panel.text(), /EXPRESSLY_NOT_DELIVERED/);
  assert.match(panel.text(), /during these negotiations/);
  assert.equal(panel.find('input, select, textarea').length, 0);
  assert.equal(panel.find('button').length, 1);
  assert.equal(panel.find('button').text(), 'Read checked evidence');
  assert.match($('[aria-label="Trust for selected saved view"]').text(),
    /Semantic coverage is partial\. 1 model row was excluded before candidate creation\./);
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
