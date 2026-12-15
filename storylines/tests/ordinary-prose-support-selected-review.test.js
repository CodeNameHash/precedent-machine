'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE: extractionProfile }
  = require('../lib/storylines/phase2-dedicated-meeting-owner-profile');
const { PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE: sourceAuditProfile }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const packages = require('../lib/server/ordinary-analysis-result-package');
const review = require('../lib/storylines/ordinary-selected-review-batch');

test('job1.10 package1.6 selects an exact prose-support audit without weakening older bindings', async t => {
  const saved = await require('./helpers/ordinary-analysis-result-fixture').createOrdinaryAnalysisResultFixture(t, {
    extractionProfile, sourceAuditProfile, extractionPromptVersion: '1.5.0',
    assessmentPartition: 'DEVELOPMENT', roleSourceSelection: true,
    roleSourceSelectionVersion: 'ordinary-role-source-selection/2',
    candidateProofProcessing: { version: 'reported-occurrence-candidate-disposition/1', mode: 'DEVELOPMENT' }
  });
  assert.equal(saved.job.schema, 'storylines-ordinary-analysis-job/1.10.0');
  const directory = path.join(saved.root, 'prose-review-package');
  const receipt = await packages.prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: directory, extractionProfile, sourceAuditProfile });
  assert.equal(receipt.schema, 'storylines-ordinary-analysis-result-package/1.6.0');
  const opened = await packages.reopenOrdinaryAnalysisResultPackageWithArtifact({
    job: saved.job, directory, receipt, extractionProfile, sourceAuditProfile });
  const { snapshot, audit, projection: draft } = opened.verified_artifact;
  assert(snapshot.candidates.length > 0);
  const input = { snapshot, audit, draft, job: saved.job, receipt,
    mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [snapshot.candidates[0].candidate_id],
    request_id: '22222222-2222-4222-8222-222222222222', reviewer_id: 'offline-reviewer',
    created_at: '2026-10-20T12:00:00.000Z' };
  const calls = saved.provider.callCount;
  const batch = review.prepareSelectedReviewBatch(input);
  assert.equal(batch.schema, 'storylines-ordinary-selected-review-batch/1.6.0');
  assert.deepEqual(review.assertSelectedReviewBatch(batch, snapshot), batch);
  const assessed = require('../lib/storylines/ordinary-automation-assessment').assessOrdinaryAutomation({
    job: saved.job, snapshot, audit, draft, sourceAuditProfile });
  assert.equal(assessed.automation.policy.qualification_state, 'UNQUALIFIED');
  assert.deepEqual(assessed.automation.eligible_revision_ids, []);
  assert.equal(saved.provider.callCount, calls);
  const oldReceipt = { ...receipt, schema: 'storylines-ordinary-analysis-result-package/1.5.0' };
  delete oldReceipt.receipt_id;
  oldReceipt.receipt_id = contentId('ordinary-analysis-result-package-receipt', oldReceipt);
  assert.throws(() => review.prepareSelectedReviewBatch({ ...input, receipt: oldReceipt }), /INVALID/);
  const oldJob = structuredClone(saved.job);
  oldJob.schema = 'storylines-ordinary-analysis-job/1.9.0';
  oldJob.request.schema = 'storylines-ordinary-analysis-job-request/1.9.0';
  assert.throws(() => review.prepareSelectedReviewBatch({ ...input, job: oldJob }), /INVALID/);
  const oldAudit = structuredClone(audit);
  oldAudit.audit_profile = require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE;
  assert.throws(() => review.prepareSelectedReviewBatch({ ...input, audit: oldAudit }), /INVALID/);
  const fieldReview = require('../lib/server/ordinary-field-origin-review').withOrdinaryFieldOriginReview;
  const fieldOpened = { directory, candidate_source_audit_id: audit.candidate_source_audit_id };
  const compared = fieldReview({ batch, items: [] },
    { job: saved.job, profiles: { sourceAuditProfile }, opened: fieldOpened, snapshot });
  assert.equal(compared.field_origin_comparison.automatic_changes, false);
  assert.equal(compared.field_origin_comparison.acceptance_effect, 'NONE');
  assert.throws(() => fieldReview({ batch: { ...batch, schema: 'storylines-ordinary-selected-review-batch/1.5.0' } },
    { job: saved.job, profiles: { sourceAuditProfile }, opened, snapshot }), /BATCH_INVALID/);
});
