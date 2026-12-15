'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { processParticipantSelections, documentEventIds, chronologicalInphiDraft, lightweightInphiDraftTerms }
  = require('../lib/server/inphi-reader-presentation');
const { registration } = require('../lib/server/registered-inphi-reviewed-connected-reading');
const saved = JSON.parse(fs.readFileSync(`server-data/inphi-reviewed-connected-private-20261028-v1/${registration.reading_revision}.json`));

test('process overlay names only the two source-bound participants and preserves saved data', () => {
  const before = JSON.stringify(saved);
  const rows = processParticipantSelections(saved.draft);
  assert.deepEqual(rows.map(row => [row.party, row.event_ids.length]), [
    ['Party A', 3], ['Additional strategic party', 2],
  ]);
  assert(rows.every(row => Object.keys(row).sort().join(',') === 'event_ids,party'));
  assert.equal(JSON.stringify(saved), before);
  assert.deepEqual(saved.viewSelections.process.map(row => row.party), ['Marvell']);
});

test('process overlay rejects changed titles, claim text, source links and event identity', () => {
  const eventId = processParticipantSelections(saved.draft)[0].event_ids[0];
  for (const change of [
    event => { event.card.title = 'Different event'; },
    event => { event.detail.discussion[1].text = 'Different claim'; },
    event => { event.detail.discussion[1].source_units = [7]; },
    event => { event.id = 'occurrence:' + 'a'.repeat(64); },
    event => { event.card.kind = 'proposal'; },
  ]) {
    const draft = structuredClone(saved.draft);
    change(draft.events.find(event => event.id === eventId));
    assert.throws(() => processParticipantSelections(draft), /EVIDENCE_CHANGED/);
  }
});

test('document overlay includes seven merger drafts and the Qatalyst engagement', () => {
  const ids = documentEventIds(saved.draft);
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, 8);
  assert(ids.includes('occurrence:b58dd172c7a70a71cdbe93d36031baef0870aaa9bb1a605846111c9f95276b2a'));
  for (const change of [event => { event.card.title = 'Changed document'; },
    event => { event.source_units = [0]; }]) {
    const draft = structuredClone(saved.draft);
    change(draft.events.find(event => event.id === ids[0]));
    assert.throws(() => documentEventIds(draft), /EVIDENCE_CHANGED/);
  }
});

test('April and May activity precedes June 23 only in the checked display order', () => {
  const early = 'occurrence:08551b6aeaa0f7a55b1e09bebee4d6d99204f0ce0be1c14657d7359370292bba';
  const later = 'occurrence:65eeb4fde618eca92d05a884d060fce21a47c2450973292dfa80608ccf832717';
  const originalIds = saved.draft.events.map(event => event.id);
  const presented = chronologicalInphiDraft(saved.draft);
  const displayedIds = presented.events.map(event => event.id);
  assert.equal(displayedIds.indexOf(early), displayedIds.indexOf(later) - 1);
  assert.deepEqual(displayedIds.filter(id => id !== early), originalIds.filter(id => id !== early));
  assert.deepEqual(saved.draft.events.map(event => event.id), originalIds);
  assert.equal(presented.events.find(event => event.id === early).date.start, null);
  const changed = structuredClone(saved.draft);
  changed.events.find(event => event.id === early).date.label = 'May 2021';
  assert.throws(() => chronologicalInphiDraft(changed), /EVIDENCE_CHANGED/);
});

test('lightweight October 17 draft retains both exact 7.5% terms and source links', () => {
  const id = 'occurrence:78059b5b56e834418d0994a2c836ed2110c004d760b1640d879747812e74b8e4';
  const before = JSON.stringify(saved);
  const thin = { ...saved.draft, events: saved.draft.events.map(event => ({ ...event,
    detail: Object.fromEntries(Object.keys(event.detail).map(section => [section, []])) })) };
  const presented = lightweightInphiDraftTerms(thin, saved.draft);
  const event = presented.events.find(row => row.id === id);
  const original = saved.draft.events.find(row => row.id === id);
  assert.deepEqual(event.card.points.slice(-2), original.detail.terms.slice(-2).map(claim => ({
    text: claim.text, record_ids: [claim.id], source_units: claim.source_units,
  })));
  assert.deepEqual(event.detail.terms, []);
  assert.deepEqual(lightweightInphiDraftTerms(presented, saved.draft), presented);
  assert.equal(thin.events.find(row => row.id === id).card.points.length, 1);
  assert.equal(JSON.stringify(saved), before);
  const { communicatedDraftPosition, structuredTerms } = require('../lib/storylines/negotiation-display');
  const rows = structuredTerms(communicatedDraftPosition(event, registration.reading_revision).terms);
  for (const label of ['Shareholder rejection fee · Marvell', 'Regulatory fee · Marvell']) {
    const term = rows.find(row => row.label === label);
    assert.match(term.text, /7\.5% of Inphi’s enterprise value/);
    assert.deepEqual(term.source_units, [51]);
  }
  assert.match(rows.find(row => row.label === 'Regulatory fee · Marvell').text, /additional fee in specified circumstances/);
  for (const change of [
    event => { event.card.title = 'Changed'; },
    event => { event.date.start = '2020-10-18'; },
    event => { event.detail.terms[1].text = 'Different term'; },
    event => { event.detail.terms[1].source_units = [52]; },
    event => { event.detail.terms[2].id = 'combined-event-claim:' + 'a'.repeat(64); },
  ]) {
    const changed = structuredClone(saved.draft);
    change(changed.events.find(row => row.id === id));
    assert.throws(() => lightweightInphiDraftTerms(thin, changed), /EVIDENCE_CHANGED/);
  }
});

test('initial non-price comparison retains source-bound timetable, protections and governance positions', () => {
  const before = JSON.stringify(saved);
  const thin = { ...saved.draft, events: saved.draft.events.map(event => ({ ...event,
    detail: Object.fromEntries(Object.keys(event.detail).map(section => [section, []])) })) };
  const presented = lightweightInphiDraftTerms(thin, saved.draft);
  const expected = [
    ['49e43557', 'a48b6f67', /not a stated exclusivity expiry/],
    ['6554668e', '50d1ebf7', /No standstill or employee non-solicitation/],
    ['94b55869', 'bd379f75', /considering a superior offer/],
    ['cd43ff52', 'cdf2e40d', /180-day standstill/],
    ['cd43ff52', '08da61cb', /at least 20%/],
    ['e447616e', 'b15fe6dc', /request to appoint an Inphi director/],
    ['a3e0e0ae', '800b1e7d', /debt financing efforts/],
    ['4e9574ee', '96ead92a', /chief executive officer to join the HoldCo Board/],
  ];
  for (const [eventPrefix, claimPrefix, pattern] of expected) {
    const event = presented.events.find(row => row.id.startsWith('occurrence:' + eventPrefix));
    const point = event.card.points.find(row => row.record_ids[0].startsWith('combined-event-claim:' + claimPrefix));
    const original = saved.draft.events.find(row => row.id === event.id);
    const claim = Object.values(original.detail).flat().find(row => row.id === point.record_ids[0]);
    assert.match(point.text, pattern);
    assert.deepEqual(point, { text: claim.text, record_ids: [claim.id], source_units: claim.source_units });
    assert(Object.values(event.detail).every(rows => rows.length === 0));
    for (const mutate of [
      row => { row.card.title = 'Different event'; },
      row => { row.date.start = '2021-01-01'; },
      row => { Object.values(row.detail).flat().find(value => value.id === claim.id).text = 'Different position'; },
      row => { Object.values(row.detail).flat().find(value => value.id === claim.id).source_units = [0]; },
    ]) {
      const changed = structuredClone(saved.draft);
      mutate(changed.events.find(row => row.id === event.id));
      assert.throws(() => lightweightInphiDraftTerms(thin, changed), /INPHI_NON_PRICE_EVIDENCE_CHANGED/);
    }
  }
  assert.deepEqual(lightweightInphiDraftTerms(presented, saved.draft), presented);
  assert.equal(JSON.stringify(saved), before);
});

test('hydrated process displays no recorded proposal for the two added participants', async () => {
  process.env.VERCEL_ENV = 'preview';
  const { inphiReviewedConnectedPrivateRuntimes } = require('../lib/server/inphi-reviewed-connected-private-runtime');
  const { reading, selection } = inphiReviewedConnectedPrivateRuntimes();
  const page = await reading.readPage(selection);
  const common = { revision: registration.reading_revision, preview_id: registration.preview_id };
  const processResult = await reading.demand(selection, { ...common, mode: 'view', view: 'process' });
  assert.deepEqual(processResult.events.map(event => event.id), processResult.event_ids);
  assert.equal(processResult.detail_scope, 'PROCESS_VIEW');
  assert(processResult.events.every(event => event.detail_scope === 'PROCESS_VIEW'));
  const events = [];
  for (let index = 0; index < processResult.event_ids.length; index += 4) {
    events.push(...(await reading.demand(selection, { ...common, mode: 'events',
      event_id: processResult.event_ids.slice(index, index + 4) })).events);
  }
  require.extensions['.css'] = module => { module.exports = {}; };
  const { processOverview } = require('../components/storylines/LawyerProcessView');
  const overview = processOverview(events, page.preview.viewSelections.process, {
    targetName: 'Inphi', readingRevision: registration.reading_revision,
    typedDataRequired: true, typedDataReady: true,
  });
  for (const party of ['Party A', 'Additional strategic party']) {
    const row = overview.participantRows.find(row => row.party === party);
    assert(row.events.length > 0);
    assert.deepEqual(row.offers, []);
    assert.deepEqual(row.ndas, []);
  }
  assert.deepEqual(overview.bidders, ['Marvell']);
  const documents = await reading.demand(selection, { ...common, mode: 'view', view: 'documents' });
  for (const id of documentEventIds(saved.draft)) assert(documents.event_ids.includes(id));
  assert.deepEqual(documents.events.map(event => event.id), documents.event_ids);
  assert.equal(documents.detail_scope, undefined);
  assert(documents.events.every(event => event.detail_scope === undefined));
  const { createLawyerReadingDemandClient } = require('../lib/client/lawyer-reading-demand-client');
  const client = createLawyerReadingDemandClient({ revision: registration.reading_revision,
    previewId: registration.preview_id, fetcher: async url => {
      const query = Object.fromEntries(new URL(url, 'http://localhost').searchParams);
      const result = await reading.demand(selection, query);
      return { ok: true, text: async () => JSON.stringify(result) };
    } });
  for (const view of ['process', 'documents']) {
    const result = await client.viewDetails(view);
    assert.equal(result.events.length, result.eventIds.length);
    assert(result.events.length > 0);
  }
});

test('expanded document detail preserves the response size limit', async () => {
  const { withInphiPresentationDemand } = require('../lib/server/inphi-reader-presentation');
  const { READING_DEMAND_MAX_BYTES } = require('../lib/storylines/lawyer-reading-demand-contract');
  const eventId = 'occurrence:' + 'a'.repeat(64);
  const reading = withInphiPresentationDemand({
    async readPage() { return { preview: { draft: { events: [{ id: eventId }] },
      presentation: { document_event_ids: [eventId] } } }; },
    async demand(_selection, input) {
      return input.mode === 'view' ? { event_ids: [], events: [] }
        : { events: [{ id: eventId, detail: { text: 'x'.repeat(READING_DEMAND_MAX_BYTES) } }] };
    },
  });
  await assert.rejects(() => reading.demand({}, { mode: 'view', view: 'documents' }),
    /READING_DEMAND_RESPONSE_TOO_LARGE/);
});
