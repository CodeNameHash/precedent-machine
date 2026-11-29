const test = require('node:test');
const assert = require('node:assert/strict');

const { getLaunchPlanServerSideProps } = require('../lib/admin/launch-plan');
const { getProgrammeServerSideProps } = require('../lib/admin/programme-server-props');

test('legacy programme dashboard is outside the active route in every environment', async () => {
  for (const env of [
    { NODE_ENV: 'development' },
    { NODE_ENV: 'production', VERCEL_ENV: 'preview' },
    { NODE_ENV: 'production', VERCEL_ENV: 'production' }
  ]) {
    assert.deepEqual(await getProgrammeServerSideProps(process.cwd(), env), { notFound: true });
  }
});

test('launch checklist is absent from production and its preview props contain no credentials', async () => {
  const secret = 'test-review-secret-must-not-reach-props';
  const context = { req: { headers: { authorization:
    'Basic ' + Buffer.from('test-reviewer:' + secret).toString('base64') } },
  res: { setHeader() {} } };
  const production = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'production'
  });
  const preview = await getLaunchPlanServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
      { login: 'test-reviewer', reviewer_id: 'test-reviewer-id', secret }
    ]),
    SUPABASE_SERVICE_ROLE_KEY: 'must-not-reach-props',
    CRON_SECRET: 'must-not-reach-props'
  }, 'GET', context);

  assert.deepEqual(production, { notFound: true });
  const serialized = JSON.stringify(preview.props);
  assert.equal(serialized.includes('must-not-reach-props'), false);
  assert.equal(Object.hasOwn(preview.props, 'plan'), true);
  assert.ok(preview.props.plan);
  assert.equal(serialized.includes('test-reviewer-id'), false);
});
