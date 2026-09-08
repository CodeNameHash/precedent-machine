'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { attachOrdinaryAutomationAssessment }
  = require('../lib/storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../lib/storylines/ordinary-automation-assessment');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { projectOrdinaryAnalysisReadyDraft }
  = require('../lib/server/ordinary-analysis-ready-draft');
const { createOrdinaryAnalysisResultFixture }
  = require('./helpers/ordinary-analysis-result-fixture');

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
