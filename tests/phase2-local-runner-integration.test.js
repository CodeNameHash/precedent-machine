const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { runLocalStorylineAnalysis, readLocalStorylineStatus }
  = require('../lib/storylines/local-analysis-runner');
const { createLocalSourceBundle, saveLocalSourceBundle }
  = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
const { candidateSourceAuditValuePointers, PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST,
  PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { PHASE2_PROCESS_OUTPUT_CONTRACT_DIGEST, PHASE2_PROCESS_OUTPUT_CONTRACT_VERSION }
  = require('../lib/storylines/codex-cli-model-provider');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

async function setup(t) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: [...fixture.core.store.documents.values()][0],
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase2-runner-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  return { directory, bundle };
}

function provider(onRequest = () => {}, conceptFit = false) {
  const complete = async request => {
      onRequest(request);
      if (request.purpose === 'candidate-source-audit') {
        const findings = request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
          field_support: candidateSourceAuditValuePointers(candidate.value).map(jsonPointer => ({
            json_pointer: jsonPointer, origin: 'CANDIDATE_QUOTATION', citations: [{
              source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] })),
          source_findings: [], ...(conceptFit ? { concept_fit: { state: 'UNCERTAIN',
            reason: 'Synthetic plumbing fixture, no semantic qualification is claimed.',
            citations: [{ source_unit_id: candidate.source_unit_id,
              quotation: candidate.evidence.quotation }] } } : {}) }));
        return { audit_batch_id: request.audit_batch_id,
          target_process_profile_binding: request.target_process_profile_binding,
          findings, audit_proposals: [] };
      }
      assert.equal(request.purpose, 'source-unit-extraction');
      const value = { contact_date: null, relative_time: 'during this source passage',
        actors: ['Synthetic target'], contact_form: null, subject: 'synthetic process contact',
        conditions: [], related_event_references: [] };
      return { candidates: [{ concept_id: 'contact.event', quotation: request.source_unit.text,
        value, field_evidence: Object.fromEntries(Object.keys(value).map(field => [field,
          { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: ['contact.event'] } };
    };
  const processProvider = createModelProvider({ provider: 'offline-phase2-test',
    model: 'deterministic-fixture', parameters: {
      output_contract_version: PHASE2_PROCESS_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: PHASE2_PROCESS_OUTPUT_CONTRACT_DIGEST }, complete });
  const auditProvider = createModelProvider({ provider: 'offline-phase2-test',
    model: 'deterministic-fixture', parameters: {
      output_contract_version: conceptFit ? PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION
        : PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest: conceptFit ? PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST
        : PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST }, complete });
  return { provider: processProvider.provider, model: processProvider.model,
    parameters: processProvider.parameters,
    get callCount() { return processProvider.callCount + auditProvider.callCount; },
    complete: request => request.purpose === 'candidate-source-audit'
      ? auditProvider.complete(request) : processProvider.complete(request) };
}

test('local runner binds Phase 2 extraction and audit, then reopens without a provider call', async t => {
  const { directory, bundle } = await setup(t);
  const extractionOnly = provider();
  const paused = await runLocalStorylineAnalysis({ directory, extractionProfile: PHASE2_PROCESS_PROFILE,
    provider: extractionOnly, maxModelCalls: bundle.source_units.length });
  assert.equal(paused.analysis_status, 'ready', JSON.stringify(paused));
  assert.equal(paused.source_audit.status, 'partial');
  assert.equal(extractionOnly.callCount, bundle.source_units.length);

  const auditRequests = [];
  const auditProvider = provider(request => {
    if (request.purpose === 'candidate-source-audit') auditRequests.push(request);
  });
  const ready = await runLocalStorylineAnalysis({ directory, extractionProfile: PHASE2_PROCESS_PROFILE,
    provider: auditProvider });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.source_audit.completed_batches, ready.source_audit.total_batches);
  assert.ok(auditRequests.length > 0);
  for (const request of auditRequests) {
    assert.equal(request.contract_version, PHASE2_SOURCE_AUDIT_CONTRACT_VERSION);
    assert.equal(request.target_process_profile_binding.process_contract_version,
      PHASE2_PROCESS_PROFILE.process_contract_version);
  }

  const savedAnalysis = createFilePhase1AStore({ directory: path.join(directory, 'analysis'),
    readOnly: true });
  const savedRun = savedAnalysis.listRuns()[0];
  assert.equal(savedRun.extraction_profile.process_contract_version,
    PHASE2_PROCESS_PROFILE.process_contract_version);
  const savedSnapshot = savedAnalysis.getSnapshot(ready.analysis_snapshot_id);
  assert.ok(savedSnapshot.candidates.length > 0);
  assert.ok(savedSnapshot.candidates.every(candidate => candidate.concept_id === 'contact.event'
    && candidate.value.contact_date === null && Array.isArray(candidate.value.actors)));
  assert.ok(savedAnalysis.listModelRuns(savedRun.analysis_run_id).every(record =>
    record.response.parameters.output_contract_version === PHASE2_PROCESS_OUTPUT_CONTRACT_VERSION
    && record.response.parameters.output_contract_digest === PHASE2_PROCESS_OUTPUT_CONTRACT_DIGEST));
  const savedAudit = JSON.parse(fs.readFileSync(path.join(directory,
    'analysis/candidate-source-audit.json'), 'utf8'));
  const auditRun = Object.values(savedAudit.runs)[0];
  assert.equal(auditRun.profile.contract_version, PHASE2_SOURCE_AUDIT_CONTRACT_VERSION);
  assert.ok(Object.values(savedAudit.model_runs).every(record =>
    record.parameters.output_contract_version === PHASE2_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION));
  const requestsByBatch = new Map(auditRequests.map(request => [request.audit_batch_id, request]));
  assert.ok(Object.values(savedAudit.model_runs).every(record =>
    JSON.stringify(record.raw_response.output.target_process_profile_binding)
      === JSON.stringify(requestsByBatch.get(record.audit_batch_id).target_process_profile_binding)));

  const restart = provider(() => assert.fail('saved ready run must not call the provider'));
  const reopened = await runLocalStorylineAnalysis({ directory, extractionProfile: PHASE2_PROCESS_PROFILE,
    provider: restart });
  assert.equal(reopened.analysis_snapshot_id, ready.analysis_snapshot_id);
  assert.equal(reopened.source_audit.candidate_source_audit_id,
    ready.source_audit.candidate_source_audit_id);
  assert.equal(restart.callCount, 0);
  const status = readLocalStorylineStatus({ directory }).runs[0];
  assert.equal(status.saved_status, 'ready');
  assert.equal(status.source_audit.status, 'ready');
});

test('explicit concept-fit audit leaves Phase 2 extraction and earlier audit records unchanged', async t => {
  const { directory } = await setup(t);
  const original = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE, provider: provider() });
  assert.equal(original.status, 'ready');
  const analysisFile = path.join(directory, 'analysis/phase1a-analysis.json');
  const auditFile = path.join(directory, 'analysis/candidate-source-audit.json');
  const analysisBefore = fs.readFileSync(analysisFile);
  const oldAudit = JSON.parse(fs.readFileSync(auditFile));
  const calls = [];
  const selected = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    provider: provider(request => {
      assert.equal(request.purpose, 'candidate-source-audit');
      assert.equal(request.contract_version, PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version);
      calls.push(request);
    }, true) });
  assert.equal(selected.status, 'ready');
  assert.ok(calls.length > 0);
  assert.equal(selected.analysis_snapshot_id, original.analysis_snapshot_id);
  assert.notEqual(selected.source_audit.candidate_source_audit_id,
    original.source_audit.candidate_source_audit_id);
  assert.deepEqual(fs.readFileSync(analysisFile), analysisBefore);
  const newAudit = JSON.parse(fs.readFileSync(auditFile));
  for (const collection of ['runs', 'audits', 'model_runs']) {
    for (const [id, record] of Object.entries(oldAudit[collection])) {
      assert.deepEqual(newAudit[collection][id], record);
    }
  }
  const auditBeforeReplay = fs.readFileSync(auditFile);
  const replay = await runLocalStorylineAnalysis({ directory,
    extractionProfile: PHASE2_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    provider: { complete() { assert.fail('cold reopen must not call the model'); } } });
  assert.equal(replay.source_audit.candidate_source_audit_id,
    selected.source_audit.candidate_source_audit_id);
  assert.deepEqual(fs.readFileSync(auditFile), auditBeforeReplay);
  assert.deepEqual(fs.readFileSync(analysisFile), analysisBefore);
  assert.equal(readLocalStorylineStatus({ directory }).runs[0].source_audit.candidate_source_audit_id,
    original.source_audit.candidate_source_audit_id);
  assert.equal(readLocalStorylineStatus({ directory,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }).runs[0].source_audit.candidate_source_audit_id,
  selected.source_audit.candidate_source_audit_id);
});
