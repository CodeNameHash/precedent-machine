'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { attachOrdinaryAutomationAssessment }
  = require('../lib/storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../lib/storylines/ordinary-automation-assessment');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, projectCandidateSourceAuditIssues }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { DEAL_JUMP_PROCESS_PROFILE }
  = require('../lib/storylines/phase2-deal-jump-profile');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { projectOrdinaryAnalysisReadyDraft }
  = require('../lib/server/ordinary-analysis-ready-draft');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');

for(const [occurrence,processing,recent] of [[false,false,false],[true,false,false],[true,true,false],[true,true,true]])test(`role-selected READY drafts retain exact evidence and remain unqualified, occurrence=${occurrence} processing=${processing} recent=${recent}`, async t => {
  for (const sourceText of ['Jane was Chief Executive Officer.', 'Representatives met.']) {
    const profile = recent ? require('../lib/storylines/phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE
      : occurrence ? require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE
      : require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
    const sourceAuditProfile = require('../lib/server/ordinary-analysis-profile-resolver')[occurrence
      ? 'DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE':'BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE'];
    const saved = await createOrdinaryAnalysisResultFixture(t, { extractionProfile: profile,
      sourceAuditProfile, extractionPromptVersion: recent?'1.5.0':occurrence?'1.4.0':'1.3.0', roleSourceSelection: true, sourceText,
      ...(processing?{candidateProofProcessing:{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'}}:{}),
      ...(occurrence?{roleSourceSelectionVersion:'ordinary-role-source-selection/2'}:{}),
      assessmentPartition: 'DEVELOPMENT' });
    const directory = saved.sourceDirectory;
    const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
      .getSnapshot(saved.job.outcome.analysis_snapshot_id);
    const audit = readSavedCandidateSourceAudit({ snapshot, directory, sourceAuditProfile }).audit;
    const projection = await createSavedStorylineReadScopeReader({ directory,
      reviewStore: { readByStorylineReleaseId: async () => null } })
      .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
    const input = { job: saved.job, sourceAuditProfile, verified_artifact: { snapshot, audit, projection } };
    const before = structuredClone(input);
    const result = projectOrdinaryAnalysisReadyDraft(input);
    assert.deepEqual(input, before);
    assert.deepEqual(result.proposals, projection.proposals);
    assert.ok(result.diagnostics.items.every(row => row.qualification === 'UNQUALIFIED'));
    assert.ok(result.diagnostics.automation.assessments.every(row => row.outcome === 'EXCLUDED'));
    assert.deepEqual(result.diagnostics.automation.eligible_revision_ids, []);
    assert.equal(JSON.stringify(result.diagnostics).includes('role_source_selection'), false);
    for (const mutate of [
      x => { x.job.request.binding.assessment_partition = 'EVALUATION'; },
      x => { delete x.job.request.binding.role_source_selection; },
      x => { x.job.request.binding.role_source_selection.persistent_source_evidence = { version: 'forged' }; },
      x => { x.verified_artifact.snapshot.audit_extraction_context = { version: 'forged' }; }
    ]) {
      const changed = structuredClone(input); mutate(changed);
      assert.throws(() => projectOrdinaryAnalysisReadyDraft(changed), /READY_DRAFT_/);
    }
  }
});

async function fixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const directory = saved.sourceDirectory;
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const projection = await createSavedStorylineReadScopeReader({ directory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  return { job: saved.job, snapshot, audit, projection,
    verified_artifact: { snapshot, audit, projection } };
}

async function dealJumpProfileFixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t, {
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE
  });
  const directory = saved.sourceDirectory;
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'),
    readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const projection = await createSavedStorylineReadScopeReader({ directory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  return { saved, job: saved.job, snapshot, audit, projection,
    verified_artifact: { snapshot, audit, projection } };
}

function extractionProfileIdentity(profile) {
  return { profile_id: profile.profile_id, version: profile.version,
    contract_version: profile.process_contract_version,
    digest: contentId('ordinary-analysis-profile', profile).split(':')[1] };
}

function rebindExtractionProfile(f, profile) {
  f.snapshot.extraction_profile = profile;
  f.snapshot.analysis_snapshot_id = contentId('analysis-snapshot', Object.fromEntries(
    Object.entries(f.snapshot).filter(([key]) => key !== 'analysis_snapshot_id')));
  f.audit.base_analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
  f.audit.base_analysis_snapshot_digest = contentId('candidate-source-audit-base-snapshot', f.snapshot);
  f.audit.issue_projection = projectCandidateSourceAuditIssues(f.audit);
  f.audit.candidate_source_audit_id = contentId('candidate-source-audit', Object.fromEntries(
    Object.entries(f.audit).filter(([key]) => key !== 'candidate_source_audit_id')));
  f.projection.analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
  f.job.request.binding.extraction_profile_identity = extractionProfileIdentity(profile);
  f.job.ordinary_analysis_job_id = contentId('ordinary-analysis-job', f.job.request);
  f.job.outcome.analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
  f.job.outcome.candidate_source_audit_id = f.audit.candidate_source_audit_id;
}

test('shared READY projector accepts the exact Deal jump profile without qualifying its draft', async t => {
  const f = await dealJumpProfileFixture(t);
  assert.ok(f.snapshot.candidates.length > 0);
  const before = structuredClone(f.verified_artifact);
  const result = projectOrdinaryAnalysisReadyDraft({ job: f.job,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    verified_artifact: f.verified_artifact });
  assert.equal(result.proposals.length, f.snapshot.candidates.length);
  assert.ok(result.diagnostics.items.every(item => item.qualification === 'UNQUALIFIED'));
  assert.ok(result.diagnostics.automation.assessments.every(item => item.outcome === 'EXCLUDED'));
  assert.deepEqual(result.diagnostics.automation.eligible_revision_ids, []);
  assert.deepEqual(result.diagnostics.items.map(item => item.selected_revision_id),
    f.snapshot.revisions.filter(row => row.prior_revision_id == null).map(row => row.revision_id));
  assert.deepEqual(result.diagnostics.items.map(item => item.selected_value_id),
    f.snapshot.candidates.map(row => contentId('ordinary-draft-value', row.value)));
  assert.deepEqual(result.proposals.map(row => row.value), f.snapshot.candidates.map(row => row.value));
  assert.deepEqual(f.verified_artifact, before);
  assert.equal(f.saved.provider.callCount > 0, true);
});

test('shared READY projector refuses changed and unknown Deal jump profiles', async t => {
  const original = await dealJumpProfileFixture(t);
  for (const profile of [
    { ...structuredClone(DEAL_JUMP_PROCESS_PROFILE),
      concepts: { ...structuredClone(DEAL_JUMP_PROCESS_PROFILE.concepts),
        'process.deal_jump': { ...structuredClone(
          DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump']), semantics: 'Changed.' } } },
    { ...structuredClone(DEAL_JUMP_PROCESS_PROFILE), version: '99.0.0',
      process_contract_version: 'storylines-process-extraction/99.0.0' }
  ]) {
    const f = structuredClone({ job: original.job, snapshot: original.snapshot,
      audit: original.audit, projection: original.projection });
    rebindExtractionProfile(f, profile);
    assert.throws(() => projectOrdinaryAnalysisReadyDraft({ job: f.job,
      sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
      verified_artifact: { snapshot: f.snapshot, audit: f.audit, projection: f.projection } }),
    /READY_DRAFT_DIAGNOSTICS_INVALID/);
  }
});

test('shared READY projector preserves the existing assessment and returns detached data', async t => {
  const f = await fixture(t);
  const assessed = assessOrdinaryAutomation({ job: f.job, snapshot: f.snapshot,
    audit: f.audit, draft: f.projection,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const diagnostics = attachOrdinaryAutomationAssessment(assessed.diagnostics,
    assessed.automation);
  const expected = { ...structuredClone(f.projection), diagnostics };
  const before = structuredClone(f.verified_artifact);
  const result = projectOrdinaryAnalysisReadyDraft({ job: f.job,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    verified_artifact: f.verified_artifact });
  assert.deepEqual(result, expected);
  assert.deepEqual(f.verified_artifact, before);
  result.proposals[0].value = { changed: true };
  assert.notDeepEqual(f.verified_artifact.projection.proposals[0].value, { changed: true });
});

test('shared READY projector refuses hostile inputs and every wrong saved identity', async t => {
  const f = await fixture(t);
  const valid = { job: f.job, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    verified_artifact: f.verified_artifact };
  for (const mutate of [
    input => { input.job = { ...input.job, status: 'PAUSED' }; },
    input => { input.verified_artifact.snapshot.analysis_snapshot_id
      = `analysis-snapshot:${'f'.repeat(64)}`; },
    input => { input.verified_artifact.snapshot.analysis_run_id
      = `analysis-run:${'f'.repeat(64)}`; },
    input => { input.verified_artifact.audit.candidate_source_audit_id
      = `candidate-source-audit:${'f'.repeat(64)}`; },
    input => { input.verified_artifact.projection.analysis_snapshot_id
      = `analysis-snapshot:${'f'.repeat(64)}`; },
    input => { input.extra = true; }
  ]) {
    const changed = structuredClone(valid); mutate(changed);
    assert.throws(() => projectOrdinaryAnalysisReadyDraft(changed), /READY_DRAFT_/);
  }
  let invoked = false;
  const hostile = {};
  Object.defineProperty(hostile, 'job', { enumerable: true, get() { invoked = true; } });
  assert.throws(() => projectOrdinaryAnalysisReadyDraft(hostile), /READY_DRAFT_INPUT_INVALID/);
  assert.equal(invoked, false);
});
