const test = require('node:test');
const assert = require('node:assert/strict');
const manifest = require('../lib/research/story-readings/manifest.json');
const { hasStoryForLinks, storyForLinks } = require('../lib/research/registered-story');

const links = pin => [{url: '/storylines/deals/' + pin.transaction_id + '?' +
  new URLSearchParams({selection_kind:pin.selection_kind, registration_key:pin.registration_key, reading_revision:pin.reading_revision})}];

test('registered process readings require the exact transaction, registration and revision', () => {
  const pin = Object.values(manifest)[0];
  for (const change of [{transaction_id:'0'.repeat(64)}, {registration_key:'different'}, {reading_revision:'1'.repeat(64)}, {selection_kind:'unregistered'}]) {
    assert.equal(storyForLinks(links({...pin,...change})), null);
  }
  assert.equal(hasStoryForLinks([{url:links(pin)[0].url + '&registration_key=another'}]), false);
  assert.equal(hasStoryForLinks([]), false);
});

test('each recovered event has its own linked background and source-bound details', () => {
  let events = 0, process = 0, proposals = 0, passages = 0;
  for (const pin of Object.values(manifest)) {
    const story = storyForLinks(links(pin));
    assert.equal(story.revision, pin.reading_revision);
    assert.equal(new Set(story.events.map(event => event.id)).size,story.events.length);
    for (const event of story.events) {
      assert.ok(event.title && event.date && event.refs.length);
      for (const index of [...event.refs,...event.details.flatMap(row => row.refs)]) {
        const passage = story.passages[index];
        assert.ok(passage.text && passage.end > passage.start);
        assert.equal(new URL(passage.url).hostname,'www.sec.gov');
      }
    }
    events += story.events.length;
    process += story.events.filter(event => event.process).length;
    proposals += story.events.filter(event => event.proposal).length;
    passages += Object.keys(story.passages).length;
  }
  assert.deepEqual([events,process,proposals,passages],[790,305,89,694]);
});
