const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getLaunchPlanServerSideProps,
  loadLaunchPlan,
  parseLaunchPlan
} = require('../lib/admin/launch-plan');

test('launch plan derives phases, tasks and product outcomes from PLAN.md', async () => {
  const plan = await loadLaunchPlan(process.cwd());

  assert.equal(plan.sourcePath, 'docs/core/PLAN.md');
  assert.equal(plan.phases[0].label, 'Phase 0');
  assert.equal(plan.phases[0].dependency, 'None');
  assert.equal(plan.phases[1].dependency, 'Phase 0 exit');
  assert.deepEqual(plan.phases.map((phase) => phase.label), [
    'Phase 0', 'Phase 1A', 'Phase 1B', 'Phase 1C', 'Phase 2',
    'Phase 3', 'Phase 4', 'Phase 5', 'Phase 6'
  ]);
  assert.equal(plan.outcomes.length, 12);
  assert.ok(plan.phases[0].tasks.length >= 10);
  assert.ok(plan.phases[0].exit.some((line) => line.includes('No model call occurs')));
  assert.equal(
    plan.observedResult,
    'Ben published and activated the first real Metsera reviewed version with three accepted bid items and the Board item explicitly deferred; source coverage remains partial; the next work removes four-click publication and makes calibration distinct from normal automation'
  );
});

test('launch plan task and phase state changes only with PLAN.md checkboxes', () => {
  const plan = parseLaunchPlan(`
# Plan
- Current phase: Phase 0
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
  assert.equal(plan.observedResult, 'one real source loaded through the shared boundary with exact bytes');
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
