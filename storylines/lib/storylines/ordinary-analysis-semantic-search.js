'use strict';

const { contentId } = require('./phase0-analysis');

const SCOPE_SCHEMA = 'storylines-ordinary-analysis-semantic-retrieval-scope/1.0.0';
const INDEX_SCHEMA = 'storylines-ordinary-analysis-semantic-index/1.0.0';
const PACKAGE_SCHEMA = 'storylines-ordinary-analysis-semantic-package/1.0.0';
const QUERY_SCHEMA = 'storylines-ordinary-analysis-semantic-search-query/1.0.0';
const RESULT_SCHEMA = 'storylines-ordinary-analysis-semantic-search-result/1.0.0';
const AVAILABILITY_SCHEMA = 'storylines-ordinary-analysis-semantic-search-availability/1.0.0';
const UNAVAILABLE_REASONS = Object.freeze([
  'SEMANTIC_INDEX_NOT_CONFIGURED', 'RETRIEVAL_POLICY_NOT_QUALIFIED',
  'QUERY_ENCODING_NOT_CONFIGURED', 'QUERY_ENCODING_AUTHORITY_REQUIRED',
  'QUERY_ENCODING_BUDGET_EXHAUSTED', 'QUERY_ENCODING_FAILED', 'QUERY_VECTOR_INVALID',
  'RETRIEVAL_SCOPE_DRIFT', 'SOURCE_BINDING_DRIFT'
]);
const ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const SCOPE_KEY = /^[a-z0-9][a-z0-9-]{0,79}$/;
const CURSOR = /^ordinary-analysis-semantic-search-cursor:[a-f0-9]{64}$/;

function fail(code = 'INPUT_INVALID') {
  throw new Error(`ORDINARY_ANALYSIS_SEMANTIC_SEARCH_${code}`);
}
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze); Object.freeze(value);
  }
  return value;
}
function text(value, maximum) {
  return typeof value === 'string' && value.trim() === value && value.length > 0
    && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value);
}
function same(left, right) {
  return left.length === right.length
    && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}
function digest(value) {
  return require('node:crypto').createHash('sha256').update(value).digest('hex');
}
function validEncoder(value) {
  return exactKeys(value, ['provider', 'endpoint', 'model', 'dimensions', 'encoding_format',
    'input_contract_version', 'encoder_identity_digest'])
    && ((value.provider === 'openai' && value.endpoint === 'https://api.openai.com/v1/embeddings')
      || (value.provider === 'vercel-ai-gateway'
        && value.endpoint === 'https://ai-gateway.vercel.sh/v1/embeddings'
        && /^[a-z0-9-]+\/[a-zA-Z0-9._/-]+$/.test(value.model)))
    && text(value.model, 120) && Number.isSafeInteger(value.dimensions)
    && value.dimensions > 0 && value.dimensions <= 4096 && value.encoding_format === 'float'
    && value.input_contract_version === 'storylines-exact-utf8-embedding-input/1.0.0'
    && /^[a-f0-9]{64}$/.test(value.encoder_identity_digest || '')
    && value.encoder_identity_digest === contentId('semantic-encoder', {
      provider: value.provider, endpoint: value.endpoint, model: value.model,
      dimensions: value.dimensions, encoding_format: value.encoding_format,
      input_contract_version: value.input_contract_version
    }).split(':')[1];
}
function createSemanticEncoderIdentity({ model, dimensions, provider = 'openai' } = {}) {
  const endpoint = provider === 'vercel-ai-gateway'
    ? 'https://ai-gateway.vercel.sh/v1/embeddings' : 'https://api.openai.com/v1/embeddings';
  const body = { provider, endpoint,
    model, dimensions, encoding_format: 'float',
    input_contract_version: 'storylines-exact-utf8-embedding-input/1.0.0' };
  const encoder_identity_digest = contentId('semantic-encoder', body).split(':')[1];
  const value = { ...body, encoder_identity_digest };
  if (!validEncoder(value)) fail('ENCODER_INVALID');
  return freeze(value);
}
function memberValid(member) {
  return exactKeys(member, ['scope_key', 'label', 'lane', 'transaction_id',
    'ordinary_analysis_job_id', 'analysis_run_id', 'analysis_snapshot_id',
    'storyline_release_id', 'ordinary_background_record_scope_id', 'background_record_ids'])
    && SCOPE_KEY.test(member.scope_key || '') && text(member.label, 160)
    && text(member.transaction_id, 128)
    && /^ordinary-analysis-job:[a-f0-9]{64}$/.test(member.ordinary_analysis_job_id || '')
    && /^analysis-run:[a-f0-9]{64}$/.test(member.analysis_run_id || '')
    && /^analysis-snapshot:[a-f0-9]{64}$/.test(member.analysis_snapshot_id || '')
    && ['DRAFT', 'REVIEWED'].includes(member.lane)
    && (member.lane === 'DRAFT' ? member.storyline_release_id === null
      : /^storyline-release:[a-f0-9]{64}$/.test(member.storyline_release_id || ''))
    && /^ordinary-background-record-scope:[a-f0-9]{64}$/
      .test(member.ordinary_background_record_scope_id || '')
    && Array.isArray(member.background_record_ids)
    && member.background_record_ids.every(id => ID.test(id || ''))
    && new Set(member.background_record_ids).size === member.background_record_ids.length;
}
function createSemanticRetrievalScope({ version, encoder, members } = {}) {
  if (!text(version, 120) || !validEncoder(encoder) || !Array.isArray(members)
    || members.length < 1 || members.length > 10 || members.some(row => !memberValid(row))) fail();
  if (new Set(members.map(row => row.scope_key)).size !== members.length) fail();
  const body = { schema: SCOPE_SCHEMA, version, encoder: clone(encoder),
    members: clone(members).map(row => ({ ...row,
      background_record_ids: [...row.background_record_ids].sort() }))
      .sort((a, b) => a.scope_key.localeCompare(b.scope_key)) };
  return freeze({ ...body, retrieval_scope_id: contentId('semantic-retrieval-scope', body) });
}
function assertScope(value) {
  if (!exactKeys(value, ['schema', 'version', 'encoder', 'members', 'retrieval_scope_id'])
    || value.schema !== SCOPE_SCHEMA) fail('SCOPE_INVALID');
  const rebuilt = createSemanticRetrievalScope(value);
  if (rebuilt.retrieval_scope_id !== value.retrieval_scope_id) fail('SCOPE_INVALID');
  return rebuilt;
}
function decodeVector(value, encoder) {
  if (!exactKeys(value, ['encoding', 'dimensions', 'bytes_sha256', 'bytes_base64'])
    || value.encoding !== 'float32-le/1.0.0' || value.dimensions !== encoder.dimensions
    || !/^[a-f0-9]{64}$/.test(value.bytes_sha256 || '')
    || typeof value.bytes_base64 !== 'string') fail('VECTOR_INVALID');
  const bytes = Buffer.from(value.bytes_base64, 'base64');
  if (bytes.length !== encoder.dimensions * 4 || digest(bytes) !== value.bytes_sha256
    || bytes.toString('base64') !== value.bytes_base64) fail('VECTOR_INVALID');
  const vector = Array.from({ length: encoder.dimensions }, (_, i) => bytes.readFloatLE(i * 4));
  if (vector.some(number => !Number.isFinite(number))
    || vector.every(number => number === 0)) fail('VECTOR_INVALID');
  return vector;
}
function encodeVector(numbers, encoder) {
  if (!Array.isArray(numbers) || numbers.length !== encoder.dimensions
    || numbers.some(number => !Number.isFinite(number)) || numbers.every(number => number === 0)) {
    fail('VECTOR_INVALID');
  }
  const bytes = Buffer.alloc(numbers.length * 4);
  numbers.forEach((number, index) => bytes.writeFloatLE(number, index * 4));
  const canonical = Array.from({ length: numbers.length }, (_, index) => bytes.readFloatLE(index * 4));
  if (canonical.some(number => !Number.isFinite(number))
    || canonical.every(number => number === 0)) fail('VECTOR_INVALID');
  return freeze({ encoding: 'float32-le/1.0.0', dimensions: numbers.length,
    bytes_sha256: digest(bytes), bytes_base64: bytes.toString('base64') });
}
function entryValid(entry, members, encoder) {
  const member = members.get(entry?.scope_key);
  if (!member || !exactKeys(entry, ['scope_key', 'record_id', 'occurrence_id', 'concept_id',
    'document_id', 'source_unit_id', 'evidence_span_id', 'start_byte', 'end_byte',
    'quotation', 'quotation_sha256', 'vector'])) return false;
  if (!member.background_record_ids.includes(entry.record_id) || !ID.test(entry.record_id || '')
    || !/^occurrence:[a-f0-9]{64}$/.test(entry.occurrence_id || '')
    || !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(entry.concept_id || '')
    || !/^[a-f0-9]{64}$/.test(entry.document_id || '')
    || !/^source-unit:[a-f0-9]{64}$/.test(entry.source_unit_id || '')
    || !/^evidence-span:[a-f0-9]{64}$/.test(entry.evidence_span_id || '')
    || !Number.isSafeInteger(entry.start_byte) || entry.start_byte < 0
    || !Number.isSafeInteger(entry.end_byte) || entry.end_byte <= entry.start_byte
    || typeof entry.quotation !== 'string' || !entry.quotation
    || Buffer.byteLength(entry.quotation, 'utf8') !== entry.end_byte - entry.start_byte
    || entry.quotation_sha256 !== digest(Buffer.from(entry.quotation, 'utf8'))) return false;
  try { decodeVector(entry.vector, encoder); } catch { return false; }
  return true;
}
function policyValid(value) {
  return exactKeys(value, ['retrieval_policy_id', 'name', 'version', 'minimum_score',
    'evaluation_id', 'state']) && ID.test(value.retrieval_policy_id || '')
    && text(value.name, 120) && text(value.version, 120)
    && typeof value.minimum_score === 'number' && Number.isFinite(value.minimum_score)
    && value.minimum_score >= -1 && value.minimum_score <= 1
    && ID.test(value.evaluation_id || '') && value.state === 'QUALIFIED'
    && value.retrieval_policy_id === contentId('semantic-retrieval-policy', {
      name: value.name, version: value.version, minimum_score: value.minimum_score,
      evaluation_id: value.evaluation_id, state: value.state
    });
}
function createSemanticRetrievalPolicy({ name, version, minimum_score, evaluation_id } = {}) {
  const body = { name, version, minimum_score, evaluation_id, state: 'QUALIFIED' };
  const value = { retrieval_policy_id: contentId('semantic-retrieval-policy', body), ...body };
  if (!policyValid(value)) fail('POLICY_INVALID');
  return freeze(value);
}
function createSemanticIndex({ version, retrieval_scope: scopeValue,
  retrieval_policy: policy, entries } = {}) {
  const scope = assertScope(scopeValue);
  const members = new Map(scope.members.map(row => [row.scope_key, row]));
  if (!text(version, 120) || !policyValid(policy) || !Array.isArray(entries)
    || entries.length < 1 || entries.some(row => !entryValid(row, members, scope.encoder))) fail();
  const keys = entries.map(row => `${row.scope_key}\0${row.record_id}\0${row.evidence_span_id}`);
  if (new Set(keys).size !== keys.length) fail();
  for (const member of scope.members) {
    const actual = [...new Set(entries.filter(row => row.scope_key === member.scope_key)
      .map(row => row.record_id))];
    if (!same(actual, member.background_record_ids)) fail('INDEX_INCOMPLETE');
  }
  const body = { schema: INDEX_SCHEMA, version, retrieval_scope_id: scope.retrieval_scope_id,
    encoder: clone(scope.encoder), retrieval_policy: clone(policy),
    entries: clone(entries).sort((a, b) => `${a.scope_key}\0${a.record_id}\0${a.evidence_span_id}`
      .localeCompare(`${b.scope_key}\0${b.record_id}\0${b.evidence_span_id}`)) };
  return freeze({ ...body, semantic_index_id: contentId('ordinary-analysis-semantic-index', body) });
}
function assertIndex(value) {
  if (!exactKeys(value, ['schema', 'version', 'retrieval_scope_id', 'encoder',
    'retrieval_policy', 'entries', 'semantic_index_id']) || value.schema !== INDEX_SCHEMA) {
    fail('INDEX_INVALID');
  }
  return clone(value);
}
function queryVectorValid(row, encoder) {
  if (!exactKeys(row, ['query_vector_id', 'text', 'text_sha256',
    'encoder_identity_digest', 'vector']) || !text(row.text, 512)
    || row.text.length < 3 || row.text_sha256 !== digest(Buffer.from(row.text, 'utf8'))
    || row.encoder_identity_digest !== encoder.encoder_identity_digest) return false;
  try { decodeVector(row.vector, encoder); } catch { return false; }
  return row.query_vector_id === contentId('ordinary-analysis-semantic-query-vector', {
    text: row.text, text_sha256: row.text_sha256,
    encoder_identity_digest: row.encoder_identity_digest, vector: row.vector
  });
}
function createSemanticPackage({ retrieval_scope: scopeValue, semantic_index: indexValue,
  cached_query_vectors = [] } = {}) {
  const scope = assertScope(scopeValue); const index = assertIndex(indexValue);
  let rebuiltIndex;
  try {
    rebuiltIndex = createSemanticIndex({ version: index.version, retrieval_scope: scope,
      retrieval_policy: index.retrieval_policy, entries: index.entries });
  } catch { fail('PACKAGE_INVALID'); }
  if (rebuiltIndex.semantic_index_id !== index.semantic_index_id
    || index.retrieval_scope_id !== scope.retrieval_scope_id
    || JSON.stringify(index.encoder) !== JSON.stringify(scope.encoder)
    || !Array.isArray(cached_query_vectors)
    || cached_query_vectors.some(row => !queryVectorValid(row, scope.encoder))) fail('PACKAGE_INVALID');
  const vectors = clone(cached_query_vectors).sort((a, b) => a.text.localeCompare(b.text));
  if (new Set(vectors.map(row => row.text)).size !== vectors.length) fail('PACKAGE_INVALID');
  const body = { schema: PACKAGE_SCHEMA, retrieval_scope: clone(scope),
    semantic_index: clone(index), cached_query_vectors: vectors };
  return freeze({ ...body, semantic_package_id: contentId('ordinary-analysis-semantic-package', body) });
}
function createSemanticQueryVector({ text: input, encoder, vector } = {}) {
  if (!validEncoder(encoder) || !text(input, 512) || input.length < 3) fail('QUERY_VECTOR_INVALID');
  const encoded = encodeVector(vector, encoder);
  const body = { text: input, text_sha256: digest(Buffer.from(input, 'utf8')),
    encoder_identity_digest: encoder.encoder_identity_digest, vector: encoded };
  return freeze({ query_vector_id: contentId('ordinary-analysis-semantic-query-vector', body),
    ...body });
}
function assertPackage(value) {
  if (!exactKeys(value, ['schema', 'retrieval_scope', 'semantic_index',
    'cached_query_vectors', 'semantic_package_id']) || value.schema !== PACKAGE_SCHEMA) {
    fail('PACKAGE_INVALID');
  }
  const rebuilt = createSemanticPackage(value);
  if (rebuilt.semantic_package_id !== value.semantic_package_id) fail('PACKAGE_INVALID');
  return rebuilt;
}
function assertQuery(value) {
  if (!exactKeys(value, ['schema', 'scope_keys', 'text', 'cursor', 'limit'])
    || value.schema !== QUERY_SCHEMA || !Array.isArray(value.scope_keys)
    || value.scope_keys.length < 1 || value.scope_keys.length > 10
    || new Set(value.scope_keys).size !== value.scope_keys.length
    || value.scope_keys.some(key => !SCOPE_KEY.test(key || ''))
    || !text(value.text, 512) || value.text.length < 3
    || (value.cursor !== null && !CURSOR.test(value.cursor || ''))
    || !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 20) fail('QUERY_INVALID');
  return clone(value);
}
function cosine(left, right) {
  let dot = 0; let l = 0; let r = 0;
  for (let i = 0; i < left.length; i += 1) {
    dot += left[i] * right[i]; l += left[i] ** 2; r += right[i] ** 2;
  }
  return dot / (Math.sqrt(l) * Math.sqrt(r));
}
function cursorFor(input) {
  return contentId('ordinary-analysis-semantic-search-cursor', input);
}
function searchSemanticPackage({ semantic_package: packageValue, query: queryValue,
  query_vector: queryVector, query_vector_source = 'CACHE' } = {}) {
  const semanticPackage = assertPackage(packageValue); const query = assertQuery(queryValue);
  if (!queryVectorValid(queryVector, semanticPackage.retrieval_scope.encoder)
    || queryVector.text !== query.text || !['CACHE', 'PROVIDER'].includes(query_vector_source)) {
    fail('QUERY_VECTOR_INVALID');
  }
  const members = new Map(semanticPackage.retrieval_scope.members.map(row => [row.scope_key, row]));
  if (query.scope_keys.some(key => !members.has(key))) fail('QUERY_INVALID');
  const binding = { retrieval_scope_id: semanticPackage.retrieval_scope.retrieval_scope_id,
    semantic_index_id: semanticPackage.semantic_index.semantic_index_id,
    index_version: semanticPackage.semantic_index.version,
    retrieval_policy_id: semanticPackage.semantic_index.retrieval_policy.retrieval_policy_id,
    encoder_identity_digest: semanticPackage.retrieval_scope.encoder.encoder_identity_digest };
  const cursorBody = { ...binding, query_vector_id: queryVector.query_vector_id,
    scope_keys: [...query.scope_keys].sort(), limit: query.limit };
  const vector = decodeVector(queryVector.vector, semanticPackage.retrieval_scope.encoder);
  const threshold = semanticPackage.semantic_index.retrieval_policy.minimum_score;
  const matches = semanticPackage.semantic_index.entries.filter(row => query.scope_keys.includes(row.scope_key))
    .map(row => ({ row, score: cosine(vector,
      decodeVector(row.vector, semanticPackage.retrieval_scope.encoder)) }))
    .filter(row => row.score >= threshold)
    .sort((a, b) => b.score - a.score || `${a.row.scope_key}\0${a.row.record_id}\0${a.row.evidence_span_id}`
      .localeCompare(`${b.row.scope_key}\0${b.row.record_id}\0${b.row.evidence_span_id}`));
  let offset = 0;
  if (query.cursor !== null) {
    const possible = Array.from({ length: Math.floor((matches.length - 1) / query.limit) },
      (_, index) => (index + 1) * query.limit)
      .find(index => cursorFor({ ...cursorBody, offset: index }) === query.cursor);
    if (!possible) fail('QUERY_INVALID');
    offset = possible;
  }
  const page = matches.slice(offset, offset + query.limit);
  const rows = page.map(({ row }, index) => {
    const member = members.get(row.scope_key);
    const params = new URLSearchParams({ job_id: member.ordinary_analysis_job_id,
      ...(member.storyline_release_id ? { storyline_release_id: member.storyline_release_id } : {}),
      evidence_span_id: row.evidence_span_id, source_context: '1',
      analysis_snapshot_id: member.analysis_snapshot_id, occurrence_id: row.occurrence_id,
      record_id: row.record_id });
    return { scope_key: row.scope_key, deal_label: member.label, lane: member.lane,
      eligible_for_precedent: member.lane === 'REVIEWED', rank: offset + index + 1,
      match_label: 'SIMILAR_WORDING', passage: row.quotation,
      occurrence_id: row.occurrence_id, record_id: row.record_id,
      evidence_span_id: row.evidence_span_id,
      source_link: { evidence_span_id: row.evidence_span_id,
        href: `/api/storylines/analysis-result?${params.toString()}` },
      href: `/storylines/deals/${encodeURIComponent(member.transaction_id)}?${
        new URLSearchParams({ job_id: member.ordinary_analysis_job_id,
          ...(member.storyline_release_id ? { storyline_release_id: member.storyline_release_id } : {})
        }).toString()}#${encodeURIComponent(row.occurrence_id)}` };
  });
  const nextOffset = offset + rows.length;
  const result = { schema: RESULT_SCHEMA, state: 'READY', query,
    query_encoding: { query_vector_id: queryVector.query_vector_id,
      text_sha256: queryVector.text_sha256,
      encoder_identity_digest: queryVector.encoder_identity_digest, source: query_vector_source },
    index_binding: binding,
    coverage: { selected_scope_count: query.scope_keys.length,
      indexed_record_count: new Set(semanticPackage.semantic_index.entries
        .filter(row => query.scope_keys.includes(row.scope_key))
        .map(row => `${row.scope_key}\0${row.record_id}`)).size,
      indexed_passage_count: semanticPackage.semantic_index.entries
        .filter(row => query.scope_keys.includes(row.scope_key)).length,
      matched_passage_count: matches.length, returned_match_count: rows.length, complete: true },
    lanes: { reviewed: rows.filter(row => row.lane === 'REVIEWED'),
      draft: rows.filter(row => row.lane === 'DRAFT') },
    next_cursor: nextOffset < matches.length ? cursorFor({ ...cursorBody, offset: nextOffset }) : null,
    unavailable_scopes: [], unavailable_reasons: [] };
  return freeze(result);
}

module.exports = { SCOPE_SCHEMA, INDEX_SCHEMA, PACKAGE_SCHEMA, QUERY_SCHEMA, RESULT_SCHEMA,
  AVAILABILITY_SCHEMA, UNAVAILABLE_REASONS, createSemanticRetrievalScope,
  assertSemanticRetrievalScope: assertScope, createSemanticEncoderIdentity,
  createSemanticRetrievalPolicy, createSemanticIndex,
  createSemanticPackage, assertSemanticPackage: assertPackage,
  assertSemanticQuery: assertQuery, encodeSemanticVector: encodeVector,
  createSemanticQueryVector, searchSemanticPackage };
module.exports.decodeSemanticVector = decodeVector;
module.exports.semanticCosine = cosine;
module.exports.isValidSemanticEncoder = validEncoder;
