const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
const { skipIfCi } = require('./helpers/ci-network-capable');

const {
  MAX_PROPOSAL_BYTES,
  getCurrentRoadmapDigest,
  getSavedProposalDigest,
  readSavedProposal,
  resolveProposalPath,
  validateProposalTargets
} = require('../lib/admin/programme-proposal');

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function makeCanonicalRoadmap() {
  return {
    schema_version: 3,
    updated_on: '2026-09-04',
    workstreams: [
      {
        id: 'W1',
        name: 'Prototype',
        status: 'drafted',
        min_days: 2,
        max_days: 4,
        children: []
      },
      {
        id: 'W8',
        name: 'Five-deal proof',
        status: 'drafted',
        min_days: 4,
        max_days: 7,
        children: [
          {
            id: 'W8-1A',
            name: 'Freeze',
            summary: 'Canonical summary',
            status: 'drafted',
            min_days: 1,
            max_days: 2
          }
        ]
      }
    ],
    milestones: [],
    decision_gates: []
  };
}

function makeTempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-programme-proposal-'));
  writeJson(path.join(root, 'docs/core/ROADMAP.json'), makeCanonicalRoadmap());
  fs.mkdirSync(path.join(root, 'docs/reports'), { recursive: true });
  return root;
}

function readCanonicalRows(root) {
  const roadmap = JSON.parse(fs.readFileSync(path.join(root, 'docs/core/ROADMAP.json'), 'utf8'));
  return {
    w1: roadmap.workstreams.find((row) => row.id === 'W1'),
    w8: roadmap.workstreams.find((row) => row.id === 'W8'),
    w81a: roadmap.workstreams.find((row) => row.id === 'W8').children.find((row) => row.id === 'W8-1A')
  };
}

function makeProposal(root, overrides = {}) {
  const { w1, w81a } = readCanonicalRows(root);
  const proposal = {
    schema_version: 1,
    based_on: {
      roadmap_updated_on: '2026-09-04',
      roadmap_schema_version: 3,
      roadmap_digest: getCurrentRoadmapDigest(root)
    },
    expected_saved_digest: getSavedProposalDigest(root),
    task_changes: [
      {
        id: 'W1',
        before: w1,
        proposed: { ...w1, name: 'Prototype revised' },
        scope_note: 'Narrow scope note'
      }
    ],
    child_task_changes: [
      {
        parent_id: 'W8',
        child_id: 'W8-1A',
        before: w81a,
        proposed: { ...w81a, min_days: 2 },
        scope_note: null
      }
    ],
    feature_additions: [
      {
        id: 'IDEA-001',
        name: 'Local idea',
        status: 'proposal_only'
      }
    ]
  };
  return { ...proposal, ...overrides };
}

async function loadHandler() {
  const routePath = path.resolve(__dirname, '../../pages/api/storylines/admin/programme-proposal.js');
  const mod = await import(`${pathToFileURL(routePath).href}?t=${Date.now()}`);
  return mod.default;
}

async function loadRouteModule() {
  const routePath = path.resolve(__dirname, '../../pages/api/storylines/admin/programme-proposal.js');
  return import(`${pathToFileURL(routePath).href}?t=${Date.now()}`);
}

async function withServer(root, run) {
  const priorCwd = process.cwd();
  const priorEnv = process.env.NODE_ENV;
  process.chdir(root);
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
    process.chdir(priorCwd);
    process.env.NODE_ENV = priorEnv;
  }
}

async function httpRequest(server, { method, pathName = '/', headers = {}, body = null }) {
  const address = server.address();
  return await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: address.port,
      path: pathName,
      method,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsedBody = null;
        if (text) {
          try {
            parsedBody = JSON.parse(text);
          } catch {
            parsedBody = null;
          }
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          text,
          body: parsedBody
        });
      });
    });
    req.on('error', reject);
    if (body != null) req.write(body);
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

test('programme proposal API exports bodyParser false so handler owns raw JSON errors', async () => {
  const mod = await loadRouteModule();
  assert.deepEqual(mod.config, { api: { bodyParser: false } });
});

test('programme proposal API saves and reloads the fixed local proposal file over HTTP', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    const body = JSON.stringify(proposal);
    const postRes = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      }),
      body
    });
    assert.equal(postRes.statusCode, 200);
    assert.equal(postRes.body.saved, true);
    assert.equal(postRes.body.proposal_path, 'docs/reports/programme-change-proposal.json');

    const saved = readSavedProposal(root);
    assert.deepEqual(saved, proposal);
    assert.equal(fs.existsSync(resolveProposalPath(root)), true);

    const getRes = await httpRequest(server, {
      method: 'GET',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server)
    });
    assert.equal(getRes.statusCode, 200);
    assert.deepEqual(getRes.body.proposal, proposal);
    assert.equal(getRes.body.stale, false);
    assert.equal(getRes.body.saved_proposal_digest, getSavedProposalDigest(root));
  });
});

test('programme proposal API rejects malformed JSON over HTTP', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const bad = '{"schema_version":1,';
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(bad, 'utf8'))
      }),
      body: bad
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'invalid_json_body');
  });
});

test('programme proposal API rejects missing Origin on POST', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    const body = JSON.stringify(proposal);
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      },
      body
    });
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'missing_origin_header');
  });
});

test('programme proposal API rejects oversized raw body without trusted content-length', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const huge = 'x'.repeat(MAX_PROPOSAL_BYTES + 10);
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json'
      }),
      body: huge
    });
    assert.equal(res.statusCode, 413);
    assert.equal(res.body.error, 'payload_too_large');
  });
});

test('programme proposal API rejects stale base roadmap digests', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    proposal.based_on.roadmap_digest = 'f'.repeat(64);
    const body = JSON.stringify(proposal);
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      }),
      body
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'stale_base_roadmap_digest');
  });
});

test('programme proposal API rejects non-loopback and cross-origin requests', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    const body = JSON.stringify(proposal);
    const crossOriginRes = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        origin: 'https://example.com',
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      }),
      body
    });
    assert.equal(crossOriginRes.statusCode, 403);
    assert.equal(crossOriginRes.body.error, 'cross_origin_forbidden');
  });

  const priorCwd = process.cwd();
  const priorEnv = process.env.NODE_ENV;
  process.chdir(root);
  process.env.NODE_ENV = 'development';
  try {
    const handler = await loadHandler();
    const proposal = makeProposal(root);
    const body = JSON.stringify(proposal);
    const req = {
      method: 'POST',
      headers: {
        origin: 'http://127.0.0.1:4174',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      },
      socket: { remoteAddress: '10.0.0.8' },
      [Symbol.asyncIterator]: async function* () {
        yield Buffer.from(body, 'utf8');
      }
    };
    const res = {
      statusCode: 200,
      body: null,
      setHeader() { return this; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; }
    };
    await handler(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.error, 'loopback_only');
  } finally {
    process.chdir(priorCwd);
    process.env.NODE_ENV = priorEnv;
  }
});

test('programme proposal API rejects wrong local port for GET and POST', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    const body = JSON.stringify(proposal);

    const getRes = await httpRequest(server, {
      method: 'GET',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: {
        host: '127.0.0.1:4174',
        origin: 'http://127.0.0.1:9999'
      }
    });
    assert.equal(getRes.statusCode, 403);
    assert.equal(getRes.body.error, 'cross_origin_forbidden');

    const postRes = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: {
        host: '127.0.0.1:4174',
        origin: 'http://127.0.0.1:9999',
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      },
      body
    });
    assert.equal(postRes.statusCode, 403);
    assert.equal(postRes.body.error, 'cross_origin_forbidden');
  });
});

test('programme proposal API GET allows same-origin referer fallback only with fetch metadata', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const ok = await httpRequest(server, {
      method: 'GET',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: {
        host: '127.0.0.1:4174',
        referer: 'http://127.0.0.1:4174/admin/programme',
        'sec-fetch-site': 'same-origin'
      }
    });
    assert.equal(ok.statusCode, 200);

    const missingMetadata = await httpRequest(server, {
      method: 'GET',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: {
        host: '127.0.0.1:4174',
        referer: 'http://127.0.0.1:4174/admin/programme'
      }
    });
    assert.equal(missingMetadata.statusCode, 403);
    assert.equal(missingMetadata.body.error, 'missing_same_origin_fetch_metadata');
  });
});

test('programme proposal API streamed server path returns JSON errors for malformed and oversized bodies', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const bad = '{"schema_version":1,';
    const badRes = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(bad, 'utf8'))
      }),
      body: bad
    });
    assert.equal(badRes.statusCode, 400);
    assert.equal(badRes.headers['content-type'], 'application/json');
    assert.deepEqual(badRes.body, { error: 'invalid_json_body' });

    const huge = 'x'.repeat(MAX_PROPOSAL_BYTES + 10);
    const hugeRes = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json'
      }),
      body: huge
    });
    assert.equal(hugeRes.statusCode, 413);
    assert.equal(hugeRes.headers['content-type'], 'application/json');
    assert.deepEqual(hugeRes.body, { error: 'payload_too_large' });
  });
});

test('programme proposal API rejects unknown workstream ids', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    proposal.task_changes[0].id = 'W404';
    proposal.task_changes[0].proposed.id = 'W404';
    const body = JSON.stringify(proposal);
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      }),
      body
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.detail, /does not exist in ROADMAP/);
  });
});

test('programme proposal accepts a compact child before row without its non-editable summary', () => {
  const root = makeTempRoot();
  const proposal = makeProposal(root);
  delete proposal.child_task_changes[0].before.summary;
  assert.doesNotThrow(() => validateProposalTargets(root, proposal));
});

test('programme proposal API rejects wrong before state', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  await withServer(root, async (server) => {
    const proposal = makeProposal(root);
    proposal.task_changes[0].before = { ...proposal.task_changes[0].before, name: 'Wrong old state' };
    const body = JSON.stringify(proposal);
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      }),
      body
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.detail, /must equal the current canonical ROADMAP row/);
  });
});

test('programme proposal API rejects stale concurrent write', async (t) => {
  if (skipIfCi(t, 'programme proposal API test')) return;
  const root = makeTempRoot();
  const first = makeProposal(root);
  await fsp.writeFile(resolveProposalPath(root), `${JSON.stringify(first, null, 2)}\n`);
  const staleDigest = getSavedProposalDigest(root);
  const second = makeProposal(root, { expected_saved_digest: staleDigest });
  second.task_changes[0].proposed.name = 'Second proposal';
  const replacement = makeProposal(root);
  replacement.task_changes[0].proposed.name = 'Replacement already saved';
  await fsp.writeFile(resolveProposalPath(root), `${JSON.stringify(replacement, null, 2)}\n`);

  await withServer(root, async (server) => {
    const body = JSON.stringify(second);
    const res = await httpRequest(server, {
      method: 'POST',
      pathName: '/api/storylines/admin/programme-proposal',
      headers: exactOriginHeaders(server, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body, 'utf8'))
      }),
      body
    });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, 'stale_saved_proposal_digest');
  });
});
