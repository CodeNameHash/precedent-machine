'use strict';

const { assertLawyerFactPublicRequest, assertLawyerFactPublicAcknowledgement }
  = require('../storylines/ordinary-lawyer-fact-public-contract');

const SCHEMA = 'storylines-ordinary-selected-review-action-drafts/1.0.0';
const JOB_ID = /^ordinary-analysis-job:[a-f0-9]{64}$/;
const BATCH_ID = /^ordinary-selected-review-batch:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const CANDIDATE_ID = /^candidate:[a-f0-9]{64}$/;
const REVISION_ID = /^(?:revision|reviewed-revision):[a-f0-9]{64}$/;
const VALUE_ID = /^ordinary-draft-value:[a-f0-9]{64}$/;
const LAWYER_FACT_ID = /^lawyer-authored-fact:[a-f0-9]{64}$/;
const AUTHORED_REVISION_ID = /^lawyer-authored-revision:[a-f0-9]{64}$/;
const OVERLAY_ID = /^review-overlay:[a-f0-9]{64}$/;
const EVIDENCE_ID = /^evidence-span:[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const EFFECTS = new Set(['ADD_MISSING_FACT', 'RECLASSIFY_FINDING', 'REVISE_AUTHORED_FACT']);
const PRIVATE_KEYS = new Set(['reviewer_id', 'sealed_by', 'published_by', 'activated_by',
  'secret', 'password', 'authorization', 'service_role_key', 'api_key', 'access_token']);
const DEFINITE_REFUSALS = new Set(['LAWYER_FACT_STALE_HEAD', 'LAWYER_FACT_REQUEST_CONFLICT',
  'LAWYER_FACT_INPUT_INVALID', 'LAWYER_FACT_SOURCE_BINDING_INVALID',
  'LAWYER_FACT_PRIOR_BINDING_INVALID', 'LAWYER_FACT_EVIDENCE_INVALID',
  'LAWYER_FACT_EVIDENCE_CHANGE_REFUSED', 'LAWYER_FACT_DUPLICATE_OCCURRENCE',
  'PHASE1B_REVIEW_SCOPE_EXCEEDED', 'SELECTED_REVIEW_BATCH_ITEM_NOT_FOUND', 'REVIEW_CHANGED',
  'review_changed', 'request_conflict', 'fact_not_accepted']);
const MAX_STATE_BYTES = 524288;
const MAX_DATA_BYTES = 131072;

const fail = code => Object.assign(new Error(`ORDINARY_SELECTED_REVIEW_ACTION_DRAFT_CLIENT_${code}`),
  { code });
const dataProperty = (value, key) => Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
  && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value');
const exactKeys = (value, keys) => value !== null && typeof value === 'object'
  && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))
  && Reflect.ownKeys(value).length === keys.length && keys.every(key => dataProperty(value, key));

function copyData(value, maximumBytes = MAX_DATA_BYTES) {
  let nodes = 0;
  const seen = new Set();
  function visit(item, depth) {
    if (++nodes > 20000 || depth > 32) throw fail('DATA_INVALID');
    if (item === null || ['string', 'boolean'].includes(typeof item)) return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || seen.has(item)
      || ![Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(item))) {
      throw fail('DATA_INVALID');
    }
    seen.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Array.isArray(item)) {
      if (Reflect.ownKeys(descriptors).length !== item.length + 1) throw fail('DATA_INVALID');
      for (let index = 0; index < item.length; index++) {
        if (!dataProperty(item, String(index))) throw fail('DATA_INVALID');
      }
    }
    for (const key of Reflect.ownKeys(descriptors)) {
      if (Array.isArray(item) && key === 'length') continue;
      const descriptor = descriptors[key];
      if (typeof key !== 'string' || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw fail('DATA_INVALID');
      }
      visit(descriptor.value, depth + 1);
    }
    seen.delete(item);
  }
  visit(value, 0);
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).byteLength > maximumBytes) throw fail('DATA_INVALID');
  return JSON.parse(json);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
const sameData = (left, right) => JSON.stringify(stable(left)) === JSON.stringify(stable(right));
function assertNoPrivateKeys(value) {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (PRIVATE_KEYS.has(key.toLowerCase())) throw fail('DRAFT_INVALID');
    assertNoPrivateKeys(child);
  }
}

const stateKey = (jobId, batchId) =>
  `storylines:ordinary-selected-review:action-drafts:v1:${jobId}:${batchId}`;
const lockName = jobId => `storylines:ordinary-selected-review:job:v1:${jobId}`;

function assertIdentity(input) {
  if (!exactKeys(input, ['job_id', 'selected_review_batch_id'])
    || !JOB_ID.test(input.job_id || '') || !BATCH_ID.test(input.selected_review_batch_id || '')) {
    throw fail('INPUT_INVALID');
  }
}

function assertEvidence(value) {
  if (value?.kind === 'EXISTING_SPANS') {
    if (!exactKeys(value, ['kind', 'primary_evidence_span_id', 'evidence_span_ids'])
      || !EVIDENCE_ID.test(value.primary_evidence_span_id || '')
      || !Array.isArray(value.evidence_span_ids) || value.evidence_span_ids.length < 1
      || value.evidence_span_ids.length > 100
      || value.evidence_span_ids.some(id => !EVIDENCE_ID.test(id))
      || new Set(value.evidence_span_ids).size !== value.evidence_span_ids.length
      || JSON.stringify(value.evidence_span_ids) !== JSON.stringify([...value.evidence_span_ids].sort())
      || !value.evidence_span_ids.includes(value.primary_evidence_span_id)) throw fail('DRAFT_INVALID');
    return;
  }
  if (!exactKeys(value, ['kind', 'document_id', 'source_unit_id', 'start_byte', 'end_byte'])
    || value.kind !== 'SOURCE_RANGE' || typeof value.document_id !== 'string' || !value.document_id
    || !/^source-unit:[a-f0-9]{64}$/.test(value.source_unit_id || '')
    || !Number.isSafeInteger(value.start_byte) || !Number.isSafeInteger(value.end_byte)
    || value.start_byte < 0 || value.end_byte <= value.start_byte) throw fail('DRAFT_INVALID');
}

const DRAFT_KEYS = ['effect', 'source_candidate_id', 'expected_source_revision_id',
  'expected_source_value_id', 'previous_lawyer_fact_id', 'expected_authored_revision_id',
  'expected_authored_value_id', 'concept_id', 'value', 'evidence_selection',
  'expected_overlay_head_id', 'expected_lawyer_fact_head_id', 'reason'];

function assertDraft(value, complete = false) {
  if (!exactKeys(value, DRAFT_KEYS) || !EFFECTS.has(value.effect)
    || typeof value.concept_id !== 'string'
    || (value.value !== null && (typeof value.value !== 'object' || Array.isArray(value.value)))
    || typeof value.reason !== 'string' || value.reason.length > 4096
    || (value.source_candidate_id !== null && !CANDIDATE_ID.test(value.source_candidate_id || ''))
    || (value.expected_source_revision_id !== null
      && !REVISION_ID.test(value.expected_source_revision_id || ''))
    || (value.expected_source_value_id !== null
      && !VALUE_ID.test(value.expected_source_value_id || ''))
    || (value.previous_lawyer_fact_id !== null
      && !LAWYER_FACT_ID.test(value.previous_lawyer_fact_id || ''))
    || (value.expected_authored_revision_id !== null
      && !AUTHORED_REVISION_ID.test(value.expected_authored_revision_id || ''))
    || (value.expected_authored_value_id !== null
      && !VALUE_ID.test(value.expected_authored_value_id || ''))
    || (value.expected_overlay_head_id !== null
      && !OVERLAY_ID.test(value.expected_overlay_head_id || ''))
    || (value.expected_lawyer_fact_head_id !== null
      && !LAWYER_FACT_ID.test(value.expected_lawyer_fact_head_id || ''))) throw fail('DRAFT_INVALID');
  const sourceNull = value.source_candidate_id === null && value.expected_source_revision_id === null
    && value.expected_source_value_id === null;
  const priorNull = value.previous_lawyer_fact_id === null
    && value.expected_authored_revision_id === null && value.expected_authored_value_id === null;
  if (complete && (value.effect === 'ADD_MISSING_FACT' ? !sourceNull || !priorNull
    : value.effect === 'RECLASSIFY_FINDING'
      ? !CANDIDATE_ID.test(value.source_candidate_id || '')
        || !REVISION_ID.test(value.expected_source_revision_id || '')
        || !VALUE_ID.test(value.expected_source_value_id || '') || !priorNull
      : !sourceNull || !LAWYER_FACT_ID.test(value.previous_lawyer_fact_id || '')
        || !AUTHORED_REVISION_ID.test(value.expected_authored_revision_id || '')
        || !VALUE_ID.test(value.expected_authored_value_id || ''))) throw fail('DRAFT_INCOMPLETE');
  if (value.evidence_selection !== null) assertEvidence(value.evidence_selection);
  if (complete && (!value.concept_id || !value.value || !value.reason.trim()
    || value.evidence_selection === null)) throw fail('DRAFT_INCOMPLETE');
  copyData(value);
  assertNoPrivateKeys(value);
  return value;
}

function parseRequest(operation, state, entry) {
  if (!exactKeys(operation, ['status', 'authoring_request_id', 'captured_draft_revision',
    'captured_draft', 'request_json', 'acknowledgement'])
    || !['PENDING', 'ACKNOWLEDGED', 'REBASE_REQUIRED'].includes(operation.status)
    || !UUID.test(operation.authoring_request_id || '')
    || !Number.isSafeInteger(operation.captured_draft_revision)
    || operation.captured_draft_revision < 1 || typeof operation.request_json !== 'string'
    || (operation.status === 'ACKNOWLEDGED') !== (operation.acknowledgement !== null)) {
    throw fail('STATE_INVALID');
  }
  let request;
  try { request = JSON.parse(operation.request_json); } catch { throw fail('STATE_INVALID'); }
  const expected = ['action', 'job_id', 'analysis_snapshot_id', 'selected_review_batch_id',
    'authoring_request_id', ...DRAFT_KEYS];
  if (!exactKeys(request, expected) || request.action !== 'append_lawyer_authored_fact'
    || request.job_id !== state.job_id || request.analysis_snapshot_id !== state.analysis_snapshot_id
    || request.selected_review_batch_id !== state.selected_review_batch_id
    || request.authoring_request_id !== operation.authoring_request_id
    || JSON.stringify(request) !== operation.request_json) throw fail('STATE_INVALID');
  try { assertLawyerFactPublicRequest(request); } catch { throw fail('STATE_INVALID'); }
  const requestDraft = Object.fromEntries(DRAFT_KEYS.map(key => [key, request[key]]));
  try { assertDraft(operation.captured_draft, true); }
  catch { throw fail('STATE_INVALID'); }
  if (operation.captured_draft_revision > entry.draft_revision
    || !sameData(operation.captured_draft, requestDraft)
    || (operation.captured_draft_revision === entry.draft_revision
      && !sameData(entry.draft, operation.captured_draft))) {
    throw fail('STATE_INVALID');
  }
  return request;
}

function parseState(text, expected) {
  let state;
  try { state = JSON.parse(text); } catch { throw fail('STATE_INVALID'); }
  if (!exactKeys(state, ['schema', 'job_id', 'selected_review_batch_id', 'analysis_snapshot_id',
    'state_revision', 'drafts']) || state.schema !== SCHEMA
    || state.job_id !== expected.job_id || state.selected_review_batch_id !== expected.selected_review_batch_id
    || !SNAPSHOT_ID.test(state.analysis_snapshot_id || '')
    || (expected.analysis_snapshot_id !== undefined
      && state.analysis_snapshot_id !== expected.analysis_snapshot_id)
    || !Number.isSafeInteger(state.state_revision) || state.state_revision < 0
    || !Array.isArray(state.drafts) || state.drafts.length > 100) throw fail('STATE_INVALID');
  const ids = new Set();
  const requests = new Set();
  for (const entry of state.drafts) {
    const entryKeys = ['draft_id', 'draft_revision', 'draft', 'operation', 'operation_history',
      ...(Object.hasOwn(entry || {}, 'closed') ? ['closed'] : [])];
    if (!exactKeys(entry, entryKeys)
      || !UUID.test(entry.draft_id || '') || ids.has(entry.draft_id)
      || !Number.isSafeInteger(entry.draft_revision) || entry.draft_revision < 1
      || !Array.isArray(entry.operation_history) || entry.operation_history.length > 100
      || (Object.hasOwn(entry, 'closed') && typeof entry.closed !== 'boolean')
      || (entry.closed === true && ['PENDING', 'REBASE_REQUIRED'].includes(entry.operation?.status))) {
      throw fail('STATE_INVALID');
    }
    ids.add(entry.draft_id);
    try { assertDraft(entry.draft); } catch { throw fail('STATE_INVALID'); }
    for (const operation of [...entry.operation_history, ...(entry.operation ? [entry.operation] : [])]) {
      const request = parseRequest(operation, state, entry);
      if (requests.has(operation.authoring_request_id)) throw fail('STATE_INVALID');
      requests.add(operation.authoring_request_id);
      if (operation.acknowledgement !== null) {
        try { assertLawyerFactPublicAcknowledgement(operation.acknowledgement, request); }
        catch { throw fail('STATE_INVALID'); }
      }
    }
    if (entry.operation_history.some(operation => operation.status === 'PENDING')) {
      throw fail('STATE_INVALID');
    }
  }
  return state;
}

function createOrdinarySelectedReviewActionDraftClient({ storage, locks, transport,
  uuidFactory = () => globalThis.crypto.randomUUID() } = {}) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || !locks || typeof locks.request !== 'function' || typeof transport !== 'function'
    || typeof uuidFactory !== 'function') throw fail('DEPENDENCY_INVALID');
  const readText = key => { try { return storage.getItem(key); } catch { throw fail('STORAGE_READ_FAILED'); } };
  const write = (state) => {
    const text = JSON.stringify(state);
    if (new TextEncoder().encode(text).byteLength > MAX_STATE_BYTES) throw fail('STATE_TOO_LARGE');
    try { storage.setItem(stateKey(state.job_id, state.selected_review_batch_id), text); }
    catch { throw fail('STORAGE_WRITE_FAILED'); }
  };
  const read = async input => {
    const selected = copyData(input); assertIdentity(selected);
    const text = readText(stateKey(selected.job_id, selected.selected_review_batch_id));
    return text === null ? null : copyData(parseState(text, selected), MAX_STATE_BYTES);
  };
  async function createDraft(input) {
    const selected = copyData(input);
    const keys = ['job_id', 'selected_review_batch_id', 'analysis_snapshot_id', 'draft'];
    if (!exactKeys(selected, keys) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !SNAPSHOT_ID.test(selected.analysis_snapshot_id || '')) throw fail('INPUT_INVALID');
    assertDraft(selected.draft);
    const draftId = uuidFactory();
    if (!UUID.test(draftId || '')) throw fail('IDENTITY_UNAVAILABLE');
    return locks.request(lockName(selected.job_id), async () => {
      const current = await read({ job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id });
      const state = current || { schema: SCHEMA, job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id,
        analysis_snapshot_id: selected.analysis_snapshot_id, state_revision: 0, drafts: [] };
      if (state.analysis_snapshot_id !== selected.analysis_snapshot_id || state.drafts.length >= 100
        || state.drafts.some(row => row.draft_id === draftId)) throw fail('STATE_INVALID');
      const entry = { draft_id: draftId, draft_revision: 1, draft: selected.draft,
        operation: null, operation_history: [], closed: false };
      state.drafts.push(entry); state.state_revision++; write(state);
      return copyData(entry);
    });
  }
  async function updateDraft(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id', 'draft_id',
      'expected_draft_revision', 'draft']) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '') || !UUID.test(selected.draft_id || '')
      || !Number.isSafeInteger(selected.expected_draft_revision)
      || selected.expected_draft_revision < 1) throw fail('INPUT_INVALID');
    assertDraft(selected.draft);
    return locks.request(lockName(selected.job_id), async () => {
      const state = await read({ job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === selected.draft_id);
      if (!entry) throw fail('DRAFT_NOT_FOUND');
      if (entry.draft_revision !== selected.expected_draft_revision) throw fail('CROSS_TAB_CONFLICT');
      entry.draft = selected.draft; entry.draft_revision++; entry.closed = false;
      state.state_revision++; write(state);
      return copyData(entry);
    });
  }
  async function setDraftClosed(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id', 'draft_id',
      'expected_draft_revision', 'closed'])
      || !JOB_ID.test(selected.job_id || '') || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !UUID.test(selected.draft_id || '') || !Number.isSafeInteger(selected.expected_draft_revision)
      || selected.expected_draft_revision < 1 || typeof selected.closed !== 'boolean') {
      throw fail('INPUT_INVALID');
    }
    return locks.request(lockName(selected.job_id), async () => {
      const state = await read({ job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === selected.draft_id);
      if (!entry || ['PENDING', 'REBASE_REQUIRED'].includes(entry.operation?.status)) {
        throw fail('UNSETTLED_ACTION');
      }
      if (entry.draft_revision !== selected.expected_draft_revision) throw fail('CROSS_TAB_CONFLICT');
      entry.closed = selected.closed; state.state_revision++; write(state); return copyData(entry);
    });
  }
  async function markRebase(identity, requestJson) {
    return locks.request(lockName(identity.job_id), async () => {
      const state = await read({ job_id: identity.job_id,
        selected_review_batch_id: identity.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === identity.draft_id);
      if (!entry || entry.operation?.request_json !== requestJson) throw fail('STATE_CHANGED');
      if (entry.operation.status === 'ACKNOWLEDGED') return entry.operation.acknowledgement;
      entry.operation.status = 'REBASE_REQUIRED'; state.state_revision++; write(state); return null;
    });
  }
  async function send(identity, operation) {
    let result;
    try { result = await transport(operation.request_json); }
    catch (error) {
      if (DEFINITE_REFUSALS.has(error?.code)) {
        const acknowledged = await markRebase(identity, operation.request_json);
        if (acknowledged) return copyData(acknowledged);
        throw fail('REBASE_REQUIRED');
      }
      throw fail('REQUEST_UNCERTAIN');
    }
    const request = JSON.parse(operation.request_json);
    let acknowledgement;
    try { acknowledgement = assertLawyerFactPublicAcknowledgement(result, request); }
    catch { throw fail('RESPONSE_INVALID'); }
    await locks.request(lockName(identity.job_id), async () => {
      const state = await read({ job_id: identity.job_id,
        selected_review_batch_id: identity.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === identity.draft_id);
      if (!entry || entry.operation?.request_json !== operation.request_json) throw fail('STATE_CHANGED');
      if (entry.operation.status === 'ACKNOWLEDGED') {
        if (!sameData(entry.operation.acknowledgement, acknowledgement)) {
          throw fail('STATE_CHANGED');
        }
        return;
      }
      if (entry.operation.status !== 'PENDING') throw fail('STATE_CHANGED');
      entry.operation.status = 'ACKNOWLEDGED'; entry.operation.acknowledgement = acknowledgement;
      state.state_revision++; write(state);
    });
    return acknowledgement;
  }
  async function prepareAcceptance(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id', 'draft_id',
      'expected_draft_revision']) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '') || !UUID.test(selected.draft_id || '')
      || !Number.isSafeInteger(selected.expected_draft_revision)
      || selected.expected_draft_revision < 1) throw fail('INPUT_INVALID');
    const prepared = await locks.request(lockName(selected.job_id), async () => {
      const state = await read({ job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === selected.draft_id);
      if (!entry) throw fail('DRAFT_NOT_FOUND');
      if (entry.draft_revision !== selected.expected_draft_revision) throw fail('CROSS_TAB_CONFLICT');
      if (entry.operation?.status === 'PENDING') throw fail('ACTION_PENDING');
      if (entry.operation?.status === 'REBASE_REQUIRED') throw fail('REBASE_REQUIRED');
      if (entry.operation?.status === 'ACKNOWLEDGED'
        && entry.operation.captured_draft_revision === entry.draft_revision) throw fail('NO_NEW_INTENT');
      if (entry.operation) {
        if (entry.operation_history.length >= 100) throw fail('HISTORY_FULL');
        entry.operation_history.push(copyData(entry.operation));
      }
      assertDraft(entry.draft, true);
      const requestId = uuidFactory();
      if (!UUID.test(requestId || '')) throw fail('IDENTITY_UNAVAILABLE');
      if (state.drafts.some(row => [row.operation, ...row.operation_history]
        .some(operation => operation?.authoring_request_id === requestId))) throw fail('STATE_INVALID');
      const request = { action: 'append_lawyer_authored_fact', job_id: state.job_id,
        analysis_snapshot_id: state.analysis_snapshot_id,
        selected_review_batch_id: state.selected_review_batch_id,
        authoring_request_id: requestId, ...copyData(entry.draft) };
      const operation = { status: 'PENDING', authoring_request_id: requestId,
        captured_draft_revision: entry.draft_revision, captured_draft: copyData(entry.draft),
        request_json: JSON.stringify(request),
        acknowledgement: null };
      entry.operation = operation; state.state_revision++; write(state);
      return copyData(operation);
    });
    return send(selected, prepared);
  }
  async function retryPending(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id', 'draft_id'])
      || !JOB_ID.test(selected.job_id || '') || !BATCH_ID.test(selected.selected_review_batch_id || '')
      || !UUID.test(selected.draft_id || '')) throw fail('INPUT_INVALID');
    const operation = await locks.request(lockName(selected.job_id), async () => {
      const state = await read({ job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === selected.draft_id);
      if (!entry || entry.operation?.status !== 'PENDING') throw fail('ACTION_NOT_PENDING');
      return copyData(entry.operation);
    });
    return send(selected, operation);
  }
  async function beginNewIntent(input) {
    const selected = copyData(input);
    if (!exactKeys(selected, ['job_id', 'selected_review_batch_id', 'draft_id',
      'expected_authoring_request_id']) || !JOB_ID.test(selected.job_id || '')
      || !BATCH_ID.test(selected.selected_review_batch_id || '') || !UUID.test(selected.draft_id || '')
      || !UUID.test(selected.expected_authoring_request_id || '')) throw fail('INPUT_INVALID');
    return locks.request(lockName(selected.job_id), async () => {
      const state = await read({ job_id: selected.job_id,
        selected_review_batch_id: selected.selected_review_batch_id });
      const entry = state?.drafts.find(row => row.draft_id === selected.draft_id);
      if (!entry || entry.operation?.status !== 'REBASE_REQUIRED'
        || entry.operation.authoring_request_id !== selected.expected_authoring_request_id) {
        throw fail('STATE_CHANGED');
      }
      if (entry.operation_history.length >= 100) throw fail('HISTORY_FULL');
      entry.operation_history.push(copyData(entry.operation)); entry.operation = null;
      state.state_revision++; write(state); return copyData(entry);
    });
  }
  return { read, createDraft, updateDraft, setDraftClosed,
    prepareAcceptance, retryPending, beginNewIntent };
}

module.exports = { createOrdinarySelectedReviewActionDraftClient,
  parseOrdinarySelectedReviewActionDraftState: parseState };
