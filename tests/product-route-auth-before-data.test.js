// Every route under pages/api/product/ refuses a request that carries no
// session and no internal token, and does so before it reads or writes
// anything. The middleware is the first gate; this proves the second, the
// handler's own, so a route never serves data on the gate alone.
//
// The routes are found on disk, not listed here, so a route added later is
// covered without anyone remembering to add it. Each is loaded as Next would
// load it, with one substitution: lib/supabase returns a client that records
// any use. The handler is then called once per HTTP method with no
// credentials. It must answer 401 (or 405 for a method it does not serve)
// and must not have touched the client.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const ROOT = path.join(__dirname, '..');
const PRODUCT_API = path.join(ROOT, 'pages', 'api', 'product');
const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolute) : [absolute];
  });
}

function recordingClient(uses) {
  const record = (name) => new Proxy(function used() {}, {
    get(_target, property) {
      if (property === 'then') return undefined;
      uses.push(`${name}.${String(property)}`);
      return record(`${name}.${String(property)}`);
    },
    apply() {
      uses.push(`${name}()`);
      return record(`${name}()`);
    },
  });
  return record('client');
}

// A .live.js file is the owner release's route entry for the handler beside
// it, and must be nothing but a re-export of that handler (and its config).
// Check the handler it names, so the live route is held to the same rule.
const LIVE_ALIAS = /^export \{ default(?:, config)? \} from '\.\/([\w[\]-]+\.js)';\n?$/;

function loadRoute(file, uses) {
  if (file.endsWith('.live.js')) {
    const alias = fs.readFileSync(file, 'utf8').match(LIVE_ALIAS);
    assert.ok(alias, `${path.relative(ROOT, file)} must be an exact re-export of the handler beside it`);
    return loadRoute(path.join(path.dirname(file), alias[1]), uses);
  }
  const source = fs.readFileSync(file, 'utf8');
  const imports = [...source.matchAll(/^import\s+(.+?)\s+from\s+['"]([^'"]+)['"];?$/gm)];
  for (const [, , specifier] of imports) {
    assert.match(specifier, /\/lib\/supabase$/, `${path.relative(ROOT, file)} imports ${specifier}; teach this test what it is`);
  }
  const body = source
    .replace(/^import\s+.+?\s+from\s+['"][^'"]+['"];?$/gm, '')
    .replace(/^export\s+const\s+config\b/gm, 'const config')
    .replace(/\bexport\s+default\s+(async\s+function|function)\s+(\w+)/, 'module.exports = $1 $2')
    .replace(/\bexport\s+default\s+/, 'module.exports = ');
  const client = () => recordingClient(uses);
  const sandbox = {
    module: { exports: null },
    require: createRequire(file),
    getProductSupabase: client,
    getServiceSupabase: client,
    getSupabase: client,
    process,
    console: { error() {}, warn() {}, log() {} },
    Buffer, URL, URLSearchParams, setTimeout, clearTimeout,
  };
  vm.runInNewContext(body, sandbox, { filename: file });
  assert.equal(typeof sandbox.module.exports, 'function', `${path.relative(ROOT, file)} exports no handler`);
  return sandbox.module.exports;
}

function response() {
  return {
    statusCode: null,
    body: undefined,
    setHeader() { return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
    send(body) { this.body = body; return this; },
  };
}

const routes = walk(PRODUCT_API).filter((file) => file.endsWith('.js')).sort();

test('there are product routes to check', () => {
  assert.ok(routes.length >= 18, `found ${routes.length}`);
});

for (const file of routes) {
  const name = path.relative(ROOT, file).split(path.sep).join('/');
  test(`${name} refuses an unauthenticated request before touching data`, async () => {
    const saved = { ...process.env };
    process.env.SESSION_SECRET = 'route-auth-test-session-secret-not-used-elsewhere';
    delete process.env.PRODUCT_INTERNAL_TOKEN;
    try {
      const uses = [];
      const handler = loadRoute(file, uses);
      let refused = 0;
      for (const method of METHODS) {
        uses.length = 0;
        const res = response();
        await handler({
          method,
          headers: { 'x-pm-csrf': 'same-origin' },
          query: { id: '00000000-0000-4000-8000-000000000000', deals: 'd1', runs: 'a,b' },
          body: {},
        }, res);
        assert.ok([401, 405].includes(res.statusCode), `${method} answered ${res.statusCode}`);
        assert.deepEqual(uses, [], `${method} used the database client before authenticating`);
        if (res.statusCode === 401) refused += 1;
      }
      assert.ok(refused >= 1, 'no method reached the authentication check');
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    }
  });
}
