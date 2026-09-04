const test = require('node:test');
const assert = require('node:assert/strict');

const { buildProgrammePageProps } = require('../lib/admin/programme-page-props');

test('programme SSR props omit full briefs and keep only approval-flow metadata', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'briefs'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'features'), false);
  assert.ok(props.approvalFlowsByWorkstream && typeof props.approvalFlowsByWorkstream === 'object');
  assert.ok(props.briefOverviewById && typeof props.briefOverviewById === 'object');
  assert.ok(props.featureSummary && typeof props.featureSummary === 'object');
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'dependency_rules'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'status_values'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'brief_review_values'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'change_process'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'decision_status_values'), false);
  const externalRow = props.roadmap.workstreams.find((row) => row.id.startsWith('DA-'));
  assert.deepEqual(Object.keys(externalRow).sort(), ['external_ref', 'id', 'lane', 'name', 'status', 'work_type']);
});

test('programme SSR props shrink below 120 KB with margin', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  const bytes = Buffer.byteLength(JSON.stringify({ props }));
  assert.ok(bytes < 120000, `expected props under 120000 bytes, got ${bytes}`);
});

test('programme SSR approval metadata still supports decision view blocks', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  const flowEntries = Object.entries(props.approvalFlowsByWorkstream).filter(([, value]) => value);
  assert.ok(flowEntries.length > 0, 'expected at least one approval flow');
  const [, sampleFlow] = flowEntries[0];
  assert.ok(sampleFlow.candidateChildId || sampleFlow.verifierChildId || sampleFlow.decisionId || sampleFlow.approvalRecordPath);
});

test('programme SSR brief overview is trimmed to review state only', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  const sample = Object.values(props.briefOverviewById).find((value) => value && !value.approval_record_path);
  assert.deepEqual(Object.keys(sample).sort(), ['review_state']);
  const approvalSample = Object.values(props.briefOverviewById).find((value) => value?.approval_record_path);
  assert.deepEqual(Object.keys(approvalSample).sort(), ['approval_record_path', 'review_state']);
});

test('programme SSR exposes generated summaries for generated-child workstreams', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  assert.ok(props.generated_summaries.W9);
  assert.ok(props.generated_summaries.W13);
});

test('programme SSR approval metadata derives W6I from decision depends_on and verifier child', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  assert.deepEqual(props.approvalFlowsByWorkstream.W6I, {
    candidateChildId: 'W6I-1',
    verifierChildId: 'W6I-1A',
    decisionId: 'D-W6I-EXPECTED-DOCUMENT-RULES',
    approvalRecordPath: 'docs/reports/w6i-expected-document-rules-approval.json'
  });
});
