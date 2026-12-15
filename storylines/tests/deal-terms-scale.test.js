'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { validateConfig, loadTermsRegistry, combineCatalogue, loadTermsPage } = require('../lib/server/deal-terms-product');
const { termsHref, searchTerms } = require('../lib/storylines/deal-terms-presentation');

const id = value => createHash('sha256').update(`public-test-fixture:${value}`).digest('hex');

function publicFixture(count, releaseCount = 1) {
  const releases = Array.from({ length: releaseCount }, (_, releaseIndex) => ({
    corpus_id: id(`corpus-${releaseIndex}`), package_digest: id(`package-${releaseIndex}`),
    bundle_digest: id(`bundle-${releaseIndex}`), transactions: []
  }));
  const packages = new Map(releases.map((release, releaseIndex) => [release.package_digest, {
    state: 'AVAILABLE', corpus_id: release.corpus_id, package_digest: release.package_digest,
    production_release_id: id(`release-${releaseIndex}`), documents: []
  }]));
  for (let index = 0; index < count; index++) {
    const release = releases[index % releaseCount], transactionId = id(`transaction-${index}`);
    release.transactions.push({ transaction_id: transactionId, label: 'Public fixture / Common buyer',
      target: 'Public fixture', buyer: 'Common buyer' });
    for (let documentIndex = 0; documentIndex < 2; documentIndex++) {
      const unitId = id(`unit-${index}-${documentIndex}`), claimId = id(`claim-${index}-${documentIndex}`);
      packages.get(release.package_digest).documents.unshift({ transaction_id: transactionId,
        deal_key: id(`document-${index}-${documentIndex}`),
        deal_identity: { issuer_cik: '0000000123', accession: '0000000123-26-000001', document_role_key: 'MERGER_AGREEMENT' },
        provenance: { sec_document_name: `public-agreement-${index}-${documentIndex}.htm` },
        source_units: [{ node_occurrence_id: unitId, document_order: 1,
          text: `Public test wording ${index}:${documentIndex}. Closing remains subject to regulatory approval.`, context_spans: [] }],
        claims: [{ claim_occurrence_id: claimId, claim_revision_id: id(`revision-${index}-${documentIndex}`),
          family_key: 'CLOSING_CONDITIONS', state: { review_state: 'NORMAL' }, fields: [],
          source: { node_occurrence_ids: [unitId], spans: [] } }]
      });
    }
  }
  const reads = [];
  return { config: { schema: 'deal-terms-releases/1', releases }, packages, reads,
    packageLoader: async request => {
      reads.push(request);
      const release = releases.find(row => row.package_digest === request.digest);
      assert(release);
      assert.deepEqual(request.trustedBundleDigests, [release.bundle_digest]);
      return packages.get(request.digest);
    } };
}

function context(transactionId, query = {}) {
  return { req: { method: 'GET' }, res: { setHeader() {}, removeHeader() {} },
    params: transactionId ? { transactionId } : {}, query,
    env: { VERCEL_ENV: 'preview', STORYLINES_SAVED_PREVIEW_ENABLED: '1' } };
}

for (const count of [1, 5, 50]) {
  test(`${count} transactions retain exact document, catalogue and route ownership despite identical names`, async () => {
    const fixture = publicFixture(count), before = structuredClone([...fixture.packages.values()]);
    const registry = await loadTermsRegistry({ config: fixture.config, packageLoader: fixture.packageLoader });
    assert.equal(fixture.reads.length, 1);
    assert.equal(registry.deals.length, count);
    assert.equal(registry.unavailableCount, 0);
    assert.equal(new Set(registry.deals.map(row => row.transactionId)).size, count);
    for (let index = 0; index < count; index++) {
      const deal = registry.deals.find(row => row.transactionId === id(`transaction-${index}`));
      assert.equal(deal.documents.length, 2);
      assert(deal.documents.every(document => document.transaction_id === deal.transactionId));
      assert.deepEqual(new Set(deal.documents.map(document => document.deal_key)),
        new Set([id(`document-${index}-0`), id(`document-${index}-1`)]));
    }
    const linked = registry.deals.filter((_, index) => index % 2 === 0);
    const catalogue = { deals: linked.map(deal => ({ key: `story-${deal.transactionId}`, label: deal.label,
      state: 'ready', selection: { transaction_id: deal.transactionId } })) };
    catalogue.deals.push({ key: 'same-name-unrelated', label: registry.deals[0].label, state: 'ready',
      selection: { transaction_id: id('unrelated-transaction') } });
    const catalogueBefore = structuredClone(catalogue), joined = combineCatalogue(catalogue, registry);
    assert.equal(joined.deals.length, count + 1);
    assert.equal(joined.deals.find(row => row.key === 'same-name-unrelated').termsHref, undefined);
    for (const deal of registry.deals) {
      const row = joined.deals.find(row => row.selection?.transaction_id === deal.transactionId || row.transactionId === deal.transactionId);
      assert.equal(row.termsHref, termsHref(deal.transactionId));
      assert.equal(row.termsDocumentCount, 2);
      assert.equal(row.state, linked.includes(deal) ? 'ready' : 'terms_only');
    }
    const options = { registryLoader: async () => registry, catalogueLoader: async () => catalogue, authenticate() {} };
    for (const deal of registry.deals) {
      const page = await loadTermsPage(context(deal.transactionId), options);
      assert.equal(page.props.deal.transactionId, deal.transactionId);
      assert.deepEqual(page.props.deal.documents, deal.documents);
      assert(page.props.deal.documents.every(document => document.transaction_id === deal.transactionId));
      assert.equal(page.props.deal.storyline?.selection.transaction_id ?? null,
        linked.includes(deal) ? deal.transactionId : null);
      const hits = searchTerms([page.props.deal], 'regulatory approval');
      assert.equal(hits.length, 2);
      assert(hits.every(hit => hit.transactionId === deal.transactionId && hit.href.startsWith(termsHref(deal.transactionId))));
    }
    assert.deepEqual(await loadTermsPage(context(id('unknown-transaction')), options), { notFound: true });
    assert.deepEqual(catalogue, catalogueBefore);
    assert.deepEqual([...fixture.packages.values()], before);
    assert.equal(fixture.reads.length, 1, 'Routes use the injected registry and do not reopen packages per transaction');
  });
}

test('50 transactions across five packages stay isolated when one complete package is unavailable', async () => {
  const fixture = publicFixture(50, 5);
  const badRelease = fixture.config.releases[2], bad = fixture.packages.get(badRelease.package_digest);
  const removedId = badRelease.transactions[0].transaction_id;
  bad.documents = bad.documents.filter(document => document.transaction_id !== removedId);
  const registry = await loadTermsRegistry({ config: fixture.config, packageLoader: fixture.packageLoader });
  assert.equal(fixture.reads.length, 5);
  assert.equal(registry.unavailableCount, 1);
  assert.equal(registry.deals.length, 40);
  const excludedIds = new Set(badRelease.transactions.map(row => row.transaction_id));
  assert(registry.deals.every(deal => !excludedIds.has(deal.transactionId)));
  for (const deal of registry.deals) assert(deal.documents.every(document => document.transaction_id === deal.transactionId));
});

test('missing, extra and substituted transaction IDs refuse the entire 50-deal package', async () => {
  for (const mutation of ['missing', 'extra', 'substituted']) {
    const fixture = publicFixture(50), loaded = [...fixture.packages.values()][0];
    if (mutation === 'missing') loaded.documents = loaded.documents.filter(document => document.transaction_id !== id('transaction-49'));
    if (mutation === 'extra') loaded.documents.push({ ...loaded.documents[0], transaction_id: id('unexpected') });
    if (mutation === 'substituted') for (const document of loaded.documents)
      if (document.transaction_id === id('transaction-49')) document.transaction_id = id('unexpected');
    assert.deepEqual(await loadTermsRegistry({ config: fixture.config, packageLoader: fixture.packageLoader }),
      { deals: [], unavailableCount: 1 }, mutation);
  }
});

test('duplicate transaction identity across packages is refused before any package read', async () => {
  const fixture = publicFixture(50, 5);
  fixture.config.releases[4].transactions[0] = { ...fixture.config.releases[0].transactions[0] };
  assert.throws(() => validateConfig(fixture.config), /DEAL_TERMS_CONFIG_INVALID/);
  await assert.rejects(loadTermsRegistry({ config: fixture.config, packageLoader: fixture.packageLoader }), /DEAL_TERMS_CONFIG_INVALID/);
  assert.equal(fixture.reads.length, 0);
});

test('50-deal wording results page without dropping or cross-linking any of the 100 source units', async () => {
  const fixture = publicFixture(50), registry = await loadTermsRegistry({ config: fixture.config, packageLoader: fixture.packageLoader });
  const options = { registryLoader: async () => registry, catalogueLoader: async () => ({ deals: [] }), authenticate() {} };
  assert.equal((await loadTermsPage(context(), options)).props.results, null);
  const rows = [];
  for (let page = 1; page <= 3; page++) {
    const result = (await loadTermsPage(context(undefined, { q: 'regulatory approval', page: String(page) }), options)).props.results;
    assert.equal(result.total, 100);
    assert.equal(result.rows.length, page < 3 ? 40 : 20);
    assert.equal(result.hasMore, page < 3);
    rows.push(...result.rows);
  }
  assert.equal(new Set(rows.map(row => row.unit.node_occurrence_id)).size, 100);
  for (const row of rows) {
    const deal = registry.deals.find(deal => deal.transactionId === row.transactionId);
    assert(deal.documents.some(document => document.deal_key === row.dealKey
      && document.source_units.some(unit => unit.node_occurrence_id === row.unit.node_occurrence_id)));
    assert(row.href.startsWith(termsHref(row.transactionId)));
  }
  assert.deepEqual(await loadTermsPage(context(undefined, { q: 'regulatory approval', page: '4' }), options), { notFound: true });
  assert.deepEqual(await loadTermsPage(context(undefined, { page: '2' }), options), { notFound: true });
});
