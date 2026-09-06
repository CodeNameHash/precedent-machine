'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSharedSourceCore, MemoryStore } = require('@precedent-machine/shared-source-core');
const { createOrdinarySourceIntakeRequest } = require('../lib/storylines/ordinary-source-intake-request');
const { assessOrdinarySourceScope } = require('../lib/storylines/ordinary-source-scope');

async function fixture(expected = ['MERGER_PROXY_DEFINITIVE']) {
  const input = { target_identity: '0002040807', transaction_anchor: {
    issuer_cik: '0002040807', accession_number: '0001193125-25-210030',
    document_role: 'MERGER_AGREEMENT' }, announced_transaction_ordinal: 0 };
  const url = 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/proxy.htm';
  const request = createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'metsera-proxy', source_url: url,
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => ({ transaction_input: input,
    source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: expected,
    source_policy: { policy_id: 'bounded-test', version: '1.0.0', digest: 'a'.repeat(64) },
    execution_policy: { policy_id: 'test', version: '1.0.0', digest: 'b'.repeat(64) } }) } });
  const store = new MemoryStore();
  const core = createSharedSourceCore({ store, clock: () => new Date('2026-09-06T12:00:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response('<html><body><p>A bounded synthetic source.</p></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } }) });
  const transactionId = await core.registerTransaction(input);
  const admissionId = await core.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: url, source_role: 'MERGER_PROXY_DEFINITIVE' }] });
  return { intake_request: request, transaction: store.transactions.get(transactionId),
    admission: store.admissions.get(admissionId), documents: [...store.documents.values()] };
}

test('one admitted source satisfies only its named bounded source-role policy', async () => {
  const input = await fixture();
  const scope = assessOrdinarySourceScope(input);
  assert.equal(scope.status, 'SOURCE_SCOPE_SATISFIED');
  assert.deepEqual(scope.source_gaps, []);
  assert.deepEqual(scope.expected_source_roles, ['MERGER_PROXY_DEFINITIVE']);
  assert.equal(scope.admission_set_id, input.admission.admission_set_id);
  assert.equal(scope.request_digest, input.intake_request.request_digest);
  assert.equal(Object.isFrozen(scope.source_policy), true);
  assert.equal(Object.hasOwn(scope, 'complete'), false);
  assert.equal(Object.hasOwn(scope, 'legal_coverage'), false);
});

test('missing required roles remain typed gaps even though Core admitted the submitted source', async () => {
  const scope = assessOrdinarySourceScope(await fixture(['MERGER_PROXY_DEFINITIVE', 'MERGER_AGREEMENT']));
  assert.equal(scope.status, 'SOURCE_GAPS');
  assert.deepEqual(scope.source_gaps,
    [{ code: 'MISSING_REQUIRED_SOURCE_ROLE', source_role: 'MERGER_AGREEMENT' }]);
  assert.deepEqual(scope.present_source_roles, ['MERGER_PROXY_DEFINITIVE']);
});

test('scope refuses unrelated source, transaction, role or admission membership', async () => {
  const input = await fixture();
  for (const mutate of [
    value => { value.documents = []; },
    value => { value.documents.push(structuredClone(value.documents[0])); },
    value => { value.documents[0].requested_url = value.documents[0].requested_url.replace('proxy', 'other'); },
    value => { value.documents[0].transaction_id = 'c'.repeat(64); },
    value => { value.documents[0].sec_identity.source_role = 'MERGER_AGREEMENT'; },
    value => {
      value.documents[0].sec_locator.issuer_cik = '0000000001';
      value.documents[0].sec_identity.issuer_cik = '0000000001';
    },
    value => { value.admission.document_ids = ['d'.repeat(64)]; },
    value => { value.transaction.target_identity = '0000000001'; }
  ]) {
    const changed = structuredClone(input);
    mutate(changed);
    assert.throws(() => assessOrdinarySourceScope(changed));
  }
});
