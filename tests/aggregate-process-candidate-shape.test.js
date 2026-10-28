'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { AGGREGATE_PROCESS_PROFILE } = require('../lib/storylines/phase2-aggregate-process-profile');
const { partitionProcessCandidateProposals } = require('../lib/storylines/phase1a-candidate-exclusion');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');
const text = 'Approximately 30 parties were contacted.';
const unit = { source_unit_id: 'source-unit:aggregate-test', document_id: 'document:aggregate-test',
  start_byte: 0, end_byte: Buffer.byteLength(text), text,
  text_sha256: require('../lib/storylines/utf8-coordinates').sha256(Buffer.from(text)) };
function partition(count, overrides = {}) {
  const value = { activity_kind: 'CONTACTED', activity_description: text, reported_count: count,
    count_unit: 'PARTIES', count_qualifier: count === null ? 'UNKNOWN' : 'APPROXIMATE',
    period: null, known_participants: [], conditions: [], ...overrides };
  const proposal = { concept_id: 'process.aggregate_activity', value, quotation: text,
    field_evidence: Object.fromEntries(Object.keys(value).map(key => [key,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
  return partitionProcessCandidateProposals({ proposals: [proposal], unit,
    model_run_id: 'model-run:aggregate-test', extraction_profile: AGGREGATE_PROCESS_PROFILE,
    verify_quotation: verifyQuotation });
}
test('aggregate candidate structural validation accepts nonnegative integer and nullable unknown counts', () => {
  for (const count of [0, 1, 18, 30, null]) {
    const result = partition(count);
    assert.equal(result.survivors.length, 1);
    assert.equal(result.exclusions.length, 0);
    assert.equal(result.survivors[0].value.reported_count, count);
  }
});
test('aggregate count shape rejects negative, fractional, string and unsafe numbers, and nonnullable null', () => {
  for (const count of [-1, 1.5, '30', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => partition(count), /STRUCTURAL_SHAPE/);
  }
  assert.throws(() => partition(null, { activity_kind: null }), /STRUCTURAL_SHAPE/);
});

test('saved failed QTS response passes the corrected shared validator without response edits or model calls', async t => {
  const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
  const directory = path.resolve(__dirname, '../.extract-runs/qts-aggregate-instruction12-restart-20261019');
  if (!fs.existsSync(directory)) return t.skip('Private saved QTS responses unavailable');
  const batch = fs.readdirSync(directory).find(name => name.startsWith('batch-'));
  const outputs = [1, 2, 3].map(i => JSON.parse(fs.readFileSync(path.join(directory, batch, i + '-native-final.txt'), 'utf8')));
  const before = JSON.stringify(outputs);
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'qts-aggregate-offline-replay-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const { saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  saveLocalSourceBundle({ directory: temporary, bundle: JSON.parse(fs.readFileSync(path.join(directory, 'local-source-bundle.json'))) });
  const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
  const { runLocalStorylineAnalysis } = require('../lib/storylines/local-analysis-runner');
  let calls = 0;
  const provider = createModelProvider({ provider: 'offline-saved-output', model: 'no-live-calls',
    complete: async request => { assert.equal(request.sequence_index, calls); return outputs[calls++]; } });
  const result = await runLocalStorylineAnalysis({ directory: temporary,
    extractionProfile: AGGREGATE_PROCESS_PROFILE, extractionPromptVersion: '1.2.0', provider, maxModelCalls: 3 });
  assert.equal(calls, 3);
  assert.equal(result.completed_source_units, 3);
  assert.equal(result.paused, true);
  assert.equal(result.failure.message, 'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
  assert.equal(JSON.stringify(outputs), before);
});
