const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const swc = require('next/dist/build/swc');

function loadNavigation() {
  const filename = path.resolve(__dirname, '../components/chrome/ProductNavigation.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' }, module: { type: 'commonjs' } });
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = {}; };
  try { const loaded = new Module(filename, module); loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename)); loaded._compile(code, filename); return loaded.exports;
  } finally { if (prior) require.extensions['.css'] = prior; else delete require.extensions['.css']; }
}

test('product navigation has truthful primary routes and exact saved context', () => {
  const { productNavigationItems, savedDealHref } = loadNavigation();
  const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
  const items = productNavigationItems({ pathname: '/storylines/deals/[dealId]', dealId: 'deal/one', jobId,
    privateTools: true });
  assert.deepEqual(items.slice(0, 4).map(item => [item.label, item.href]), [
    ['Deals', '/storylines/deals'], ['Search', '/storylines/search'],
    ['Intake', '/admin/storyline-ingest'], ['Launch checklist', '/admin/launch-plan']]);
  assert.equal(items.find(item => item.label === 'Current deal').href,
    `/storylines/deals/deal%2Fone?job_id=${encodeURIComponent(jobId)}`);
  assert.equal(items.find(item => item.label === 'Saved analysis').href,
    `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}`);
  assert.equal(items.filter(item => item.current).length, 1);
  const saved = productNavigationItems({ pathname: '/admin/storyline-analysis', jobId, privateTools: true });
  assert.equal(saved.filter(item => item.current).length, 1);
  assert.equal(saved.find(item => item.current).label, 'Saved analysis');
  const releaseId = `storyline-release:${'b'.repeat(64)}`;
  const reviewed = productNavigationItems({ pathname: '/admin/storyline-analysis', jobId,
    storylineReleaseId: releaseId, privateTools: true });
  assert.equal(reviewed.find(item => item.current).label, 'Reviewed analysis');
  assert.equal(reviewed.find(item => item.current).href,
    `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}&storyline_release_id=${encodeURIComponent(releaseId)}`);
  assert.deepEqual(productNavigationItems({ pathname: '/storylines/deals' }).map(item => item.label),
    ['Deals', 'Phrasebook']);
  assert.equal(savedDealHref({ transaction_id: 'deal/one', ordinary_analysis_job_id: jobId,
    storyline_release_id: `storyline-release:${'b'.repeat(64)}` }),
  `/storylines/deals/deal%2Fone?job_id=${encodeURIComponent(jobId)}`
    + `&storyline_release_id=${encodeURIComponent(`storyline-release:${'b'.repeat(64)}`)}`);
});
