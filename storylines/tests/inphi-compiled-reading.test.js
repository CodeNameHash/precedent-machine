'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { loadInphiCompiledReading } = require('../lib/server/inphi-compiled-reading');
const { registration, artifact } = require('../lib/server/registered-inphi-reviewed-connected-reading');
const { createRegisteredCombinedReadingRuntime, selectionOf }
  = require('../lib/server/registered-combined-reading-runtime');
const { processParticipantSelections, documentEventIds, chronologicalInphiDraft, lightweightInphiDraftTerms, withInphiPresentationDemand }
  = require('../lib/server/inphi-reader-presentation');
const { inphiDraftCardCopy, inphiEventCardCopy } = require('../lib/server/inphi-card-copy');
const selection = selectionOf(registration);
const common = { revision: registration.reading_revision, preview_id: registration.preview_id };
const DIRECTORY = 'server-data/inphi-compiled-reader-20261031';
const ORIGINAL = 'server-data/inphi-reviewed-connected-private-20261028-v1';

test('all Inphi HTTP entrypoints bundle the original data, compiled data and trust pin', () => {
  const includes = require('../next.config').experimental.outputFileTracingIncludes;
  for (const route of ['/storylines/deals/[dealId]', '/api/storylines/registered-combined-reading-demand',
    '/api/storylines/registered-combined-reading-search', '/api/storylines/registered-combined-reading-notes']) {
    assert(includes[route].includes(ORIGINAL + '/**'));
    assert(includes[route].includes(DIRECTORY + '/**'));
    assert(includes[route].includes('server-data/inphi-compiled-reader-pin.json'));
  }
});

test('compiled Inphi reading preserves every saved event, paragraph and view', async () => {
  process.env.VERCEL_ENV = 'preview';
  const { createDynamicInphiPrivateRuntimes } = require('../lib/server/inphi-dynamic-reading');
  const { legalAdviserSelections } = require('../lib/server/inphi-reader-presentation');
  const dynamicRuntimes = createDynamicInphiPrivateRuntimes();
  const dynamic = dynamicRuntimes.reading;
  const compiled = loadInphiCompiledReading();
  const fast = withInphiPresentationDemand(createRegisteredCombinedReadingRuntime({ registrations: [registration],
    artifacts: { [registration.registration_id]: artifact }, resolver: compiled.resolver,
    initialPage: compiled.readPage }));
  const expectedPage = structuredClone(await dynamic.readPage(selection));
  expectedPage.preview.viewSelections.advisers.push(...legalAdviserSelections(expectedPage.preview.draft));
  const original = await compiled.resolver.resolvePreview(selection);
  const processOverlay = processParticipantSelections(original.preview.draft);
  expectedPage.preview.viewSelections.process.push(...processOverlay);
  expectedPage.preview.presentation.document_event_ids = documentEventIds(original.preview.draft);
  expectedPage.preview.draft = chronologicalInphiDraft(expectedPage.preview.draft);
  expectedPage.preview.draft = lightweightInphiDraftTerms(expectedPage.preview.draft, original.preview.draft);
  expectedPage.preview.draft = inphiDraftCardCopy(expectedPage.preview.draft);
  const actualPage = await fast.readPage(selection);
  assert.deepEqual(actualPage, expectedPage);
  assert(Object.isFrozen(actualPage.preview.draft.events));
  for (const event of actualPage.preview.draft.events) {
    const query = { ...common, mode: 'events', event_id: event.id };
    const expected=await dynamic.demand(selection, query);
    assert.deepEqual(await fast.demand(selection, query),{...expected,events:expected.events.map(inphiEventCardCopy)});
  }
  for (let index = 0; index < actualPage.preview.demand.source_count; index++) {
    const query = { ...common, mode: 'background', index: String(index) };
    assert.deepEqual(await fast.demand(selection, query), await dynamic.demand(selection, query));
  }
  for (const view of ['documents', 'advisers', 'process']) {
    const query = { ...common, mode: 'view', view };
    const expected = await dynamic.demand(selection, query);
    if (view === 'process' || view === 'documents') {
      const overlay = view === 'process' ? processOverlay.flatMap(row => row.event_ids)
        : expectedPage.preview.presentation.document_event_ids;
      const ids = new Set([...expected.event_ids, ...overlay]);
      expected.event_ids = expectedPage.preview.draft.events.filter(event => ids.has(event.id)).map(event => event.id);
      const byId = new Map((expected.events || []).map(event => [event.id, event]));
      for (const id of expected.event_ids.filter(id => !byId.has(id))) {
        const detail = (await dynamic.demand(selection, { ...common, mode: 'events', event_id: id })).events[0];
        byId.set(id, view === 'process' ? require('../lib/server/lawyer-process-view-summary').processViewSummary(detail) : detail);
      }
      expected.events = expected.event_ids.map(id => byId.get(id));
    }
    if(Array.isArray(expected.events))expected.events=expected.events.map(inphiEventCardCopy);
    assert.deepEqual(await fast.demand(selection, query), expected);
  }
  for (const view of ['timeline', 'board', 'proposals', 'documents', 'process', 'advisers']) {
    const query = { ...common, mode: 'search', view, kind: 'all', q: 'Marvell' };
    assert.deepEqual(await fast.demand(selection, query), await dynamic.demand(selection, query));
  }
  const query = { ...common, mode: 'sources', index: ['0', '75'] };
  assert.deepEqual(await fast.demand(selection, query), await dynamic.demand(selection, query));
  const { createRegisteredCombinedReadingSearchRuntime }
    = require('../lib/server/registered-combined-reading-search');
  const searchBinding = require('../server-data/inphi-reviewed-connected-search-binding.json');
  const search = createRegisteredCombinedReadingSearchRuntime({ readingRuntime: fast,
    searchBindings: [searchBinding], loadSearch: compiled.loadSearch });
  assert.deepEqual(await search.metadata(selection), await dynamicRuntimes.search.metadata(selection));
  const searchQuery = { index: searchBinding.index_id, q: 'Marvell' };
  const result = await search.search(selection, searchQuery);
  assert.deepEqual(result, await dynamicRuntimes.search.search(selection, searchQuery));
  const detailQuery = { index: searchBinding.index_id, mode: 'detail', id: result.results[0].id };
  assert.deepEqual(await search.search(selection, detailQuery),
    await dynamicRuntimes.search.search(selection, detailQuery));
});

test('compiled Inphi rejects altered selectors, unknown events and missing sources', async () => {
  const compiled = loadInphiCompiledReading();
  for (const candidate of [{ ...selection, registration_key: 'other' },
    { ...selection, reading_revision: 'f'.repeat(64) }, { ...selection, latest: true }]) {
    await assert.rejects(() => compiled.readPage(candidate), /SELECTION_MISMATCH/);
    await assert.rejects(() => compiled.resolver.resolvePreview(candidate), /SELECTION_MISMATCH/);
  }
  await assert.rejects(() => compiled.resolver.resolveEventDetail({ ...selection,
    event_id: 'occurrence:' + 'f'.repeat(64) }), /EVENT_NOT_BOUND/);
  await assert.rejects(() => compiled.resolver.resolveSource({ ...selection, source_index: 76 }), /SOURCE_NOT_BOUND/);
  assert.strictEqual(await compiled.resolver.resolve(selection), await compiled.resolver.resolve(selection));
});

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'inphi-compiled-security-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const relative of [DIRECTORY, ORIGINAL]) {
    fs.cpSync(path.resolve(relative), path.join(directory, relative), { recursive: true });
  }
  return directory;
}

test('compiled Inphi fails closed on modified receipt, source input, reading and page', async t => {
  const directory = fixture(t);
  for (const relative of [DIRECTORY + '/receipt.json', ORIGINAL + '/source/local-source-bundle.json',
    DIRECTORY + '/reading.json', DIRECTORY + '/page.json']) {
    const filename = path.join(directory, relative);
    const original = fs.readFileSync(filename);
    fs.chmodSync(filename, 0o600);
    fs.appendFileSync(filename, ' ');
    if (relative.endsWith('/page.json')) {
      const compiled = loadInphiCompiledReading({ directory });
      await assert.rejects(() => compiled.readPage(selection), /HASH_CHANGED/);
    } else assert.throws(() => loadInphiCompiledReading({ directory }), /HASH_CHANGED/);
    fs.writeFileSync(filename, original);
  }
});

test('compiled Inphi refuses symlinked package files', t => {
  const directory = fixture(t);
  const filename = path.join(directory, DIRECTORY, 'reading.json');
  fs.renameSync(filename, filename + '.original');
  fs.symlinkSync(filename + '.original', filename);
  assert.throws(() => loadInphiCompiledReading({ directory }), /SYMLINK_REFUSED/);
});
