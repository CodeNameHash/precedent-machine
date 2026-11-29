'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { prepareSelectedReviewBatch } = require('../lib/storylines/ordinary-selected-review-batch');
const { createReviewWorkflow } = require('../lib/storylines/phase1b-review');
const { createMemoryPhase1BStore } = require('../lib/storylines/phase1b-store');
const { attachOrdinaryAutomationAssessment }
  = require('../lib/storylines/ordinary-draft-diagnostics');
const { assessOrdinaryAutomation }
  = require('../lib/storylines/ordinary-automation-assessment');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/server/ordinary-analysis-profile-resolver');
const { prepareOrdinaryAnalysisResultPackage }
  = require('../lib/server/ordinary-analysis-result-package');
const { reopenOrdinaryAnalysisResultPackageWithArtifact }
  = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisResultRuntime }
  = require('../lib/server/ordinary-analysis-result-runtime');
const { createSavedStorylineReadScopeReader }
  = require('../lib/server/storyline-read-scope');
const { readSavedCandidateSourceAudit }
  = require('../lib/server/phase1c-saved-source-audit');

const preview = {
  VERCEL_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-preview-service-key'
};

async function setup(t, { selectionKey, assessmentPartition = null,
  sourceAuditProfile = PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  includeVerifiedArtifact = false, verifiedArtifactFactory = null,
  backgroundScopeProjector = null } = {}) {
  const saved = await createOrdinaryAnalysisResultFixture(t, { assessmentPartition,
    sourceAuditProfile });
  if (selectionKey) {
    saved.job.request.public.selection_key = selectionKey;
    saved.job.ordinary_analysis_job_id = contentId('ordinary-analysis-job', saved.job.request);
  }
  const packageDirectory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: packageDirectory,
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile });
  const verifiedArtifact = verifiedArtifactFactory ? verifiedArtifactFactory(saved) : (includeVerifiedArtifact
    ? (await reopenOrdinaryAnalysisResultPackageWithArtifact({ job: saved.job,
      directory: packageDirectory, receipt, extractionProfile: DISCLOSURE_PROCESS_PROFILE,
      sourceAuditProfile })).verified_artifact : null);
  let currentJob = structuredClone(saved.job);
  let releases = 0;
  let deliveryOpens = 0;
  let delivered = true;
  let openedAnalysisRunId = saved.job.outcome.analysis_run_id;
  let openedAnalysisSnapshotId = saved.job.outcome.analysis_snapshot_id;
  let openedCandidateSourceAuditId = saved.job.outcome.candidate_source_audit_id;
  let reviewEntry = null;
  const client = {
    async rpc(name, input) {
      assert.equal(name, 'storyline_review_workspace_by_release');
      const release = reviewEntry?.state.releases?.[input.p_storyline_release_id];
      return { data: release ? [{ analysis_snapshot_id: reviewEntry.analysis_snapshot_id,
        version: reviewEntry.version, state: structuredClone(reviewEntry.state) }] : [], error: null };
    },
    from(name) {
      assert.equal(name, 'storyline_analysis_jobs');
      let selectedId;
      return { select() { return this; },
        eq(field, value) { assert.equal(field, 'ordinary_analysis_job_id'); selectedId = value; return this; },
        async maybeSingle() {
          if (!currentJob || selectedId !== currentJob.ordinary_analysis_job_id) {
            return { data: null, error: null };
          }
          const { schema, ...row } = structuredClone(currentJob);
          return { data: { schema_version: schema, ...row }, error: null };
        } };
    },
    storage: { async getBucket() { throw new Error('delivery test seam must not use storage'); },
      from() { return { async download() {}, async upload() {} }; } }
  };
  const env = { ...preview, STORYLINES_ANALYSIS_RESULT_CACHE_DIR: cacheDirectory };
  const clientCalls = [];
  const runtime = createOrdinaryAnalysisResultRuntime({ env,
    ...(backgroundScopeProjector ? { backgroundScopeProjector } : {}),
    clientFactory(url, key, options) {
      clientCalls.push({ url, key, options: structuredClone(options) });
      assert.equal(url, preview.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
      assert.equal(key, preview.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
      assert.deepEqual(options,
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      return client;
    },
    deliveryFactory({ storage, cacheDirectory: selectedCache }) {
      assert.equal(typeof storage.read, 'function');
      assert.equal(typeof storage.put, 'function');
      assert.equal(selectedCache, cacheDirectory);
      return { async open(input) {
        deliveryOpens++;
        assert.equal(input.job.ordinary_analysis_job_id, saved.job.ordinary_analysis_job_id);
        assert.deepEqual(input.extractionProfile, DISCLOSURE_PROCESS_PROFILE);
        assert.deepEqual(input.sourceAuditProfile, sourceAuditProfile);
        if (!delivered) return null;
        return { receipt, directory: packageDirectory,
          analysis_run_id: openedAnalysisRunId,
          analysis_snapshot_id: openedAnalysisSnapshotId,
          candidate_source_audit_id: openedCandidateSourceAuditId,
          source_bundle_id: saved.job.request.binding.source_bundle_id,
          ...(verifiedArtifact ? { verified_artifact: verifiedArtifact } : {}),
          release() { releases++; } };
      } };
    } });
  return { saved, runtime, packageDirectory, receipt, clientCalls,
    get currentJob() { return currentJob; },
    set currentJob(value) { currentJob = value; },
    get releases() { return releases; }, get deliveryOpens() { return deliveryOpens; },
    set delivered(value) { delivered = value; },
    set openedAnalysisRunId(value) { openedAnalysisRunId = value; },
    set openedAnalysisSnapshotId(value) { openedAnalysisSnapshotId = value; },
    set openedCandidateSourceAuditId(value) { openedCandidateSourceAuditId = value; },
    set reviewEntry(value) { reviewEntry = value; } };
}

async function publishOneSelectedFact(f) {
  const snapshot = createFilePhase1AStore({ directory: path.join(f.packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(f.saved.job.outcome.analysis_snapshot_id);
  const loadedAudit = readSavedCandidateSourceAudit({ snapshot, directory: f.packageDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const draft = await createSavedStorylineReadScopeReader({ directory: f.packageDirectory,
    reviewStore: { readByStorylineReleaseId: async () => null } })
    .read({ analysis_run_id: f.saved.job.outcome.analysis_run_id });
  const candidate = snapshot.candidates[0];
  const batch = prepareSelectedReviewBatch({ snapshot, job: f.currentJob, receipt: f.receipt,
    audit: loadedAudit.audit, draft, mode: 'CALIBRATION', assessment_partition: 'DEVELOPMENT',
    selected_candidate_ids: [candidate.candidate_id],
    request_id: '11111111-1111-4111-8111-111111111111', reviewer_id: 'lawyer-ben',
    created_at: '2026-09-06T11:00:00.000Z' });
  const store = createMemoryPhase1BStore();
  await store.appendSelectedReviewBatch({ snapshot, batch });
  const review = createReviewWorkflow({ store, clock: () => '2026-09-06T11:05:00.000Z' });
  const selected = await review.getSelectedReviewBatch({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id, reviewer_id: 'lawyer-ben' });
  const item = selected.items[0];
  const overlay = await review.appendSelectedBatchDecision({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    candidate_id: candidate.candidate_id,
    decision_request_id: '22222222-2222-4222-8222-222222222222',
    expected_displayed_revision_id: item.current_displayed_revision_id,
    expected_displayed_value_id: item.current_displayed_value_id,
    expected_overlay_head_id: null, decision: 'ACCEPT',
    reason: 'Checked against the exact cited source.', reviewer_id: 'lawyer-ben' });
  const summary = await review.getSelectedPublicationSummary({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id, reviewer_id: 'lawyer-ben' });
  const published = await review.publishSelectedReviewedVersion({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    selected_review_batch_id: batch.selected_review_batch_id,
    publication_confirmation_id: summary.publication_confirmation_id,
    expected_store_version: summary.expected_store_version,
    expected_overlay_head_id: overlay.review_overlay_id,
    expected_active_release_id: null, reviewer_id: 'lawyer-ben' });
  const entry = await store.readVersioned(snapshot.analysis_snapshot_id);
  return { published, entry: { analysis_snapshot_id: snapshot.analysis_snapshot_id, ...entry } };
}

test('READY job resolves fixed profiles and returns only its verified draft projection', async t => {
  const f = await setup(t);
  const result = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  assert.equal(result.state, 'READY');
  assert.equal(result.ordinary_analysis_job_id, f.saved.job.ordinary_analysis_job_id);
  assert.equal(result.analysis_run_id, f.saved.job.outcome.analysis_run_id);
  assert.equal(result.analysis_snapshot_id, f.saved.job.outcome.analysis_snapshot_id);
  assert.equal(result.result.read_scope.analysis_run_id, f.saved.job.outcome.analysis_run_id);
  assert.equal(result.result.proposals.length > 0, true);
  assert.equal(result.result.diagnostics.schema, 'storylines-ordinary-draft-diagnostics/1.1.0');
  assert.equal(result.result.diagnostics.automation.policy.qualification_state, 'UNQUALIFIED');
  assert.deepEqual(result.result.diagnostics.automation.eligible_revision_ids, []);
  assert.equal(result.result.diagnostics.automation.assessments.length,
    result.result.proposals.length);
  assert.ok(result.result.diagnostics.automation.assessments.every(row =>
    row.outcome === 'EXCLUDED' && row.reason_codes.includes('NO_QUALIFIED_POLICY')));
  assert.equal(f.releases, 1);
  assert.equal(f.deliveryOpens, 1);
  assert.equal(f.clientCalls.length, 3);
  const serialised = JSON.stringify(result);
  for (const privateName of ['receipt_id', 'request_binding', 'source_bundle_id',
    'provider_settings_digest', 'test-only-preview-service-key', f.saved.root, 'model_runs']) {
    assert.equal(serialised.includes(privateName), false, privateName);
  }
});

test('READY job returns one exact read-only inspection issue detail', async t => {
  const f = await setup(t, { includeVerifiedArtifact: true });
  const snapshot = createFilePhase1AStore({ directory: path.join(f.packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(f.saved.job.outcome.analysis_snapshot_id);
  const candidate = snapshot.candidates[0];
  const revision = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && !Object.hasOwn(row, 'prior_revision_id') && !Object.hasOwn(row, 'prior_revision_ids'));
  const input = { job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_source_audit_id: f.saved.job.outcome.candidate_source_audit_id,
    candidate_id: candidate.candidate_id, revision_id: revision.revision_id,
    occurrence_id: revision.occurrence_id };
  const result = await f.runtime.readInspectionIssue(input);
  assert.equal(result.state, 'READY');
  assert.equal(result.analysis_run_id, snapshot.analysis_run_id);
  assert.equal(result.result.candidate_id, candidate.candidate_id);
  assert.equal(result.result.revision_id, revision.revision_id);
  assert.equal(result.result.source_audit.concept_fit.reason,
    'Synthetic package fixture. No semantic conclusion is claimed.');
  assert.equal(f.releases, 1);
  assert.equal(JSON.stringify(result).includes('model_runs'), false);
  await assert.rejects(f.runtime.readInspectionIssue({ ...input,
    candidate_source_audit_id: `candidate-source-audit:${'f'.repeat(64)}` }),
  /ORDINARY_ANALYSIS_RESULT_RUNTIME_ISSUE_BINDING_MISMATCH/);
  assert.equal(f.releases, 2);
  await assert.rejects(f.runtime.readInspectionIssue({ ...input, occurrence_id: 'bad' }),
  /ORDINARY_ANALYSIS_RESULT_RUNTIME_INPUT_INVALID/);
  for (const key of Object.keys(input)) {
    await assert.rejects(f.runtime.readInspectionIssue({ ...input, [key]: [input[key]] }),
      /ORDINARY_ANALYSIS_RESULT_RUNTIME_INPUT_INVALID/);
  }
  assert.equal(f.deliveryOpens, 2);
});

test('READY job returns bounded Background source metadata without a draft-page scan', async t => {
  let allowedCandidateId = null;
  const f = await setup(t, { includeVerifiedArtifact: true,
    backgroundScopeProjector({ analysis_snapshot: snapshot }) {
      return { background_candidate_ids: [allowedCandidateId
        || snapshot.candidates[0].candidate_id] };
    } });
  const snapshot = createFilePhase1AStore({ directory: path.join(f.packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(f.saved.job.outcome.analysis_snapshot_id);
  const candidate = snapshot.candidates[0];
  allowedCandidateId = candidate.candidate_id;
  const revision = snapshot.revisions.find(row => row.candidate_id === candidate.candidate_id
    && !Object.hasOwn(row, 'prior_revision_id') && !Object.hasOwn(row, 'prior_revision_ids'));
  const input = { job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: candidate.candidate_id,
    revision_id: revision.revision_id, occurrence_id: revision.occurrence_id };
  const result = await f.runtime.readInspectionIssueSourceMetadata(input);
  assert.equal(result.state, 'READY');
  assert.equal(result.result.schema, 'storylines-ordinary-source-metadata/1.0.0');
  assert.equal(result.result.candidate_source_audit_id,
    f.saved.job.outcome.candidate_source_audit_id);
  assert.equal(result.result.primary_evidence_span_id, candidate.evidence.evidence_span_id);
  assert.ok(result.result.field_support.flatMap(row => row.evidence_items).every(item =>
    item.document_id === candidate.document_id && Number.isSafeInteger(item.start_byte)
      && Number.isSafeInteger(item.end_byte) && /^[a-f0-9]{64}$/.test(item.quotation_sha256)));
  assert.equal(f.releases, 1);
  assert.equal(f.deliveryOpens, 1);

  await assert.rejects(f.runtime.readInspectionIssueSourceMetadata({ ...input,
    candidate_id: `candidate:${'f'.repeat(64)}` }),
  /ORDINARY_ANALYSIS_RESULT_RUNTIME_ISSUE_SCOPE_INVALID/);
  await assert.rejects(f.runtime.readInspectionIssueSourceMetadata({ ...input,
    occurrence_id: 'bad' }), /ORDINARY_ANALYSIS_RESULT_RUNTIME_INPUT_INVALID/);
  assert.equal(f.deliveryOpens, 2);
});

test('shared READY projection matches the legacy package fallback without reopening analysis files', async t => {
  const legacy = await setup(t);
  const shared = await setup(t, { includeVerifiedArtifact: true });
  const expected = await legacy.runtime.read({ job_id: legacy.saved.job.ordinary_analysis_job_id });
  const analysisDirectory = path.join(shared.packageDirectory, 'analysis');
  const hiddenDirectory = path.join(shared.packageDirectory, 'analysis-hidden');
  fs.renameSync(analysisDirectory, hiddenDirectory);
  try {
    const actual = await shared.runtime.read({ job_id: shared.saved.job.ordinary_analysis_job_id });
    assert.deepEqual(actual, expected);
  } finally { fs.renameSync(hiddenDirectory, analysisDirectory); }
});

test('draft projection reuse is defensive, concurrent and bound to the fresh job identity', async t => {
  const f = await setup(t);
  const input = { job_id: f.saved.job.ordinary_analysis_job_id };
  const [first, concurrent] = await Promise.all([f.runtime.read(input), f.runtime.read(input)]);
  assert.deepEqual(concurrent, first);
  assert.equal(f.deliveryOpens, 2);
  first.result.proposals[0].value = { changed: true };
  const cached = await f.runtime.read(input);
  assert.notDeepEqual(cached.result.proposals[0].value, { changed: true });
  assert.equal(f.deliveryOpens, 3);

  f.currentJob = { ...f.currentJob, status: 'PAUSED', outcome: {
    code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
    total_source_units: f.currentJob.outcome.total_source_units } };
  const pending = await f.runtime.read(input);
  assert.equal(pending.state, 'PENDING');
  assert.equal(f.deliveryOpens, 3);

  f.currentJob = structuredClone(f.saved.job);
  const analysisDirectory = path.join(f.packageDirectory, 'analysis');
  const hiddenDirectory = path.join(f.packageDirectory, 'analysis-hidden');
  fs.renameSync(analysisDirectory, hiddenDirectory);
  try {
    assert.equal((await f.runtime.read(input)).state, 'READY');
    f.currentJob = { ...f.currentJob, version: f.currentJob.version + 1 };
    await assert.rejects(f.runtime.read(input), /UNSAFE|INVALID/);
  } finally { fs.renameSync(hiddenDirectory, analysisDirectory); }
});

test('READY job projects diagnostics with the exact saved six-candidate audit profile', async t => {
  const f = await setup(t, { sourceAuditProfile: BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE });
  const result = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  assert.equal(result.state, 'READY');
  assert.equal(result.result.diagnostics.schema, 'storylines-ordinary-draft-diagnostics/1.1.0');
  assert.equal(result.result.diagnostics.automation.assessments.length,
    result.result.proposals.length);
});

test('cold reads reproduce the same unqualified policy and assessment identities without a model call', async t => {
  const f = await setup(t);
  const calls = f.saved.provider.callCount;
  const first = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  const second = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  assert.deepEqual(second.result.diagnostics.automation, first.result.diagnostics.automation);
  assert.deepEqual(second.result.facts, []);
  assert.equal(f.saved.provider.callCount, calls);
});

test('exact evidence read stays inside the job draft and releases on success or refusal', async t => {
  const f = await setup(t);
  const draft = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id });
  const evidenceId = draft.result.evidence_span_ids[0];
  const evidence = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    evidence_span_id: evidenceId });
  assert.equal(evidence.state, 'READY');
  assert.equal(evidence.result.evidence_span_id, evidenceId);
  assert.equal(evidence.result.read_scope.analysis_run_id, f.saved.job.outcome.analysis_run_id);
  await assert.rejects(f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    evidence_span_id: `evidence-span:${'f'.repeat(64)}` }), /READ_SCOPE_EVIDENCE_NOT_ALLOWED/);
  assert.equal(f.releases, 3);
});

test('reviewed release and its evidence reopen read-only only for the job snapshot', async t => {
  const f = await setup(t, { assessmentPartition: 'DEVELOPMENT' });
  const { published, entry } = await publishOneSelectedFact(f);
  f.reviewEntry = entry;
  const release = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: published.storyline_release_id });
  assert.equal(release.state, 'READY');
  assert.deepEqual(release.result.read_scope,
    { storyline_release_id: published.storyline_release_id });
  assert.equal(release.result.scope_kind, 'STORYLINE_RELEASE');
  assert.equal(release.result.release.storyline_release_id, published.storyline_release_id);
  assert.equal(release.result.facts.length, 1);
  assert.deepEqual(release.result.proposals, []);
  assert.equal(Object.hasOwn(release.result, 'diagnostics'), false);
  const evidenceId = release.result.facts[0].evidence_span_ids[0];
  const evidence = await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: published.storyline_release_id, evidence_span_id: evidenceId });
  assert.deepEqual(evidence.result.read_scope,
    { storyline_release_id: published.storyline_release_id });
  assert.equal(evidence.result.evidence_span_id, evidenceId);
  f.reviewEntry = { ...entry, analysis_snapshot_id: `analysis-snapshot:${'f'.repeat(64)}` };
  await assert.rejects(f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id,
    storyline_release_id: published.storyline_release_id }), /RELEASE_SNAPSHOT_MISMATCH/);
  assert.equal(f.releases, 3);
});

test('dynamic intake result reopens its delivered draft and exact evidence without a catalogue or promotion', async t => {
  const selectionKey = `intake/${'a'.repeat(64)}`;
  const f = await setup(t, { selectionKey });
  const callsBeforeRead = f.saved.provider.callCount;
  assert.equal(f.currentJob.request.public.selection_key, selectionKey);

  const draft = await f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id });
  const evidenceId = draft.result.proposals[0].evidence_span_ids[0];
  const evidence = await f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id,
    evidence_span_id: evidenceId });

  assert.equal(draft.state, 'READY');
  assert.equal(draft.result.scope_kind, 'ANALYSIS_RUN');
  assert.equal(draft.result.release, null);
  assert.deepEqual(draft.result.facts, []);
  assert.equal(draft.result.proposals.length > 0, true);
  assert.equal(draft.result.proposals.every(proposal => proposal.review_state === 'PROPOSED'), true);
  assert.equal(JSON.stringify(draft).includes('AUTO_CHECKED'), false);
  assert.equal(evidence.result.evidence_span_id, evidenceId);
  assert.equal(evidence.result.read_scope.analysis_run_id, draft.analysis_run_id);
  assert.equal(Buffer.byteLength(evidence.result.quotation),
    evidence.result.end_byte - evidence.result.start_byte);
  const contextBytes = Buffer.from(evidence.result.context_text);
  const quotationOffset = evidence.result.start_byte - evidence.result.context_start_byte;
  assert.equal(contextBytes.subarray(quotationOffset,
    quotationOffset + Buffer.byteLength(evidence.result.quotation)).toString(),
  evidence.result.quotation);
  assert.equal(f.saved.provider.callCount, callsBeforeRead);
  assert.equal(f.deliveryOpens, 2);
  assert.equal(f.releases, 2);
});

test('READY draft adds diagnostics rebuilt from its exact saved snapshot and audit', async t => {
  const f = await setup(t);
  const callsBeforeRead = f.saved.provider.callCount;
  const ready = await f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id });
  const snapshot = createFilePhase1AStore({ directory: path.join(f.packageDirectory, 'analysis'),
    readOnly: true }).getSnapshot(f.currentJob.outcome.analysis_snapshot_id);
  const audit = readSavedCandidateSourceAudit({ snapshot, directory: f.packageDirectory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).audit;
  const draft = structuredClone(ready.result);
  delete draft.diagnostics;
  const assessed = assessOrdinaryAutomation({ job: f.currentJob, snapshot, audit, draft });
  const expected = attachOrdinaryAutomationAssessment(assessed.diagnostics, assessed.automation);

  assert.deepEqual(ready.result.diagnostics, expected);
  assert.equal(ready.result.diagnostics.items.length, ready.result.proposals.length);
  for (const item of ready.result.diagnostics.items) {
    assert.equal(item.stage, 'DRAFT');
    assert.equal(item.qualification, 'UNQUALIFIED');
    assert.equal(item.exception_state, 'FLAGGED');
    assert.ok(item.reason_codes.includes('CONCEPT_FIT_NOT_SUPPORTED'));
  }
  const evidence = await f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id,
    evidence_span_id: ready.result.proposals[0].evidence_span_ids[0] });
  assert.equal(Object.hasOwn(evidence.result, 'diagnostics'), false);
  assert.equal(f.saved.provider.callCount, callsBeforeRead);
  assert.equal(f.releases, 2);
});

test('diagnostics refuse wrong saved bindings and release every opened package', async t => {
  async function refuseDraft(f) {
    await assert.rejects(f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id }),
      /RESULT_RUNTIME_/);
    assert.equal(f.releases, 1);
  }
  await t.test('audit id', async child => {
    const f = await setup(child);
    const wrong = `candidate-source-audit:${'f'.repeat(64)}`;
    f.currentJob = { ...f.currentJob,
      outcome: { ...f.currentJob.outcome, candidate_source_audit_id: wrong } };
    f.openedCandidateSourceAuditId = wrong;
    await refuseDraft(f);
  });
  await t.test('audit profile', async child => {
    const f = await setup(child);
    const file = path.join(f.packageDirectory, 'analysis/candidate-source-audit.json');
    const saved = JSON.parse(fs.readFileSync(file));
    Object.values(saved.audits)[0].audit_profile.version = '99.0.0';
    fs.writeFileSync(file, JSON.stringify(saved));
    await refuseDraft(f);
  });
  await t.test('foreign snapshot', async child => {
    const f = await setup(child);
    const wrong = `analysis-snapshot:${'f'.repeat(64)}`;
    f.currentJob = { ...f.currentJob,
      outcome: { ...f.currentJob.outcome, analysis_snapshot_id: wrong } };
    f.openedAnalysisSnapshotId = wrong;
    await refuseDraft(f);
  });
});

test('missing, unfinished and undelivered jobs return explicit non-ready states without source reads', async t => {
  const f = await setup(t);
  const missing = await f.runtime.read({ job_id: `ordinary-analysis-job:${'f'.repeat(64)}` });
  assert.deepEqual(missing, { state: 'NOT_FOUND' });
  f.currentJob = { ...f.saved.job, status: 'PAUSED', version: 4,
    outcome: { code: 'ORDINARY_ANALYSIS_CLEAN_PAUSE', completed_source_units: 1,
      total_source_units: f.saved.job.outcome.total_source_units } };
  assert.deepEqual(await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id }), {
    state: 'PENDING', ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_status: 'PAUSED', reason: 'ANALYSIS_NOT_READY' });
  assert.equal(f.deliveryOpens, 0);
  f.currentJob = structuredClone(f.saved.job);
  f.delivered = false;
  assert.deepEqual(await f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id }), {
    state: 'PENDING', ordinary_analysis_job_id: f.saved.job.ordinary_analysis_job_id,
    analysis_status: 'READY', reason: 'RESULT_NOT_DELIVERED' });
  assert.equal(f.releases, 0);
});

test('wrong saved profile binding fails before delivery and arbitrary clients are not accepted', async t => {
  const f = await setup(t);
  await assert.rejects(f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id,
    storyline_release_id: 'bad' }), /RESULT_RUNTIME_INPUT_INVALID/);
  await assert.rejects(f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id,
    storyline_release_id: `storyline-release:${'f'.repeat(64)}`, reviewer_id: 'attacker' }),
  /RESULT_RUNTIME_INPUT_INVALID/);
  assert.equal(f.deliveryOpens, 0);
  f.currentJob = structuredClone(f.saved.job);
  f.currentJob.request.binding.extraction_profile_identity.digest = 'f'.repeat(64);
  f.currentJob.ordinary_analysis_job_id = contentId('ordinary-analysis-job', f.currentJob.request);
  await assert.rejects(f.runtime.read({ job_id: f.currentJob.ordinary_analysis_job_id }),
    /RESULT_RUNTIME_PROFILE_UNSUPPORTED/);
  assert.equal(f.deliveryOpens, 0);
  assert.throws(() => createOrdinaryAnalysisResultRuntime({ env: {
    ...preview, STORYLINES_ANALYSIS_RESULT_CACHE_DIR: f.saved.root }, client: {} }),
  /RESULT_RUNTIME_CONFIG_INVALID/);
  assert.throws(() => createOrdinaryAnalysisResultRuntime({ env: {
    ...preview, VERCEL_ENV: 'production', STORYLINES_ANALYSIS_RESULT_CACHE_DIR: f.saved.root } }),
  /PRODUCTION_FORBIDDEN/);
});

test('a delivered package with a wrong identity is still released', async t => {
  const f = await setup(t);
  f.openedAnalysisRunId = `analysis-run:${'f'.repeat(64)}`;
  await assert.rejects(f.runtime.read({ job_id: f.saved.job.ordinary_analysis_job_id }),
    /RESULT_RUNTIME_DELIVERY_INVALID/);
  assert.equal(f.releases, 1);
});

test('Background scope is derived once from the verified package snapshot without evidence reads', async t => {
  let artifact;
  const f = await setup(t, { verifiedArtifactFactory(saved) {
    const documentId = 'a'.repeat(64);
    const range = { range_id: `structural-range:${'b'.repeat(64)}`, range_key: 'BACKGROUND',
      scope_role: 'BACKGROUND', start_byte: 100, end_byte: 200, text_sha256: 'c'.repeat(64) };
    const sourceUnitId = `source-unit:${'d'.repeat(64)}`;
    artifact = { snapshot: { analysis_snapshot_id: saved.job.outcome.analysis_snapshot_id,
      analysis_run_id: saved.job.outcome.analysis_run_id, transaction_id: 'e'.repeat(64),
      source_scope: { state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES',
        whole_filing_complete: false, document_id: documentId,
        selected_source_unit_ids: [sourceUnitId], selected_ranges: [range] },
      section_manifest: { section_manifest_id: `ordered-section-manifest:${'f'.repeat(64)}`,
        document_id: documentId, source_scope: { state: 'SELECTED_RANGES_ONLY',
          whole_document_complete: false, selected_range_ids: [range.range_id],
          excluded_range_ids: [] }, ranges: [range], unit_provenance: [{
          source_unit_id: sourceUnitId, range_ref: { range_id: range.range_id,
            range_key: range.range_key, scope_role: range.scope_role } }] },
      candidates: [{ candidate_id: `candidate:${'1'.repeat(64)}`, document_id: documentId,
        source_unit_id: sourceUnitId }] } };
    return artifact;
  } });
  const result = await f.runtime.readBackgroundRecordScope({
    job_id: f.saved.job.ordinary_analysis_job_id });
  assert.equal(result.state, 'READY');
  assert.equal(result.result.candidate_counts.background, 1);
  assert.equal(result.result.background_range.start_byte, 100);
  artifact.snapshot.candidates.push(structuredClone(artifact.snapshot.candidates[0]));
  assert.deepEqual(await f.runtime.readBackgroundRecordScope({
    job_id: f.saved.job.ordinary_analysis_job_id }), result);
  assert.equal(f.deliveryOpens, 2);
  assert.equal(f.releases, 2);
});
