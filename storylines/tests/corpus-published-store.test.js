'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { loadPublishedCorpus, validateCorpusConfig } = require('../lib/server/corpus-published-store');
const { selectTermsPage } = require('../lib/server/corpus-terms-page');
const { claimUnits, sourceContext, termsHref } = require('../lib/storylines/deal-terms-presentation');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const root = path.resolve('server-data/corpus-published');
const transaction = '89c1810500adb7e0bcdfc50b9978bf2fd7690e70f26bd91ec8ddfefdf7b5bc59';
let actualPromise;

async function actual() {
  if (!actualPromise) actualPromise = (async () => {
    const config = JSON.parse(await fs.readFile(path.resolve('server-data/corpus-published-imports.json'), 'utf8'));
    const row = config.releases.find(item => item.transaction_id === transaction);
    assert(row, 'real published Apogee import must be configured');
    const object = await fs.readFile(path.join(root, `${row.input_sha256}.json`), 'utf8');
    const result = await loadPublishedCorpus({ config: { ...config, releases: [row] }, storeRoot: root, readFile: async () => object });
    return { config: { ...config, releases: [row] }, row, object, result };
  })();
  return actualPromise;
}

test('configured real published import reads verified bytes and retains exact release/source identity', async () => {
  const { row, object, result } = await actual();
  const compressed = Buffer.from(JSON.parse(object).gzip_base64, 'base64');
  assert.equal(hash(compressed), row.compressed_sha256, 'hash exact binary bytes, never a lossy UTF-8 decoding');
  const bytes = gunzipSync(compressed, { maxOutputLength: 64 * 1024 * 1024 });
  assert.equal(hash(bytes), row.input_sha256);
  assert.equal(result.unavailableCount, 0);
  assert.equal(result.deals.length, 1);
  const deal = result.deals[0], document = deal.documents[0];
  assert.equal(deal.transactionId, transaction);
  assert.equal(deal.label, 'Apogee / AbbVie');
  assert.equal(deal.releaseId, '2b357d4a521e9e4fd89e0e03d645dbd7bdd2b34e23f3b2e71d9560d9004a65ab');
  assert.equal(document.claims.length, 733);
  assert.equal(document.provenance.source_document_id, row.source_document_id);
  assert.equal(document.provenance.current_head.release_id, row.release_id);
  assert.equal(document.provenance.released_with_warning, false);
  assert.equal(document.provenance.release_warning, null);
  assert(document.claims.every(claim => claim.state.producer_state === 'PUBLISHED'));
});

test('empty configuration does not read; invalid hashes and duplicate sources or transactions are rejected', async () => {
  assert.deepEqual(await loadPublishedCorpus({ config: { schema: 'corpus-published-imports/1', releases: [] },
    readFile() { throw Error('must not read'); } }), { deals: [], unavailableCount: 0 });
  const { config, row } = await actual();
  for (const extra of [row, { ...row, transaction_id: 'a'.repeat(64) }, { ...row, source_document_id: 'a'.repeat(64) }]) {
    assert.throws(() => validateCorpusConfig({ ...config, releases: [row, extra] }), /CORPUS_CONFIG_INVALID/);
  }
  for (const key of ['input_sha256', 'compressed_sha256', 'release_id', 'source_document_id', 'transaction_id']) {
    assert.throws(() => validateCorpusConfig({ ...config, releases: [{ ...row, [key]: '../unsafe' }] }), /CORPUS_CONFIG_INVALID/);
  }
});

test('corrupt, missing or mismatched stored objects fail closed without affecting other data', async () => {
  const { config, object } = await actual();
  const envelope = JSON.parse(object);
  const bytes = Buffer.from(envelope.gzip_base64, 'base64'); bytes[Math.floor(bytes.length / 2)] ^= 1;
  for (const stored of ['{not json', JSON.stringify({ ...envelope, schema: 'wrong' }),
    JSON.stringify({ ...envelope, gzip_base64: bytes.toString('base64') }), JSON.stringify({ schema: envelope.schema })]) {
    assert.deepEqual(await loadPublishedCorpus({ config, storeRoot: root, readFile: async () => stored }), { deals: [], unavailableCount: 1 });
  }
  assert.deepEqual(await loadPublishedCorpus({ config, storeRoot: root, readFile: async () => { throw Error('missing'); } }),
    { deals: [], unavailableCount: 1 });
});

test('selection requires exact configured transaction, source and release, not a matching label', async () => {
  const { config, row, object } = await actual();
  for (const key of ['transaction_id', 'source_document_id', 'release_id']) {
    const changed = { ...config, releases: [{ ...row, [key]: 'a'.repeat(64) }] };
    assert.deepEqual(await loadPublishedCorpus({ config: changed, storeRoot: root, readFile: async () => object }),
      { deals: [], unavailableCount: 1 });
  }
});

test('real reader sends 24 claims and only selected evidence/context, not the full agreement data', async () => {
  const deal = (await actual()).result.deals[0];
  assert(deal, 'import must be available');
  const before = JSON.stringify(deal), page = selectTermsPage(deal);
  assert.equal(page.pageSize, 24);
  assert.equal(page.documents.reduce((sum, document) => sum + document.claims.length, 0), 24);
  assert.equal(page.total, 733); assert.equal(page.hasMore, true);
  const needed = new Set(page.documents[0].claims.flatMap(claim => claimUnits(page.documents[0], claim).map(unit => unit.node_occurrence_id)));
  assert.equal(page.documents[0].source_units.length, needed.size);
  assert(page.documents[0].source_units.length < deal.documents[0].source_units.length);
  assert(Buffer.byteLength(JSON.stringify(page)) < Buffer.byteLength(before) / 3, 'selected props must be materially smaller than the whole agreement');
  assert.equal(JSON.stringify(deal), before, 'pagination must not alter cached full release');
  const unit = page.documents[0].source_units[0], hydrated = sourceContext(page.documents[0], unit);
  assert(hydrated.context_spans.length > 0);
  for (const span of hydrated.context_spans) assert(page.documents[0].source_context_units.some(context => context.node_occurrence_id === span.node_occurrence_id));
  assert.equal(selectTermsPage(deal, { family: 'NOT_A_FAMILY' }), null);
  assert.equal(selectTermsPage(deal, { page: '99999' }), null);
});

test('exact claim links select their family and page, including claims outside the first page', async () => {
  const deal = (await actual()).result.deals[0];
  const familyClaims = deal.documents[0].claims.filter(claim => claim.family_key === 'REPRESENTATIONS');
  assert(familyClaims.length > 48);
  const claim = familyClaims[50], url = new URL(termsHref(transaction, claim.claim_occurrence_id), 'https://example.test');
  const selected = selectTermsPage(deal, Object.fromEntries(url.searchParams));
  assert.equal(selected.family, 'REPRESENTATIONS'); assert.equal(selected.page, 3);
  assert(selected.documents[0].claims.some(row => row.claim_occurrence_id === claim.claim_occurrence_id));
  assert(selected.documents[0].claims.every(row => row.family_key === 'REPRESENTATIONS'));
  assert.equal(selected.documents[0].claims.length, 24);
  assert.equal(selected.total, familyClaims.length);
  assert.equal(url.hash, `#claim-${claim.claim_occurrence_id}`);
  assert.equal(selectTermsPage(deal, { claim: 'a'.repeat(64) }), null);
});

test('cached published releases are immutable across requests', async () => {
  const { config } = await actual();
  const first = await loadPublishedCorpus({ config, storeRoot: root });
  assert.equal(first.unavailableCount, 0);
  const claim = first.deals[0].documents[0].claims[0];
  assert(Object.isFrozen(first.deals[0])); assert(Object.isFrozen(claim));
  assert.throws(() => { claim.fields[0].rendered_value = 'Changed'; }, TypeError);
  assert.throws(() => { first.deals[0].documents[0].claims.push(claim); }, TypeError);
  const second = await loadPublishedCorpus({ config, storeRoot: root });
  assert.equal(second.deals[0], first.deals[0]);
  assert.notEqual(second.deals[0].documents[0].claims[0].fields[0].rendered_value, 'Changed');
});

test('configured corpus joins the real library as agreement-only without inventing negotiation history', async () => {
  const { loadTermsRegistry, loadUnifiedDealCatalogue } = require('../lib/server/deal-terms-product');
  const registry = await loadTermsRegistry();
  assert.equal(registry.unavailableCount, 0);
  assert(registry.deals.some(deal => deal.transactionId === transaction));
  const catalogue = await loadUnifiedDealCatalogue();
  const deal = catalogue.deals.find(row => row.transactionId === transaction);
  assert.equal(deal.label, 'Apogee / AbbVie'); assert.equal(deal.state, 'terms_only');
  assert.equal(deal.termsHref, termsHref(transaction)); assert.equal(deal.termsDocumentCount, 1);
  assert.equal(deal.href, undefined); assert.equal(deal.selection, undefined);
  assert(catalogue.deals.some(row => row.state === 'ready'), 'existing negotiation deals remain available');
});
