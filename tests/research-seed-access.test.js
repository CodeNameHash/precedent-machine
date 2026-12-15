const test = require('node:test');
const assert = require('node:assert/strict');
const { seedAccessStatus } = require('../lib/research/seed-access');
const { createSessionToken } = require('../lib/auth/session');

test('only the designated signed-in owner can open hosted research', async () => {
  const env = { SESSION_SECRET: 'session-test-fixture', SEED_RESEARCH_OWNER_SUB: 'owner', VERCEL: '1' };
  const signedIn = async (sub) => ({
    headers: { cookie: 'pm_session=' + await createSessionToken({ sub, secret: env.SESSION_SECRET }) },
  });
  const owner = await signedIn('owner');
  assert.equal(await seedAccessStatus(owner, env), 200);
  assert.equal(await seedAccessStatus(await signedIn('other'), env), 403);
  assert.equal(await seedAccessStatus({ headers: { authorization: 'Bearer local-test' } }, env), 401);
  assert.equal(await seedAccessStatus({ headers: { cookie: 'pm_session=invalid' } }, env), 401);
  const local = { SESSION_SECRET: env.SESSION_SECRET, AUTH_USERNAME: 'owner', SEED_RESEARCH_DATABASE: 'local.sqlite' };
  assert.equal(await seedAccessStatus(owner, local), 200);
  assert.equal(await seedAccessStatus(owner, { ...local, VERCEL: '1' }), 403);
  assert.equal(await seedAccessStatus(owner, { ...local, SEED_RESEARCH_PROJECT_REF: 'project' }), 403);
});

test('engine branch selects research only on the configured owner’s bare landing page', () => {
  const { shouldOpenResearchHome } = require('../lib/research/seed-home');
  const env = { SEED_RESEARCH_OWNER_SUB: 'lawyer', SEED_RESEARCH_PROJECT_REF: 'x'.repeat(20),
    SEED_RESEARCH_SNAPSHOT_SHA256: 'a'.repeat(64) };
  assert.equal(shouldOpenResearchHome('/', '', 'lawyer', env), true);
  for (const sub of ['other', '', undefined]) assert.equal(shouldOpenResearchHome('/', '', sub, env), false);
  assert.equal(shouldOpenResearchHome('/', '?workspace=corpus', 'lawyer', env), false);
  assert.equal(shouldOpenResearchHome('/', '', 'lawyer', {}), false);
  for (const path of ['/api/product/runs/example', '/api/storylines/source-intakes', '/review', '/storylines/deals']) {
    assert.equal(shouldOpenResearchHome(path, '', 'lawyer', env), false);
  }
});
