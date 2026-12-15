'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, projectCandidateSourceAuditIssues }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { attachOrdinaryAutomationAssessment, projectOrdinaryDraftDiagnostics }
  = require('../lib/storylines/ordinary-draft-diagnostics');
const { assertOrdinaryDraftDiagnostics }
  = require('../lib/storylines/ordinary-draft-diagnostics-public');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { assessOrdinaryAutomation }
  = require('../lib/storylines/ordinary-automation-assessment');
const { BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/server/ordinary-analysis-profile-resolver');

async function fixture(t, assessmentPartition = 'DEVELOPMENT') {
  const saved = await createOrdinaryAnalysisResultFixture(t, { assessmentPartition });
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const diagnostics = projectOrdinaryDraftDiagnostics({ snapshot, audit, draft });
  return { job: saved.job, snapshot, audit, draft, diagnostics, saved };
}

function assessmentInput(value) {
  return { job: value.job, snapshot: value.snapshot, audit: value.audit, draft: value.draft };
}

function supportAudit(input) {
  for (const row of input.audit.field_support_assessments) row.concept_fit.state = 'SUPPORTED';
  input.audit.issue_projection = projectCandidateSourceAuditIssues(input.audit);
  input.audit.candidate_source_audit_id = contentId('candidate-source-audit',
    Object.fromEntries(Object.entries(input.audit)
      .filter(([key]) => key !== 'candidate_source_audit_id')));
  input.job.outcome.candidate_source_audit_id = input.audit.candidate_source_audit_id;
}

test('ordinary automation defaults every exact saved proposal to an attributable exclusion', async t => {
  const input = await fixture(t);
  const before = structuredClone({ job: input.job, snapshot: input.snapshot, audit: input.audit,
    draft: input.draft, diagnostics: input.diagnostics });
  const calls = input.saved.provider.callCount;
  const firstResult = assessOrdinaryAutomation(assessmentInput(input));
  const secondResult = assessOrdinaryAutomation(assessmentInput(input));
  const first = firstResult.automation;

  assert.deepEqual(secondResult, firstResult);
  assert.deepEqual(firstResult.diagnostics, input.diagnostics);
  assert.equal(first.schema, 'storylines-ordinary-automation-assessment-public/1.0.0');
  assert.equal(first.policy.version, '1.0.0');
  assert.equal(first.policy.qualification_state, 'UNQUALIFIED');
  assert.deepEqual(first.eligible_revision_ids, []);
  assert.equal(first.assessments.length, input.snapshot.candidates.length);
  for (const assessment of first.assessments) {
    const diagnostic = input.diagnostics.items.find(row => row.candidate_id === assessment.candidate_id);
    assert.equal(assessment.selected_revision_id, diagnostic.selected_revision_id);
    assert.equal(assessment.selected_value_id, diagnostic.selected_value_id);
    assert.equal(assessment.outcome, 'EXCLUDED');
    assert.ok(assessment.reason_codes.includes('NO_QUALIFIED_POLICY'));
  }
  const publicBytes = JSON.stringify(first);
  for (const forbidden of ['provider_settings_digest', 'source_bundle_id', 'reviewer_id', 'AUTO_CHECKED']) {
    assert.equal(publicBytes.includes(forbidden), false, forbidden);
  }
  assert.deepEqual({ job: input.job, snapshot: input.snapshot, audit: input.audit,
    draft: input.draft, diagnostics: input.diagnostics }, before);
  assert.equal(input.saved.provider.callCount, calls);
});

test('automation accepts only the exact supplied saved audit profile', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t,
    { sourceAuditProfile: BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const snapshot = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  const exact = { job: saved.job, snapshot, audit, draft,
    sourceAuditProfile: BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
  assert.equal(assessOrdinaryAutomation(exact).automation.assessments.length,
    snapshot.candidates.length);
  assert.throws(() => assessOrdinaryAutomation({ ...exact,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }), /INPUT_INVALID/);
  const unknown = structuredClone(BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE);
  unknown.limits.max_candidates_per_batch = 7;
  assert.throws(() => assessOrdinaryAutomation({ ...exact, sourceAuditProfile: unknown }),
    /INPUT_INVALID/);
  assert.throws(() => assessOrdinaryAutomation({ job: saved.job, snapshot, audit, draft }),
    /INPUT_INVALID/);
});

test('partition changes remain unqualified and legacy input is marked explicitly', async t => {
  const input = await fixture(t);
  const development = assessOrdinaryAutomation(assessmentInput(input)).automation;
  const evaluationInput = structuredClone({ job: input.job, snapshot: input.snapshot,
    audit: input.audit, draft: input.draft, diagnostics: input.diagnostics });
  evaluationInput.job.request.binding.assessment_partition = 'EVALUATION';
  evaluationInput.job.ordinary_analysis_job_id = contentId('ordinary-analysis-job',
    evaluationInput.job.request);
  const evaluation = assessOrdinaryAutomation(assessmentInput(evaluationInput)).automation;
  assert.equal(evaluation.policy.qualification_state, 'UNQUALIFIED');
  assert.notEqual(evaluation.assessments[0].automation_assessment_id,
    development.assessments[0].automation_assessment_id);
  assert.equal(evaluation.assessments[0].reason_codes.includes('LEGACY_ASSESSMENT_PARTITION'), false);

  for (const change of [
    job => { job.request.binding.provider_settings_digest = 'f'.repeat(64); },
    job => { job.request.binding.source_bundle_id = `local-source-bundle:${'f'.repeat(64)}`; }
  ]) {
    const rebound = structuredClone(assessmentInput(input));
    change(rebound.job);
    rebound.job.ordinary_analysis_job_id = contentId('ordinary-analysis-job', rebound.job.request);
    const changed = assessOrdinaryAutomation(rebound).automation;
    assert.notEqual(changed.assessments[0].automation_assessment_id,
      development.assessments[0].automation_assessment_id);
  }

  const legacyInput = structuredClone(evaluationInput);
  delete legacyInput.job.request.binding.assessment_partition;
  legacyInput.job.schema = 'storylines-ordinary-analysis-job/1.0.0';
  legacyInput.job.request.schema = 'storylines-ordinary-analysis-job-request/1.0.0';
  legacyInput.job.ordinary_analysis_job_id = contentId('ordinary-analysis-job', legacyInput.job.request);
  const legacy = assessOrdinaryAutomation(assessmentInput(legacyInput)).automation;
  assert.equal(legacy.policy.qualification_state, 'UNQUALIFIED');
  assert.ok(legacy.assessments.every(row =>
    row.reason_codes.includes('LEGACY_ASSESSMENT_PARTITION')));
});

test('a factually clear development proposal remains excluded without a qualified policy', async t => {
  const original = await fixture(t);
  const input = structuredClone(assessmentInput(original));
  supportAudit(input);
  const result = assessOrdinaryAutomation(input).automation;
  assert.deepEqual(result.eligible_revision_ids, []);
  assert.ok(result.assessments.every(row => row.outcome === 'EXCLUDED'));
  assert.ok(result.assessments.every(row =>
    JSON.stringify(row.reason_codes) === JSON.stringify(['NO_QUALIFIED_POLICY'])));
  const diagnostics = attachOrdinaryAutomationAssessment(
    projectOrdinaryDraftDiagnostics(input), result);
  assert.deepEqual(assertOrdinaryDraftDiagnostics(diagnostics, input.draft), diagnostics);
});

test('changed saved identities cannot produce an automation assessment', async t => {
  const original = await fixture(t);
  const base = structuredClone({ job: original.job, snapshot: original.snapshot,
    audit: original.audit, draft: original.draft, diagnostics: original.diagnostics });
  const changes = [
    value => { value.job.outcome.candidate_source_audit_id = `candidate-source-audit:${'f'.repeat(64)}`; },
    value => { value.job.request.binding.source_bundle_id = `local-source-bundle:${'f'.repeat(64)}`; },
    value => { value.job.request.binding.provider_settings_digest = 'f'.repeat(64); },
    value => { value.job.request.binding.extraction_profile_identity.digest = 'f'.repeat(64); },
    value => { value.job.request.binding.source_audit_profile_identity.digest = 'f'.repeat(64); },
    value => { value.snapshot.extraction_profile.version = '99.0.0'; },
    value => { value.audit.audit_profile.version = '99.0.0'; },
    value => { value.snapshot.revisions[0].revision_id = `revision:${'f'.repeat(64)}`; },
    value => { value.draft.proposals[0].value = { changed: true }; },
    value => { value.draft.proposals[0].evidence_span_ids = [`evidence-span:${'f'.repeat(64)}`]; },
    value => { value.audit.field_support_assessments.pop(); }
  ];
  for (const change of changes) {
    const value = structuredClone(base);
    change(value);
    assert.throws(() => assessOrdinaryAutomation(assessmentInput(value)), /INPUT_INVALID/);
  }
  assert.throws(() => assessOrdinaryAutomation({ ...assessmentInput(base), extra: true }),
    /INPUT_INVALID/);
});
