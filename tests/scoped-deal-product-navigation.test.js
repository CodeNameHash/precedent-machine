'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const cheerio = require('cheerio');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

const h = React.createElement;
function Link({ href, children, ...props }) { return h('a', { ...props, href }, children); }
function component(name) { return function Stub({ children }) {
  return h('div', { 'data-component': name }, children); }; }

function loadNavigation() {
  const filename = path.resolve(__dirname, '../components/chrome/ProductNavigation.js');
  const priorCss = require.extensions['.css'];
  const originalLoad = Module._load;
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  Module._load = function load(request, parent, isMain) {
    if (request === 'next/link') return { default: Link };
    return originalLoad.call(this, request, parent, isMain);
  };
  try { delete require.cache[filename]; return require(filename); }
  finally {
    Module._load = originalLoad;
    if (priorCss) require.extensions['.css'] = priorCss;
    else delete require.extensions['.css'];
  }
}

function loadPage() {
  const filename = path.resolve(__dirname, '../pages/storylines/deals/[dealId].js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), { filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' } });
  const ProductNavigation = loadNavigation();
  const originalLoad = Module._load;
  const dummy = component('unused');
  const aliases = {
    'next/head': component('head'), 'next/link': Link,
    '@/components/chrome/ProductNavigation': ProductNavigation,
    '@/components/storylines/LawyerReadingAccount': { LawyerReadingAccount: dummy },
    '@/components/storylines/CombinedReadingSearch': { CombinedReadingSearch: dummy },
    '@/components/storylines/prototype/EventConcepts.module.css': {},
    '@/components/storylines/LawyerEventDetails.module.css': {},
    '@/components/storylines/CombinedReadingSearch.module.css': {},
    '@/components/storylines/ScopedSaleProcessView': {
      ScopedSaleProcessView: component('scoped-sale-process'),
      scopedSaleProcessViewKey: value => `${value.jobId}:${value.storylineReleaseId || 'draft'}`
    },
    '@/components/chrome/brief/BriefMasthead': dummy,
    '@/components/chrome/brief/BriefBanner': { releaseSentence: () => '' },
    '@/components/chrome/brief/RetractableTray': dummy,
    '@/components/merger/Timeline': dummy, '@/components/merger/CategoryFilter': dummy,
    '@/components/merger/TabPlaceholder': dummy, '@/components/merger/MetricsTab': dummy,
    '@/components/merger/PeopleTab': dummy, '@/components/merger/ConflictsTab': dummy,
    '@/components/merger/DocumentsTab': dummy, '@/components/merger/ProcessTab': dummy,
    '@/components/merger/TermsTab': dummy,
    '@/components/merger/categories': { categories: {} },
    '@/components/ui/tabs': { Tabs: dummy, TabsContent: dummy, TabsList: dummy,
      TabsTrigger: dummy },
    '@/components/chrome/fidelity/TrustStrip': { TrustStrip: dummy },
    '@/components/storylines/deal/ActionList': { ActionList: dummy },
    '@/components/storylines/deal/ActionInspector': { ActionInspector: dummy },
    '@/lib/ui/format': { usd: String, pct: String },
    'date-fns': { format: String, parseISO: String },
    'lucide-react': { BarChart3: dummy, Users: dummy, AlertTriangle: dummy,
      FileText: dummy, Filter: dummy, Scale: dummy }
  };
  Module._load = function load(request, parent, isMain) {
    if (Object.hasOwn(aliases, request)) return aliases[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    const loaded = new Module(filename, module); loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename)); loaded._compile(code, filename);
    return loaded.exports.default;
  } finally { Module._load = originalLoad; }
}

const jobId = `ordinary-analysis-job:${'a'.repeat(64)}`;
const releaseId = `storyline-release:${'b'.repeat(64)}`;
const dealId = 'transaction:metsera';
function scoped(storylineReleaseId = null) {
  return { jobId, storylineReleaseId, initialView: 'account', displayMetadata: {
    title: storylineReleaseId ? 'Reviewed Metsera account' : 'Metsera machine draft' },
  initialAccountPage: { transaction_id: dealId }, scopeView: null,
  initialDraftPage: null, initialReadingPage: null };
}
function render(storylineReleaseId = null) {
  const Page = loadPage();
  return cheerio.load(renderToStaticMarkup(h(Page, {
    scopedSaleProcess: scoped(storylineReleaseId) })));
}

test('the scoped machine-draft deal page carries its exact context through ProductNavigation', () => {
  const $ = render();
  const navigation = $('[aria-label="Product navigation"]');
  assert.equal(navigation.length, 1);
  assert.deepEqual(navigation.find('a').map((_index, node) => $(node).text()).get(),
    ['Deals', 'Search', 'Compare', 'Intake', 'Launch checklist', 'Current deal', 'Saved analysis']);
  assert.equal(navigation.find('a').filter((_index, node) => $(node).text() === 'Compare')
    .attr('href'), '/storylines/compare');
  assert.equal(navigation.find('[aria-current="page"]').text(), 'Current deal');
  assert.equal(navigation.find('a').filter((_index, node) => $(node).text() === 'Current deal')
    .attr('href'), `/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`);
  assert.equal(navigation.find('a').filter((_index, node) => $(node).text() === 'Saved analysis')
    .attr('href'), `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}`);
  assert.equal($('[data-component="scoped-sale-process"]').length, 1);
});

test('the scoped reviewed deal page keeps the exact release in both navigation destinations', () => {
  const $ = render(releaseId);
  const navigation = $('[aria-label="Product navigation"]');
  const current = `/storylines/deals/${encodeURIComponent(dealId)}?job_id=${encodeURIComponent(jobId)}`
    + `&storyline_release_id=${encodeURIComponent(releaseId)}`;
  const review = `/admin/storyline-analysis?job_id=${encodeURIComponent(jobId)}`
    + `&storyline_release_id=${encodeURIComponent(releaseId)}`;
  assert.equal(navigation.find('a').filter((_index, node) => $(node).text() === 'Current deal')
    .attr('href'), current);
  assert.equal(navigation.find('a').filter((_index, node) => $(node).text() === 'Reviewed analysis')
    .attr('href'), review);
  assert.equal(navigation.find('[aria-current="page"]').text(), 'Current deal');
  assert.equal(navigation.find('a').filter((_index, node) => $(node).text() === 'Saved analysis').length, 0);
});
