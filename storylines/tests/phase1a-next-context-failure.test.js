const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('../lib/storylines/phase1a-analysis');

for (const malformed of [false, true]) test(`portable next-context refusal preserves only valid current output: malformed=${malformed}`, async () => {
  const helpers = require('./helpers/phase1c-ordered-section-fixture');
  const f = helpers.createOrderedSectionFixture();
  f.profile = require('../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
  const unit = f.source_units[0];
  const selection = { version: 'storylines-persistent-source-evidence/1.0.0', sources: [{
    transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
    ...Object.fromEntries(['document_id', 'source_unit_id', 'start_byte', 'end_byte', 'text_sha256'].map(key => [key, unit[key]])) }] };
  let calls = 0;
  const provider = require('../lib/storylines/phase1a-model-provider').createModelProvider({ provider: 'SYNTHETIC', model: 'NO_CALL',
    complete: async () => { calls++; return malformed ? {} : { candidates: [],
      unresolved_references: Array.from({ length: 28 }, (_, i) => ({ reference_text: `${i} ${'unresolved '.repeat(300)}`, quotation: unit.text })),
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }; } });
  const store = engine.createMemoryPhase1AStore();
  const analysis = engine.createPhase1AAnalysis({ sourceCore: helpers.createOrderedSectionSourceCore(f), provider, store, extractionProfile: f.profile });
  const started = await analysis.startStorylineAnalysis({ transaction_id: f.transactionId, admission_set_id: f.admissionSetId,
    extraction_profile_id: f.profile.profile_id, idempotency_key: `next-context-${malformed}`, ordered_section: f.orderedSection,
    extraction_prompt_version: '1.4.0', persistent_source_evidence: selection });
  await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  const run = store.getRun(started.analysis_run_id);
  assert.equal(calls, 1);
  assert.equal(run.completed_source_unit_ids.length, malformed ? 0 : 1);
  assert.deepEqual(run.failed_source_unit_ids, [f.source_units[malformed ? 0 : 1].source_unit_id]);
  if (!malformed) {
    assert.equal(run.failure.message, 'PERSISTENT_SOURCE_EVIDENCE_MANDATORY_CONTEXT_BOUND_EXCEEDED');
    assert.equal(run.context_checkpoints[1], undefined);
    await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    assert.equal(calls, 1); assert.equal(store.getRun(started.analysis_run_id).status, 'partial');
    const changed = structuredClone(store.getRun(started.analysis_run_id).unit_results);
    changed[unit.source_unit_id].unresolved_references = [];
    store.updateRun(started.analysis_run_id, 'partial', { unit_results: changed });
    await assert.rejects(analysis.resumeStorylineAnalysis(started.analysis_run_id), /ORDERED_SECTION_CONTEXT_CHECKPOINT_MISSING/);
    assert.equal(calls, 1);
  }
});

test('saved source63 response commits without a call when source64 context refuses', async t => {
  const root = path.resolve(__dirname, '../.extract-runs/qts-normal-profile210-prompt14-proof-processing-20261019-v1');
  if (!fs.existsSync(path.join(root, 'batches/16/result.json'))) return t.skip('Private saved response absent');
  const original = engine.createFilePhase1AStore({ directory: path.join(root, 'work/analysis'), readOnly: true });
  const run = original.listRuns()[0];
  assert.equal(run.completed_source_unit_ids.length, 63);
  const models = original.listModelRuns(run.analysis_run_id);
  const store = engine.createMemoryPhase1AStore();
  store.putRun(run); models.forEach(record => store.putModelRun(record));
  store.putSnapshot(original.getSnapshot(run.analysis_snapshot_id));
  const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: path.join(root, 'work') });
  let calls = 0;
  const analysis = engine.createPhase1AAnalysis({ sourceCore: loaded.sourceCore, store,
    extractionProfile: run.extraction_profile, provider: { complete() { calls++; throw Error('NO_PROVIDER_CALL'); } } });
  const result = await analysis.resumeStorylineAnalysis(run.analysis_run_id);
  const saved = store.getRun(run.analysis_run_id);
  assert.equal(result.status, 'partial'); assert.equal(calls, 0);
  assert.equal(saved.completed_source_unit_ids.length, 64);
  assert.equal(saved.unit_results[run.section_manifest.units[63].source_unit_id].candidates.length, 10);
  assert.equal(saved.failure.source_unit_id, run.section_manifest.units[64].source_unit_id);
  assert.equal(saved.failure.message, 'PERSISTENT_SOURCE_EVIDENCE_MANDATORY_CONTEXT_BOUND_EXCEEDED');
  assert.deepEqual(store.listModelRuns(run.analysis_run_id), models);
  await analysis.resumeStorylineAnalysis(run.analysis_run_id);
  assert.equal(store.getRun(run.analysis_run_id).status, 'partial');
  assert.equal(store.getRun(run.analysis_run_id).completed_source_unit_ids.length, 64);
  assert.equal(calls, 0);
});
