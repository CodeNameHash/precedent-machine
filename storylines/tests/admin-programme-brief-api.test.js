const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { skipIfCi } = require('./helpers/ci-network-capable');

const { buildAgentPrompt } = require('../lib/admin/programme-agent-prompt');
const { readBriefById } = require('../lib/admin/programme-briefs');

async function loadHandler() {
  const routePath = path.resolve(__dirname, '../../pages/api/storylines/admin/programme-brief.js');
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
    const url = new URL(req.url, 'http://127.0.0.1');
    req.query = Object.fromEntries(url.searchParams.entries());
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

function expectedBriefDigest(value) {
  return require('node:crypto').createHash('sha256').update(JSON.stringify(value, null, 2) + '\n').digest('hex');
}

test('programme brief API lazy-loads one brief and preserves prompt content', async (t) => {
  if (skipIfCi(t, 'programme brief API test')) return;
  const direct = readBriefById(process.cwd(), 'W1-3');
  await withServer(async (server) => {
    const res = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-brief?id=W1-3',
      headers: exactOriginHeaders(server)
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.id, 'W1-3');
    assert.equal(res.body.brief_path, direct.brief_path);
    assert.equal(res.body.digest, direct.digest);
    assert.equal(res.body.digest, expectedBriefDigest(direct.brief));
    assert.deepEqual(res.body.brief, direct.brief);
    assert.equal(buildAgentPrompt(res.body.brief), buildAgentPrompt(direct.brief));
  });
});

test('programme brief API rejects missing brief ids and unknown rows', async (t) => {
  if (skipIfCi(t, 'programme brief API test')) return;
  await withServer(async (server) => {
    const missingId = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-brief',
      headers: exactOriginHeaders(server)
    });
    assert.equal(missingId.statusCode, 400);
    assert.equal(missingId.body.error, 'invalid_brief_id');

    const unknown = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-brief?id=W404',
      headers: exactOriginHeaders(server)
    });
    assert.equal(unknown.statusCode, 404);
    assert.equal(unknown.body.error, 'brief_not_found');
  });
});

test('programme brief API rejects wrong local port and enforces same-origin referer fallback', async (t) => {
  if (skipIfCi(t, 'programme brief API test')) return;
  await withServer(async (server) => {
    const wrongPort = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-brief?id=W1-3',
      headers: { host: '127.0.0.1:4174', origin: 'http://127.0.0.1:9999' }
    });
    assert.equal(wrongPort.statusCode, 403);
    assert.equal(wrongPort.body.error, 'cross_origin_forbidden');

    const refererOk = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-brief?id=W1-3',
      headers: { host: '127.0.0.1:4174', referer: 'http://127.0.0.1:4174/admin/programme', 'sec-fetch-site': 'same-origin' }
    });
    assert.equal(refererOk.statusCode, 200);

    const refererMissingMetadata = await httpRequest(server, {
      pathName: '/api/storylines/admin/programme-brief?id=W1-3',
      headers: { host: '127.0.0.1:4174', referer: 'http://127.0.0.1:4174/admin/programme' }
    });
    assert.equal(refererMissingMetadata.statusCode, 403);
    assert.equal(refererMissingMetadata.body.error, 'missing_same_origin_fetch_metadata');
  });
});

test('programme brief API rejects roadmap rows outside docs workstreams boundary', () => {
  const roadmap = {
    workstreams: [{ id: 'W1-3', brief_path: 'docs/core/FEATURES.json', children: [] }]
  };
  assert.throws(
    () => readBriefById(process.cwd(), 'W1-3', roadmap),
    /docs\/workstreams\/<ID>\.json/
  );
});
