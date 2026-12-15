'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { registerJsxLoader } = require('./helpers/jsx-loader');

registerJsxLoader({ projectEsm: true });
const serve = require('../pages/api/research/seed').default;
const { createSessionToken } = require('../lib/auth/session');
const root = path.join(__dirname, '..');

test('import and API preserve rival bids, zero, missing values and unresolved evidence across retries', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-research-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const file = name => path.join(tmp, name);
  function python(script, ...args) {
    return spawnSync('python3', [path.join(root, script), ...args], { encoding: 'utf8' });
  }
  const fixture = python('tests/helpers/create-research-seed-fixture.py', tmp);
  assert.equal(fixture.status, 0, fixture.stderr);
  const output = file('private.sqlite');
  const owner = 'test-owner';
  const secret = 'research-seed-fixture';
  for (const [key, value] of Object.entries({ SEED_RESEARCH_OWNER_SUB: owner, SESSION_SECRET: secret })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const cookie = 'pm_session=' + await createSessionToken({ sub: owner, secret });
  const prevDatabase = process.env.SEED_RESEARCH_DATABASE;
  process.env.SEED_RESEARCH_DATABASE = output;
  t.after(() => {
    if (prevDatabase === undefined) delete process.env.SEED_RESEARCH_DATABASE;
    else process.env.SEED_RESEARCH_DATABASE = prevDatabase;
  });
  const agreed = {
    dealId: 'offer-a', target: 'Example Target', buyer: 'First Buyer', announced: '2020-05-01',
    label: 'Premium, 1 day before', value: '15%', comparison: 'same', sourceName: 'Filing',
    url: 'https://example.org/filing', location: 'Offer consideration and prior trading close',
  };
  const fee = { ...agreed, label: 'Break fee ($M)', value: '0' };
  function build(items) {
    fs.writeFileSync(file('research.json'), JSON.stringify(items));
    return python('scripts/registry/import-biopharma-seed.py', '--output', output,
      '--workbook', file('workbook.xlsx'), '--backup', file('backup.json'), '--snapshot', file('snapshot.html'),
      '--evidence', file('research.json'), '--evidence', file('research.json'));
  }
  async function request(query, method = 'GET', headers = { cookie }) {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; },
      status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await serve({ method, query, headers }, res);
    assert.equal(res.headers['Cache-Control'], 'private, no-store');
    return res;
  }
  assert.equal((await request({ view: 'availability' }, 'GET', {})).code, 401);
  const other = 'pm_session=' + await createSessionToken({ sub: 'another-member', secret });
  assert.equal((await request({ view: 'availability' }, 'GET', { cookie: other })).code, 403);
  assert.deepEqual((await request({ view: 'availability' })).body, { available: true });
  const imported = build([agreed, fee]);
  assert.equal(imported.status, 0, imported.stderr);
  const before = fs.readFileSync(output);
  const dispute = (await request({ deal: agreed.dealId, field: agreed.label })).body.rows[0];
  assert.equal(dispute.value, '15%');
  assert.equal(dispute.status, 'conflict');
  assert.deepEqual(dispute.evidence.map(item => item.kind), ['supplied', 'independent']);
  assert.match(dispute.evidence[0].value, /17%/);
  const corrected = (await request({ deal: fee.dealId, field: fee.label })).body.rows[0];
  assert.equal(corrected.value, '0');
  assert.equal(corrected.status, 'corroborated');
  assert.equal(corrected.evidence.length, 3);
  assert.match(corrected.evidence[1].value, /Corrected/);
  assert.equal((await request({ deal: 'offer-b', field: fee.label })).body.total, 0);
  assert.deepEqual((await request({ view: 'deals', review: 'conflict' })).body.rows.map(row => row.id), ['offer-a']);
  assert.equal((await request({ deal: 'missing' })).code, 404);
  assert.equal((await request({}, 'POST')).code, 405);

  for (const invalid of [
    { ...agreed, buyer: 'Rival Buyer' },
    { ...agreed, announced: '2020-05-04' },
    { ...agreed, value: '17%' },
  ]) {
    assert.notEqual(build([invalid]).status, 0);
    assert.deepEqual(fs.readFileSync(output), before);
  }
  assert.equal(build([agreed, fee]).status, 0);
  assert.deepEqual(fs.readFileSync(output), before);
});
