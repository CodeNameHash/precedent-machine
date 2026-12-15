'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { runLocalStorylineAnalysis, readLocalStorylineStatus, candidateSourceAuditInputKey }
  = require('../lib/storylines/local-analysis-runner');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { contentId } = require('../lib/storylines/phase0-analysis');

async function setup(t) {
  const fixture = await require('./helpers/background-section-structure-fixture').createBackgroundSourceFixture();
  const section = require('../lib/storylines/background-section-source').buildBackgroundSection(fixture);
  const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId, admissionSetId: fixture.admissionSetId,
    packageDocument: [...fixture.core.store.documents.values()][0], sourceUnits: section.source_units,
    orderedSection: section.ordered_section, sourceGaps: [] });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'local-prose-audit-')));
  t.after(() => fs.rmSync(directory, { recursive: true }));
  saveLocalSourceBundle({ directory, bundle });
  const analysisDirectory = path.join(directory, 'analysis');
  fs.mkdirSync(analysisDirectory, { mode: 0o700 });
  require('../lib/storylines/phase1a-store').createFilePhase1AStore({ directory: analysisDirectory, format: 'legacy-v1' });
  const requests = [];
  const provider = createModelProvider({ provider: 'synthetic', model: 'no-call', parameters: {
    output_contract_version: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract_digest: format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST },
  complete: async request => {
    requests.push(request);
    if (request.purpose === 'source-unit-extraction') return {
      candidates: Array.from({ length: 7 }, (_, index) => ({ concept_id: 'contact.event', quotation: request.source_unit.text, value: {
        contact_date: null, relative_time: null, actors: ['Company'], contact_form: null,
        subject: `${request.source_unit.text} Synthetic candidate ${index}.`, conditions: [], related_event_references: [] },
      field_evidence: Object.fromEntries(['contact_date', 'relative_time', 'actors', 'contact_form', 'subject',
        'conditions', 'related_event_references'].map(key => [key, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) })),
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['contact.event'] } };
    assert.equal(request.purpose, 'candidate-source-audit');
    return { audit_batch_id: request.audit_batch_id, target_process_profile_binding: request.target_process_profile_binding,
      findings: request.candidates.map(candidate => ({ candidate_id: candidate.candidate_id,
        field_support: audit.candidateSourceAuditValuePointers(candidate.value).map(json_pointer => ({
          json_pointer, origin: 'UNSUPPORTED', citations: [] })),
        source_findings: [], concept_fit: { state: 'UNCERTAIN', reason: 'Synthetic review hold.',
          citations: [{ source_unit_id: candidate.source_unit_id, quotation: candidate.evidence.quotation }] } })),
      audit_proposals: [] };
  } });
  return { directory, provider, requests };
}

for (const sourceAuditProfile of [audit.PHASE2_FURNITURE_CONTEXT_SOURCE_AUDIT_PROFILE,
  audit.PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE]) {
  test(`local runner ${sourceAuditProfile.version} forwards originals through pause, resume and cold status`, async t => {
    const saved = await setup(t);
    const input = { directory: saved.directory, provider: saved.provider, extractionProfile: PHASE2_PROCESS_PROFILE,
      sourceAuditProfile, stopBeforeSourceAudit: true };
    const extracted = await runLocalStorylineAnalysis(input);
    assert.equal(extracted.source_audit_pending, true);
    assert(!saved.requests.some(request => request.purpose === 'candidate-source-audit'));
    const paused = await runLocalStorylineAnalysis({ ...input, stopBeforeSourceAudit: false, maxModelCalls: 1 });
    assert.equal(paused.status, 'partial');
    const complete = await runLocalStorylineAnalysis({ ...input, stopBeforeSourceAudit: false });
    assert.equal(complete.status, 'ready', JSON.stringify(complete));
    const calls = saved.provider.callCount;
    assert.equal(readLocalStorylineStatus({ directory: saved.directory, sourceAuditProfile }).runs[0].status, 'ready');
    assert.equal((await runLocalStorylineAnalysis({ ...input, stopBeforeSourceAudit: false })).status, 'ready');
    assert.equal(saved.provider.callCount, calls);
    const prompt = sourceAuditProfile.version === '2.7.0' ? audit.PROSE_SUPPORT_SOURCE_AUDIT_PROMPT
      : require('../lib/storylines/phase1c-candidate-source-audit-runner').SOURCE_AUDIT_PROMPT;
    assert.deepEqual(saved.requests.find(request => request.purpose === 'candidate-source-audit').prompt, prompt);
    assert.equal(candidateSourceAuditInputKey(complete.analysis_snapshot_id, sourceAuditProfile),
      contentId('local-candidate-source-audit-input', { analysis_snapshot_id: complete.analysis_snapshot_id,
        profile: sourceAuditProfile, prompt }));
    const file = path.join(saved.directory, 'analysis', 'phase1a-analysis.json');
    const state = JSON.parse(fs.readFileSync(file));
    const snapshot = state.snapshots[complete.analysis_snapshot_id];
    const { readSavedCandidateSourceAudit } = require('../lib/server/phase1c-saved-source-audit');
    const opened = readSavedCandidateSourceAudit({ snapshot, directory: saved.directory, sourceAuditProfile });
    assert.equal(opened.status, 'ready');
    assert.equal(opened.audit.coverage.field_support_state, 'PARTIAL');
    const record = Object.values(state.model_runs).find(row => row.purpose === 'source-unit-extraction' && row.status === 'COMPLETED');
    record.response_digest = 'changed';
    fs.writeFileSync(file, JSON.stringify(state));
    assert.throws(() => readLocalStorylineStatus({ directory: saved.directory, sourceAuditProfile }),
      /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
    assert.throws(() => readSavedCandidateSourceAudit({ snapshot, directory: saved.directory, sourceAuditProfile }),
      /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
    await assert.rejects(runLocalStorylineAnalysis({ ...input, stopBeforeSourceAudit: false }),
      /SOURCE_AUDIT_ORIGINAL_RESULTS_INVALID/);
    assert.equal(saved.provider.callCount, calls);
  });
}
