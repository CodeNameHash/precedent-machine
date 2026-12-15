'use strict';

const { assertOrdinarySourceIntakeRequest } = require('./ordinary-source-intake-request');
const { createSharedSourceRecordCodec } = require('./shared-source-record-codec');

function fail() { throw new Error('ORDINARY_SOURCE_SCOPE_BINDING_INVALID'); }
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function assessOrdinarySourceScope({ intake_request: request, transaction, admission, documents } = {}) {
  assertOrdinarySourceIntakeRequest(request);
  const codec = createSharedSourceRecordCodec();
  const registered = codec.transactionRecord(transaction);
  const saved = codec.admissionRecord(admission);
  const sources = codec.cloneRecord(documents);
  if (!Array.isArray(sources) || sources.length !== 1 || saved.document_ids.length !== 1) fail();
  const source = codec.documentRecord(sources[0]);
  const input = request.binding.transaction_input;
  if (registered.target_identity !== input.target_identity
    || registered.announced_transaction_ordinal !== input.announced_transaction_ordinal
    || !codec.canonicalEqual(registered.transaction_anchor, input.transaction_anchor)
    || saved.transaction_id !== registered.transaction_id
    || source.transaction_id !== registered.transaction_id
    || saved.document_ids[0] !== source.document_id
    || source.sec_locator.issuer_cik !== input.transaction_anchor.issuer_cik
    || source.requested_url !== request.public.source_url
    || source.sec_identity.source_role !== request.binding.source_role) fail();
  const expected = [...request.binding.expected_source_roles];
  const gaps = expected.filter(role => role !== source.sec_identity.source_role)
    .map(role => ({ code: 'MISSING_REQUIRED_SOURCE_ROLE', source_role: role }));
  return freeze({ schema: 'storylines-ordinary-source-scope/1.0.0',
    ordinary_source_intake_id: request.ordinary_source_intake_id,
    request_digest: request.request_digest,
    transaction_id: registered.transaction_id, admission_set_id: saved.admission_set_id,
    source_policy: structuredClone(request.binding.source_policy),
    expected_source_roles: expected, present_source_roles: [source.sec_identity.source_role],
    source_gaps: gaps, status: gaps.length ? 'SOURCE_GAPS' : 'SOURCE_SCOPE_SATISFIED' });
}

module.exports = { assessOrdinarySourceScope };
