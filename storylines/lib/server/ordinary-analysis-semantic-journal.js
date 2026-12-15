'use strict';

const { randomUUID } = require('node:crypto');
const { contentId } = require('../storylines/phase0-analysis');
const { assertSemanticEmbeddingAuthority }
  = require('./ordinary-analysis-semantic-embedding-provider');
const AUTHORITY = /^semantic-embedding-authority:[a-f0-9]{64}$/;
const RESERVATION = /^semantic-embedding-reservation:[a-f0-9]{64}$/;
function fail(code = 'JOURNAL_INVALID') {
  throw new Error(`ORDINARY_ANALYSIS_SEMANTIC_EMBEDDING_${code}`);
}
function positive(value) { return Number.isSafeInteger(value) && value > 0; }
function createSupabaseSemanticEmbeddingJournal({ client } = {}) {
  if (typeof client?.rpc !== 'function') fail();
  async function call(name, args) {
    let response;
    try { response = await client.rpc(name, args); } catch { fail(); }
    if (response?.error) {
      if (response.error.message?.includes('SEMANTIC_JOURNAL_BUDGET_EXHAUSTED')) fail('BUDGET_EXHAUSTED');
      if (response.error.message?.includes('SEMANTIC_JOURNAL_AUTHORITY_REQUIRED')) fail('AUTHORITY_REQUIRED');
      fail();
    }
    if (!response?.data || typeof response.data !== 'object' || Array.isArray(response.data)) fail();
    return response.data;
  }
  async function reserve({ authority: input, request_digest, input_count, input_bytes }) {
    const authority = assertSemanticEmbeddingAuthority(input);
    if (!/^[a-f0-9]{64}$/.test(request_digest || '') || !positive(input_count)
      || !positive(input_bytes)) fail();
    const reservation_id = contentId('semantic-embedding-reservation', {
      authority_id: authority.authority_id, request_digest, nonce: randomUUID() });
    const result = await call('storyline_reserve_semantic_embedding', {
      p_authority: authority, p_reservation_id: reservation_id,
      p_request_digest: request_digest, p_input_count: input_count, p_input_bytes: input_bytes });
    if (Object.keys(result).join() !== 'reservation_id' || result.reservation_id !== reservation_id) fail();
    return { reservation_id };
  }
  async function finish(state, { authority_id, reservation_id, detail = {} }) {
    if (!AUTHORITY.test(authority_id || '') || !RESERVATION.test(reservation_id || '')
      || !detail || typeof detail !== 'object' || Array.isArray(detail)
      || Buffer.byteLength(JSON.stringify(detail)) > 65536) fail();
    const result = await call('storyline_finish_semantic_embedding', {
      p_authority_id: authority_id, p_reservation_id: reservation_id,
      p_state: state, p_detail: detail });
    if (Object.keys(result).length) fail();
  }
  async function inspect(authorityId) {
    if (!AUTHORITY.test(authorityId || '')) fail();
    const result = await call('storyline_inspect_semantic_embedding', { p_authority_id: authorityId });
    if (Object.keys(result).sort().join() !== ['request_count','input_count','input_bytes',
      'unresolved_reservation_ids'].sort().join()
      || ['request_count','input_count','input_bytes'].some(key => !Number.isSafeInteger(result[key])
        || result[key] < 0) || !Array.isArray(result.unresolved_reservation_ids)
      || result.unresolved_reservation_ids.some(id => !RESERVATION.test(id || ''))
      || new Set(result.unresolved_reservation_ids).size !== result.unresolved_reservation_ids.length) fail();
    return result;
  }
  return Object.freeze({ reserve, inspect,
    complete: input => finish('COMPLETED', input), fail: input => finish('FAILED', input) });
}
module.exports = { createSupabaseSemanticEmbeddingJournal };
