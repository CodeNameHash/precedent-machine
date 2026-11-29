'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSharedSourceCore, MemoryStore }
  = require('@precedent-machine/shared-source-core');
const { createOrdinarySourceIntakeRequest }
  = require('../lib/storylines/ordinary-source-intake-request');
const { createOrdinarySourcePackageJournal }
  = require('../lib/storylines/ordinary-source-package-journal');
const { createSharedSourceRecordCodec }
  = require('../lib/storylines/shared-source-record-codec');
const { prepareOrdinarySourceBundle }
  = require('../lib/storylines/ordinary-source-bundle-preparer');
const { defaultHtml } = require('./helpers/background-section-structure-fixture');

const requestedAt = '2026-09-06T12:00:00.000Z';
const supportedFile = path.resolve(__dirname, '..', '.extract-runs',
  'metsera-phase1c-process', 'local-source-bundle.json');
const expandedMetseraFile = path.resolve(__dirname, '..', '.extract-runs',
  'ordinary-service-development', 'sources', 'metsera', 'local-source-bundle.json');
const PREPARATION_POLICY_IDENTITY = Object.freeze({
  policy_id: 'ordinary-source-preparation', version: '1.0.0',
  digest: '9e9c97d617dcf7861875fc0a24391575f4ffda3358ab2dc890c610fe9a8d2497'
});

class CoreStore extends MemoryStore {
  async getDocument(id) {
    return [...this.documents.values()].find(value => value.document_id === id) || null;
  }
  async getAdmission(id) { return this.admissions.get(id) || null; }
}

function digest(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

function resign(record) {
  const codec = createSharedSourceRecordCodec();
  const value = structuredClone(record);
  value.package_digest = digest(Buffer.from(codec.canonicalJson({
    transaction_id: value.transaction_id, admission_set_id: value.admission_set_id,
    registry_admission_basis: value.registry_admission_basis,
    document_ids: value.document_ids, objects: value.objects,
    registry_batch: value.registry_batch
  }), 'utf8'));
  const { record_sha256: omitted, ...body } = value;
  value.record_sha256 = digest(Buffer.from(codec.canonicalJson(body), 'utf8'));
  return value;
}

async function admittedFixture({ oldDocument = null, expectedRoles, html,
  sourcePolicy = null } = {}) {
  const sourceRole = oldDocument?.sec_identity.source_role || 'MERGER_PROXY_DEFINITIVE';
  const issuer = oldDocument?.sec_identity.issuer_cik || '0002040807';
  const accession = oldDocument?.sec_identity.accession_number || '0001193125-25-210030';
  const url = oldDocument?.validated_final_url
    || 'https://www.sec.gov/Archives/edgar/data/2040807/000119312525254790/synthetic.htm';
  const transactionInput = { target_identity: issuer, transaction_anchor: {
    issuer_cik: issuer, accession_number: accession, document_role: sourceRole },
  announced_transaction_ordinal: 0 };
  const request = createOrdinarySourceIntakeRequest({ request: {
    source_selection_key: 'prepared-source', source_url: url,
    request_nonce: '11111111-1111-4111-8111-111111111111'
  }, catalogue: { resolve: () => ({ transaction_input: transactionInput,
    source_role: sourceRole, expected_source_roles: expectedRoles || [sourceRole],
    source_policy: sourcePolicy || {
      policy_id: 'bounded-source', version: '1.0.0', digest: 'a'.repeat(64) },
    execution_policy: { policy_id: 'bounded-run', version: '1.0.0', digest: 'b'.repeat(64) }
  }) } });
  const store = new CoreStore();
  const rows = new Map();
  const bodies = new Map();
  const journal = createOrdinarySourcePackageJournal({ core_store: store,
    intake_request: request, requested_at: requestedAt,
    journal_store: {
      async get(id) { return rows.has(id) ? structuredClone(rows.get(id)) : null; },
      async putIfAbsent(id, record) { if (!rows.has(id)) rows.set(id, structuredClone(record)); },
      async compareAndSwap(id, version, record) {
        assert.equal(rows.get(id).version, version);
        rows.set(id, structuredClone(record));
      }
    }, body_storage: {
      async put({ key, bytes }) {
        bodies.set(key, Buffer.from(bytes));
        return { key, sha256: digest(bytes), byte_length: bytes.length };
      },
      async read({ key }) { return Buffer.from(bodies.get(key)); }
    } });
  const raw = html ? Buffer.from(html) : oldDocument
    ? Buffer.from(oldDocument.exact_response_bytes_base64, 'base64')
    : Buffer.from('<html><body><p>Unsupported synthetic source.</p></body></html>');
  const core = createSharedSourceCore({ store: journal.store,
    clock: () => new Date('2026-09-06T12:01:00.000Z'),
    lookup: async () => [{ address: '23.62.25.91', family: 4 }],
    transport: async () => new Response(raw, { status: 200,
      headers: oldDocument?.response_metadata.headers || { 'content-type': 'text/html' } }) });
  const transactionId = await core.registerTransaction(transactionInput);
  const admissionId = await core.admitDealSources({ transaction_id: transactionId,
    sources: [{ sec_url: url, source_role: sourceRole }] });
  await journal.confirmCoreResult({ admission_set_id: admissionId });
  return { intake_request: request, requested_at: requestedAt,
    journal_record: structuredClone([...rows.values()][0]), core_store: store };
}

test('a confirmed synthetic Core source with complete policy is typed unsupported', async () => {
  const fixture = await admittedFixture();
  await assert.rejects(prepareOrdinarySourceBundle(fixture),
    /ORDINARY_SOURCE_BUNDLE_PREPARER_STRUCTURAL_PROFILE_UNSUPPORTED/);
});

test('a new committed source with one ordinary Background produces a bounded legacy section', async () => {
  const fixture = await admittedFixture({ html: defaultHtml() });
  const result = await prepareOrdinarySourceBundle(fixture);
  assert.equal(result.scope.status, 'SOURCE_SCOPE_SATISFIED');
  assert.equal(Object.hasOwn(result.bundle.ordered_section, 'collection_version'), false);
  assert.equal(result.bundle.ordered_section.structural_provenance.locator_version,
    'background-section-structure/1.0.0');
  assert.equal(result.bundle.schema, 'storylines-local-source-bundle/1.1.0');
  assert.equal(result.bundle.governed_source_descriptor.sec_cutoff, null);
  assert.equal(result.bundle.governed_source_descriptor.source_limits.basis,
    'GUARDED_BACKGROUND_SECTION');
  assert.deepEqual(result.bundle.governed_source_descriptor.expected_source_roles,
    result.scope.expected_source_roles);
  const selectedText = result.bundle.source_units.map(unit => unit.text).join('\n');
  assert.match(selectedText, /On 3 September, Café Alpha made an initial approach/);
  assert.match(selectedText, /The narrative continued after the page furniture/);
  assert.doesNotMatch(selectedText, /Summary text that is outside the full narrative/);
  assert.doesNotMatch(selectedText, /Material after the selected section/);
  assert.equal(Object.isFrozen(result.bundle), true);
});

test('a new committed source with a standalone Mergers heading uses the guarded fallback',
  async () => {
    const html = defaultHtml()
      .replaceAll('Background of the Merger', 'Background of the Mergers');
    const fixture = await admittedFixture({ html });
    const result = await prepareOrdinarySourceBundle(fixture);

    assert.equal(result.scope.status, 'SOURCE_SCOPE_SATISFIED');
    assert.equal(Object.hasOwn(result.bundle.ordered_section, 'collection_version'), false);
    assert.equal(result.bundle.ordered_section.structural_provenance.locator_version,
      'background-section-structure/1.3.0');
    assert.equal(result.bundle.ordered_section.structural_provenance.start_heading.label,
      'Background of the Mergers');
    assert.equal(result.bundle.governed_source_descriptor.source_limits.basis,
      'GUARDED_BACKGROUND_SECTION');
  });

test('source gaps stop before structural selection and disclose no stored record', async () => {
  const fixture = await admittedFixture({ expectedRoles:
    ['MERGER_PROXY_DEFINITIVE', 'MERGER_AGREEMENT'] });
  await assert.rejects(prepareOrdinarySourceBundle(fixture), error => {
    assert.equal(error.message, 'ORDINARY_SOURCE_BUNDLE_PREPARER_SOURCE_GAPS');
    assert.equal(Object.hasOwn(error, 'cause'), false);
    return true;
  });
});

test('missing, hostile and drifted committed stores fail closed without writes', async () => {
  const fixture = await admittedFixture();
  const record = fixture.journal_record;
  const valid = {
    transaction: await fixture.core_store.getTransaction(record.transaction_id),
    admission: await fixture.core_store.getAdmission(record.admission_set_id),
    document: await fixture.core_store.getDocument(record.document_ids[0])
  };
  const cases = [
    { ...valid, transaction: null }, { ...valid, admission: null }, { ...valid, document: null },
    { ...valid, transaction: { ...valid.transaction, target_identity: '0000000001' } },
    { ...valid, admission: { ...valid.admission, document_ids: ['f'.repeat(64)] } },
    { ...valid, document: { ...valid.document, requested_url:
      valid.document.requested_url.replace('synthetic.htm', 'other.htm') } }
  ];
  for (const selected of cases) {
    let writes = 0;
    const coreStore = {
      async getTransaction() { return structuredClone(selected.transaction); },
      async getAdmission() { return structuredClone(selected.admission); },
      async getDocument() { return structuredClone(selected.document); },
      async writeBatch() { writes += 1; }
    };
    await assert.rejects(prepareOrdinarySourceBundle({ ...fixture, core_store: coreStore }),
      /ORDINARY_SOURCE_BUNDLE_PREPARER_(COMMITTED_SOURCE_MISSING|COMMITTED_SOURCE_DRIFT)/);
    assert.equal(writes, 0);
  }
});

test('only valid lineage differences may reconcile a confirmed journal descriptor', async () => {
  const fixture = await admittedFixture();
  const changed = structuredClone(fixture.journal_record);
  changed.registry_batch.documents[0].metadata.validated_final_url += '?drift';
  await assert.rejects(prepareOrdinarySourceBundle({ ...fixture, journal_record: resign(changed) }),
    /ORDINARY_SOURCE_BUNDLE_PREPARER_COMMITTED_SOURCE_DRIFT/);

  const committed = await fixture.core_store.getDocument(fixture.journal_record.document_ids[0]);
  const wholeAdmission = structuredClone(fixture.journal_record);
  wholeAdmission.registry_admission_basis = 'WHOLE_EXISTING_ADMISSION';
  const lineage = { ...structuredClone(committed), version_ordinal: 2,
    predecessor_document_id: 'f'.repeat(64) };
  const coreStore = {
    getTransaction: id => fixture.core_store.getTransaction(id),
    getAdmission: id => fixture.core_store.getAdmission(id),
    async getDocument() { return lineage; }
  };
  assert.equal(fixture.journal_record.registry_admission_basis, 'NEW_ADMISSION');
  await assert.rejects(prepareOrdinarySourceBundle({ ...fixture, core_store: coreStore }),
    /ORDINARY_SOURCE_BUNDLE_PREPARER_COMMITTED_SOURCE_DRIFT/);
  await assert.rejects(prepareOrdinarySourceBundle({ ...fixture,
    journal_record: resign(wholeAdmission), core_store: coreStore }),
    /ORDINARY_SOURCE_BUNDLE_PREPARER_STRUCTURAL_PROFILE_UNSUPPORTED/);
});

test('an unconfirmed package is not a committed bundle input', async () => {
  const fixture = await admittedFixture();
  const pending = structuredClone(fixture.journal_record);
  pending.state = 'PACKAGE_SAVED';
  pending.version = 0;
  pending.confirmation = null;
  await assert.rejects(prepareOrdinarySourceBundle({ ...fixture, journal_record: resign(pending) }),
    /ORDINARY_SOURCE_BUNDLE_PREPARER_INPUT_INVALID/);
});

test('a supported committed recapture produces one immutable bundle and scope',
  { skip: !fs.existsSync(supportedFile) }, async () => {
    const originalBytes = fs.readFileSync(supportedFile);
    const legacy = JSON.parse(originalBytes);
    const fixture = await admittedFixture({ oldDocument: legacy.package_document });
    const result = await prepareOrdinarySourceBundle(fixture);
    assert.deepEqual(Reflect.ownKeys(result), ['bundle', 'scope']);
    assert.equal(result.scope.status, 'SOURCE_SCOPE_SATISFIED');
    assert.equal(result.bundle.transaction_id, result.scope.transaction_id);
    assert.equal(result.bundle.admission_set_id, result.scope.admission_set_id);
    assert.equal(result.bundle.package_document.document_id, fixture.journal_record.document_ids[0]);
    assert.ok(result.bundle.source_units.length > 0);
    assert.equal(result.bundle.ordered_section.collection_version,
      'storylines-ordered-structural-range-collection/1.0.0');
    assert.equal(result.bundle.ordered_section.selection_profile_version, '1.1.0');
    assert.equal(result.bundle.governed_source_descriptor.source_limits.basis,
      'SELECTED_STRUCTURAL_RANGES');
    assert.deepEqual(result.bundle.governed_source_descriptor.source_limits.included_range_ids,
      result.bundle.ordered_section.ranges.map(range => range.range_id));
    assert.deepEqual(result.bundle.governed_source_descriptor.source_limits.excluded_range_ids,
      result.bundle.ordered_section.exclusions.map(exclusion => exclusion.exclusion_id));
    assert.equal(Object.isFrozen(result), true);
    assert.equal(Object.isFrozen(result.bundle.source_units), true);
    assert.equal(fs.readFileSync(supportedFile).equals(originalBytes), true);
  });

test('the opt-in source preparation policy selects the approved Metsera 1.2 ranges',
  { skip: !fs.existsSync(expandedMetseraFile) }, async () => {
    const saved = JSON.parse(fs.readFileSync(expandedMetseraFile));
    assert.equal(saved.ordered_section.selection_profile_version, '1.2.0');
    const fixture = await admittedFixture({ oldDocument: saved.package_document,
      sourcePolicy: PREPARATION_POLICY_IDENTITY });
    const result = await prepareOrdinarySourceBundle(fixture);
    assert.equal(result.scope.source_policy.policy_id, 'ordinary-source-preparation');
    assert.equal(result.bundle.ordered_section.selection_profile_version, '1.2.0');
  });

test('the opt-in policy keeps genuine unknown sources on the guarded Background fallback',
  async () => {
    const fixture = await admittedFixture({ html: defaultHtml(),
      sourcePolicy: PREPARATION_POLICY_IDENTITY });
    const result = await prepareOrdinarySourceBundle(fixture);
    assert.equal(Object.hasOwn(result.bundle.ordered_section, 'collection_version'), false);
    assert.equal(result.bundle.ordered_section.structural_provenance.locator_version,
      'background-section-structure/1.0.0');
  });

test('a changed recognised source policy fails instead of using legacy or Background selection',
  async () => {
    for (const sourcePolicy of [
      { ...PREPARATION_POLICY_IDENTITY, version: '9.9.9' },
      { ...PREPARATION_POLICY_IDENTITY, digest: 'f'.repeat(64) },
      { ...PREPARATION_POLICY_IDENTITY, policy_id: 'ordinary-source-preparatiox' }
    ]) {
      const fixture = await admittedFixture({ html: defaultHtml(), sourcePolicy });
      await assert.rejects(prepareOrdinarySourceBundle(fixture),
        { message: 'ORDINARY_SOURCE_BUNDLE_PREPARER_SOURCE_POLICY_UNSUPPORTED' });
    }
  });

test('the opt-in policy refuses a recognised Metsera locator with different verified bytes',
  { skip: !fs.existsSync(expandedMetseraFile) }, async () => {
    const saved = JSON.parse(fs.readFileSync(expandedMetseraFile));
    const fixture = await admittedFixture({ oldDocument: saved.package_document,
      html: defaultHtml(), sourcePolicy: PREPARATION_POLICY_IDENTITY });
    await assert.rejects(prepareOrdinarySourceBundle(fixture),
      { message: 'ORDINARY_SOURCE_BUNDLE_PREPARER_SOURCE_POLICY_VERIFICATION_FAILED' });
  });
