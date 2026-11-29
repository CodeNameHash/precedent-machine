'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { contentId } = require('../storylines/phase0-analysis');
const { createSemanticQueryVector, encodeSemanticVector, isValidSemanticEncoder: validEncoder }
  = require('../storylines/ordinary-analysis-semantic-search');

const AUTHORITY_SCHEMA = 'storylines-semantic-embedding-authority/1.0.0';
const JOURNAL_SCHEMA = 'storylines-semantic-embedding-journal-event/1.0.0';
const PURPOSES = Object.freeze(['INDEX_BUILD', 'QUERY_ENCODING']);

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SEMANTIC_EMBEDDING_${code}`); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function assertAuthority(value) {
  if (!exactKeys(value, ['schema', 'authority_id', 'purpose', 'package_name',
    'package_version', 'encoder', 'max_requests', 'max_inputs', 'max_input_bytes',
    'expires_at']) || value.schema !== AUTHORITY_SCHEMA || !PURPOSES.includes(value.purpose)
    || typeof value.package_name !== 'string' || !value.package_name
    || typeof value.package_version !== 'string' || !value.package_version
    || !validEncoder(value.encoder)
    || !Number.isSafeInteger(value.max_requests) || value.max_requests < 1
    || !Number.isSafeInteger(value.max_inputs) || value.max_inputs < 1
    || !Number.isSafeInteger(value.max_input_bytes) || value.max_input_bytes < 1
    || typeof value.expires_at !== 'string' || !Number.isFinite(Date.parse(value.expires_at))) fail('AUTHORITY_INVALID');
  const { authority_id: omitted, ...body } = value;
  if (value.authority_id !== contentId('semantic-embedding-authority', body)) fail('AUTHORITY_INVALID');
  return Object.freeze(clone(value));
}
function createSemanticEmbeddingAuthority(input = {}) {
  const body = { schema: AUTHORITY_SCHEMA, purpose: input.purpose,
    package_name: input.package_name, package_version: input.package_version,
    encoder: clone(input.encoder), max_requests: input.max_requests,
    max_inputs: input.max_inputs, max_input_bytes: input.max_input_bytes,
    expires_at: input.expires_at };
  return assertAuthority({ ...body,
    authority_id: contentId('semantic-embedding-authority', body) });
}
function event(value) {
  const body = { schema: JOURNAL_SCHEMA, authority_id: value.authority_id,
    reservation_id: value.reservation_id, state: value.state,
    request_digest: value.request_digest, input_count: value.input_count,
    input_bytes: value.input_bytes, recorded_at: value.recorded_at,
    detail: value.detail };
  return { ...body, event_id: contentId('semantic-embedding-journal-event', body) };
}
function assertEvent(value) {
  if (!exactKeys(value, ['schema', 'event_id', 'authority_id', 'reservation_id', 'state',
    'request_digest', 'input_count', 'input_bytes', 'recorded_at', 'detail'])
    || value.schema !== JOURNAL_SCHEMA
    || !/^semantic-embedding-authority:[a-f0-9]{64}$/.test(value.authority_id || '')
    || !/^semantic-embedding-reservation:[a-f0-9]{64}$/.test(value.reservation_id || '')
    || !['RESERVED', 'COMPLETED', 'FAILED'].includes(value.state)
    || !/^[a-f0-9]{64}$/.test(value.request_digest || '')
    || !Number.isSafeInteger(value.input_count) || value.input_count < 1
    || !Number.isSafeInteger(value.input_bytes) || value.input_bytes < 1
    || !Number.isFinite(Date.parse(value.recorded_at))
    || !value.detail || typeof value.detail !== 'object' || Array.isArray(value.detail)) fail('JOURNAL_INVALID');
  const { event_id: omitted, ...body } = value;
  if (value.event_id !== contentId('semantic-embedding-journal-event', body)) fail('JOURNAL_INVALID');
  return clone(value);
}
function readEvents(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const stat = fs.lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) fail('JOURNAL_INVALID');
  const source = fs.readFileSync(filePath, 'utf8');
  if (!source) return [];
  if (!source.endsWith('\n')) fail('JOURNAL_INVALID');
  return source.trimEnd().split('\n').map(line => {
    try { return assertEvent(JSON.parse(line)); } catch { fail('JOURNAL_INVALID'); }
  });
}
function withLock(filePath, operation) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const lockPath = `${filePath}.lock`;
  let lock;
  try { lock = fs.openSync(lockPath, 'wx', 0o600); }
  catch { fail('JOURNAL_BUSY'); }
  try { return operation(); }
  finally { fs.closeSync(lock); fs.unlinkSync(lockPath); }
}
function appendEvent(filePath, value) {
  const handle = fs.openSync(filePath, 'a', 0o600);
  try { fs.writeSync(handle, `${JSON.stringify(value)}\n`); fs.fsyncSync(handle); }
  finally { fs.closeSync(handle); }
}
function createFileSemanticEmbeddingJournal({ filePath, clock = () => new Date() } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || typeof clock !== 'function') fail('JOURNAL_INVALID');
  function inspect(authorityId) {
    const rows = readEvents(filePath).filter(row => row.authority_id === authorityId);
    const reservations = rows.filter(row => row.state === 'RESERVED');
    const terminal = new Map(rows.filter(row => row.state !== 'RESERVED')
      .map(row => [row.reservation_id, row]));
    if (reservations.some(row => rows.filter(item => item.reservation_id === row.reservation_id
      && item.state === 'RESERVED').length !== 1)
      || rows.some(row => row.state !== 'RESERVED'
        && !reservations.some(reserved => reserved.reservation_id === row.reservation_id))
      || rows.filter(row => row.state !== 'RESERVED').length !== terminal.size) fail('JOURNAL_INVALID');
    return { request_count: reservations.length,
      input_count: reservations.reduce((sum, row) => sum + row.input_count, 0),
      input_bytes: reservations.reduce((sum, row) => sum + row.input_bytes, 0),
      unresolved_reservation_ids: reservations.filter(row => !terminal.has(row.reservation_id))
        .map(row => row.reservation_id) };
  }
  function reserve({ authority: authorityValue, request_digest, input_count, input_bytes }) {
    const authority = assertAuthority(authorityValue);
    if (!/^[a-f0-9]{64}$/.test(request_digest || '')
      || !Number.isSafeInteger(input_count) || input_count < 1
      || !Number.isSafeInteger(input_bytes) || input_bytes < 1) fail('RESERVATION_INVALID');
    return withLock(filePath, () => {
      const usage = inspect(authority.authority_id);
      if (usage.request_count + 1 > authority.max_requests
        || usage.input_count + input_count > authority.max_inputs
        || usage.input_bytes + input_bytes > authority.max_input_bytes) fail('BUDGET_EXHAUSTED');
      const recorded_at = clock().toISOString();
      const reservation_id = contentId('semantic-embedding-reservation', {
        authority_id: authority.authority_id, request_digest, input_count, input_bytes,
        recorded_at, nonce: crypto.randomBytes(16).toString('hex') });
      appendEvent(filePath, event({ authority_id: authority.authority_id, reservation_id,
        state: 'RESERVED', request_digest, input_count, input_bytes, recorded_at,
        detail: { purpose: authority.purpose } }));
      return { reservation_id };
    });
  }
  function finish(state, { authority_id, reservation_id, detail = {} }) {
    return withLock(filePath, () => {
      const rows = readEvents(filePath);
      const reserved = rows.find(row => row.authority_id === authority_id
        && row.reservation_id === reservation_id && row.state === 'RESERVED');
      if (!reserved || rows.some(row => row.reservation_id === reservation_id
        && row.state !== 'RESERVED')) fail('RESERVATION_INVALID');
      appendEvent(filePath, event({ ...reserved, state, recorded_at: clock().toISOString(), detail }));
    });
  }
  return Object.freeze({ inspect,
    reserve,
    complete(input) { return finish('COMPLETED', input); },
    fail(input) { return finish('FAILED', input); } });
}
function createOpenAISemanticEmbeddingProvider({ encoder, authority: authorityValue, journal,
  apiKey, fetchImpl = globalThis.fetch, clock = () => new Date(), timeoutMs = 30000 } = {}) {
  const authority = assertAuthority(authorityValue);
  if (!validEncoder(encoder) || JSON.stringify(encoder) !== JSON.stringify(authority.encoder)
    || typeof journal?.reserve !== 'function' || typeof journal?.complete !== 'function'
    || typeof journal?.fail !== 'function' || typeof apiKey !== 'string' || !apiKey
    || typeof fetchImpl !== 'function' || typeof clock !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) fail('CONFIG_INVALID');
  encoder = Object.freeze(clone(encoder));
  return Object.freeze({ encoder: clone(encoder),
    async encode(inputs, { purpose } = {}) {
      if (purpose !== authority.purpose || !Array.isArray(inputs) || inputs.length < 1
        || inputs.some(input => typeof input !== 'string' || !input)) fail('INPUT_INVALID');
      inputs = Object.freeze([...inputs]);
      if (clock().getTime() >= Date.parse(authority.expires_at)) fail('AUTHORITY_REQUIRED');
      const input_bytes = inputs.reduce((sum, input) => sum + Buffer.byteLength(input, 'utf8'), 0);
      const request = { model: encoder.model, input: inputs,
        encoding_format: 'float', dimensions: encoder.dimensions };
      const request_digest = crypto.createHash('sha256')
        .update(JSON.stringify(request)).digest('hex');
      let reservation;
      try { reservation = await journal.reserve({ authority, request_digest,
        input_count: inputs.length, input_bytes }); }
      catch (error) {
        if (/_BUDGET_EXHAUSTED$/.test(error.message || '')) fail('BUDGET_EXHAUSTED');
        throw error;
      }
      let response;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        response = await fetchImpl(encoder.endpoint, { method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(request), signal: controller.signal });
        if (!response || response.status !== 200) fail('PROVIDER_FAILED');
        if (typeof response.body?.getReader !== 'function') fail('PROVIDER_FAILED');
        const reader = response.body.getReader();
        const chunks = []; let byteCount = 0;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            byteCount += chunk.value.byteLength;
            if (byteCount > 2 * 1024 * 1024) {
              await reader.cancel(); fail('PROVIDER_FAILED');
            }
            chunks.push(Buffer.from(chunk.value));
          }
        } finally { reader.releaseLock(); }
        const responseText = Buffer.concat(chunks).toString('utf8');
        let payload;
        try { payload = JSON.parse(responseText); } catch { fail('PROVIDER_FAILED'); }
        if (!payload || (payload.model !== undefined && payload.model !== encoder.model)
          || !Array.isArray(payload.data) || payload.data.length !== inputs.length) fail('PROVIDER_FAILED');
        const ordered = [...payload.data].sort((a, b) => a.index - b.index);
        if (ordered.some((row, index) => row.index !== index || !Array.isArray(row.embedding)
          || row.embedding.length !== encoder.dimensions
          || row.embedding.some(number => !Number.isFinite(number)))) fail('PROVIDER_FAILED');
        const encoded = ordered.map((row, index) => purpose === 'QUERY_ENCODING'
          ? createSemanticQueryVector({ text: inputs[index], encoder, vector: row.embedding })
          : { text: inputs[index], text_sha256: crypto.createHash('sha256')
            .update(Buffer.from(inputs[index], 'utf8')).digest('hex'),
          encoder_identity_digest: encoder.encoder_identity_digest,
          vector: encodeSemanticVector(row.embedding, encoder) });
        const response_digest = crypto.createHash('sha256')
          .update(JSON.stringify(payload)).digest('hex');
        await journal.complete({ authority_id: authority.authority_id,
          reservation_id: reservation.reservation_id,
          detail: { response_digest, provider_request_id: response.headers?.get?.('x-request-id') || null,
            usage: payload.usage || null } });
        return encoded;
      } catch (error) {
        try { await journal.fail({ authority_id: authority.authority_id,
          reservation_id: reservation.reservation_id,
          detail: { error_code: /_PROVIDER_FAILED$/.test(error.message || '')
            ? 'PROVIDER_FAILED' : 'REQUEST_FAILED' } }); } catch { fail('JOURNAL_INVALID'); }
        if (/^ORDINARY_ANALYSIS_SEMANTIC_EMBEDDING_/.test(error.message || '')) throw error;
        fail('PROVIDER_FAILED');
      } finally { clearTimeout(timeout); }
    } });
}

module.exports = { AUTHORITY_SCHEMA, createSemanticEmbeddingAuthority,
  assertSemanticEmbeddingAuthority: assertAuthority, createFileSemanticEmbeddingJournal,
  createOpenAISemanticEmbeddingProvider };
