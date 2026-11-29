// Contract tests for the Sale Process module (storylines/) living inside
// this application.
//
// Each test pins one rule the integration established, so the two modules
// cannot quietly drift back into two applications: one route prefix, one
// root resolver, one login gate, one list of sections, two database
// configurations that never read each other's variables, and no second
// application configuration. storylines/docs/INTEGRATION.md states the rules
// in prose.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir, exts) {
  const out = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.extract-runs') continue;
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(rel, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(rel);
  }
  return out;
}

/** Source with whole-line comments dropped, so prose may name what code may not. */
const code = (rel) =>
  read(rel)
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');

const JS = ['.js', '.jsx', '.cjs', '.mjs'];
const PROCESS_PAGES = walk('pages/storylines', ['.js']);
const PROCESS_API = walk('pages/api/storylines', ['.js']);
const PROCESS_CRON = 'pages/api/cron/storylines-retry-pm-misses.js';
const PROCESS_LIB = walk('storylines/lib', JS);
const PROCESS_COMPONENTS = walk('storylines/components', JS);

test('the Sale Process module is present where the rules below expect it', () => {
  assert.ok(PROCESS_PAGES.length >= 30, 'pages under pages/storylines');
  assert.ok(PROCESS_API.length >= 30, 'API routes under pages/api/storylines');
  assert.ok(PROCESS_LIB.length >= 500, 'library under storylines/lib');
});

// ── one route prefix ─────────────────────────────────────────────────────

test('every route file that imports the Sale Process module is under its one prefix', () => {
  const allowed = new Set([...PROCESS_PAGES, ...PROCESS_API, PROCESS_CRON, 'pages/_app.js']);
  for (const file of walk('pages', ['.js'])) {
    if (allowed.has(file)) continue;
    assert.doesNotMatch(
      code(file),
      /['"](?:\.\.\/)+storylines\/|['"]@\/|@storylines\//,
      `${file} serves Sale Process code from outside /storylines or /api/storylines`,
    );
  }
});

test('the module has no page directory or application configuration of its own', () => {
  for (const leftover of [
    'storylines/pages',
    'storylines/next.config.js',
    'storylines/tailwind.config.js',
    'storylines/postcss.config.js',
    'storylines/vercel.json',
    'storylines/.vercelignore',
    'storylines/pnpm-lock.yaml',
    'storylines/.github',
    'storylines/styles/mtx-fonts.css',
    'storylines/styles/tailwind.css',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, leftover)), false, `${leftover} belongs to the host application`);
  }
});

test('file tracing covers only routes that exist, with paths inside the module', () => {
  const tracing = require('../storylines/next-file-tracing');
  const routes = Object.keys(tracing.includes);
  assert.ok(routes.length >= 15);
  for (const route of routes) {
    if (route === '/**') continue;
    assert.match(route, /^\/(api\/)?storylines(\/|$)/, `${route} is outside the Sale Process prefix`);
    const file = `pages${route}`;
    assert.ok(
      fs.existsSync(path.join(ROOT, `${file}.js`)) || fs.existsSync(path.join(ROOT, file, 'index.js')),
      `tracing names ${route}, which has no page`,
    );
    for (const traced of tracing.includes[route]) {
      assert.doesNotMatch(traced, /^(\.\.|\/|storylines\/)/, `${traced} must be relative to storylines/`);
    }
  }
  const host = read('next.config.js');
  assert.match(host, /require\('\.\/storylines\/next-file-tracing'\)/);
  assert.match(host, /`\.\/storylines\/\$\{file\}`/, 'the host must prefix every traced path');
});

// ── one root resolver ────────────────────────────────────────────────────

test('Sale Process code finds its files through lib/root.js, never process.cwd()', () => {
  // Four guards refuse a dangerous directory by comparing against the working
  // directory. That is what they mean, so they keep process.cwd().
  const guards = new Set([
    'storylines/lib/server/ordinary-source-execution-registry.js',
    'storylines/lib/storylines/codex-cli-response-journal.js',
    'storylines/lib/storylines/ordinary-analysis-worker.js',
  ]);
  for (const file of [...PROCESS_LIB, ...PROCESS_COMPONENTS, ...PROCESS_PAGES, ...PROCESS_API, PROCESS_CRON]) {
    if (file === 'storylines/lib/root.js') continue;
    const uses = code(file)
      .split('\n')
      .filter((line) => line.includes('process.cwd()'));
    if (guards.has(file)) {
      for (const line of uses) assert.match(line, /os\.homedir\(\)/, `${file}: only the directory guard may use process.cwd()`);
    } else {
      assert.deepEqual(uses, [], `${file} must resolve paths through storylines/lib/root.js`);
    }
  }
});

test('the root resolver answers correctly from both working directories', () => {
  const { storylinesRoot } = require('../storylines/lib/root');
  const saved = process.cwd();
  try {
    process.chdir(ROOT);
    assert.equal(storylinesRoot(), path.join(ROOT, 'storylines'), 'host server: cwd is the repository root');
    process.chdir(path.join(ROOT, 'storylines'));
    assert.equal(storylinesRoot(), path.join(ROOT, 'storylines'), 'module tests: cwd is already the root');
  } finally {
    process.chdir(saved);
  }
});

// ── two databases, never crossed ─────────────────────────────────────────

test('Sale Process code never reads the Deal Terms database variables, except for deal identity', () => {
  const hostVars = /process\.env\.(?:NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_ANON_KEY|SUPABASE_DB_URL|SUPABASE_DB_PASSWORD)\b/;
  for (const file of [...PROCESS_LIB, ...PROCESS_COMPONENTS, ...PROCESS_PAGES, ...PROCESS_API, PROCESS_CRON]) {
    if (file === 'storylines/lib/pm.js') continue;
    assert.doesNotMatch(code(file), hostVars, `${file} must not read the Deal Terms database variables`);
    assert.doesNotMatch(code(file), /PM_SUPABASE_/, `${file}: the PM_SUPABASE_* copy of the host configuration is retired`);
  }
  assert.match(code('storylines/lib/pm.js'), hostVars, 'lib/pm.js is the one reader, for deal identity');
});

test('loading Sale Process credentials never reads or changes the host variables', () => {
  const { loadServerEnv, EXPECTED_PROJECT_REF } = require('../storylines/lib/server/env');
  assert.doesNotMatch(code('storylines/lib/server/env.js'), /delete process\.env/, 'must not wipe host credentials');
  const keys = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_DB_URL'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) process.env[key] = `host-${key}`;
  try {
    const hosted = {
      STORYLINES_SUPABASE_URL: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
      STORYLINES_SUPABASE_SERVICE_ROLE_KEY: 'process-side-key',
    };
    const loaded = loadServerEnv('/nonexistent/.env.local', hosted);
    assert.equal(loaded.serviceKey, 'process-side-key');
    for (const key of keys) assert.equal(process.env[key], `host-${key}`, `${key} must be left exactly as it was`);
    // The host's own variables are not a fallback for the process database.
    assert.throws(
      () => loadServerEnv('/nonexistent/.env.local', {
        SUPABASE_URL: `https://${EXPECTED_PROJECT_REF}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: 'host-key',
      }),
      /not found/,
    );
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('the older env loader puts the process database under the STORYLINES_ prefix only', () => {
  const src = code('storylines/lib/env.js');
  assert.match(src, /STORYLINES_\$\{key\}/);
  assert.match(src, /SUPABASE_\(URL\|ANON_KEY\|SERVICE_ROLE_KEY\|DB_URL\|DB_PASSWORD\|REGION\)/);
});

// ── one login gate ───────────────────────────────────────────────────────

test('the session gate refuses every Sale Process page and API route without a session', async () => {
  const { decideAccess, PUBLIC_PATHS, PUBLIC_PREFIXES } = require('../lib/auth/gate');
  const env = { SESSION_SECRET: 'test-secret-test-secret-test-secret' };
  const toRoute = (file) =>
    `/${file
      .replace(/^pages\//, '')
      .replace(/\.js$/, '')
      .replace(/\/index$/, '')
      .replace(/\[(\w+)\]/g, 'x')}`;
  const probes = [...PROCESS_PAGES, ...PROCESS_API].map(toRoute);
  assert.ok(probes.length >= 60);
  for (const pathname of probes) {
    const decision = await decideAccess({ pathname, cookieHeader: null, authorizationHeader: null, env });
    assert.equal(decision.allow, false, `${pathname} must require a session`);
  }
  // A reviewer's HTTP Basic header is a Sale Process credential, not a host one.
  const basic = `Basic ${Buffer.from('reviewer:secret').toString('base64')}`;
  const withBasic = await decideAccess({ pathname: '/storylines/deals', cookieHeader: null, authorizationHeader: basic, env });
  assert.equal(withBasic.allow, false, 'a Basic header must not satisfy the host gate');
  for (const entry of [...PUBLIC_PATHS, ...PUBLIC_PREFIXES]) {
    assert.doesNotMatch(entry, /storylines|deal-objects/, `${entry} must not publish a Sale Process route`);
  }
});

test('the Sale Process cron route is its own gate and fails closed', async () => {
  const src = read(PROCESS_CRON);
  // The cookie gate lets /api/cron/ through, so the handler must refuse first.
  const body = src.slice(src.indexOf('export default async function handler'));
  const gateAt = body.indexOf('if (!authorised(req))');
  assert.ok(gateAt > 0, 'handler must call authorised(req)');
  for (const later of ['getPmClient(', 'getLocalClient(', 'createResolver(']) {
    assert.ok(body.indexOf(later) > gateAt, `${later} must run after the gate`);
  }
  assert.doesNotMatch(code(PROCESS_CRON), /process\.env\.CRON_SECRET\s*&&/, 'must not skip the check when the secret is unset');

  const { authorised } = await import('../pages/api/cron/edgar-watch.js');
  assert.equal(authorised({ headers: {} }, undefined), false, 'unset secret refuses');
  assert.equal(authorised({ headers: { authorization: 'Bearer x' } }, ''), false, 'empty secret refuses');
  assert.equal(authorised({ headers: { authorization: 'Bearer nope' } }, 's3cret'), false);
  assert.equal(authorised({ headers: { authorization: 'Bearer s3cret' } }, 's3cret'), true);

  const crons = JSON.parse(read('vercel.json')).crons.map((cron) => cron.path);
  assert.ok(crons.includes('/api/cron/storylines-retry-pm-misses'));
});

// ── one list of sections, one shell ──────────────────────────────────────

test('every masthead renders the one list of product sections', () => {
  const { PRODUCT_SECTIONS, productSections, isSectionActive } = require('../lib/product-sections');
  assert.deepEqual(PRODUCT_SECTIONS.map((section) => section.key), ['index', 'compare', 'sale-process', 'review']);
  assert.deepEqual(productSections().map((section) => section.key), ['index', 'compare', 'sale-process']);
  assert.deepEqual(productSections({ admin: true }).map((section) => section.key), ['index', 'compare', 'sale-process', 'review']);

  const byKey = Object.fromEntries(PRODUCT_SECTIONS.map((section) => [section.key, section]));
  assert.equal(isSectionActive(byKey.index, '/'), true);
  assert.equal(isSectionActive(byKey.index, '/compare'), false);
  assert.equal(isSectionActive(byKey['sale-process'], '/storylines/deals/[dealId]'), true);
  assert.equal(isSectionActive(byKey['sale-process'], '/storylines-other'), false);
  assert.equal(isSectionActive(byKey.compare, '/storylines/compare'), false);

  for (const section of PRODUCT_SECTIONS) {
    const file = section.href === '/' ? 'pages/index.js' : `pages${section.href}`;
    assert.ok(
      fs.existsSync(path.join(ROOT, file)) || fs.existsSync(path.join(ROOT, `${file}.js`)) || fs.existsSync(path.join(ROOT, file, 'index.js')),
      `${section.href} has no page`,
    );
  }
  for (const masthead of ['components/chrome/TopBar.jsx', 'components/chrome/PwBar.jsx', 'pages/index.js']) {
    const src = code(masthead);
    assert.match(src, /productSections\(/, `${masthead} must render lib/product-sections.js`);
    assert.doesNotMatch(src, /href="\/compare"|\['\/compare', 'Compare'\]|href: '\/compare'/, `${masthead} must not spell a section link by hand`);
  }
});

test('the app shell treats /storylines as the module boundary', () => {
  const app = code('pages/_app.js');
  assert.match(app, /const SALE_PROCESS_PREFIX = '\/storylines';/);
  assert.match(app, /<div className="sale-process">\s*<TopBar sticky=\{false\} \/>/);
  for (const sheet of ['globals', 'tokens', 'chrome', 'deal-page', 'storylines', 'brief']) {
    assert.match(app, new RegExp(`import '\\.\\./storylines/styles/${sheet}\\.css';`));
  }
});

// ── styles that cannot leak, fonts with one source ───────────────────────

function selectors(css) {
  const keyframes = /@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g;
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(keyframes, '')
    .replace(/@(?:media|supports)[^{]*\{/g, '')
    .split('}')
    .map((chunk) => chunk.split('{')[0].trim())
    .filter((selector) => selector && !selector.startsWith('@'))
    .flatMap((group) => group.split(',').map((s) => s.trim()))
    .filter(Boolean);
}

test('Sale Process stylesheets loaded app-wide cannot style a Deal Terms page', () => {
  const scoped = selectors(read('storylines/styles/globals.css'));
  assert.ok(scoped.length > 200);
  for (const selector of scoped) {
    assert.match(selector, /^\.sale-process\b/, `unscoped selector would leak: ${selector}`);
  }
  const prefixed = {
    'storylines/styles/chrome.css': /^\.mtx-/,
    'storylines/styles/deal-page.css': /^\.mtx-/,
    'storylines/styles/storylines.css': /^\.mtx-/,
    'storylines/styles/brief.css': /^(\.brf|:root\[data-theme=[^\]]+\] \.brf)/,
    'storylines/styles/tokens.css': /^(:root|html\.dark|\.mtx-)/,
  };
  for (const [file, pattern] of Object.entries(prefixed)) {
    for (const selector of selectors(read(file))) {
      assert.match(selector, pattern, `${file}: ${selector} is not namespaced`);
    }
  }
  // On the document root, tokens.css may set only its own --mtx-* variables.
  // (Inside .mtx-scope it may set anything: that is its own scope.)
  const postcss = require('postcss');
  postcss.parse(read('storylines/styles/tokens.css')).walkRules((rule) => {
    if (rule.selectors.some((selector) => /\.mtx-/.test(selector))) return;
    rule.walkDecls(/^--/, (decl) => {
      assert.match(decl.prop, /^--mtx-/, `${rule.selector} { ${decl.prop} } would redefine a host variable`);
    });
  });
});

test('no Sale Process stylesheet or page loads a font from another host', () => {
  for (const file of [...walk('storylines/styles', ['.css']), ...walk('storylines/components', ['.css']), ...walk('pages/storylines', ['.css'])]) {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com|@import\s+url\(\s*['"]?https?:/, file);
    assert.doesNotMatch(css, /@font-face/, `${file}: font faces are declared once, in the host's styles/`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'public/fonts/pw/OFL.txt')), 'the PW fonts ship with their licence');
});

// ── one build, one dependency set ────────────────────────────────────────

test('the host installs what the Sale Process module needs, at one version', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies['@precedent-machine/shared-source-core'], 'file:packages/shared-source-core');
  const vendored = JSON.parse(read('packages/shared-source-core/package.json'));
  assert.equal(vendored.version, '1.0.3', 're-vendor a named release; do not edit the package in place');
  // The process side's stores validate the client's exact response shape.
  const installed = require('@supabase/supabase-js/package.json').version.split('.').map(Number);
  assert.ok(installed[0] === 2 && installed[1] >= 110, `@supabase/supabase-js ${installed.join('.')} is older than the process side requires`);
  assert.match(pkg.scripts['storylines:test'], /cd storylines && .*run-active-tests\.js/);
  assert.deepEqual(JSON.parse(read('jsconfig.json')).compilerOptions.paths, { '@/*': ['./storylines/*'] });
});
