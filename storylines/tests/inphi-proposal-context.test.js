'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inphiProposalContext } = require('../lib/storylines/inphi-proposal-context');
const initial = require('../server-data/inphi-compiled-reader-20261031/page.json').preview.draft.events;
const hydrated = require('../server-data/inphi-compiled-reader-20261031/reading.json').preview.draft.events;
const find = (events, prefix) => events.find(event => event.id.startsWith('occurrence:' + prefix));

test('selected Inphi non-price positions stay identical when event detail loads', () => {
  const before = JSON.stringify([initial, hydrated]);
  let selected = 0;
  for (const event of initial) {
    const first = inphiProposalContext(event);
    const complete = inphiProposalContext(hydrated.find(row => row.id === event.id));
    assert.deepEqual(complete, first, event.card.title);
    if (first === null) continue;
    selected++;
    assert.equal(new Set(first.map(term => term.record_ids[0])).size, first.length);
    assert(first.every(term => term.text !== event.card.title));
  }
  assert.equal(selected, 31);
  assert.equal(JSON.stringify([initial, hydrated]), before);
});

test('non-price context retains exact restrictions and removes duplicate summaries', () => {
  const terms = prefix => inphiProposalContext(find(initial, prefix));
  assert.equal(terms('e447616e').length, 1);
  assert.match(terms('e447616e')[0].text, /Inphi’s request to appoint an Inphi director/);
  assert.deepEqual(terms('6fbd7ab9'), []);
  assert.equal(terms('a3e0e0ae').length, 1);
  assert.match(terms('a3e0e0ae')[0].text, /debt financing efforts/);
  assert.equal(terms('beabc0ed').length, 1);
  assert(terms('49e43557').some(term => /not a stated exclusivity expiry/.test(term.text)));
  assert(terms('cd43ff52').some(term => /180-day standstill/.test(term.text)));
  assert(terms('cd43ff52').some(term => /at least 20%/.test(term.text)));
  assert(terms('4e9574ee').some(term => /chief executive officer to join the HoldCo Board/.test(term.text)));
  assert(terms('95ec41e9').some(term => /compensation matters for non-executive/.test(term.text)));
});

test('a selected position needs its exact event and source evidence', () => {
  const event = find(initial, 'e447616e');
  const claim = inphiProposalContext(event)[0];
  for (const mutate of [
    row => { row.card.title = 'Other event'; },
    row => { row.date.start = '2021-01-01'; },
    row => { row.card.points.find(point => point.record_ids.includes(claim.record_ids[0])).text = 'Other position'; },
    row => { row.card.points.find(point => point.record_ids.includes(claim.record_ids[0])).source_units = [0]; },
    row => { row.card.points.find(point => point.record_ids.includes(claim.record_ids[0])).record_ids = ['other']; },
  ]) {
    const changed = structuredClone(event);
    mutate(changed);
    assert.deepEqual(inphiProposalContext(changed), []);
  }
  assert.equal(inphiProposalContext({ ...event, id: 'occurrence:other' }), null);
});
