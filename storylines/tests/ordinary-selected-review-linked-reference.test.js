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
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createRevisionId } = require('../lib/storylines/phase1a-analysis');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { prepareSelectedReviewBatch }
  = require('../lib/storylines/ordinary-selected-review-batch');
const { DISCLOSURE_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { createOrdinarySelectedReviewHandler }
  = require('../lib/server/ordinary-selected-review-route');

const credentials = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'test-user', reviewer_id: 'lawyer-ben', secret: 'test-only-reference-secret-value' }
]) };

function resignBatch(batch) {
  const fingerprint = { schema: batch.schema, mode: batch.mode,
    assessment_partition: batch.assessment_partition, qualification_effect: batch.qualification_effect,
    request_id: batch.request_id, ordinary_analysis_job_id: batch.ordinary_analysis_job_id,
    result_package_receipt_id: batch.result_package_receipt_id, source_bundle_id: batch.source_bundle_id,
    analysis_run_id: batch.analysis_run_id, analysis_snapshot_id: batch.analysis_snapshot_id,
    candidate_source_audit_id: batch.candidate_source_audit_id, reviewer_id: batch.reviewer_id,
    items: structuredClone(batch.items) };
  batch.request_fingerprint = contentId('ordinary-selected-review-request', fingerprint);
  const { selected_review_batch_id: omitted, ...body } = batch;
  void omitted;
  batch.selected_review_batch_id = contentId('ordinary-selected-review-batch', body);
}

async function linkedGroup(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const packageDirectory = path.join(saved.root, 'linked-reference-package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const store = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true });
  const snapshot = store.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const candidate = snapshot.candidates[0];
  const target = snapshot.candidates[1];
  const batch = prepareSelectedReviewBatch({ snapshot, job: saved.job, receipt, audit, draft,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [candidate.candidate_id],
    request_id: '22222222-2222-4222-8222-222222222222', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-08T14:00:00.000Z' });
  const base = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && row.prior_revision_id == null);
  const reference = { kind: 'CANDIDATE', candidate_id: target.candidate_id,
    concept_id: target.concept_id, evidence_span_id: target.evidence.evidence_span_id };
  const proposedValue = { ...candidate.value, related_event_references: [reference] };
  candidate.value = proposedValue;
  candidate.supporting_evidence = [structuredClone(target.evidence)];
  candidate.supporting_evidence_span_ids = [target.evidence.evidence_span_id];
  const candidateBody = { concept_id: candidate.concept_id, value: structuredClone(candidate.value),
    document_id: candidate.document_id, source_unit_id: candidate.source_unit_id,
    evidence: structuredClone(candidate.evidence), producer_model_run_id: candidate.producer_model_run_id,
    extraction_profile_id: candidate.extraction_profile_id,
    extraction_profile_version: candidate.extraction_profile_version,
    ...(Object.hasOwn(candidate, 'field_evidence')
      ? { field_evidence: structuredClone(candidate.field_evidence) } : {}) };
  candidate.candidate_id = contentId('candidate', candidateBody);
  base.proposed_value = proposedValue;
  base.candidate_id = candidate.candidate_id;
  base.revision_id = createRevisionId(candidate, base.occurrence_id);
  batch.items[0].candidate_id = candidate.candidate_id;
  batch.items[0].selected_revision_id = base.revision_id;
  batch.items[0].selected_value_id = contentId('ordinary-draft-value', proposedValue);
  batch.items[0].evidence_span_ids = [candidate.evidence.evidence_span_id,
    target.evidence.evidence_span_id].sort();
  const snapshotBody = Object.fromEntries(Object.entries(snapshot)
    .filter(([key]) => key !== 'analysis_snapshot_id'));
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshotBody);
  batch.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  resignBatch(batch);
  const reviewStore = createMemoryPhase1BStore();
  await reviewStore.appendSelectedReviewBatch({ snapshot, batch });
  const review = createReviewWorkflow({ store: reviewStore,
    clock: () => '2026-09-08T14:30:00.000Z' });
  const result = await review.getSelectedReviewBatch({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id, reviewer_id: 'lawyer-ben' });
  return { saved, snapshot, batch, result, candidate, target, reference };
}

function request(batch) {
  return { method: 'GET', query: { job_id: batch.ordinary_analysis_job_id,
    selected_review_batch_id: batch.selected_review_batch_id },
  headers: { authorization: `Basic ${Buffer.from('test-user:test-only-reference-secret-value').toString('base64')}` } };
}

async function invoke(handler, req) {
  const res = { headers: {}, statusCode: null, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; } };
  await handler(req, res);
  return res;
}

function envelope(f, result = f.result) {
  return { state: 'READY', ordinary_analysis_job_id: f.batch.ordinary_analysis_job_id,
    analysis_snapshot_id: f.snapshot.analysis_snapshot_id, result };
}

function loadReadScopeView() {
  const filename = path.resolve(__dirname, '../components/storylines/ReadScopeView.js');
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(swc.transformSync(fs.readFileSync(filename, 'utf8'), { filename,
      jsc: { parser: { syntax: 'ecmascript', jsx: true }, target: 'es2020' },
      module: { type: 'commonjs' } }).code, filename);
    return loaded.exports.ReadScopeView;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

function controller(publicGroup, patch = {}) {
  return { state: 'SAVED', mode: 'CALIBRATION', selectedCandidateIds: [], batch: publicGroup,
    busy: false, message: null, draftsByCandidateId: {}, reviewGroups: [],
    activeSelectedReviewBatchId: publicGroup.selected_review_batch_id,
    displayedSelectedReviewBatchId: publicGroup.selected_review_batch_id,
    canRetainTerminalDrafts: false, reviewGroupNavigationBlocked: false,
    correctionReuseTransitionBlocked: false, correctionReuse: null,
    onToggle() {}, onModeChange() {}, onCreate() {}, onRetryCreate() {}, onDraftChange() {},
    onDecide() {}, onRetry() {}, onRefresh() {}, onBeginNewIntent() {}, onNewSelection() {},
    onNewCreateIntent() {}, onEditTerminal() {}, onCloseTerminal() {}, onOpenReviewGroup() {},
    onShowCurrentReview() {}, ...patch };
}

test('selected review carries one checked reference through core, protected route and source navigation', async t => {
  const f = await linkedGroup(t);
  const item = f.result.items[0];
  assert.deepEqual(item.checked_references, [{ field: 'related_event_references', index: 0,
    concept_id: f.target.concept_id, evidence_span_id: f.target.evidence.evidence_span_id }]);
  assert.deepEqual(item.current_value.related_event_references[0], f.reference);
  assert.ok(item.current_evidence_span_ids.includes(f.reference.evidence_span_id));
  const handler = createOrdinarySelectedReviewHandler({ env: credentials,
    runtimeProvider: () => ({ async readBatch() { return envelope(f); } }) });
  const response = await invoke(handler, request(f.batch));
  assert.equal(response.statusCode, 200, JSON.stringify(response.body));
  const publicGroup = response.body.result;
  assert.deepEqual(publicGroup.items[0].checked_references, item.checked_references);
  const ReadScopeView = loadReadScopeView();
  const scopeView = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: f.snapshot.analysis_run_id }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: f.snapshot.transaction_id, analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    status: 'ready', release: null, facts: [], proposals: [], candidate_exclusions: [],
    execution_coverage: f.snapshot.execution_coverage, trust: { legal_meaning_state: 'PROPOSED' },
    evidence_span_ids: item.current_evidence_span_ids };
  const render = group => cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView, navigation: null, selectedReview: controller(group)
  })));
  const encoded = encodeURIComponent(f.reference.evidence_span_id);
  const $ = render(publicGroup);
  assert.equal($(`a[href="#evidence-${encoded}"]`).length > 0, true);
  assert.equal($(`[id="evidence-${encoded}"]`).length, 1);
  assert.doesNotMatch($('[aria-label="Selected review decisions"]').text(),
    /Unverified proposal reference/);
  const meetingGroup = structuredClone(publicGroup);
  meetingGroup.items[0].concept_id = 'meeting.attendance';
  meetingGroup.items[0].current_value = { meeting_reference: { kind: 'CANDIDATE',
    candidate_id: f.target.candidate_id, concept_id: 'meeting.occurrence',
    evidence_span_id: f.reference.evidence_span_id }, attendee_name: 'Metsera management',
  attendee_role: null };
  meetingGroup.items[0].checked_references = [{ field: 'meeting_reference', index: 0,
    concept_id: 'meeting.occurrence', evidence_span_id: f.reference.evidence_span_id }];
  const meeting = render(meetingGroup);
  assert.equal(meeting(`a[href="#evidence-${encoded}"]`).length > 0, true);
  assert.equal(meeting(`[id="evidence-${encoded}"]`).length, 1);
});

test('the protected selected-group response rejects invented checked-reference bindings', async t => {
  const f = await linkedGroup(t);
  const changes = [
    row => { row.field = 'conditions'; },
    row => { row.index = 1; },
    row => { row.concept_id = 'meeting.occurrence'; },
    row => { row.evidence_span_id = `evidence-span:${'f'.repeat(64)}`; },
    (_row, item) => { item.checked_references.push(structuredClone(item.checked_references[0])); },
    (_row, item) => {
      item.current_value.related_event_references[0].kind = 'INVENTED';
      item.current_displayed_value_id = contentId('ordinary-draft-value', item.current_value);
    },
    (_row, item) => {
      item.current_value.related_event_references[0].candidate_id = 'candidate:malformed';
      item.current_displayed_value_id = contentId('ordinary-draft-value', item.current_value);
    },
    (_row, item) => {
      item.current_value.related_event_references[0].extra = 'invented';
      item.current_displayed_value_id = contentId('ordinary-draft-value', item.current_value);
    }
  ];
  for (const change of changes) {
    const result = structuredClone(f.result);
    change(result.items[0].checked_references[0], result.items[0]);
    const handler = createOrdinarySelectedReviewHandler({ env: credentials,
      runtimeProvider: () => ({ async readBatch() { return envelope(f, result); } }) });
    const response = await invoke(handler, request(f.batch));
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.body, { error: 'selected_review_unavailable' });
  }
});

test('an edited reference must exactly match the checked current reference to keep its source link', async t => {
  const f = await linkedGroup(t);
  const ReadScopeView = loadReadScopeView();
  const item = f.result.items[0];
  const scopeView = { schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: f.snapshot.analysis_run_id }, scope_kind: 'ANALYSIS_RUN',
    transaction_id: f.snapshot.transaction_id, analysis_snapshot_id: f.snapshot.analysis_snapshot_id,
    status: 'ready', release: null, facts: [], proposals: [], candidate_exclusions: [],
    execution_coverage: f.snapshot.execution_coverage, trust: { legal_meaning_state: 'PROPOSED' },
    evidence_span_ids: item.current_evidence_span_ids };
  const renderEdit = editedReference => cheerio.load(renderToStaticMarkup(React.createElement(ReadScopeView, {
    scopeView, navigation: null, selectedReview: controller(f.result, {
      draftsByCandidateId: { [item.candidate_id]: { decision: 'EDIT', reason: '',
        edited_value: { ...structuredClone(item.current_value),
          related_event_references: [editedReference] },
        dirty: true, conflict: false, pending: false, saving: false, acknowledgement: null,
        pendingDraft: null } }
    })
  })));
  const encoded = encodeURIComponent(f.reference.evidence_span_id);
  for (const editedReference of [
    { ...f.reference, candidate_id: `candidate:${'f'.repeat(64)}` },
    { ...f.reference, kind: 'INVENTED' }
  ]) {
    const $ = renderEdit(editedReference);
    const decisions = $('[aria-label="Selected review decisions"]');
    assert.equal(decisions.find(`a[href="#evidence-${encoded}"]`).length, 0);
    assert.match(decisions.text(), /Unverified proposal reference/);
  }
});
