const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { buildProgrammePageProps } = require('../lib/admin/programme-page-props');
const { getPlainEnglishDescription } = require('../lib/admin/programme-description');

test('programme description renders configured text and a safe fixture fallback', () => {
  const Description = ({ row }) => React.createElement('span', { className: 'taskSummary' }, getPlainEnglishDescription(row));
  const configured = renderToStaticMarkup(React.createElement(Description, {
    row: { name: 'Example item', plain_english_description: 'Shows the result for the reviewer.' }
  }));
  assert.match(configured, /Shows the result for the reviewer\./);
  const fallback = renderToStaticMarkup(React.createElement(Description, { row: { name: 'Example item' } }));
  assert.match(fallback, /Summary pending\. This item covers Example item\./);
  assert.doesNotMatch(fallback, /ROADMAP|workstream/i);
});

test('programme SSR props omit full briefs and keep only approval-flow metadata', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'briefs'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'features'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props, 'briefOverviewById'), false);
  assert.ok(props.approvalFlowsByWorkstream && typeof props.approvalFlowsByWorkstream === 'object');
  assert.ok(props.featureSummary && typeof props.featureSummary === 'object');
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'dependency_rules'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'status_values'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'brief_review_values'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'change_process'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(props.roadmap, 'decision_status_values'), false);
  assert.equal(props.roadmap.workstreams.some((row) => row.id.startsWith('DA-')), false);
  assert.deepEqual(Object.keys(props.roadmap.external_dependencies['DA-R1']).sort(), ['external_ref', 'id', 'lane', 'name', 'status', 'work_type']);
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

test('programme SSR keeps brief review state on roadmap rows and lazy-loads brief detail separately', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  const w1 = props.roadmap.workstreams.find((row) => row.id === 'W1');
  assert.equal(typeof w1?.brief_review_state, 'string');
  const approvalChild = props.roadmap.workstreams
    .flatMap((row) => row.children || [])
    .find((child) => (child.decision_requires || []).length > 0 && child.brief_path);
  assert.equal(typeof approvalChild?.brief_review_state, 'string');
});

test('programme SSR exposes generated summaries for generated-child workstreams', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  assert.ok(props.generated_summaries.W9);
  assert.ok(props.generated_summaries.W13);
});

test('programme SSR keeps W5B and W6 correction child order and exact estimates', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  const byId = Object.fromEntries(props.roadmap.workstreams.map((row) => [row.id, row]));
  assert.deepEqual(
    byId.W5B.children
      .filter((child) => ['W5B-11', 'W5B-12', 'W5B-13', 'W5B-14', 'W5B-15'].includes(child.id))
      .map((child) => ({ id: child.id, min: child.min_days, max: child.max_days, start_after: child.start_after })),
    [
      { id: 'W5B-11', min: 2, max: 3, start_after: ['W6C', 'W5B-8'] },
      { id: 'W5B-12', min: 2, max: 3, start_after: ['W6D', 'W5B-8'] },
      { id: 'W5B-13', min: 1, max: 2, start_after: ['W5B-7', 'W5B-9', 'W5B-10', 'W5B-11', 'W5B-12', 'W5B-14', 'W5B-15'] },
      { id: 'W5B-14', min: 2, max: 3, start_after: ['W6B', 'W5B-8'] },
      { id: 'W5B-15', min: 2, max: 4, start_after: ['W5B-3', 'W5B-7', 'W3C'] }
    ]
  );
  assert.deepEqual(
    ['W6A', 'W6B', 'W6C', 'W6D', 'W6E'].map((id) => {
      const correction = byId[id].children.find((child) => /correction and replay/i.test(child.name));
      return { parent: id, id: correction.id, min: correction.min_days, max: correction.max_days, start_after: correction.start_after };
    }),
    [
      { parent: 'W6A', id: 'W6A-6', min: 1, max: 2, start_after: ['W6A-5', 'W2'] },
      { parent: 'W6B', id: 'W6B-7', min: 1, max: 2, start_after: ['W6B-5', 'W6B-6', 'W2'] },
      { parent: 'W6C', id: 'W6C-8', min: 1, max: 2, start_after: ['W6C-6', 'W6C-7', 'W2'] },
      { parent: 'W6D', id: 'W6D-7', min: 1, max: 2, start_after: ['W6D-6', 'W2'] },
      { parent: 'W6E', id: 'W6E-7', min: 1, max: 2, start_after: ['W6E-6', 'W2'] }
    ]
  );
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

test('programme SSR roadmap carries live plain-English descriptions for post-launch work', async () => {
  const props = await buildProgrammePageProps(process.cwd());
  const byId = Object.fromEntries(props.roadmap.workstreams.map((row) => [row.id, row]));
  assert.equal(byId.W15P.plain_english_description, 'Protects private enterprise documents before any drafting or review feature can use them.');
  assert.equal(byId.W15V.plain_english_description, 'Independently tests that private documents stay within the correct client account and do not leak into public data.');
  assert.equal(byId.W15.plain_english_description, 'Drafts Background disclosure and reviews draft chronologies from private client material after public launch.');
});
