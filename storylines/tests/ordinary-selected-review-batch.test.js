'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, projectCandidateSourceAuditIssues }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { prepareSelectedReviewBatch, assertSelectedReviewBatch }
  = require('../lib/storylines/ordinary-selected-review-batch');
const { BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/server/ordinary-analysis-profile-resolver');

async function fixture(t, sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { sourceAuditProfile });
  const packageDirectory = path.join(saved.root, 'selected-review-package');
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile });
  const store = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true });
  const snapshot = store.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null }
  }).read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  return { ...saved, snapshot, audit, draft, receipt };
}

function rebind(saved, changes = {}) {
  const snapshot = structuredClone(changes.snapshot || saved.snapshot);
  const audit = structuredClone(changes.audit || saved.audit);
  const draft = structuredClone(changes.draft || saved.draft);
  audit.base_analysis_snapshot_id = snapshot.analysis_snapshot_id;
  audit.base_analysis_snapshot_digest = contentId('candidate-source-audit-base-snapshot', snapshot);
  audit.issue_projection = projectCandidateSourceAuditIssues(audit);
  delete audit.candidate_source_audit_id;
  audit.candidate_source_audit_id = contentId('candidate-source-audit', audit);
  const job = structuredClone(saved.job);
  job.outcome.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  job.outcome.analysis_run_id = snapshot.analysis_run_id;
  job.outcome.candidate_source_audit_id = audit.candidate_source_audit_id;
  const receipt = structuredClone(saved.receipt);
  receipt.ready_outcome = structuredClone(job.outcome);
  delete receipt.receipt_id;
  receipt.receipt_id = contentId('ordinary-analysis-result-package-receipt', receipt);
  return { ...saved, snapshot, audit, draft, job, receipt };
}

function input(saved, overrides = {}) {
  return { snapshot: saved.snapshot, job: saved.job, receipt: saved.receipt, audit: saved.audit,
    draft: saved.draft, mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: saved.snapshot.candidates.slice(0, 2).map(row => row.candidate_id),
    request_id: '22222222-2222-4222-8222-222222222222', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T14:00:00.000Z', ...overrides };
}

function readdressBatch(batch, changes = {}) {
  const next = { ...structuredClone(batch), ...changes };
  next.request_fingerprint = contentId('ordinary-selected-review-request', {
    schema: next.schema, mode: next.mode, assessment_partition: next.assessment_partition,
    qualification_effect: next.qualification_effect, request_id: next.request_id,
    ordinary_analysis_job_id: next.ordinary_analysis_job_id,
    result_package_receipt_id: next.result_package_receipt_id,
    source_bundle_id: next.source_bundle_id, analysis_run_id: next.analysis_run_id,
    analysis_snapshot_id: next.analysis_snapshot_id,
    candidate_source_audit_id: next.candidate_source_audit_id,
    reviewer_id: next.reviewer_id, items: next.items
  });
  delete next.selected_review_batch_id;
  next.selected_review_batch_id = contentId('ordinary-selected-review-batch', next);
  return next;
}

test('prepares one closed batch in canonical snapshot order from the verified saved fixture', async t => {
  const saved = await fixture(t);
  const before = JSON.stringify(input(saved));
  const batch = prepareSelectedReviewBatch(input(saved, {
    selected_candidate_ids: [...input(saved).selected_candidate_ids].reverse()
  }));

  assert.equal(batch.schema, 'storylines-ordinary-selected-review-batch/1.0.0');
  assert.equal(batch.mode, 'CALIBRATION');
  assert.equal(batch.assessment_partition, 'DEVELOPMENT');
  assert.equal(batch.qualification_effect, 'NONE');
  assert.deepEqual(batch.items.map(row => row.candidate_id),
    saved.snapshot.candidates.slice(0, 2).map(row => row.candidate_id));
  assert.equal(Object.keys(batch).sort().join(','), [
    'analysis_run_id', 'analysis_snapshot_id', 'assessment_partition',
    'candidate_source_audit_id', 'created_at', 'items', 'mode', 'ordinary_analysis_job_id',
    'qualification_effect', 'request_fingerprint', 'request_id', 'result_package_receipt_id',
    'reviewer_id', 'schema', 'selected_review_batch_id', 'source_bundle_id'
  ].sort().join(','));
  assert.deepEqual(assertSelectedReviewBatch(batch, saved.snapshot), batch);
  assert.equal(JSON.stringify(input(saved)), before);
  assert.equal(fs.existsSync(path.join(saved.sourceDirectory, 'analysis', 'phase1a-analysis.json')), true);
});

test('prepares a review batch from the saved six-candidate audit profile', async t => {
  const saved = await fixture(t, BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  const batch = prepareSelectedReviewBatch(input(saved));
  assert.equal(batch.items.length, 2);
  assert.equal(batch.candidate_source_audit_id, saved.audit.candidate_source_audit_id);
});

test('preserves later and competing revisions but always selects the exact base revision', async t => {
  const saved = await fixture(t);
  const snapshot = structuredClone(saved.snapshot);
  const candidate = snapshot.candidates[0];
  const base = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && row.prior_revision_id == null);
  for (const suffix of ['one', 'two']) {
    const body = { ...structuredClone(base), prior_revision_id: base.revision_id,
      proposed_value: { ...structuredClone(base.proposed_value), subject: `${base.proposed_value.subject} ${suffix}` } };
    delete body.revision_id;
    snapshot.revisions.push({ revision_id: contentId('revision', body), ...body });
  }
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  const draft = structuredClone(saved.draft);
  draft.analysis_snapshot_id = snapshot.analysis_snapshot_id;
  draft.proposals[0].revisions = snapshot.revisions.filter(row => row.candidate_id === candidate.candidate_id);
  const rebound = rebind(saved, { snapshot, draft });
  const batch = prepareSelectedReviewBatch(input(rebound, {
    selected_candidate_ids: [candidate.candidate_id]
  }));

  assert.equal(batch.items[0].selected_revision_id, base.revision_id);
  assert.equal(batch.items[0].selected_value_id, contentId('ordinary-draft-value', candidate.value));
  assert.deepEqual(assertSelectedReviewBatch(batch, snapshot), batch);
});

test('rejects sparse, duplicate, unknown and over-limit selections before creating a batch', async t => {
  const saved = await fixture(t);
  const sparse = [...input(saved).selected_candidate_ids];
  delete sparse[0];
  for (const selected_candidate_ids of [sparse,
    [saved.snapshot.candidates[0].candidate_id, saved.snapshot.candidates[0].candidate_id],
    [`candidate:${'f'.repeat(64)}`],
    Array.from({ length: 101 }, (_, index) => `candidate:${index.toString(16).padStart(64, '0')}`)]) {
    assert.throws(() => prepareSelectedReviewBatch(input(saved, { selected_candidate_ids })),
      /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  }
  for (const changes of [
    { request_id: '22222222-2222-1222-8222-222222222222' },
    { request_id: '22222222-2222-4222-8222-22222222222A' },
    { reviewer_id: 'r'.repeat(201) },
    { receipt: { ...saved.receipt, job_version: Number.POSITIVE_INFINITY } }
  ]) {
    assert.throws(() => prepareSelectedReviewBatch(input(saved, changes)),
      /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  }
});

test('exception batches contain only server-derived flagged diagnostics', async t => {
  const saved = await fixture(t);
  const selected = [saved.snapshot.candidates[0].candidate_id];
  assert.equal(prepareSelectedReviewBatch(input(saved,
    { mode: 'EXCEPTION', selected_candidate_ids: selected })).mode, 'EXCEPTION');

  const audit = structuredClone(saved.audit);
  audit.field_support_assessments[0].concept_fit = { state: 'SUPPORTED', reason: null,
    evidence_span_ids: audit.field_support_assessments[0].concept_fit.evidence_span_ids };
  const supported = rebind(saved, { audit });
  assert.throws(() => prepareSelectedReviewBatch(input(supported,
    { mode: 'EXCEPTION', selected_candidate_ids: selected })),
  /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
});

test('rejects changed draft, evidence, receipt and snapshot bindings', async t => {
  const saved = await fixture(t);
  const changedDraft = structuredClone(saved.draft);
  changedDraft.proposals[0].value.subject += ' changed';
  const wrongScope = structuredClone(saved.draft);
  wrongScope.read_scope.analysis_run_id = `analysis-run:${'f'.repeat(64)}`;
  const changedReceipt = structuredClone(saved.receipt);
  changedReceipt.request_binding.source_bundle_id = `local-source-bundle:${'f'.repeat(64)}`;
  delete changedReceipt.receipt_id;
  changedReceipt.receipt_id = contentId('ordinary-analysis-result-package-receipt', changedReceipt);
  for (const changes of [
    { draft: changedDraft },
    { draft: wrongScope },
    { receipt: changedReceipt },
    { snapshot: { ...saved.snapshot, analysis_run_id: `analysis-run:${'f'.repeat(64)}` } }
  ]) {
    assert.throws(() => prepareSelectedReviewBatch(input({ ...saved, ...changes })),
      /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  }
  const batch = prepareSelectedReviewBatch(input(saved));
  const badEvidence = structuredClone(batch);
  badEvidence.items[0].evidence_span_ids = [`evidence-span:${'f'.repeat(64)}`];
  assert.throws(() => assertSelectedReviewBatch(badEvidence, saved.snapshot),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
});

test('request fingerprint survives a new clock while the saved batch identity does not', async t => {
  const saved = await fixture(t);
  const first = prepareSelectedReviewBatch(input(saved));
  const later = prepareSelectedReviewBatch(input(saved,
    { created_at: '2026-09-06T14:05:00.000Z' }));
  assert.equal(later.request_fingerprint, first.request_fingerprint);
  assert.notEqual(later.selected_review_batch_id, first.selected_review_batch_id);
  assert.deepEqual(later.items, first.items);
  const evaluation = prepareSelectedReviewBatch(input(saved,
    { assessment_partition: 'EVALUATION' }));
  assert.equal(evaluation.qualification_effect, 'NONE');
  assert.notEqual(evaluation.request_fingerprint, first.request_fingerprint);
});

test('closed inputs reject arbitrary fields and accessors without executing them', async t => {
  const saved = await fixture(t);
  assert.throws(() => prepareSelectedReviewBatch({ ...input(saved), directory: '/private' }),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  assert.throws(() => prepareSelectedReviewBatch({ ...input(saved), diagnostics: {} }),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  let calls = 0;
  const hostile = input(saved);
  Object.defineProperty(hostile, 'directory', { enumerable: true,
    get() { calls += 1; return '/private'; } });
  assert.throws(() => prepareSelectedReviewBatch(hostile),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  assert.equal(calls, 0);
  const batch = prepareSelectedReviewBatch(input(saved));
  assert.throws(() => assertSelectedReviewBatch({ ...batch, raw_response: {} }, saved.snapshot),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  const executable = input(saved);
  executable.selected_candidate_ids = [];
  executable.selected_candidate_ids.length = 1;
  executable.selected_candidate_ids.some = () => { calls += 1; return false; };
  assert.throws(() => prepareSelectedReviewBatch(executable),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  assert.equal(calls, 0);
});

test('saved assertion checks request and batch identities plus canonical item arrays', async t => {
  const saved = await fixture(t);
  const batch = prepareSelectedReviewBatch(input(saved));
  for (const changed of [
    { ...batch, request_fingerprint: `ordinary-selected-review-request:${'f'.repeat(64)}` },
    { ...batch, selected_review_batch_id: `ordinary-selected-review-batch:${'f'.repeat(64)}` },
    { ...batch, items: [...batch.items].reverse() },
    { ...batch, items: batch.items.map((item, index) => index ? item : {
      ...item, evidence_span_ids: [...item.evidence_span_ids, item.evidence_span_ids[0]]
    }) }
  ]) {
    assert.throws(() => assertSelectedReviewBatch(changed, saved.snapshot),
      /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
  }
  assert.throws(() => assertSelectedReviewBatch(batch,
    { ...saved.snapshot, revisions: null }), /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
});

test('saved assertion independently requires the selected candidate and base to remain proposed', async t => {
  const saved = await fixture(t);
  const batch = prepareSelectedReviewBatch(input(saved));
  const snapshot = structuredClone(saved.snapshot);
  snapshot.candidates[0].review_state = 'ACCEPTED';
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  const rebound = readdressBatch(batch, { analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.throws(() => assertSelectedReviewBatch(rebound, snapshot),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
});

test('cold assertion rejects a re-signed batch with a forged evidence identity and stale candidate identity', async t => {
  const saved = await fixture(t);
  const batch = prepareSelectedReviewBatch(input(saved,
    { selected_candidate_ids: [saved.snapshot.candidates[0].candidate_id] }));
  const snapshot = structuredClone(saved.snapshot);
  const candidate = snapshot.candidates[0];
  const forgedEvidenceId = `evidence-span:${'f'.repeat(64)}`;
  candidate.evidence.evidence_span_id = forgedEvidenceId;
  const base = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && row.prior_revision_id == null);
  base.evidence_span_id = forgedEvidenceId;
  delete base.revision_id;
  base.revision_id = contentId('revision', Object.fromEntries(Object.entries(base)
    .filter(([key]) => key !== 'candidate_id')));
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
  const item = { ...batch.items[0], selected_revision_id: base.revision_id,
    evidence_span_ids: [forgedEvidenceId] };
  const rebound = readdressBatch(batch,
    { analysis_snapshot_id: snapshot.analysis_snapshot_id, items: [item] });

  assert.throws(() => assertSelectedReviewBatch(rebound, snapshot),
    /ORDINARY_SELECTED_REVIEW_BATCH_INVALID/);
});
