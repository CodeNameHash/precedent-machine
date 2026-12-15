'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createRevisionId } = require('../lib/storylines/phase1a-analysis');
const { projectCandidateSourceAuditIssues } = require('../lib/storylines/phase1c-candidate-source-audit');
const { attachOrdinaryAutomationAssessment, projectOrdinaryDraftDiagnostics }
  = require('../lib/storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../lib/storylines/ordinary-automation-assessment');
const { assertOrdinaryDraftDiagnostics }
  = require('../lib/storylines/ordinary-draft-diagnostics-public');

async function fixture(t) {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const store = createFilePhase1AStore({ directory: path.join(saved.sourceDirectory, 'analysis'), readOnly: true });
  const snapshot = store.getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: saved.sourceDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = await createSavedStorylineReadScopeReader({ directory: saved.sourceDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: saved.job.outcome.analysis_run_id });
  return { snapshot, audit, draft, saved };
}

function resignAudit(audit) {
  audit.issue_projection = projectCandidateSourceAuditIssues(audit);
  audit.candidate_source_audit_id = contentId('candidate-source-audit',
    Object.fromEntries(Object.entries(audit).filter(([key]) => key !== 'candidate_source_audit_id')));
}

function supportedAudit(audit) {
  for (const row of audit.field_support_assessments) row.concept_fit.state = 'SUPPORTED';
  resignAudit(audit);
}

function rebindSnapshot(f) {
  f.snapshot.analysis_snapshot_id = contentId('analysis-snapshot',
    Object.fromEntries(Object.entries(f.snapshot).filter(([key]) => key !== 'analysis_snapshot_id')));
  f.audit.base_analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
  f.audit.base_analysis_snapshot_digest = contentId('candidate-source-audit-base-snapshot', f.snapshot);
  resignAudit(f.audit);
  f.draft.analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
}

test('a completed draft with uncertain meaning remains unqualified and shows exceptions without review actions', async t => {
  const { snapshot, audit, draft, saved } = await fixture(t);
  const before = structuredClone({ snapshot, audit, draft });
  const calls = saved.provider.callCount;
  const result = projectOrdinaryDraftDiagnostics({ snapshot, audit, draft });
  assert.equal(result.schema, 'storylines-ordinary-draft-diagnostics/1.0.0');
  assert.equal(result.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(result.candidate_source_audit_id, audit.candidate_source_audit_id);
  assert.equal(result.items.length, draft.proposals.length);
  for (const item of result.items) {
    assert.equal(item.qualification, 'UNQUALIFIED');
    assert.equal(item.stage, 'DRAFT');
    assert.equal(item.exception_state, 'FLAGGED');
    assert.ok(item.reason_codes.includes('CONCEPT_FIT_NOT_SUPPORTED'));
    assert.equal(item.selected_revision_id, snapshot.revisions.find(row => row.candidate_id === item.candidate_id
      && !row.prior_revision_id).revision_id);
  }
  assert.deepEqual({ snapshot, audit, draft }, before);
  assert.equal(saved.provider.callCount, calls);
  for (const forbidden of ['AUTO_CHECKED', 'ACCEPTED', 'publication', 'reviewer_id']) {
    assert.equal(JSON.stringify(result).includes(forbidden), false);
  }
});

test('no recorded audit issue still means an unqualified draft, not a human decision or coverage conclusion', async t => {
  const f = await fixture(t);
  supportedAudit(f.audit);
  const result = projectOrdinaryDraftDiagnostics(f);
  for (const item of result.items) {
    assert.deepEqual(item.reason_codes, []);
    assert.equal(item.exception_state, 'NONE_RECORDED');
    assert.equal(item.stage, 'DRAFT');
    assert.equal(item.qualification, 'UNQUALIFIED');
  }
  assert.deepEqual(Object.keys(result).sort(),
    ['schema', 'analysis_snapshot_id', 'candidate_source_audit_id', 'items'].sort());
});

test('default automation attaches to diagnostics without changing the legacy projection', async t => {
  const f = await fixture(t);
  const base = projectOrdinaryDraftDiagnostics(f);
  const before = structuredClone(base);
  const assessed = assessOrdinaryAutomation({ job: f.saved.job, snapshot: f.snapshot,
    audit: f.audit, draft: f.draft });
  const connected = attachOrdinaryAutomationAssessment(assessed.diagnostics, assessed.automation);
  assert.deepEqual(base, before);
  assert.equal(connected.schema, 'storylines-ordinary-draft-diagnostics/1.1.0');
  assert.deepEqual(connected.automation, assessed.automation);
  assert.deepEqual(connected.items, base.items);
  assert.throws(() => attachOrdinaryAutomationAssessment(base, { ...assessed.automation,
    assessments: assessed.automation.assessments.slice(1) }), /INVALID/);
});

test('later revision history keeps the displayed base and is never silently treated as audited', async t => {
  const f = await fixture(t);
  supportedAudit(f.audit);
  const base = f.snapshot.revisions[0];
  const body = { candidate_id: base.candidate_id, occurrence_id: base.occurrence_id,
    prior_revision_id: base.revision_id, proposed_value: { ...base.proposed_value, subject: 'Later clarification' } };
  const later = { revision_id: contentId('revision', body), ...body };
  f.snapshot.revisions.push(later);
  f.snapshot.analysis_snapshot_id = contentId('analysis-snapshot',
    Object.fromEntries(Object.entries(f.snapshot).filter(([key]) => key !== 'analysis_snapshot_id')));
  f.audit.base_analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
  f.audit.base_analysis_snapshot_digest = contentId('candidate-source-audit-base-snapshot', f.snapshot);
  resignAudit(f.audit);
  f.draft.analysis_snapshot_id = f.snapshot.analysis_snapshot_id;
  f.draft.proposals[0].revisions.push(structuredClone(later));
  const result = projectOrdinaryDraftDiagnostics(f);
  assert.equal(result.items[0].selected_revision_id, base.revision_id);
  assert.equal(result.items[0].exception_state, 'FLAGGED');
  assert.ok(result.items[0].reason_codes.includes('LATER_REVISIONS_NOT_DISPLAYED'));
  assert.deepEqual(f.draft.proposals[0].value, base.proposed_value);
});

test('changed display, wrong run, missing audit and mismatched audit profile cannot inherit a saved diagnostic', async t => {
  const original = await fixture(t);
  const changes = [
    f => { f.draft.proposals[0].value.subject = 'Edited outside the saved draft'; },
    f => { f.draft.read_scope.analysis_run_id = `analysis-run:${'f'.repeat(64)}`; },
    f => { f.draft.proposals[0].candidate_id = f.draft.proposals[1].candidate_id; },
    f => { f.audit = null; },
    f => { f.audit.schema = 'unsupported-audit/99.0.0'; resignAudit(f.audit); },
    f => { f.audit.audit_profile.version = '99.0.0'; resignAudit(f.audit); },
    f => { f.audit.base_analysis_snapshot_id = `analysis-snapshot:${'f'.repeat(64)}`; resignAudit(f.audit); }
  ];
  for (const change of changes) {
    const f = structuredClone({ snapshot: original.snapshot, audit: original.audit, draft: original.draft });
    change(f);
    assert.throws(() => projectOrdinaryDraftDiagnostics(f), /INVALID/);
  }
});

test('an unbound revision or duplicate assessment is refused rather than silently omitted', async t => {
  const original = await fixture(t);
  for (const variant of ['unbound-revision', 'duplicate-assessment', 'changed-base-record']) {
    const f = structuredClone({ snapshot: original.snapshot, audit: original.audit, draft: original.draft });
    if (variant === 'unbound-revision') {
      const body = { ...f.snapshot.revisions[0], candidate_id: `candidate:${'f'.repeat(64)}` };
      delete body.revision_id;
      f.snapshot.revisions.push({ revision_id: contentId('revision', body), ...body });
      rebindSnapshot(f);
    } else if (variant === 'duplicate-assessment') {
      f.audit.field_support_assessments.push(structuredClone(f.audit.field_support_assessments[0]));
      resignAudit(f.audit);
    } else {
      f.snapshot.revisions[0].producer_model_run_id = `model-run:${'f'.repeat(64)}`;
      f.draft.proposals[0].revisions[0] = structuredClone(f.snapshot.revisions[0]);
      rebindSnapshot(f);
    }
    assert.throws(() => projectOrdinaryDraftDiagnostics(f), /INVALID/, variant);
  }
});

test('a saved extraction warning is retained even when the original audit reports supported meaning', async t => {
  const f = await fixture(t);
  supportedAudit(f.audit);
  const candidate = f.snapshot.candidates[0];
  candidate.disposition = 'review_queue';
  candidate.disposition_reason = 'PROCESS_REFERENCE_UNRESOLVED';
  const base = f.snapshot.revisions[0];
  base.disposition = candidate.disposition;
  base.disposition_reason = candidate.disposition_reason;
  base.revision_id = createRevisionId(candidate, base.occurrence_id);
  f.audit.candidates = structuredClone(f.snapshot.candidates);
  f.draft.proposals[0].revisions = [structuredClone(base)];
  f.draft.proposals[0].disposition = candidate.disposition;
  rebindSnapshot(f);
  const result = projectOrdinaryDraftDiagnostics(f);
  assert.ok(result.items[0].reason_codes.includes('ORIGINAL_EXTRACTION_FINDING'));
  assert.equal(result.items[0].exception_state, 'FLAGGED');
  assert.equal(result.items[0].qualification, 'UNQUALIFIED');
});

test('competing later leaves retain the base display and broken parent links are refused', async t => {
  const f = await fixture(t);
  supportedAudit(f.audit);
  const base = f.snapshot.revisions[0];
  const later = ['First clarification', 'Different clarification'].map(subject => {
    const body = { candidate_id: base.candidate_id, occurrence_id: base.occurrence_id,
      prior_revision_id: base.revision_id, proposed_value: { ...base.proposed_value, subject } };
    return { revision_id: contentId('revision', body), ...body };
  });
  f.snapshot.revisions.push(...later);
  f.draft.proposals[0].revisions.push(...structuredClone(later));
  rebindSnapshot(f);
  const result = projectOrdinaryDraftDiagnostics(f);
  assert.equal(result.items[0].selected_revision_id, base.revision_id);
  assert.ok(result.items[0].reason_codes.includes('COMPETING_REVISIONS'));
  assert.ok(result.items[0].reason_codes.includes('LATER_REVISIONS_NOT_DISPLAYED'));
  assert.equal(result.items[0].reason_codes.includes('CURRENT_REFERENCE_FINDING'), false);
  const mergedBody = { candidate_id: base.candidate_id, occurrence_id: base.occurrence_id,
    prior_revision_ids: later.map(row => row.revision_id).sort(),
    proposed_value: structuredClone(later[0].proposed_value) };
  const merged = { revision_id: contentId('revision', mergedBody), ...mergedBody };
  f.snapshot.revisions.push(merged);
  f.draft.proposals[0].revisions.push(structuredClone(merged));
  rebindSnapshot(f);
  const mergedResult = projectOrdinaryDraftDiagnostics(f);
  assert.equal(mergedResult.items[0].reason_codes.includes('COMPETING_REVISIONS'), false);
  assert.ok(mergedResult.items[0].reason_codes.includes('LATER_REVISIONS_NOT_DISPLAYED'));
  assert.deepEqual(assertOrdinaryDraftDiagnostics(mergedResult, f.draft), mergedResult);
  const broken = f.snapshot.revisions.at(-1);
  broken.prior_revision_id = f.snapshot.revisions[1].revision_id;
  broken.revision_id = contentId('revision', Object.fromEntries(Object.entries(broken)
    .filter(([key]) => key !== 'revision_id')));
  f.draft.proposals[0].revisions[f.draft.proposals[0].revisions.length - 1] = structuredClone(broken);
  rebindSnapshot(f);
  assert.throws(() => projectOrdinaryDraftDiagnostics(f), /INVALID/);
});
