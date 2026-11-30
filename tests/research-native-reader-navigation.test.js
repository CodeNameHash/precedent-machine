const test = require('node:test');
const assert = require('node:assert/strict');
const {primaryDealHref,nativeDealHref} = require('../lib/research/native-deal-links');
const {getSearchRuntime} = require('../lib/research/storyline-search');

test('deal and enrichment links open the available native reader for that transaction', () => {
  assert.equal(primaryDealHref({id:'d42',story:true,precedent:true}), '/research/seed?deal=d42');
  assert.equal(nativeDealHref('d42','agreement'), '/research/seed?deal=d42&section=agreement');
  assert.equal(primaryDealHref({id:'d13',precedent:true}), '/research/seed?deal=d13');
  assert.equal(primaryDealHref({id:'d52',precedent:true}), '/research/seed?deal=d52');
  assert.equal(primaryDealHref({id:'d187',events:true,readings:true}), '/research/seed?deal=d187');
  assert.equal(nativeDealHref('d35','legal-summary'), '/research/seed?deal=d35&section=agreement');
});

test('a registered search result opens its bound timeline event and source quotation', async () => {
  const runtime = getSearchRuntime('d42');
  const index = runtime.metadata(runtime.selection).indexId;
  const result = await runtime.search(runtime.selection, {mode:'search',index,q:'exclusivity'});
  const hit = result.results.find(row => row.kind === 'OWNER_EVENT');
  const href = new URL(hit.preview_link, 'https://example.test');
  assert.equal(href.pathname, '/research/seed');
  assert.equal(href.searchParams.get('deal'), 'd42');
  assert.equal(href.searchParams.get('event'), hit.id);
  const details = await runtime.search(runtime.selection,{mode:'detail',index,id:hit.id});
  assert.ok(details.event.members.some(member => member.source.some(span => span.quotation)));
  assert.equal(getSearchRuntime('d35'), null);
  await assert.rejects(runtime.search({...runtime.selection,reading_revision:'different'},{mode:'search',index}), /SELECTION_MISMATCH/);
});
