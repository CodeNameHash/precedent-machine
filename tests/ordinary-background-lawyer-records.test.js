'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readBackgroundLawyerRecordIds } = require('../lib/server/ordinary-background-lawyer-records');
const id = (kind, n) => `${kind}:${String(n).repeat(64)}`;
function fixture(changes = {}) {
  const jobId = id('ordinary-analysis-job', 1);
  const projection = { transaction_id: 'deal', analysis_snapshot_id: id('analysis-snapshot', 1),
    read_scope: { storyline_release_id: id('storyline-release', 1) },
    lawyer_authored_facts: [{ lawyer_fact_id: id('lawyer-fact', 1),
      reclassified_source: null, evidence_span_ids: [id('evidence-span', 1)] }] };
  const backgroundScope = { analysis_snapshot_id: projection.analysis_snapshot_id,
    analysis_run_id: id('analysis-run', 1), transaction_id: 'deal', document_id: 'document',
    background_range: { source_unit_ids: [id('source-unit', 1)], start_byte: 100, end_byte: 200 } };
  const runtime = { read: async input => ({ state: 'READY', ordinary_analysis_job_id: jobId,
    analysis_snapshot_id: projection.analysis_snapshot_id, analysis_run_id: backgroundScope.analysis_run_id,
    result: { evidence_span_id: input.evidence_span_id, read_scope: projection.read_scope,
      document_id: 'document', source_unit_id: id('source-unit', 1), start_byte: 110,
      end_byte: 150, ...changes } }) };
  return { runtime, jobId, projection, backgroundScope };
}
test('a lawyer-added fact with exact Background evidence is included without changing saved data', async () => {
  const input = fixture(); const before = structuredClone(input.projection);
  assert.deepEqual(await readBackgroundLawyerRecordIds(input), [id('lawyer-fact', 1)]);
  assert.deepEqual(input.projection, before);
});
test('outside, crossing and different-document lawyer evidence is not product content', async () => {
  for (const change of [{ start_byte: 90 }, { end_byte: 210 }, { source_unit_id: id('source-unit', 2) },
    { document_id: 'other' }, { end_byte: 100 }]) {
    assert.deepEqual(await readBackgroundLawyerRecordIds(fixture(change)), []);
  }
});
test('every attached span must establish Background origin for a lawyer-added fact', async () => {
  const input = fixture();
  input.projection.lawyer_authored_facts[0].evidence_span_ids.push(id('evidence-span', 2));
  const read = input.runtime.read;
  input.runtime.read = async request => {
    const result = await read(request);
    if (request.evidence_span_id === id('evidence-span', 2)) result.result.start_byte = 99;
    return result;
  };
  assert.deepEqual(await readBackgroundLawyerRecordIds(input), []);
});
test('failed or rebound lawyer evidence cannot be accepted as Background proof', async () => {
  await assert.rejects(readBackgroundLawyerRecordIds(fixture({ evidence_span_id: id('evidence-span', 2) })),
    /BACKGROUND_LAWYER_SCOPE_INVALID/);
  const input = fixture(); input.runtime.read = async () => { throw new Error('offline'); };
  await assert.rejects(readBackgroundLawyerRecordIds(input), /offline/);
});
