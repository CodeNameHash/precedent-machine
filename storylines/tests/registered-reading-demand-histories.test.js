'use strict';
if (require('./helpers/local-artefacts').skipFileWithoutLocalRun(__filename,
  '.extract-runs/metsera-detail-consolidated-local-20261027-v1',
  '.extract-runs/metsera-detail-consolidated-all-overlays-20261027-v1')) return;
const test=require('node:test'),assert=require('node:assert/strict');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
const compiled=require('../.extract-runs/metsera-detail-consolidated-local-20261027-v1/compiled.json');
const {prepareProposalValueHistories}=require('../lib/server/explicit-proposal-value-history');

test('sidebar histories travel with requested event details, not every initial page',async()=>{
  const runtime=createRegisteredCombinedReadingRuntime(),selection=selectionOf(compiled.registration);
  const page=await runtime.readPage(selection);
  assert(!Object.hasOwn(page.preview.presentation,'proposal_value_histories'),'Initial page must omit sidebar-only proposal histories');
  assert(!Object.hasOwn(page.preview.presentation,'topic_history'),'Initial page must omit sidebar-only topic history');
  const proposalIds=new Set(compiled.preview.draft.events.filter(event=>event.card.kind==='proposal').map(event=>event.id));
  const details=compiled.event_details.filter(detail=>proposalIds.has(detail.event.event_id));
  const histories=prepareProposalValueHistories({details,revision:compiled.preview.revision});
  assert(Object.keys(histories).length>0);
  const query={mode:'events',revision:compiled.preview.revision,preview_id:compiled.registration.preview_id};
  for(const [eventId,history] of Object.entries(histories)){
    const result=await runtime.demand(selection,{...query,event_id:eventId});
    assert.deepEqual(result.events[0].presentation.proposal_value_history,history);
    if(result.events[0].presentation.topic_history)assert.equal(result.events[0].presentation.topic_history.event_id,eventId);
  }
  const review=require('../.extract-runs/metsera-detail-consolidated-all-overlays-20261027-v1/artifact-location.json').topicHistoryReview;
  const result=await runtime.demand(selection,{...query,event_id:review.selected_event_id});
  assert.equal(result.events[0].presentation.topic_history.reading_revision,compiled.preview.revision);
  assert.equal(result.events[0].presentation.topic_history.event_id,review.selected_event_id);
  await assert.rejects(runtime.demand(selection,{...query,event_id:review.selected_event_id,revision:'0'.repeat(64)}),/REVISION_CHANGED/);
});

test('batched event demand carries only requested histories with exact saved source rows',async()=>{
  const runtime=createRegisteredCombinedReadingRuntime(),selection=selectionOf(compiled.registration);
  const proposalIds=new Set(compiled.preview.draft.events.filter(e=>e.card.kind==='proposal').map(e=>e.id));
  const histories=prepareProposalValueHistories({details:compiled.event_details.filter(d=>proposalIds.has(d.event.event_id)),revision:compiled.preview.revision});
  const review=require('../.extract-runs/metsera-detail-consolidated-all-overlays-20261027-v1/artifact-location.json').topicHistoryReview;
  const topic=require('../lib/server/reviewed-topic-history').prepareReviewedTopicHistory({preview:compiled.preview,details:compiled.event_details,sources:compiled.sources,review});
  const unrelated=compiled.preview.draft.events.find(e=>!histories[e.id]&&e.id!==topic.event_id).id;
  const ids=[...new Set([Object.keys(histories)[0],Object.keys(histories)[1],topic.event_id,unrelated])];
  const result=await runtime.demand(selection,{mode:'events',revision:selection.reading_revision,preview_id:compiled.registration.preview_id,event_id:ids});
  assert.deepEqual(new Set(result.events.map(e=>e.id)),new Set(ids));
  for(const e of result.events){assert.deepEqual(e.presentation.proposal_value_history,histories[e.id]||null);assert.deepEqual(e.presentation.topic_history,e.id===topic.event_id?topic:null);}
  const none=result.events.find(e=>e.id===unrelated);assert(Object.hasOwn(none.presentation,'proposal_value_history'));assert.equal(none.presentation.proposal_value_history,null);assert.equal(none.presentation.topic_history,null);
  assert(!Object.hasOwn(result,'proposal_value_histories'));assert(!Object.hasOwn(result,'topic_history'));
  const indices=[...new Set(result.events.flatMap(e=>[e.presentation.proposal_value_history,e.presentation.topic_history].filter(Boolean).flatMap(h=>h.rows.flatMap(r=>r.source_units))))];
  for(const index of indices){const sources=await runtime.demand(selection,{mode:'sources',revision:selection.reading_revision,preview_id:compiled.registration.preview_id,index:String(index)});assert.equal(sources.source_units[0].text,compiled.sources[index].text);}
});

test('initial payload loses only the sidebar history bytes and remains above the framework warning threshold',async()=>{
  const runtime=createRegisteredCombinedReadingRuntime(),selection=selectionOf(compiled.registration),page=await runtime.readPage(selection);
  const proposalIds=new Set(compiled.preview.draft.events.filter(e=>e.card.kind==='proposal').map(e=>e.id));
  const histories=prepareProposalValueHistories({details:compiled.event_details.filter(d=>proposalIds.has(d.event.event_id)),revision:compiled.preview.revision});
  const review=require('../.extract-runs/metsera-detail-consolidated-all-overlays-20261027-v1/artifact-location.json').topicHistoryReview;
  const topic=require('../lib/server/reviewed-topic-history').prepareReviewedTopicHistory({preview:compiled.preview,details:compiled.event_details,sources:compiled.sources,review});
  const priorShape={...page,preview:{...page.preview,presentation:{...page.preview.presentation,topic_history:topic,proposal_value_histories:histories}}};
  const initialBytes=Buffer.byteLength(JSON.stringify(page)),previousBytes=Buffer.byteLength(JSON.stringify(priorShape));
  assert.equal(previousBytes,246432);assert.equal(initialBytes,218523);assert.equal(previousBytes-initialBytes,27909);
  assert(initialBytes>131072);assert(page.preview.presentation.proposal_history,'Timeline proposal history must remain on the page');
});
