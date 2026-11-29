const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const { skipIfCi } = require('./helpers/ci-network-capable');

const { readFeatures, readFeaturesWithDigest, buildFeatureSummary } = require('../lib/admin/programme-features');

async function loadHandler() {
  const routePath = path.resolve(__dirname, '../../pages/api/storylines/admin/programme-features.js');
  const mod = await import(`${pathToFileURL(routePath).href}?t=${Date.now()}`);
  return mod.default;
}

async function withServer(run) {
  const priorEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  const handler = await loadHandler();
  const server = http.createServer(async (req, res) => {
    res.status = function status(code) {
      res.statusCode = code;
      return res;
    };
    res.json = function json(payload) {
      const text = JSON.stringify(payload);
      if (!res.headersSent) res.setHeader('Content-Type', 'application/json');
      res.end(text);
      return res;
    };
    try {
      await handler(req, res);
    } catch (error) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  try {
    return await run(server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    process.env.NODE_ENV = priorEnv;
  }
}

async function httpRequest(server, { pathName, headers = {} }) {
  const address = server.address();
  return await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: address.port,
      path: pathName,
      method: 'GET',
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          statusCode: res.statusCode,
          body: text ? JSON.parse(text) : null
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function exactOriginHeaders(server, extra = {}) {
  const address = server.address();
  return {
    host: `127.0.0.1:${address.port}`,
    origin: `http://127.0.0.1:${address.port}`,
    ...extra
  };
}

test('programme features API lazy-loads the fixed feature register', async (t) => {
  if (skipIfCi(t, 'programme features API test')) return;
  const direct = readFeatures(process.cwd());
  const directWithDigest = readFeaturesWithDigest(process.cwd());
  await withServer(async (server) => {
    const res = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-features',
      headers: exactOriginHeaders(server)
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.digest, directWithDigest.digest);
    assert.equal(res.body.digest, crypto.createHash('sha256').update(JSON.stringify(direct, null, 2) + '\n').digest('hex'));
    assert.deepEqual({ ...res.body, digest: undefined }, { ...direct, digest: undefined });
  });
});

test('programme features API summary matches the loaded register', () => {
  const summary = buildFeatureSummary(process.cwd());
  const features = readFeatures(process.cwd());
  assert.equal(summary.total, features.features.length);
  assert.ok(Object.keys(summary.horizonCounts).length > 0);
  assert.ok(Object.keys(summary.deliveryStatusCounts).length > 0);
});

test('programme features API rejects wrong local port and allows same-origin referer fallback only with fetch metadata', async (t) => {
  if (skipIfCi(t, 'programme features API test')) return;
  await withServer(async (server) => {
    const wrongPort = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-features',
      headers: { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:9999' }
    });
    assert.equal(wrongPort.statusCode, 403);
    assert.equal(wrongPort.body.error, 'cross_origin_forbidden');

    const refererOk = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-features',
      headers: { host: '127.0.0.1:4174', referer: 'http://127.0.0.1:4174/admin/programme', 'sec-fetch-site': 'same-origin' }
    });
    assert.equal(refererOk.statusCode, 200);

    const refererMissingMetadata = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-features',
      headers: { host: '127.0.0.1:4174', referer: 'http://127.0.0.1:4174/admin/programme' }
    });
    assert.equal(refererMissingMetadata.statusCode, 403);
    assert.equal(refererMissingMetadata.body.error, 'missing_same_origin_fetch_metadata');
  });
});
