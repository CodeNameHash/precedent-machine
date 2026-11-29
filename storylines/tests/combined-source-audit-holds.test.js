'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createSavedStorylineReadScopeReader } = require('../lib/server/storyline-read-scope');
const { projectOrdinaryChronologicalAccount } = require('../lib/client/ordinary-chronological-account');
const { createCombinedFactAccount } = require('../lib/server/combined-fact-account');
const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareSavedSourceAuditHolds, originalFactIssues, originalValueAuditStates } = require('../lib/server/combined-source-audit-holds');
const { contentId } = require('../lib/storylines/phase0-analysis');

test('original audit findings cannot assess a later selected value or a different producer revision', () => {
  const candidate = { value: { subject: 'Original source wording' }, producer_model_run_id: 'original' };
  const finding = { evidence_state: 'PARTIAL', concept_fit: { state: 'UNSUPPORTED' } };
  const unknown = { original_value_selected: false, evidence_state: 'NOT_CHECKED', concept_fit_state: 'NOT_CHECKED' };
  assert.deepEqual(originalValueAuditStates(candidate, { producer_model_run_id: 'later' },
    { subject: 'Later clarified wording' }, finding), unknown);
  assert.deepEqual(originalValueAuditStates(candidate, { producer_model_run_id: 'original' },
    { subject: 'Changed value despite same producer' }, finding), unknown);
  assert.deepEqual(originalValueAuditStates(candidate, { producer_model_run_id: 'later' }, candidate.value, finding), unknown);
  assert.deepEqual(originalValueAuditStates(candidate, { producer_model_run_id: 'original' }, candidate.value, finding),
    { original_value_selected: true, evidence_state: 'PARTIAL', concept_fit_state: 'UNSUPPORTED' });
});

test('invalid proposed repairs do not hold original facts or their dependants', () => {
  const projection = {
    candidate_issues: [
      { candidate_id: 'repair-only', issue_codes: ['SOURCE_AUDIT_PROPOSAL_INVALID'] },
      { candidate_id: 'partial', issue_codes: ['FIELD_SUPPORT_INCOMPLETE', 'SOURCE_AUDIT_PROPOSAL_INVALID'] }
    ],
    dependency_issues: [
      { candidate_id: 'repair-child', depends_on_candidate_id: 'repair-only' },
      { candidate_id: 'grandchild', depends_on_candidate_id: 'child' },
      { candidate_id: 'child', depends_on_candidate_id: 'partial' },
      { candidate_id: 'cycle-a', depends_on_candidate_id: 'cycle-b' },
      { candidate_id: 'cycle-b', depends_on_candidate_id: 'cycle-a' }
    ]
  };
  const before = JSON.stringify(projection), result = originalFactIssues(projection);
  assert.deepEqual(result.direct.get('repair-only'), []);
  assert.deepEqual(result.direct.get('partial'), ['FIELD_SUPPORT_INCOMPLETE']);
  assert.deepEqual(result.dependencies.map(x => x.candidate_id), ['grandchild', 'child']);
  assert.equal(JSON.stringify(projection), before);
});

async function fixture(t, findingFactory) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { sourceAuditFindingFactory: findingFactory });
  const directory = saved.sourceDirectory;
  const snapshot = createFilePhase1AStore({ directory: directory + '/analysis', readOnly: true }).getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const reader = createSavedStorylineReadScopeReader({ directory, reviewStore: { readByStorylineReleaseId: async () => null } });
  const read_scope = await reader.read({ analysis_run_id: snapshot.analysis_run_id });
  const source_account = projectOrdinaryChronologicalAccount(read_scope);
  const fact_account = createCombinedFactAccount({ snapshot, read_scope, ordered_background_directory: directory,
    canonical_bytes: loadLocalSourceBundle({ directory }).readCanonicalBytes(),
    evidence_catalog: await reader.readAllEvidence({ analysis_run_id: snapshot.analysis_run_id }, { before_bytes: 0, after_bytes: 0 }) });
  return { directory, snapshot, source_account, fact_account, sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
}

test('verified source uncertainty produces exact record holds without positive support or acceptance', async t => {
  const input = await fixture(t), before = JSON.stringify(input);
  const receipt = prepareSavedSourceAuditHolds(input);
  assert.equal(receipt.model_assessments.length, input.fact_account.records.length);
  assert(receipt.model_assessments.every(a => a.state === 'UNRESOLVED' && a.issue_codes.includes('CONCEPT_FIT_UNCERTAIN')));
  assert(receipt.observations.every(a => a.evidence_state === 'SUPPORTED' && a.concept_fit_state === 'UNCERTAIN'));
  assert.equal(receipt.fact_acceptance, false);
  assert.equal(receipt.provider_calls, 0);
  assert.equal(JSON.stringify(input), before);
});

test('supported concept and fields do not create a blanket model-supported status', async t => {
  const input = await fixture(t, f => ({ ...f, concept_fit: { ...f.concept_fit, state: 'SUPPORTED' } }));
  const receipt = prepareSavedSourceAuditHolds(input);
  assert.deepEqual(receipt.model_assessments, []);
  assert(input.fact_account.records.every(r => r.checks.model.state === 'NOT_CHECKED'));
  assert(receipt.observations.every(r => r.positive_support_inferred === false));
});

test('unsupported classification is separate from field support and stale selected revisions refuse', async t => {
  const input = await fixture(t, f => ({ ...f, concept_fit: { ...f.concept_fit, state: 'UNSUPPORTED' } }));
  const receipt = prepareSavedSourceAuditHolds(input);
  assert(receipt.model_assessments.every(a => a.state === 'CONFLICTING'));
  assert(receipt.observations.every(a => a.evidence_state === 'SUPPORTED'));
  for (const mutate of [
    x => { x.fact_account.records[0].record_ref.selected_revision_id = 'foreign'; },
    x => { x.fact_account.records[0].record.value.subject = 'changed'; },
    x => { x.fact_account.source_binding.analysis_snapshot_id = 'foreign'; }
  ]) {
    const changed = structuredClone(input); mutate(changed);
    const { account_id, ...body } = changed.fact_account;
    changed.fact_account.account_id = contentId('combined-fact-account', body);
    assert.throws(() => prepareSavedSourceAuditHolds(changed), /COMBINED_SOURCE_AUDIT_HOLD_BINDING_INVALID/);
  }
});
