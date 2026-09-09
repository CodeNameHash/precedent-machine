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

function loadPage() {
  const filename = path.resolve(__dirname, '../pages/admin/launch-plan.js');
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

test('launch checklist application route is visible only in development and previews', async () => {
  const preview = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview'
  });
  const production = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'production'
  });
  const post = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'development'
  }, 'POST');

  assert.ok(preview.props.plan);
  assert.deepEqual(production, { notFound: true });
  assert.deepEqual(post, { notFound: true });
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
