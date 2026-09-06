const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
const { prepareProcessSourcePackage } = require('../lib/server/phase1c-preview-source-package');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
const { PROCESS_EXTRACTION_PROFILE } = require('../lib/storylines/phase1c-process-profile');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION, SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { createFilePhase1BStore } = require('../lib/storylines/phase1b-store');
const { createPhase1BReviewRuntime, METSERA_PHASE1C_WORKSPACE_KEY } = require('../lib/server/phase1b-review-store');

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-audit-reader-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  const provider = createModelProvider({ provider: 'offline-test', model: 'saved-audit-reader',
    parameters: { output_contract_version: SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete: async request => {
    if (request.purpose === 'candidate-source-audit') return {
      audit_batch_id: request.audit_batch_id, findings: [], audit_proposals: [] };
    return { candidates: [{ concept_id: 'test.fact', value: { label: request.source_unit.text },
      quotation: request.source_unit.text, field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }],
    unresolved_references: [], proposed_coverage: { state: 'PARTIAL', concept_ids: [] } };
  } });
  const result = await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE,
    provider, maxModelCalls: bundle.source_units.length });
  const snapshot = createFilePhase1AStore({ directory: path.join(directory, 'analysis'), readOnly: true })
    .getSnapshot(result.analysis_snapshot_id);
  return { directory, snapshot, provider };
}

test('review audit loader returns only a ready validated bundle and never mutates saved state', async t => {
  const { directory, snapshot, provider } = await setup(t);
  assert.deepEqual(readSavedCandidateSourceAudit({ snapshot }), { status: 'not_run', audit: null });
  const partial = readSavedCandidateSourceAudit({ snapshot, directory });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.audit, null);
  await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider });
  const file = path.join(directory, 'analysis/candidate-source-audit.json');
  const bytes = fs.readFileSync(file);
  const before = provider.callCount;
  const ready = readSavedCandidateSourceAudit({ snapshot, directory });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.audit.base_analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(ready.audit.candidate_source_audit_id, ready.candidate_source_audit_id);
  assert.equal(Object.hasOwn(ready, 'model_runs'), false);
  const reviewStore = createFilePhase1BStore({ directory });
  await reviewStore.ensureWorkspace(snapshot, METSERA_PHASE1C_WORKSPACE_KEY);
  const runtime = await createPhase1BReviewRuntime({ workspaceKey: METSERA_PHASE1C_WORKSPACE_KEY,
    env: { NODE_ENV: 'development', STORYLINES_REVIEW_STORE_ENV: 'local',
      STORYLINES_REVIEW_FILE_STORE_DIR: directory,
      STORYLINES_PROCESS_SOURCE_BUNDLE_DIR: path.relative(process.cwd(), directory) },
    sourceLoader: async () => { throw new Error('LEGACY_FETCH_MUST_NOT_RUN'); } });
  const workspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.equal(workspace.source_audit.candidate_source_audit_id, ready.candidate_source_audit_id);
  assert.equal((await runtime.readSourceContext()).source_origin, 'IMMUTABLE_SAVED_BUNDLE');
  ready.audit.candidates.length = 0;
  assert.ok(readSavedCandidateSourceAudit({ snapshot, directory }).audit.candidates.length > 0);
  assert.equal(provider.callCount, before);
  assert.deepEqual(fs.readFileSync(file), bytes);
  const state = JSON.parse(bytes);
  Object.values(state.audits)[0].target_scope = 'FORGED_SCOPE';
  fs.writeFileSync(file, JSON.stringify(state));
  assert.throws(() => readSavedCandidateSourceAudit({ snapshot, directory }), /SOURCE_AUDIT_STORED_AUDIT_INVALID/);
  fs.unlinkSync(file);
  assert.deepEqual(readSavedCandidateSourceAudit({ snapshot, directory }), { status: 'not_run', audit: null });
  assert.equal(fs.existsSync(file), false);
});

test('private source packaging verifies both records, excludes model logs and refuses overwrites', async t => {
  const { directory, snapshot, provider } = await setup(t);
  const outputDirectory = path.join(directory, 'private-package');
  await assert.rejects(prepareProcessSourcePackage({ sourceDirectory: directory,
    analysisSnapshot: snapshot, outputDirectory }), /PROCESS_SOURCE_PACKAGE_AUDIT_NOT_READY/);
  assert.equal(fs.existsSync(outputDirectory), false);
  await runLocalStorylineAnalysis({ directory, extractionProfile: PROCESS_EXTRACTION_PROFILE, provider });
  const file = path.join(directory, 'analysis/candidate-source-audit.json');
  const before = fs.readFileSync(file);
  const result = await prepareProcessSourcePackage({ sourceDirectory: directory,
    analysisSnapshot: snapshot, outputDirectory });
  assert.equal(result.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  assert.equal(result.files.length, 2);
  assert.deepEqual(fs.readdirSync(outputDirectory).sort(), ['analysis', 'local-source-bundle.json']);
  assert.deepEqual(fs.readdirSync(path.join(outputDirectory, 'analysis')), ['candidate-source-audit.json']);
  const packed = JSON.parse(fs.readFileSync(path.join(outputDirectory, 'analysis/candidate-source-audit.json')));
  assert.deepEqual(packed.model_run_order, []);
  assert.deepEqual(packed.model_runs, {});
  assert.equal(readSavedCandidateSourceAudit({ snapshot, directory: outputDirectory }).candidate_source_audit_id,
    result.candidate_source_audit_id);
  await assert.rejects(prepareProcessSourcePackage({ sourceDirectory: directory,
    analysisSnapshot: snapshot, outputDirectory }), /PROCESS_SOURCE_PACKAGE_OUTPUT_EXISTS/);
  assert.deepEqual(fs.readFileSync(file), before);
});
