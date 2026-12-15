'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { checkBundleSize } = require('../scripts/check-completed-reading-bundle-size.cjs');

test('bundle check requires real build traces and counts data once with runtime headroom', async t => {
  const repositoryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-size-test-'));
  t.after(() => fs.rmSync(repositoryRoot, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repositoryRoot, 'server-data'));
  const data = path.join(repositoryRoot, 'server-data/sample.json');
  fs.writeFileSync(data, '{}\n');
  await assert.rejects(checkBundleSize({ repositoryRoot }), /BUNDLE_BUILD_TRACE_REQUIRED/);
  for (const route of ['pages/storylines/deals.js', 'pages/storylines/deals/[dealId].js', 'pages/storylines/explore.js',
    'pages/storylines/companies.js', 'pages/storylines/companies/[companyId].js',
    ...['demand', 'search', 'notes'].map(name => `pages/api/storylines/registered-combined-reading-${name}.js`)]) {
    const file = path.join(repositoryRoot, '.next/server', route);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'module.exports = {};\n');
    fs.writeFileSync(file + '.nft.json', JSON.stringify({ version: 1, files: [path.relative(path.dirname(file), data)] }));
  }
  const result = await checkBundleSize({ repositoryRoot });
  assert.equal(result.data_bytes, 3); assert.equal(result.routes.length, 8);
  assert(result.routes.every(row => row.bytes === 24 && row.headroom_bytes === 225000000 - 24));
  const hosted = path.join(repositoryRoot, 'server-data/secureworks-hosted/.extract-runs/test');
  fs.mkdirSync(hosted, { recursive: true });
  const hostedFile = path.join(hosted, 'reading.json'); fs.writeFileSync(hostedFile, '{}');
  await assert.rejects(checkBundleSize({ repositoryRoot }), /BUNDLE_READING_FILE_MISSING/);
  fs.unlinkSync(hostedFile);
  fs.truncateSync(data, 225000000);
  await assert.rejects(checkBundleSize({ repositoryRoot }), /BUNDLE_SIZE_LIMIT_EXCEEDED/);
});

test('deployment upload rules reopen hosted extraction directories without reopening the root archive', () => {
  // The upload rules are the host application's: one .vercelignore at the
  // repository root, with this module's paths under storylines/.
  const rules = fs.readFileSync(path.join(__dirname, '../../.vercelignore'), 'utf8').split(/\r?\n/);
  assert(rules.includes('/storylines/.extract-runs'));
  for (const directory of ['storylines/server-data/completed-readings/**/.extract-runs', 'storylines/server-data/secureworks-hosted/.extract-runs']) {
    assert(rules.includes('!' + directory), 'Vercel checks directory names without a trailing slash');
    assert(rules.includes('!' + directory + '/**'));
  }
  assert(!rules.includes('!/storylines/.extract-runs') && !rules.includes('!storylines/.extract-runs/**'));
});
