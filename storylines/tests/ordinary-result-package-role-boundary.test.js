'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createOrdinaryAnalysisJob } = require('../lib/storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const api = require('../lib/server/ordinary-analysis-result-package');
const extractionProfile = require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
const sourceAuditProfile = require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE;
const profiles = { extractionProfile, sourceAuditProfile };
async function fixture(t) {
  const f = await createOrdinaryAnalysisResultFixture(t, { ...profiles, assessmentPartition: 'DEVELOPMENT',
    extractionPromptVersion: '1.4.0', roleSourceSelection: true, roleSourceSelectionVersion: 'ordinary-role-source-selection/2' });
  const directory = path.join(f.root, 'package');
  const receipt = await api.prepareOrdinaryAnalysisResultPackage({ ...profiles, job: f.job,
    sourceDirectory: f.sourceDirectory, outputDirectory: directory });
  return { ...f, directory, receipt };
}
function reseal(receipt, job, directory) {
  const body = { ...structuredClone(receipt), ordinary_analysis_job_id: job.ordinary_analysis_job_id,
    request_binding: structuredClone(job.request.binding) };
  delete body.receipt_id;
  for (const pin of body.files) {
    const bytes = fs.readFileSync(path.join(directory, pin.relative_path));
    pin.byte_length = bytes.length; pin.sha256 = createHash('sha256').update(bytes).digest('hex');
  }
  return { receipt_id: contentId('ordinary-analysis-result-package-receipt', body), ...body };
}
test('prepare and reopen refuse reidentified jobs with changed role selection', async t => {
  const f = await fixture(t);
  const originalCalls = f.provider.callCount;
  for (const mutate of [
    binding => { binding.role_source_selection.selection_id = 'role-source-retrieval:' + '0'.repeat(64); },
    binding => { binding.role_source_selection.persistent_source_evidence = {
      version: 'storylines-persistent-source-evidence/1.0.0', sources: [{ transaction_id: 'transaction',
        admission_set_id: 'admission', document_id: 'document', source_unit_id: 'source',
        start_byte: 0, end_byte: 10, text_sha256: 'a'.repeat(64) }] }; }
  ]) {
    const binding = structuredClone(f.job.request.binding); mutate(binding);
    const queued = createOrdinaryAnalysisJob({ request: f.job.request.public, catalogue: { resolve: () => binding },
      clock: () => f.job.created_at });
    const changed = { ...queued, status: 'READY', version: f.job.version, updated_at: f.job.updated_at, outcome: f.job.outcome };
    await assert.rejects(api.prepareOrdinaryAnalysisResultPackage({ ...profiles, job: changed,
      sourceDirectory: f.sourceDirectory, outputDirectory: path.join(f.root, 'refused') }), /ORDINARY_ROLE_SOURCE_SELECTION_CHANGED/);
    assert(!fs.existsSync(path.join(f.root, 'refused')));
    await assert.rejects(api.reopenOrdinaryAnalysisResultPackage({ ...profiles, job: changed, directory: f.directory,
      receipt: reseal(f.receipt, changed, f.directory) }), /ORDINARY_ROLE_SOURCE_SELECTION_CHANGED/);
  }
  await api.reopenOrdinaryAnalysisResultPackage({ ...profiles, job: f.job, directory: f.directory, receipt: f.receipt });
  assert.equal(f.provider.callCount, originalCalls);
});

test('reopen refuses diagnostic processing even when private full-run bytes are repinned', async t => {
  const f = await fixture(t);
  const file = path.join(f.directory, 'analysis/registered-full-run.json');
  const original = fs.readFileSync(file);
  for (const mutate of [
    run => { run.candidate_proof_processing = { version: 'diagnostic' }; },
    run => { run.extraction_prompt_start_input.candidate_proof_processing = { version: 'diagnostic' }; },
    run => { run.candidate_proof_decisions = []; },
    run => { Object.values(run.unit_results)[0].candidate_proof_processing = { version: 'diagnostic' }; },
    run => { Object.values(run.unit_results)[0].candidate_proof_decisions = []; }
  ]) {
    const value = JSON.parse(original); mutate(value); fs.writeFileSync(file, JSON.stringify(value));
    await assert.rejects(api.reopenOrdinaryAnalysisResultPackage({ ...profiles, job: f.job, directory: f.directory,
      receipt: reseal(f.receipt, f.job, f.directory) }), /RESULT_PACKAGE_DIAGNOSTIC_PROCESSING_UNSUPPORTED/);
  }
  fs.writeFileSync(file, original);
  await api.reopenOrdinaryAnalysisResultPackage({ ...profiles, job: f.job, directory: f.directory, receipt: f.receipt });
});

test('preparation refuses diagnostic source runs and changed retained role evidence before copying', async t => {
  for (const [mutate, error] of [
    [run => { run.candidate_proof_processing = { version: 'diagnostic' }; }, /DIAGNOSTIC_PROCESSING_UNSUPPORTED/],
    [run => { run.extraction_prompt_start_input.candidate_proof_processing = { version: 'diagnostic' }; }, /DIAGNOSTIC_PROCESSING_UNSUPPORTED/],
    [run => { run.persistent_source_evidence = { version: 'changed' }; }, /ROLE_SOURCE_MISMATCH/]
  ]) {
    const f = await fixture(t);
    const store = require('../lib/storylines/phase1a-store').createFilePhase1AStore({ directory: path.join(f.sourceDirectory, 'analysis') });
    const original = store.getRun(f.job.outcome.analysis_run_id);
    const changed = structuredClone(original);
    mutate(changed); store.updateRun(original.analysis_run_id, original.status, changed);
    await assert.rejects(api.prepareOrdinaryAnalysisResultPackage({ ...profiles, job: f.job,
      sourceDirectory: f.sourceDirectory, outputDirectory: path.join(f.root, 'refused') }), error);
    assert(!fs.existsSync(path.join(f.root, 'refused')));
    await api.reopenOrdinaryAnalysisResultPackage({ ...profiles, job: f.job, directory: f.directory, receipt: f.receipt });
  }
});
