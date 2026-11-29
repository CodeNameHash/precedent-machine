const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

const {
  getLaunchPlanServerSideProps,
  loadLaunchPlan,
  parseLaunchPlan
} = require('../lib/admin/launch-plan');

const PREVIEW = 'https://deal-storylines-phase-0-codenamehashs-projects.vercel.app';
const resultLink = (label, character) => `[${label}](${PREVIEW}/admin/storyline-analysis?job_id=`
  + `ordinary-analysis-job%3A${character.repeat(64)})`;
const SAVED_RESULTS_LINE = '- Saved evaluation results, no reruns: '
  + [resultLink('KCS, stopped after 81/183 sections', 'a'),
    resultLink('QTS proxy, stopped after 68/74 sections', 'b'),
    resultLink('Inphi, source reading complete but source checking stopped', 'c'),
    resultLink('QTS supplement, two flagged draft items', 'd')].join('; ')
  + '. These are partial or flagged results, not completed deal evaluations.';

function loadPage() {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/launch-plan.js');
  const { code } = swc.transformSync(fsSync.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename);
    return loaded.exports.default;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

test('launch plan derives phases, tasks and product outcomes from PLAN.md', async () => {
  const plan = await loadLaunchPlan(process.cwd());
  const source = await fs.readFile('docs/core/PLAN.md', 'utf8');
  const phaseField = source.match(/^- Current phase: (.+)$/m);
  const resultField = source.match(/^- Latest verified product result: (.*(?:\n[ \t]+[^\n]+)*)/m);
  assert.ok(phaseField);
  assert.ok(resultField);

  assert.equal(plan.sourcePath, 'docs/core/PLAN.md');
  assert.equal(plan.phases[0].label, 'Phase 0');
  assert.equal(plan.phases[0].dependency, 'None');
  assert.equal(plan.phases[1].dependency, 'Phase 0 exit');
  assert.equal(plan.currentPhase, phaseField[1]);
  assert.deepEqual(plan.phases.map((phase) => phase.label), [
    'Phase 0', 'Phase 1A', 'Phase 1B', 'Phase 1C', 'Phase 2',
    'Phase 3', 'Phase 4', 'Phase 5', 'Phase 6'
  ]);
  assert.equal(plan.outcomes.length, 12);
  assert.ok(plan.phases[0].tasks.length >= 10);
  assert.ok(plan.phases[0].exit.some((line) => line.includes('No model call occurs')));
  assert.equal(plan.observedResult, resultField[1].replace(/\s+/g, ' ').trim());
});

test('Phase 4 reconciliation classifications agree with the actual delivery checklist', async () => {
  const source = await fs.readFile('docs/core/PLAN.md', 'utf8');
  const phase = parseLaunchPlan(source).phases.find(row => row.label === 'Phase 4');
  const table = source.slice(source.indexOf('| Task | Classification and evidence still required |'))
    .split('\n\n')[0];
  const rows = [...table.matchAll(/^\| (\d+)\. [^|]+\| (Remaining|Verified)[^|]+\|$/gm)];
  assert.equal(rows.length, 13, 'Every reconciled task must have an explicit recognised state');
  for (const row of rows) {
    const task = phase.tasks[Number(row[1]) - 1];
    assert.ok(task, `Missing Phase 4 task ${row[1]}`);
    assert.equal(task.complete, row[2] === 'Verified', `Conflicting Phase 4 task ${row[1]}`);
  }
});

test('current extraction status does not include superseded running claims', async () => {
  const plan = await loadLaunchPlan(process.cwd());
  assert.match(plan.extractionTestResult, /^27 October:/);
  assert.match(plan.extractionTestResult, /Coverage and field support remain PARTIAL/);
  assert.match(plan.extractionTestResult, /failed at the account usage limit/);
  assert.doesNotMatch(plan.extractionTestResult, /reconciliation is running|Later calls remain/);
});

test('launch plan task completion derives only from PLAN.md checkboxes', () => {
  const plan = parseLaunchPlan(`
# Plan
- Current phase: Phase 2, remaining source-backed fact groups
- Forecast: first result after Phase 1
- Latest verified product result: one real source loaded through the
  shared boundary with exact bytes

## 1. Product outcome
Every Deal Storylines internal-release feature must work:
1. First feature.
2. Second feature.
## 2. Delivery rule

## 7. Delivery checklist
### Phase 0. First phase, 1 day
- [x] Finished item.
- [ ] Open item.
Exit:
- Exit condition.

### Phase 1. Second phase, 2 days
- [ ] Later item.
Exit:
- Later exit.
## 8. Lean verification
`);

  assert.equal(plan.phases[0].state, 'in_progress');
  assert.equal(plan.counts.completeTasks, 1);
  assert.equal(plan.counts.tasks, 3);
  assert.equal(plan.phases[1].state, 'not_started');
  assert.equal(plan.currentPhase, 'Phase 2, remaining source-backed fact groups');
  assert.equal(plan.observedResult, 'one real source loaded through the shared boundary with exact bytes');
});

test('extraction test findings appear without changing completion counts', () => {
  const source='## 7. Delivery checklist\n### Phase 4. Product\n- [ ] Complete evaluations.\n## 8. Lean verification';
  const before=parseLaunchPlan(source);
  const plan=parseLaunchPlan('- Extraction test result: Two calls completed. Both still fail source review.\n  No results were accepted.\n'+source);
  assert.equal(plan.extractionTestResult,'Two calls completed. Both still fail source review. No results were accepted.');
  assert.equal(before.extractionTestResult,null);
  assert.deepEqual(plan.counts,before.counts);
  const html=renderToStaticMarkup(React.createElement(loadPage(),{plan}));
  assert.match(html,/aria-label="Extraction test result"/);
  assert.match(html,/Both still fail source review/);
});

test('current extraction status does not absorb the older completed-extraction checkpoint', () => {
  const plan = parseLaunchPlan(`
- Extraction test result: Fresh run saved 28 of 74 Background passages.
  Source-meaning review is incomplete. Reviewers are not running in the background.
  No new result is accepted or published.

- Historical extraction checkpoint: all five selected Backgrounds have completed extraction.

## 7. Delivery checklist
### Phase 4. Grounded output
- [ ] Complete the fresh pilot.
## 8. Lean verification
`);
  assert.match(plan.extractionTestResult, /28 of 74 Background passages/);
  assert.match(plan.extractionTestResult, /Source-meaning review is incomplete/);
  assert.match(plan.extractionTestResult, /not running in the background/);
  assert.doesNotMatch(plan.extractionTestResult, /all five selected Backgrounds have completed/);
  const html = renderToStaticMarkup(React.createElement(loadPage(), { plan }));
  assert.match(html, /28 of 74 Background passages/);
  assert.match(html, /No new result is accepted or published/);
});

test('current product work order is visible without changing checklist completion', async () => {
  const plan = await loadLaunchPlan(process.cwd());
  assert.equal(plan.productWorkOrder.length, 6);
  assert.match(plan.productWorkOrder[0], /original Metsera Merger Brief/);
  assert.match(plan.productWorkOrder[2], /reasons for rejecting a bid/);
  assert.match(plan.productWorkOrder[2], /conditional refusal/);
  const html = renderToStaticMarkup(React.createElement(loadPage(), { plan }));
  assert.match(html, /aria-label="Current product work order"/);
  assert.match(html, /Board meetings view/);
  assert.match(html, /No new model call is authorised/);
});

test('saved evaluation links and incomplete status derive from their one PLAN line', () => {
  const plan = parseLaunchPlan(`${SAVED_RESULTS_LINE}\n\n## 7. Delivery checklist\n## 8. Lean verification`);
  assert.equal(plan.savedEvaluationResults.items.length, 4);
  assert.deepEqual(plan.savedEvaluationResults.items.map(item => item.label), [
    'KCS, stopped after 81/183 sections',
    'QTS proxy, stopped after 68/74 sections',
    'Inphi, source reading complete but source checking stopped',
    'QTS supplement, two flagged draft items'
  ]);
  assert.ok(plan.savedEvaluationResults.items.every(item => item.href.startsWith(
    '/storylines/admin/storyline-analysis?job_id=ordinary-analysis-job%3A')));
  assert.equal(plan.savedEvaluationResults.note,
    'These are partial or flagged results, not completed deal evaluations.');
});

test('a plan without the saved-result line stays compatible and checklist counts do not change', () => {
  const source = `## 7. Delivery checklist
### Phase 0. First phase, 1 day
- [x] Finished item.
- [ ] Open item.
## 8. Lean verification`;
  const before = parseLaunchPlan(source);
  const after = parseLaunchPlan(`${SAVED_RESULTS_LINE}\n${source}`);
  assert.equal(before.savedEvaluationResults, null);
  assert.deepEqual(after.counts, before.counts);
  assert.deepEqual(after.phases, before.phases);
});

test('saved-result links reject unsafe or rebound destinations', () => {
  const unsafe = [
    resultLink('   ', 'a'),
    '[KCS](javascript:alert(1))',
    '[KCS](https://example.com/admin/storyline-analysis?job_id=ordinary-analysis-job%3A'
      + `${'a'.repeat(64)})`,
    `[KCS](${PREVIEW}/other?job_id=ordinary-analysis-job%3A${'a'.repeat(64)})`,
    `[KCS](${PREVIEW}/admin/storyline-analysis?job_id=ordinary-analysis-job%3A${'a'.repeat(64)}&x=1)`,
    `[KCS](${PREVIEW}/admin/storyline-analysis?job_id=wrong)`
  ];
  const relative = `[KCS](/admin/storyline-analysis?job_id=ordinary-analysis-job%3A${'a'.repeat(64)})`;
  assert.equal(parseLaunchPlan(SAVED_RESULTS_LINE.replace(
    resultLink('KCS, stopped after 81/183 sections', 'a'), relative))
    .savedEvaluationResults.items[0].href,
  `/storylines/admin/storyline-analysis?job_id=ordinary-analysis-job%3A${'a'.repeat(64)}`);
  for (const link of unsafe) assert.throws(() => parseLaunchPlan(SAVED_RESULTS_LINE.replace(
    resultLink('KCS, stopped after 81/183 sections', 'a'), link)),
  /LAUNCH_PLAN_SAVED_RESULT_INVALID/);
  const links = ['a', 'b', 'c', 'd'].map((character, index) => resultLink(`Result ${index + 1}`, character));
  const line = values => `- Saved evaluation results, no reruns: ${values.join('; ')}. Partial.`;
  for (const invalid of [links.slice(0, 3), [...links, resultLink('Result 5', 'e')],
    [links[0], links[0], links[2], links[3]]]) {
    assert.throws(() => parseLaunchPlan(line(invalid)), /LAUNCH_PLAN_SAVED_RESULT_INVALID/);
  }
});

test('saved-result labels render as escaped text and not markup', () => {
  const line = SAVED_RESULTS_LINE.replace('KCS, stopped after 81/183 sections',
    '<img src=x onerror=alert(1)>');
  const html = renderToStaticMarkup(React.createElement(loadPage(), {
    plan: parseLaunchPlan(`${line}\n## 7. Delivery checklist\n## 8. Lean verification`) }));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('aria-label="Saved evaluation results"'));
});

test('declared work in progress does not claim a completed task or phase', () => {
  const plan = parseLaunchPlan(`
## 7. Delivery checklist
### Phase 2. Fact groups, 2 days
- [x] Done.
### Phase 3. Ordinary use, 2 days
Work status: In progress
- [ ] Finish the ordinary flow.
Exit:
- Usable without a developer.
### Phase 4. Later work, 2 days
- [ ] Later task.
## 8. Lean verification
`);
  assert.equal(plan.phases[1].state, 'in_progress');
  assert.equal(plan.phases[2].state, 'not_started');
  assert.equal(plan.counts.completeTasks, 1);
  assert.equal(plan.counts.completePhases, 1);
});

test('explicit deferrals stay visible but do not count as active remaining work', () => {
  const plan = parseLaunchPlan(`
## 7. Delivery checklist
### Phase 4. Product
- [x] Verified result.
- [ ] Remaining result.
- [ ] DEFERRED: Larger trial.
### Phase 6. Deferred: Expansion
- [ ] Expand the collection.
- [ ] Verify the expansion.
## 8. Lean verification
`);
  assert.equal(plan.phases[0].tasks[1].state, 'remaining');
  assert.equal(plan.phases[0].tasks[2].state, 'deferred');
  assert.equal(plan.phases[1].state, 'deferred');
  assert.equal(plan.counts.completeTasks, 1);
  assert.equal(plan.counts.tasks, 5);
  assert.equal(plan.counts.activeTasks, 2);
  assert.equal(plan.counts.remainingTasks, 1);
  assert.equal(plan.counts.deferredTasks, 3);
  assert.equal(plan.counts.completePhases, 0);
  const html = renderToStaticMarkup(React.createElement(loadPage(), { plan }));
  assert.match(html, /Deferred/);
  assert.match(html, /Active tasks complete/);
});

test('launch checklist application route is visible only in development and previews', async () => {
  const credentials = [{ login: 'ben', reviewer_id: 'reviewer-ben',
    secret: 'a-long-test-only-secret-for-review' }];
  const headers = { authorization: `Basic ${Buffer.from(
    `${credentials[0].login}:${credentials[0].secret}`).toString('base64')}` };
  const context = () => ({ req: { headers }, res: { headers: {},
    setHeader(key, value) { this.headers[key] = value; } } });
  const previewContext = context();
  const preview = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify(credentials)
  }, 'GET', previewContext);
  const production = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'production'
  });
  const post = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'development'
  }, 'POST');

  assert.ok(preview.props.plan);
  assert.equal(previewContext.res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(previewContext.res.headers.Vary, 'Authorization');
  assert.deepEqual(production, { notFound: true });
  assert.deepEqual(post, { notFound: true });
  const contradictoryEnv = await getLaunchPlanServerSideProps('/does-not-exist', {
    NODE_ENV: 'development', VERCEL_ENV: 'production'
  }, 'GET', context());
  assert.deepEqual(contradictoryEnv, { notFound: true });
});

test('checklist refuses unauthorised reads before opening the plan file', async () => {
  for (const method of ['GET', 'HEAD']) {
    const res = { headers: {}, setHeader(key, value) { this.headers[key] = value; } };
    const denied = await getLaunchPlanServerSideProps('/does-not-exist', {
      NODE_ENV: 'production', VERCEL_ENV: 'preview'
    }, method, { req: { headers: {} }, res });
    assert.equal(res.statusCode, 401);
    assert.match(res.headers['WWW-Authenticate'], /^Basic realm=/);
    assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
    assert.equal(res.headers.Pragma, 'no-cache');
    assert.equal(res.headers.Vary, 'Authorization');
    assert.deepEqual(denied, { props: { plan: null, authenticationRequired: true } });
  }
  assert.deepEqual(await getLaunchPlanServerSideProps('/does-not-exist', {
    VERCEL_ENV: 'preview'
  }), { notFound: true });
  const html = renderToStaticMarkup(React.createElement(loadPage(), {
    plan: null, authenticationRequired: true
  }));
  assert.match(html, /Reviewer access required/);
  assert.doesNotMatch(html, /Saved evaluation results|Product navigation|ordinary-analysis-job/);
});

test('launch checklist renders the active five-deal pilot and defers expansion', async () => {
  const plan = await loadLaunchPlan(process.cwd());
  const html = renderToStaticMarkup(React.createElement(loadPage(), { plan }));
  assert.match(html, /<strong>Five deals<\/strong><p>existing-deal pilot, then Ben reviews before deal six<\/p>/);
  assert.match(html,
    /<h2>Twelve features for the five-deal pilot\. The 50-deal expansion is deferred\.<\/h2>/);
  assert.doesNotMatch(html, /manually selected US public-company M&amp;A deals/);
  assert.doesNotMatch(html, /Twelve features across all 50 deals/);
});

test('private preview completion does not close the programme checklist', async () => {
  const plan = await loadLaunchPlan(process.cwd());
  assert.equal(plan.phases.find(p => p.label === 'Phase 4').state, 'in_progress');
  assert.notEqual(plan.phases.find(p => p.label === 'Phase 5').state, 'complete');
  assert.equal(plan.phases.find(p => p.label === 'Phase 6').state, 'deferred');
  assert(plan.counts.remainingTasks > 0);
  assert.match(plan.reconciliation, /not the programme completion test/);
  const html = renderToStaticMarkup(React.createElement(loadPage(), { plan }));
  assert.match(html, /aria-label="Plan reconciliation"/);
  assert.match(html, /full agreed plan incomplete/);
});
