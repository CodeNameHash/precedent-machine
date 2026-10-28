'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSemanticEncoderIdentity }
  = require('../lib/storylines/ordinary-analysis-semantic-search');
const { createSemanticEmbeddingAuthority, createFileSemanticEmbeddingJournal,
  createOpenAISemanticEmbeddingProvider }
  = require('../lib/server/ordinary-analysis-semantic-embedding-provider');

function setup(overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'semantic-embedding-'));
  const encoder = overrides.encoder || createSemanticEncoderIdentity({ model: 'text-embedding-test', dimensions: 2 });
  const authority = createSemanticEmbeddingAuthority({ purpose: 'QUERY_ENCODING',
    package_name: 'test-index', package_version: '1', encoder,
    max_requests: overrides.max_requests || 1, max_inputs: 1, max_input_bytes: 100,
    expires_at: overrides.expires_at || '2030-01-01T00:00:00.000Z' });
  const clock = () => new Date(overrides.now || '2029-01-01T00:00:00.000Z');
  const journal = createFileSemanticEmbeddingJournal({
    filePath: path.join(directory, 'journal.jsonl'), clock });
  return { directory, encoder, authority, journal, clock };
}

test('provider reserves durable budget before its one exact embedding request', async t => {
  const value = setup();
  t.after(() => fs.rmSync(value.directory, { recursive: true, force: true }));
  let called = 0;
  const provider = createOpenAISemanticEmbeddingProvider({ ...value, apiKey: 'test-key',
    fetchImpl: async (url, request) => {
      called += 1;
      assert.equal(value.journal.inspect(value.authority.authority_id).unresolved_reservation_ids.length, 1);
      assert.equal(url, 'https://api.openai.com/v1/embeddings');
      assert.deepEqual(JSON.parse(request.body), { model: 'text-embedding-test', input: ['query'],
        encoding_format: 'float', dimensions: 2 });
      return new Response(JSON.stringify({
        model: 'text-embedding-test', data: [{ index: 0, embedding: [1, 0] }],
        usage: { prompt_tokens: 1, total_tokens: 1 } }), { status: 200,
        headers: { 'x-request-id': 'request-1' } });
    } });
  const [encoded] = await provider.encode(['query'], { purpose: 'QUERY_ENCODING' });
  assert.equal(called, 1);
  assert.equal(encoded.text, 'query');
  assert.deepEqual(value.journal.inspect(value.authority.authority_id), {
    request_count: 1, input_count: 1, input_bytes: 5, unresolved_reservation_ids: [] });
  await assert.rejects(provider.encode(['again'], { purpose: 'QUERY_ENCODING' }),
    /BUDGET_EXHAUSTED/);
  assert.equal(called, 1);
});

test('expired authority rejects before reservation or network access', async t => {
  const value = setup({ expires_at: '2028-01-01T00:00:00.000Z' });
  t.after(() => fs.rmSync(value.directory, { recursive: true, force: true }));
  let called = false;
  const provider = createOpenAISemanticEmbeddingProvider({ ...value, apiKey: 'test-key',
    fetchImpl: async () => { called = true; } });
  await assert.rejects(provider.encode(['query'], { purpose: 'QUERY_ENCODING' }),
    /AUTHORITY_REQUIRED/);
  assert.equal(called, false);
  assert.equal(value.journal.inspect(value.authority.authority_id).request_count, 0);
});

test('Gateway uses its own endpoint and bound model identity with the same budget checks', async t => {
  const encoder = createSemanticEncoderIdentity({ provider: 'vercel-ai-gateway',
    model: 'openai/text-embedding-3-small', dimensions: 2 });
  const value = setup({ encoder });
  t.after(() => fs.rmSync(value.directory, { recursive: true, force: true }));
  let calls = 0;
  const provider = createOpenAISemanticEmbeddingProvider({ ...value, apiKey: 'test-oidc-token',
    fetchImpl: async (url, request) => {
      calls++;
      assert.equal(url, 'https://ai-gateway.vercel.sh/v1/embeddings');
      assert.equal(request.headers.Authorization, 'Bearer test-oidc-token');
      assert.equal(JSON.parse(request.body).model, encoder.model);
      return new Response(JSON.stringify({ model: encoder.model,
        data: [{ index: 0, embedding: [1, 0] }] }));
    } });
  const [query] = await provider.encode(['query'], { purpose: 'QUERY_ENCODING' });
  assert.equal(query.encoder_identity_digest, encoder.encoder_identity_digest);
  await assert.rejects(provider.encode(['query'], { purpose: 'QUERY_ENCODING' }), /BUDGET_EXHAUSTED/);
  assert.equal(calls, 1);
  const direct = createSemanticEncoderIdentity({ model: encoder.model, dimensions: 2 });
  assert.notEqual(direct.encoder_identity_digest, encoder.encoder_identity_digest);
});

test('encoder rejects unknown providers, missing Gateway prefix and endpoint substitution', () => {
  assert.throws(() => createSemanticEncoderIdentity({ provider: 'other', model: 'x', dimensions: 2 }), /ENCODER_INVALID/);
  assert.throws(() => createSemanticEncoderIdentity({ provider: 'vercel-ai-gateway', model: 'x', dimensions: 2 }), /ENCODER_INVALID/);
  const value = setup();
  try {
    assert.throws(() => createSemanticEmbeddingAuthority({ ...value.authority,
      encoder: { ...value.encoder, endpoint: 'https://example.com/embeddings' } }), /AUTHORITY_INVALID/);
  } finally { fs.rmSync(value.directory, { recursive: true, force: true }); }
});

test('caller mutations cannot redirect credentials or exceed reserved inputs', async t => {
  const value = setup();
  t.after(() => fs.rmSync(value.directory, { recursive: true, force: true }));
  const encoder = { ...value.encoder }, inputs = ['query'];
  let release;
  const pause = new Promise(resolve => { release = resolve; });
  const journal = { ...value.journal, async reserve(request) {
    const reservation = value.journal.reserve(request); await pause; return reservation;
  } };
  const provider = createOpenAISemanticEmbeddingProvider({ ...value, encoder, journal, apiKey: 'test-key',
    fetchImpl: async (url, request) => {
      assert.equal(url, value.encoder.endpoint);
      assert.deepEqual(JSON.parse(request.body).input, ['query']);
      return new Response(JSON.stringify({ model: value.encoder.model, data: [{ index: 0, embedding: [1, 0] }] }));
    } });
  encoder.endpoint = 'https://example.com/stolen';
  const pending = provider.encode(inputs, { purpose: 'QUERY_ENCODING' });
  inputs.push('x'.repeat(100)); release();
  const [query] = await pending;
  assert.equal(query.text, 'query');
  assert.equal(value.journal.inspect(value.authority.authority_id).input_bytes, 5);
});
