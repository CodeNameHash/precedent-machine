'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySourceIntakeCatalogue }
  = require('../lib/server/ordinary-source-intake-catalogue');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');

const binding = {
  transaction_input: {
    target_identity: '0002040807',
    transaction_anchor: { issuer_cik: '0002040807',
      accession_number: '0001193125-25-210030', document_role: 'MERGER_AGREEMENT' },
    announced_transaction_ordinal: 0
  },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'metsera-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'disclosure-2.1', version: '2.1.0', digest: 'b'.repeat(64) },
  assessment_partition: 'DEVELOPMENT'
};
const row = { source_selection_key: 'metsera-proxy', label: 'Metsera proxy', binding };

test('server catalogue lists only public source scope and preserves isolated private bindings', () => {
  const catalogue = createOrdinarySourceIntakeCatalogue(JSON.stringify([row]));
  const listed = catalogue.listSelections();
  assert.deepEqual(listed.map(({ selection_revision: ignored, ...value }) => value), [{
    source_selection_key: row.source_selection_key, label: row.label,
    source_role: binding.source_role, expected_source_roles: binding.expected_source_roles }]);
  assert.match(listed[0].selection_revision, /^ordinary-source-selection-revision:[a-f0-9]{64}$/);
  assert.equal(catalogue.revision(row.source_selection_key), listed[0].selection_revision);
  assert.equal(catalogue.revision('unknown'), null);
  assert.equal(Object.isFrozen(catalogue), true);
  assert.equal(catalogue.resolve('unknown'), null);
  const selected = catalogue.resolve(row.source_selection_key);
  selected.transaction_input.target_identity = '0000000000';
  selected.expected_source_roles.push('OTHER');
  const listing = catalogue.listSelections();
  listing[0].expected_source_roles.push('OTHER');
  assert.deepEqual(catalogue.resolve(row.source_selection_key), binding);
  assert.deepEqual(catalogue.listSelections()[0].expected_source_roles, binding.expected_source_roles);
  const request = createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: row.source_selection_key,
    source_url: 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/proxy.htm',
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue });
  assert.deepEqual(request.binding, binding);
  assert.equal(request.schema, 'storylines-ordinary-source-intake-request/1.1.0');
});

test('catalogue rejects malformed configuration, duplicate choices and invalid complete bindings', () => {
  const invalidRows = [null, {}, [], Array.from({ length: 101 }, () => row),
    [row, row], [{ ...row, extra: true }], [{ ...row, label: '' }],
    [{ ...row, label: '  ' }], [{ ...row, label: 'x'.repeat(161) }],
    [{ ...row, label: 'private\nlabel' }], [{ ...row, source_selection_key: '../private' }],
    [{ ...row, binding: { ...binding, source_role: 'OTHER' } }],
    [{ ...row, binding: { ...binding, assessment_partition: 'UNKNOWN' } }],
    [{ ...row, binding: (() => { const value = { ...binding }; delete value.assessment_partition;
      return value; })() }],
    [{ ...row, binding: { ...binding, source_policy: { ...binding.source_policy, digest: 'secret' } } }]];
  for (const value of ['not JSON', ...invalidRows.map(value => JSON.stringify(value))]) {
    assert.throws(() => createOrdinarySourceIntakeCatalogue(value),
      { message: 'ORDINARY_SOURCE_INTAKE_CATALOGUE_INVALID' });
  }
});
