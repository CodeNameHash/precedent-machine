'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createCompletedModelRunRecord } = require('../lib/storylines/phase1a-analysis');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { AGGREGATE_PROCESS_PROFILE } = require('../lib/storylines/phase2-aggregate-process-profile');
const { selectRepairedExtractionModelRun } = require('../lib/storylines/extraction-response-repair');
const { prepareJointAttributionRepair, applyJointAttributionRepair } = require('../lib/storylines/joint-attribution-response-repair');
function fixture(label = 'Counsel') {
  const text = `Management and ${label} reviewed the process with the Board.`;
  const value = { advice_date: null, relative_time: null, adviser: 'Counsel', recipient: 'Board', subject: 'Process review',
    disclosed_substance: null, meeting_reference: null, substance_disclosure: 'ADVICE_REPORTED_ONLY',
    occurrence_scope: 'INDIVIDUAL_EVENT', attribution_mode: 'JOINT_ATTRIBUTION', joint_attributors: ['Management', label] };
  const request = { purpose: 'source-unit-extraction', source_unit: { text, text_sha256: createHash('sha256').update(text).digest('hex') },
    section_context: { candidates: [] }, extraction_profile: AGGREGATE_PROCESS_PROFILE };
  request.request_digest = modelRequestDigest(request);
  const original = createCompletedModelRunRecord({ analysis_run_id: 'analysis-run:joint-fixture', purpose: request.purpose, request,
    response: { provider: 'fixture', model: 'offline', parameters: {}, usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0 },
      output: { candidates: [{ concept_id: 'adviser.advice', value, quotation: text,
        field_evidence: Object.fromEntries(Object.keys(value).map(k => [k, { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) }],
      unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: ['adviser.advice'] } } },
    prompt_template_digest: 'fixture', extraction_profile_version: AGGREGATE_PROCESS_PROFILE.version,
    source_unit_digest: request.source_unit.text_sha256, started_at_ms: 1, completed_at_ms: 2 });
  const targets = [{ candidate_index: 0, adviser: 'Counsel', duplicate_joint_label: label, source_quotation: text }];
  const repair = prepareJointAttributionRepair({ original_model_run: original, targets });
  const correction = { provider: 'fixture', model: 'offline', parameters: {}, usage: { input_tokens: 4, output_tokens: 2, cost_usd: 0 },
    output: { request_id: repair.request_id, decisions: [{ ...targets[0], status: 'SAME_ADVISER', explanation: 'The exact source identifies the named adviser or its representatives.' }] } };
  return { original, repair, correction };
}
for (const label of ['Counsel', 'representatives of Counsel']) test(`exact reviewed ${label} identity correction retains all other meaning`, () => {
  const f = fixture(label), before = structuredClone(f.original);
  const applied = applyJointAttributionRepair({ original_model_run: f.original, request: f.repair, correction_response: f.correction });
  assert.deepEqual(f.original, before);
  const expected = structuredClone(before.response.output); expected.candidates[0].value.joint_attributors = ['Management'];
  assert.deepEqual(applied.response.output, expected);
  const derived = createCompletedModelRunRecord({ ...f.original, response: applied.response, started_at_ms: 3, completed_at_ms: 4 });
  assert.deepEqual(selectRepairedExtractionModelRun({ records: [f.original, derived], request: f.original.request,
    selections: [{ original_model_run_id: f.original.model_run_id, derived_model_run_id: derived.model_run_id }] }), derived);
  assert.deepEqual(applied.response.usage, f.correction.usage);
});
test('joint identity repair refuses changed labels, source, extra operations, sparse decisions and unresolved identities', () => {
  for (const mutate of [
    f => { f.correction.output.decisions[0].duplicate_joint_label = 'Management'; },
    f => { f.correction.output.decisions[0].status = 'UNRESOLVED'; },
    f => { f.correction.output.decisions[0].source_quotation = 'Other source'; },
    f => { f.correction.output.decisions[0].value = {}; },
    f => { f.correction.output.decisions = new Array(1); f.correction.output.decisions.extra = {}; },
    f => { f.repair.targets[0].adviser = 'Other adviser'; }
  ]) { const f = fixture(); mutate(f); assert.throws(() => applyJointAttributionRepair({ original_model_run: f.original, request: f.repair, correction_response: f.correction })); }
});
test('actual saved Taleo three attribution rows retain every other original field', t => {
  const fs = require('node:fs'), path = require('node:path');
  const dir = path.resolve(__dirname, '../.extract-runs/taleo-first-pass-instruction13-boundfix-20261019/analysis');
  if (!fs.existsSync(dir)) return t.skip('Private Taleo input unavailable');
  const store = require('../lib/storylines/phase1a-store').createFilePhase1AStore({ directory: dir, readOnly: true });
  const original = store.listModelRuns(store.listRuns()[0].analysis_run_id).find(r => r.status === 'COMPLETED' && r.request?.sequence_index === 35);
  const targets = [[5, 'Wilson Sonsini', 'Wilson Sonsini'], [6, 'Qatalyst Partners', 'representatives of Qatalyst Partners'], [7, 'Wilson Sonsini', 'Wilson Sonsini']]
    .map(([candidate_index, adviser, duplicate_joint_label]) => ({ candidate_index, adviser, duplicate_joint_label, source_quotation: original.response.output.candidates[candidate_index].quotation }));
  const request = prepareJointAttributionRepair({ original_model_run: original, targets });
  const response = { provider: 'offline-fixture', model: 'not-source-acceptance', parameters: {}, usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0 },
    output: { request_id: request.request_id, decisions: targets.map(target => ({ ...target, status: 'SAME_ADVISER', explanation: 'Synthetic test for reviewed source identity pairs.' })) } };
  const applied = applyJointAttributionRepair({ original_model_run: original, request, correction_response: response });
  const expected = structuredClone(original.response.output);
  for (const target of targets) expected.candidates[target.candidate_index].value.joint_attributors = expected.candidates[target.candidate_index].value.joint_attributors.filter(label => label !== target.duplicate_joint_label);
  assert.deepEqual(applied.response.output, expected);
  assert.deepEqual(applied.response.output.candidates[5].value.joint_attributors, ['Management']);
  assert.deepEqual(applied.response.output.candidates[6].value.joint_attributors, ['Management', 'Wilson Sonsini']);
  assert.deepEqual(applied.response.output.candidates[7].value.joint_attributors, ['Management', 'representatives of Qatalyst Partners']);
});
