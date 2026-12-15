'use strict';

// Work package 53 (plan finding (289)): /api/health says which commit and
// which database a deployment is serving, without a session and without a
// secret. It exists because a day was lost to a deployment talking to a
// database nobody could identify from outside.
const assert = require('node:assert/strict');
const test = require('node:test');
const { PUBLIC_PATHS } = require('../lib/auth/gate');
const healthModule = require('../pages/api/health');
const handleHealth = healthModule.default || healthModule;

function responseDouble() {
  return {
    statusCode: null, headers: {}, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

test('the health route is public at the gate and reports the commit, the database ref and the key kind', () => {
  assert.equal(PUBLIC_PATHS.has('/api/health'), true);
  const previous = { ...process.env };
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://sjumbznveyyiizhwvixj.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = `sb_secret_${'x'.repeat(20)}`;
  process.env.VERCEL_GIT_COMMIT_SHA = 'e8717bd9';
  process.env.NEXT_PUBLIC_PRODUCT_LEGAL_SCHEMA_VERSION = 'LEGAL_SCHEMA/V2';
  try {
    const res = responseDouble();
    handleHealth({ method: 'GET' }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.commit, 'e8717bd9');
    assert.equal(res.body.supabase_ref, 'sjumbznveyyiizhwvixj');
    assert.equal(res.body.schema, 'LEGAL_SCHEMA/V2');
    assert.equal(res.body.key_kind, 'secret');
    assert.equal(res.body.v1_ref, 'sjumbznveyyiizhwvixj', 'with no product URL the V1 URL is also the product URL');
    assert.equal(res.body.v1_key_kind, 'secret');
    assert.doesNotMatch(JSON.stringify(res.body), /sb_secret_/, 'the key itself never appears');
    // A legacy JWT is reported as such — the failure this route was built to
    // make visible.
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.payload.signature';
    const legacy = responseDouble();
    handleHealth({ method: 'GET' }, legacy);
    assert.equal(legacy.body.key_kind, 'legacy-jwt');
    // No URL configured: not ok, no ref, still a 200 with the facts.
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    const missing = responseDouble();
    handleHealth({ method: 'GET' }, missing);
    assert.equal(missing.body.ok, false);
    assert.equal(missing.body.supabase_ref, null);
    // POST is refused.
    const refused = responseDouble();
    handleHealth({ method: 'POST' }, refused);
    assert.equal(refused.statusCode, 405);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});

test('the product database is chosen by one rule: product variables, then the server URL, then the public URL', () => {
  const { productDatabaseUrl, productServiceRoleKey } = require('../lib/product/product-database-env');
  assert.equal(productDatabaseUrl({ PRODUCT_SUPABASE_URL: 'p', SUPABASE_URL: 's', NEXT_PUBLIC_SUPABASE_URL: 'n' }), 'p');
  assert.equal(productDatabaseUrl({ SUPABASE_URL: 's', NEXT_PUBLIC_SUPABASE_URL: 'n' }), 's');
  assert.equal(productDatabaseUrl({ NEXT_PUBLIC_SUPABASE_URL: 'n' }), 'n');
  assert.equal(productDatabaseUrl({}), null);
  assert.equal(productServiceRoleKey({ PRODUCT_SUPABASE_SERVICE_ROLE_KEY: 'pk', SUPABASE_SERVICE_ROLE_KEY: 'sk' }), 'pk');
  assert.equal(productServiceRoleKey({ SUPABASE_SERVICE_ROLE_KEY: 'sk' }), 'sk');
  assert.equal(productServiceRoleKey({}), null);

  // The health route reports the project that rule selects, beside the V1 one.
  const previous = { ...process.env };
  process.env.PRODUCT_SUPABASE_URL = 'https://productrefaaaaaaaaaaa.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://v1refbbbbbbbbbbbbbbbb.supabase.co';
  delete process.env.NEXT_PUBLIC_PRODUCT_LEGAL_SCHEMA_VERSION;
  delete process.env.PRODUCT_LEGAL_SCHEMA_VERSION;
  try {
    const res = responseDouble();
    handleHealth({ method: 'GET' }, res);
    assert.equal(res.body.supabase_ref, 'productrefaaaaaaaaaaa');
    assert.equal(res.body.schema, 'LEGAL_SCHEMA/V1', 'with no schema variable the route reports the selection default');
    assert.equal(res.body.v1_ref, 'v1refbbbbbbbbbbbbbbbb');
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});
