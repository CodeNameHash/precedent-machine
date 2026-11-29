'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createCompletedModelRunRecord } = require('../lib/storylines/phase1a-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { AGGREGATE_PROCESS_PROFILE } = require('../lib/storylines/phase2-aggregate-process-profile');
const { prepareExtractionResponseRepair, applyExtractionResponseRepair, selectRepairedExtractionModelRun } = require('../lib/storylines/extraction-response-repair');
function fixture() {
  const text = 'On May 5, 2021 the Board met.';
  const request = { purpose: 'source-unit-extraction', source_unit: { text,
    text_sha256: createHash('sha256').update(text).digest('hex') }, section_context: { candidates: [] },
    extraction_profile: AGGREGATE_PROCESS_PROFILE };
  request.request_digest = modelRequestDigest(request);
  const original = createCompletedModelRunRecord({ analysis_run_id: 'analysis-run:fixture', purpose: request.purpose,
    request, response: { provider: 'fixture', model: 'offline', parameters: {},
      output: { candidates: [{ concept_id: 'meeting.occurrence', value: { meeting_date: 'May 5, 2021', meeting_label: 'Board meeting' },
        quotation: text, field_evidence: { meeting_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }, meeting_label: 'Board meeting' }],
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['meeting.occurrence'] } },
      usage: { input_tokens: 10, output_tokens: 5, cost_usd: null, cost_basis: 'NOT_REPORTED_BY_CLI' } },
    prompt_template_digest: 'prompt:fixture', extraction_profile_version: AGGREGATE_PROCESS_PROFILE.version,
    source_unit_digest: request.source_unit.text_sha256, started_at_ms: 1, completed_at_ms: 2 });
  const repair = prepareExtractionResponseRepair({ original_model_run: original });
  const correction = { provider: 'fixture', model: 'offline', parameters: { retry: 0 },
    usage: { input_tokens: 8, output_tokens: 3, cost_usd: null, cost_basis: 'NOT_REPORTED_BY_CLI' },
    output: { request_id: repair.request_id, status: 'CORRECTED', explanation: 'The current sentence states the Board meeting.',
      additions: [{ candidate_index: 0, field_evidence: { meeting_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }] } };
  return { original, repair, correction };
}
test('repair preserves all meanings and original records, counts correction usage only', () => {
  const { original, repair, correction } = fixture(), before = structuredClone(original);
  const result = applyExtractionResponseRepair({ original_model_run: original, request: repair, correction_response: correction });
  assert.deepEqual(original, before);
  assert.deepEqual(result.response.output.candidates[0].value, original.response.output.candidates[0].value);
  assert.equal(result.response.output.candidates[0].quotation, original.response.output.candidates[0].quotation);
  assert(!Object.hasOwn(result.response.output.candidates[0], 'meeting_label'));
  assert.deepEqual(result.response.usage, correction.usage);
  assert.equal(result.receipt.semantic_source_review, 'REQUIRED');
});
test('repair refuses changed meaning, request, original, sparse arrays and foreign prior evidence', () => {
  for (const mutate of [
    f => { f.repair.original_output.candidates[0].value.meeting_date = 'May 6'; },
    f => { f.original.response.output.candidates[0].value.meeting_label = 'Another meeting'; },
    f => { f.correction.output.additions[0].field_evidence.meeting_label = { origin: 'PRIOR_CONTEXT', evidence_span_ids: ['foreign'] }; },
    f => { f.correction.output.additions = new Array(1); f.correction.output.additions.extra = {}; },
    f => { f.correction.output.additions[0].value = { meeting_label: 'changed' }; },
    f => { f.correction.output.additions[0].field_evidence.meeting_date = { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }; },
    f => { f.correction.output.status = 'UNRESOLVED'; }
  ]) { const f = fixture(); mutate(f); assert.throws(() => applyExtractionResponseRepair({ original_model_run: f.original, request: f.repair, correction_response: f.correction })); }
});
module.exports = { fixture };
test('explicit selected derivation is order-independent, preserves both records and refuses changed selection', () => {
  const { original, repair, correction } = fixture();
  const { response } = applyExtractionResponseRepair({ original_model_run: original, request: repair, correction_response: correction });
  const derived = createCompletedModelRunRecord({ ...original, response, started_at_ms: 3, completed_at_ms: 4 });
  const selection = { original_model_run_id: original.model_run_id, derived_model_run_id: derived.model_run_id };
  for (const records of [[original, derived], [derived, original]]) {
    assert.deepEqual(selectRepairedExtractionModelRun({ records, request: original.request, selections: [selection] }), derived);
    assert.equal(selectRepairedExtractionModelRun({ records, request: original.request, selections: [] }), null);
    assert.throws(() => selectRepairedExtractionModelRun({ records, request: original.request, selections: [selection, selection] }));
    const otherRequest = { ...original.request, sequence_index: 999 };
    otherRequest.request_digest = modelRequestDigest(otherRequest);
    assert.equal(selectRepairedExtractionModelRun({ records, request: otherRequest, selections: [selection] }), null);
    assert.throws(() => selectRepairedExtractionModelRun({ records, request: original.request,
      selections: [{ ...selection, derived_model_run_id: original.model_run_id }] }));
  }
  assert.throws(() => selectRepairedExtractionModelRun({ records: [original, original, derived], request: original.request, selections: [selection] }));
  const otherDerived = createCompletedModelRunRecord({ ...derived, response: derived.response, analysis_run_id: 'foreign' });
  assert.throws(() => selectRepairedExtractionModelRun({ records: [original, otherDerived], request: original.request,
    selections: [{ ...selection, derived_model_run_id: otherDerived.model_run_id }] }));
  const wrong = structuredClone(derived); wrong.response.output.candidates[0].value.meeting_date = 'May 6';
  const resealed = createCompletedModelRunRecord({ ...wrong, response: wrong.response });
  assert.throws(() => selectRepairedExtractionModelRun({ records: [original, resealed], request: original.request,
    selections: [{ ...selection, derived_model_run_id: resealed.model_run_id }] }));
});
test('saved QTS failure resumes offline through explicit correction without changing 26 saved units', async t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const { createFilePhase1AStore } = require('../lib/storylines/phase1a-store');
  const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  const source = path.resolve(__dirname, '../.extract-runs/qts-aggregate-instruction13-continuation-20261019');
  if (!fs.existsSync(path.join(source, 'analysis'))) return t.skip('Private QTS input unavailable');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'qts-correction-offline-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.copyFileSync(path.join(source, 'local-source-bundle.json'), path.join(directory, 'local-source-bundle.json'));
  fs.cpSync(path.join(source, 'analysis'), path.join(directory, 'analysis'), { recursive: true });
  function modes(file) { const dir = fs.statSync(file).isDirectory(); fs.chmodSync(file, dir ? 0o700 : 0o600);
    if (dir) fs.readdirSync(file).forEach(name => modes(path.join(file, name))); }
  modes(directory);
  const store = createFilePhase1AStore({ directory: path.join(directory, 'analysis') });
  const run = store.listRuns()[0], records = store.listModelRuns(run.analysis_run_id);
  const original = records.find(m => m.status === 'COMPLETED' && m.request?.sequence_index === 26);
  const request = prepareExtractionResponseRepair({ original_model_run: original });
  assert.deepEqual(request.targets, [{ candidate_index: 1,
    missing_fields: ['proposal_response_category', 'proposal_response_stated_reason'],
    remove_duplicate_keys: ['proposal_response_category', 'proposal_response_stated_reason'] }]);
  let correction = { provider: 'offline-synthetic', model: 'fixture-not-a-source-review', parameters: {},
    usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
    output: { request_id: request.request_id, status: 'CORRECTED', explanation: 'Synthetic format fixture only.',
      additions: [{ candidate_index: 1, field_evidence: {
        proposal_response_category: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
        proposal_response_stated_reason: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }
      } }] } };
  const savedCorrection = path.resolve(__dirname, '../.extract-runs/qts-field-evidence-correction-20261019/correction-response.json');
  if (fs.existsSync(savedCorrection)) correction = JSON.parse(fs.readFileSync(savedCorrection));
  const { response } = applyExtractionResponseRepair({ original_model_run: original, request, correction_response: correction });
  const derived = createCompletedModelRunRecord({ ...original, response,
    started_at_ms: original.completed_at_ms + 1, completed_at_ms: original.completed_at_ms + 2 });
  store.putModelRun(derived);
  store.updateRun(run.analysis_run_id, run.status, { extraction_response_repairs: [{ original_model_run_id: original.model_run_id,
    derived_model_run_id: derived.model_run_id }] });
  const requests = [];
  const result = await runLocalStorylineAnalysis({ directory,
    extractionProfile: JSON.parse(fs.readFileSync(path.join(source, 'profile.json'))), extractionPromptVersion: '1.3.0', maxModelCalls: 1,
    provider: createModelProvider({ provider: 'offline', model: 'no-live-call', complete: async request => {
      requests.push(request.sequence_index); throw Error('OFFLINE_NEXT_SOURCE_STOP');
    } }) });
  assert.deepEqual(requests, [27]); assert.equal(result.completed_source_units, 27);
  const next = store.getRun(run.analysis_run_id);
  for (const id of run.completed_source_unit_ids) assert.deepEqual(next.unit_results[id], run.unit_results[id]);
  for (const record of records) assert.deepEqual(store.listModelRuns(run.analysis_run_id).find(m => m.model_run_id === record.model_run_id), record);
  const repairedCandidates = next.unit_results[original.request.source_unit.source_unit_id].candidates;
  assert(repairedCandidates.length > 0);
  assert(repairedCandidates.every(c => c.producer_model_run_id === derived.model_run_id));
});
