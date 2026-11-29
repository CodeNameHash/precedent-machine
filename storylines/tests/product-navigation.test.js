const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const swc = require('next/dist/build/swc');
const React = require('react');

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
  assert.deepEqual(items.map(item => item.label), ['Deals','Companies','General search','Current deal']);
  assert.equal(items.find(item => item.label === 'Current deal').href,
    `/storylines/deals/deal%2Fone?job_id=${encodeURIComponent(jobId)}`);
  assert.equal(items.filter(item => item.current).length, 1);
  const saved = productNavigationItems({ pathname: '/storylines/admin/storyline-analysis', jobId, privateTools: true });
  assert.equal(saved.filter(item => item.current).length, 0);
  const releaseId = `storyline-release:${'b'.repeat(64)}`;
  const reviewed = productNavigationItems({ pathname: '/storylines/admin/storyline-analysis', jobId,
    storylineReleaseId: releaseId, privateTools: true });
  assert.deepEqual(reviewed.map(item=>item.label),['Deals','Companies','General search']);
  assert.deepEqual(productNavigationItems({ pathname: '/storylines/deals' }).map(item => item.label),
    ['Deals']);
  assert.equal(savedDealHref({ transaction_id: 'deal/one', ordinary_analysis_job_id: jobId,
    storyline_release_id: `storyline-release:${'b'.repeat(64)}` }),
  `/storylines/deals/deal%2Fone?job_id=${encodeURIComponent(jobId)}`
    + `&storyline_release_id=${encodeURIComponent(`storyline-release:${'b'.repeat(64)}`)}`);
  const compare = productNavigationItems({ pathname: '/storylines/compare', privateTools: true });
  assert.deepEqual(compare.filter(item => item.current).map(item => item.label), []);
  const company = productNavigationItems({ pathname: '/storylines/companies/[companyId]', privateTools: true });
  assert.deepEqual(company.filter(item => item.current).map(item => item.label), ['Companies']);
});

test('both review entry paths use the shared navigation without inventing a current deal', () => {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-review.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' }, module: { type: 'commonjs' } });
  const originalLoad = Module._load;
  const navigation = () => null;
  const scopeView = () => null;
  Module._load = function load(request, parent, isMain) {
    if (request === '../../../storylines/components/chrome/ProductNavigation.js') return navigation;
    if (request === '../../../storylines/components/storylines/ReadScopeView.js') return { ReadScopeView: scopeView };
    if (request.endsWith('.css') || request.startsWith('../../../storylines/lib/server/')) return {};
    if (request === '../../../storylines/lib/storylines/phase1c-review-transport.js') {
      return { decodePhase1CReviewTransport: value => value };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  let Page;
  try {
    const loaded = new Module(filename, module); loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename)); loaded._compile(code, filename);
    Page = loaded.exports.default;
  } finally { Module._load = originalLoad; }
  for (const props of [{ workspace: null, unavailable: 'Unavailable' },
    { readScopeView: { read_scope: { analysis_run_id: 'saved' } },
      readScopeWorkspaceKey: 'exact-workspace', readScopeNavigation: { saved: true } }]) {
    const children = React.Children.toArray(Page(props).props.children);
    const header = children.find(child => child.type === navigation);
    assert.deepEqual(header.props, { pathname: '/storylines/admin/storyline-review', privateTools: true });
    if (props.readScopeView) {
      const content = children.find(child => child.type === scopeView);
      assert.equal(content.props.scopeView, props.readScopeView);
      assert.equal(content.props.workspaceKey, 'exact-workspace');
      assert.equal(content.props.navigation, props.readScopeNavigation);
    }
  }
});
