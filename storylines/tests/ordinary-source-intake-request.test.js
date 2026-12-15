'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { assertOrdinarySourceIntakePublicRequest,
  assertOrdinarySourceIntakeRequest, createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');

const PUBLIC_REQUEST = {
  source_selection_key: 'metsera-proxy',
  source_url: 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/metsera-20251029.htm',
  request_nonce: '11111111-1111-4111-8111-111111111111'
};

const BINDING = {
  transaction_input: {
    target_identity: '0002040807',
    transaction_anchor: {
      issuer_cik: '0002040807',
      accession_number: '0001193125-25-210030',
      document_role: 'MERGER_AGREEMENT'
    },
    announced_transaction_ordinal: 0
  },
  source_role: 'MERGER_PROXY_DEFINITIVE',
  expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'metsera-source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'disclosure-2.1', version: '2.1.0', digest: 'b'.repeat(64) }
};
const DESIGNATED_BINDING = { ...BINDING, assessment_partition: 'DEVELOPMENT' };
const SELECTION_REVISION = `ordinary-source-selection-revision:${'c'.repeat(64)}`;

function catalogue(binding = BINDING) {
  return { resolve(key) {
    assert.equal(key, PUBLIC_REQUEST.source_selection_key);
    return structuredClone(binding);
  } };
}

test('public request assertion validates the same browser contract without catalogue access', () => {
  assert.equal(assertOrdinarySourceIntakePublicRequest(PUBLIC_REQUEST), PUBLIC_REQUEST);
  for (const invalid of [null, { ...PUBLIC_REQUEST, model: 'private' },
    { ...PUBLIC_REQUEST, source_url: 'https://attacker.example/source.htm' },
    { ...PUBLIC_REQUEST, request_nonce: 1 }]) {
    assert.throws(() => assertOrdinarySourceIntakePublicRequest(invalid),
      /ORDINARY_SOURCE_INTAKE_REQUEST_/);
  }
  let reads = 0;
  const accessor = { ...PUBLIC_REQUEST };
  Object.defineProperty(accessor, 'source_url', { enumerable: true,
    get() { reads += 1; return PUBLIC_REQUEST.source_url; } });
  assert.throws(() => assertOrdinarySourceIntakePublicRequest(accessor),
    /ORDINARY_SOURCE_INTAKE_REQUEST_INVALID/);
  assert.equal(reads, 0);
});

test('one public source choice creates one immutable content-bound intake request', () => {
  const externalRequest = structuredClone(PUBLIC_REQUEST);
  const externalBinding = structuredClone(BINDING);
  const intake = createOrdinarySourceIntakeRequest({ request: externalRequest,
    catalogue: catalogue(externalBinding) });

  assert.deepEqual(intake, {
    schema: 'storylines-ordinary-source-intake-request/1.0.0',
    ordinary_source_intake_id: 'ordinary-source-intake:5aa7b9ae02cf348e277676555a7024f0cb344a117c2bd77a18bcd88796aa233e',
    public: PUBLIC_REQUEST,
    binding: BINDING,
    request_digest: '959cffff0c359bf3f526b886ea6e9ec8b97efd32b562237aba98ce5c6cb9cc5a'
  });
  assert.equal(assertOrdinarySourceIntakeRequest(intake), intake);
  assert.equal(Object.isFrozen(intake), true);
  assert.equal(Object.isFrozen(intake.public), true);
  assert.equal(Object.isFrozen(intake.binding.transaction_input.transaction_anchor), true);
  externalRequest.source_url = 'https://www.sec.gov/changed';
  externalBinding.source_role = 'CHANGED';
  assert.equal(intake.public.source_url, PUBLIC_REQUEST.source_url);
  assert.equal(intake.binding.source_role, BINDING.source_role);
});

test('a server-owned assessment partition creates an exact 1.1 request', () => {
  const intake = createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: catalogue(DESIGNATED_BINDING) });
  assert.equal(intake.schema, 'storylines-ordinary-source-intake-request/1.1.0');
  assert.equal(intake.binding.assessment_partition, 'DEVELOPMENT');
  assert.equal(intake.ordinary_source_intake_id,
    'ordinary-source-intake:5aa7b9ae02cf348e277676555a7024f0cb344a117c2bd77a18bcd88796aa233e');
  assert.equal(intake.request_digest,
    '1e9261c4e09567630bed123e3e7144299b7fe20b47bce56298b410e94ef99db3');
  assert.equal(assertOrdinarySourceIntakeRequest(intake), intake);
  for (const assessment_partition of [null, 'UNKNOWN', 'CALIBRATION']) {
    const binding = { ...BINDING, assessment_partition };
    assert.throws(() => createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
      catalogue: catalogue(binding) }), /ORDINARY_SOURCE_INTAKE_BINDING_INVALID/);
  }
});

test('a matching opaque selection revision creates 1.2 and drift fails before a record exists', () => {
  const request = { ...PUBLIC_REQUEST, selection_revision: SELECTION_REVISION };
  const revisedCatalogue = { ...catalogue(DESIGNATED_BINDING), revision: () => SELECTION_REVISION };
  const intake = createOrdinarySourceIntakeRequest({ request, catalogue: revisedCatalogue });
  assert.equal(intake.schema, 'storylines-ordinary-source-intake-request/1.2.0');
  assert.deepEqual(intake.public, request);
  assert.equal(assertOrdinarySourceIntakeRequest(intake), intake);
  assert.throws(() => createOrdinarySourceIntakeRequest({ request,
    catalogue: { ...catalogue(DESIGNATED_BINDING), revision: () =>
      `ordinary-source-selection-revision:${'d'.repeat(64)}` } }),
  /ORDINARY_SOURCE_INTAKE_SELECTION_REVISION_MISMATCH/);
  assert.throws(() => createOrdinarySourceIntakeRequest({ request,
    catalogue: catalogue(DESIGNATED_BINDING) }), /ORDINARY_SOURCE_INTAKE_SELECTION_REVISION_MISMATCH/);
});

test('legacy public bytes cannot be relabelled as a revised request schema', () => {
  const legacy = createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: catalogue(BINDING) });
  assert.throws(() => assertOrdinarySourceIntakeRequest({ ...legacy,
    schema: 'storylines-ordinary-source-intake-request/1.2.0' }),
  /ORDINARY_SOURCE_INTAKE_RECORD_INVALID/);
});

test('a revised stored request requires the server-owned assessment partition', () => {
  const request = { ...PUBLIC_REQUEST, selection_revision: SELECTION_REVISION };
  const revisedCatalogue = { ...catalogue(DESIGNATED_BINDING), revision: () => SELECTION_REVISION };
  const valid = createOrdinarySourceIntakeRequest({ request, catalogue: revisedCatalogue });
  const forgedBinding = { ...valid.binding };
  delete forgedBinding.assessment_partition;
  const forged = {
    ...valid,
    binding: forgedBinding,
    request_digest: contentId('ordinary-source-intake-request', {
      public: valid.public,
      binding: forgedBinding
    }).split(':')[1]
  };
  assert.throws(() => assertOrdinarySourceIntakeRequest(forged),
    /ORDINARY_SOURCE_INTAKE_RECORD_INVALID/);
  assert.throws(() => createOrdinarySourceIntakeRequest({ request,
    catalogue: { ...catalogue(BINDING), revision: () => SELECTION_REVISION } }),
  /ORDINARY_SOURCE_INTAKE_RECORD_INVALID/);
});

test('the nonce identifies one intake while changed public or server bindings change its digest', () => {
  const first = createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: catalogue() });
  const changedUrl = createOrdinarySourceIntakeRequest({ request: { ...PUBLIC_REQUEST,
    source_url: 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/metsera-20251030.htm' },
  catalogue: catalogue() });
  const changedBinding = createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: catalogue({ ...BINDING, execution_policy: {
      ...BINDING.execution_policy, digest: 'c'.repeat(64) } }) });

  assert.equal(changedUrl.ordinary_source_intake_id, first.ordinary_source_intake_id);
  assert.equal(changedBinding.ordinary_source_intake_id, first.ordinary_source_intake_id);
  assert.notEqual(changedUrl.request_digest, first.request_digest);
  assert.notEqual(changedBinding.request_digest, first.request_digest);
});

test('closed browser input and exact SEC archive URL fail before catalogue access', () => {
  const invalidUrls = [
    'http://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/file.htm',
    'https://sec.gov/Archives/edgar/data/2040807/000119312525254790/file.htm',
    'https://user@www.sec.gov/Archives/edgar/data/2040807/000119312525254790/file.htm',
    'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/file.htm?x=1',
    'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/file.htm#part',
    'https://www.sec.gov/Archives/edgar/data/12345678901/000119312525254790/file.htm',
    'https://www.sec.gov/Archives/edgar/data/2040807/00011931252525479/file.htm',
    'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/',
    'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/extra/file.htm',
    'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/file%20name.htm',
    ` ${PUBLIC_REQUEST.source_url}`,
    `${PUBLIC_REQUEST.source_url}\n`
  ];
  const invalidRequests = [null, [], { ...PUBLIC_REQUEST, model: 'gpt' },
    { ...PUBLIC_REQUEST, source_selection_key: '../private' },
    { ...PUBLIC_REQUEST, request_nonce: 'not-a-uuid' },
    ...invalidUrls.map(sourceUrl => ({ ...PUBLIC_REQUEST, source_url: sourceUrl }))];
  const withSymbol = { ...PUBLIC_REQUEST };
  withSymbol[Symbol('private')] = true;
  invalidRequests.push(withSymbol);
  for (const request of invalidRequests) {
    let resolutions = 0;
    assert.throws(() => createOrdinarySourceIntakeRequest({ request,
      catalogue: { resolve() { resolutions += 1; return structuredClone(BINDING); } } }),
    /ORDINARY_SOURCE_INTAKE_/);
    assert.equal(resolutions, 0);
  }
});

test('catalogue binding has exact transaction, source-scope and policy identities', () => {
  const invalid = [null,
    { ...BINDING, directory: '/private/source' },
    { ...BINDING, source_role: 'MERGER_PROXY_PRELIMINARY' },
    { ...BINDING, expected_source_roles: ['MERGER_PROXY_DEFINITIVE', 'MERGER_PROXY_DEFINITIVE'] },
    { ...BINDING, expected_source_roles: [] },
    { ...BINDING, source_role: 'A'.repeat(129), expected_source_roles: ['A'.repeat(129)] },
    { ...BINDING, transaction_input: { ...BINDING.transaction_input,
      target_identity: '2040807' } },
    { ...BINDING, transaction_input: { ...BINDING.transaction_input,
      transaction_anchor: { ...BINDING.transaction_input.transaction_anchor,
        accession_number: '000119312525210030' } } },
    { ...BINDING, transaction_input: { ...BINDING.transaction_input,
      announced_transaction_ordinal: -1 } },
    { ...BINDING, transaction_input: { ...BINDING.transaction_input,
      announced_transaction_ordinal: Number.MAX_SAFE_INTEGER + 1 } },
    { ...BINDING, source_policy: { ...BINDING.source_policy, digest: 'not-a-digest' } },
    { ...BINDING, execution_policy: { ...BINDING.execution_policy, model: 'gpt' } }
  ];
  for (const binding of invalid) {
    assert.throws(() => createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
      catalogue: catalogue(binding) }), /ORDINARY_SOURCE_INTAKE_/);
  }
  assert.throws(() => createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: { resolve: () => null } }), /ORDINARY_SOURCE_INTAKE_SELECTION_UNKNOWN/);
});

test('reopen assertion independently refuses changed identities, content and hidden fields', () => {
  const valid = createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: catalogue() });
  const changed = [
    value => { value.schema = 'future'; },
    value => { value.ordinary_source_intake_id = `ordinary-source-intake:${'f'.repeat(64)}`; },
    value => { value.request_digest = 'f'.repeat(64); },
    value => { value.public.source_url = value.public.source_url.replace('.htm', '-changed.htm'); },
    value => { value.binding.source_policy.digest = 'f'.repeat(64); },
    value => { value.binding.expected_source_roles = ['MERGER_PROXY_PRELIMINARY']; },
    value => { value.private_path = '/private/source'; },
    value => { value.binding.transaction_input.transaction_anchor.extra = true; }
  ];
  for (const mutate of changed) {
    const value = structuredClone(valid);
    mutate(value);
    assert.throws(() => assertOrdinarySourceIntakeRequest(value), /ORDINARY_SOURCE_INTAKE_/);
  }
  const symbol = structuredClone(valid);
  symbol[Symbol('private')] = true;
  assert.throws(() => assertOrdinarySourceIntakeRequest(symbol), /ORDINARY_SOURCE_INTAKE_/);
});

test('binding validation rejects hidden fields and sparse or extended role arrays before cloning', () => {
  const mutations = [
    binding => { binding[Symbol('hidden')] = true; },
    binding => { binding.source_policy[Symbol('hidden')] = true; },
    binding => { binding.expected_source_roles.length = 2; },
    binding => { binding.expected_source_roles.extra = true; },
    binding => { binding.expected_source_roles[Symbol('hidden')] = true; },
    binding => {
      binding.expected_source_roles.length = 2;
      binding.expected_source_roles.extra = true;
    }
  ];
  const valid = createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
    catalogue: catalogue() });
  for (const mutate of mutations) {
    const binding = structuredClone(BINDING);
    mutate(binding);
    assert.throws(() => createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
      catalogue: { resolve: () => binding } }), /ORDINARY_SOURCE_INTAKE_BINDING_INVALID/);
    const reopened = structuredClone(valid);
    mutate(reopened.binding);
    assert.throws(() => assertOrdinarySourceIntakeRequest(reopened),
      /ORDINARY_SOURCE_INTAKE_BINDING_INVALID/);
  }
});

test('accessor properties are refused without running catalogue or request getters', () => {
  let reads = 0;
  const descriptor = { enumerable: true, get() {
    reads += 1;
    throw new Error('catalogue-secret');
  } };
  for (const mutate of [
    binding => Object.defineProperty(binding, 'source_role', descriptor),
    binding => Object.defineProperty(binding.source_policy, 'digest', descriptor),
    binding => Object.defineProperty(binding.expected_source_roles, '0', descriptor)
  ]) {
    const binding = structuredClone(BINDING);
    mutate(binding);
    assert.throws(() => createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
      catalogue: { resolve: () => binding } }),
    { message: 'ORDINARY_SOURCE_INTAKE_BINDING_INVALID' });
  }
  const request = { ...PUBLIC_REQUEST };
  Object.defineProperty(request, 'source_url', descriptor);
  assert.throws(() => createOrdinarySourceIntakeRequest({ request, catalogue: catalogue() }),
    { message: 'ORDINARY_SOURCE_INTAKE_REQUEST_INVALID' });
  const reopened = structuredClone(createOrdinarySourceIntakeRequest({
    request: PUBLIC_REQUEST, catalogue: catalogue() }));
  Object.defineProperty(reopened, 'request_digest', descriptor);
  assert.throws(() => assertOrdinarySourceIntakeRequest(reopened),
    { message: 'ORDINARY_SOURCE_INTAKE_RECORD_INVALID' });
  assert.equal(reads, 0);
});

test('role arrays cannot replace validation or serialisation through an inherited method', () => {
  let calls = 0;
  for (const method of ['some', 'map', Symbol.iterator]) {
    const binding = structuredClone(BINDING);
    const prototype = Object.create(Array.prototype);
    Object.defineProperty(prototype, method, { get() {
      calls += 1;
      throw new Error('private inherited getter');
    } });
    Object.setPrototypeOf(binding.expected_source_roles, prototype);
    assert.throws(() => createOrdinarySourceIntakeRequest({ request: PUBLIC_REQUEST,
      catalogue: { resolve: () => binding } }),
    { message: 'ORDINARY_SOURCE_INTAKE_BINDING_INVALID' });
  }
  assert.equal(calls, 0);
});
