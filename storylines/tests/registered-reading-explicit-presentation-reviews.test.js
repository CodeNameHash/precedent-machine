'use strict';
if (require('./helpers/local-artefacts').skipFileWithoutLocalRun(__filename,
  '.extract-runs/metsera-detail-consolidated-local-20261027-v1',
  '.extract-runs/compiled-private-readers-20261018',
  '.extract-runs/metsera-detail-consolidated-overlays-20261027-v1',
  '.extract-runs/metsera-board-valuations-20261018')) return;
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const R=require('../lib/server/registered-combined-reading-runtime');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {LawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
const root=path.resolve(__dirname,'..'),base='.extract-runs/metsera-detail-consolidated-local-20261027-v1';
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p)));
const next=read(base+'/compiled.json'),old=read('.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
const keys={considerationBadgeReview:'metsera-jan23-cash-word-review',topicHistoryReview:'metsera-party2-cvr-efforts-history-review',
 contingentScheduleReview:'metsera-aug17-contingent-schedule-review',adviceListReview:'metsera-aug12-open-items-review',proposalTermCollapseReview:'metsera-aug11-proposal-term-collapse-review'};
function reviews(compiled=next){return Object.fromEntries(Object.entries(keys).map(([key,file])=>{
 const r=read('server-data/'+file+'.json'),detail=id=>compiled.event_details.find(d=>d.event.event_id===id);
 r.reading_revision=compiled.preview.revision;
 if(r.event_id)r.detail_id=detail(r.event_id).detail_id;
 if(r.schedule)r.schedule.detail_id=r.detail_id;
 if(r.rows){r.selected_detail_id=detail(r.selected_event_id).detail_id;for(const row of r.rows)row.detail_id=detail(row.event_id).detail_id;delete r.review_id;r.review_id=contentId('reviewed-topic-history',r);}
 return [key,r];}));}
function setup(extra=reviews()){const artifact={...read('.extract-runs/metsera-detail-consolidated-overlays-20261027-v1/artifact-location.json'),...extra};
 return {runtime:R.createRegisteredCombinedReadingRuntime({directory:root,registrations:[next.registration],artifacts:{[next.registration.registration_id]:artifact}}),registration:next.registration};}
const clean=value=>Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value)
 .filter(([k])=>!['reading_revision','review_id','recipient_review_id','board_topic_review_id','board_timing_review_id','assignment_id','detail_reviews'].includes(k)).map(([k,v])=>[k,clean(v)])):value;
async function eventOf(runtime,registration,id){return (await runtime.demand(R.selectionOf(registration),{mode:'events',event_id:id,revision:registration.reading_revision,preview_id:registration.preview_id})).events[0];}
const html=(event,events)=>renderToStaticMarkup(React.createElement(LawyerEventDetails,{event,events,preparedDetail:event.preparedDetail,styles:{},inlineSource:()=>null,onJump(){}}));
test('explicit reviews preserve all119 saved sidebars and page overlays except the two reviewed Jan23 omissions',async()=>{
 const prior=R.createRegisteredCombinedReadingRuntime(),{runtime,registration}=setup();
 const a=(await prior.readPage(R.selectionOf(old.registration))).preview,b=(await runtime.readPage(R.selectionOf(registration))).preview;
 assert.deepEqual(clean(b.presentation),clean(a.presentation));
 assert.equal(a.draft.events.length,119);const changed=[];
 for(const e of a.draft.events){const before=html(await eventOf(prior,old.registration,e.id),a.draft.events),after=html(await eventOf(runtime,registration,e.id),b.draft.events);
  if(before!==after){changed.push(e.id);assert(before.includes('>Board meeting<'));assert(!after.includes('>Board meeting<'));assert(!after.includes('Value and closing certainty were meaningfully insufficient.'));assert(after.includes('possibility that clearance would not be obtained'));}}
 assert.deepEqual(changed,['occurrence:801af09b63511473301f4359b94d526197229e338bec51a2822398ccd8b6d010']);
});
test('all five explicit review types reject stale, foreign and changed source values',async()=>{
 const mutations={considerationBadgeReview:r=>{r.record_value.description='Changed';},
  topicHistoryReview:r=>{r.rows[0].record_value={changed:true};delete r.review_id;r.review_id=contentId('reviewed-topic-history',r);},
  contingentScheduleReview:r=>{r.schedule.subject='Changed';},adviceListReview:r=>{r.evidence.quotation='Changed';},
  proposalTermCollapseReview:r=>{r.records[0].value={changed:true};}};
 for(const key of Object.keys(keys))for(const kind of ['stale','foreign','value','null']){
  const rs=reviews();if(kind==='stale')rs[key].reading_revision='0'.repeat(64);
  if(kind==='foreign'){if(key==='topicHistoryReview')rs[key].selected_event_id='occurrence:'+'0'.repeat(64);else rs[key].event_id='occurrence:'+'0'.repeat(64);}
  if(kind==='value')mutations[key](rs[key]);if(kind==='null')rs[key]=null;
  const {runtime,registration}=setup(rs);await assert.rejects(runtime.readPage(R.selectionOf(registration)),/INVALID/,key+' '+kind);
 }
});
test('renderer refuses explicit stale detail reviews rather than falling back to the old default',async()=>{
 const rs=reviews(),{runtime,registration}=setup(rs),page=(await runtime.readPage(R.selectionOf(registration))).preview;
 for(const key of ['contingentScheduleReview','adviceListReview','proposalTermCollapseReview']){
  const original=await eventOf(runtime,registration,rs[key].event_id),before=structuredClone(original),event=structuredClone(original);
  assert(Object.isFrozen(original.presentation.detail_reviews[key]));
  event.presentation.detail_reviews[key].detail_id='changed';
  assert.throws(()=>html(event,page.draft.events),/EXPLICIT_DETAIL_PRESENTATION_REVIEW_INVALID/);
  assert.deepEqual(original,before);
 }
});
test('explicit cash review cannot disappear when its history selection is absent',async()=>{
 const {runtime,registration}=setup({...reviews(),proposalHistoryReview:null});
 await assert.rejects(runtime.readPage(R.selectionOf(registration)),/PROPOSAL_HISTORY_PRESENTATION_REVIEW_INVALID/);
});
test('omitted review options retain exact current page and three reviewed sidebar defaults',async()=>{
 const originalReviews=reviews(old),artifact={...read('.extract-runs/metsera-detail-consolidated-overlays-20261027-v1/artifact-location.json'),...originalReviews,
  previewDirectory:'.extract-runs/metsera-board-valuations-20261018/previews',compiled:{path:'.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json',sha256:'8fc6ba1bf01550ccaa8241b46d0f5a4f677f145b722b61be9279a950c1aedeb8'}};
 for(const[name,key]of [['proposal-history','proposalHistoryReview'],['proposal-recipient','proposalRecipientReview'],['board-topic','boardTopicReview'],['board-timing','boardTimingReview'],['supplementary-topics','supplementaryBoardTopicsReview']])artifact[key]=read('server-data/metsera-board-valuations-'+name+'-review.json');
 const current=R.createRegisteredCombinedReadingRuntime(),explicit=R.createRegisteredCombinedReadingRuntime({directory:root,registrations:[old.registration],artifacts:{[old.registration.registration_id]:artifact}}),selection=R.selectionOf(old.registration);
 const a=await current.readPage(selection),b=await explicit.readPage(selection);assert.deepEqual(b,a);
 for(const key of ['contingentScheduleReview','adviceListReview','proposalTermCollapseReview'])assert.equal(html(await eventOf(current,old.registration,originalReviews[key].event_id),a.preview.draft.events),html(await eventOf(explicit,old.registration,originalReviews[key].event_id),b.preview.draft.events));
});
test('explicit successor page, source, event and unchanged search accept only its exact selection without changing the current default',async()=>{
 const runtime=R.createRegisteredCombinedReadingRuntime(),selection=R.selectionOf(next.registration),page=await runtime.readPage(selection);
 assert.equal(page.preview.revision,next.registration.reading_revision);
 assert.equal(require('../lib/server/current-private-readings').CURRENT_PRIVATE_READINGS[0].registration.registration_id,old.registration.registration_id);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime();
 const meta=await search.metadata(selection);assert.equal(meta.indexId,require('../server-data/metsera-board-valuations-search-binding.json').index_id);
 const result=await search.search(selection,{index:meta.indexId,q:'Party 1'});assert(result.results.length>0);
 for(const row of result.results.filter(r=>r.preview_link)){const url=new URL(row.preview_link,'http://localhost');assert.equal(url.searchParams.get('registration_key'),selection.registration_key);assert.equal(url.searchParams.get('reading_revision'),selection.reading_revision);}
 const query={revision:next.registration.reading_revision,preview_id:next.registration.preview_id};
 const source=await runtime.demand(selection,{...query,mode:'sources',index:'4'});assert.equal(source.source_units[0].index,4);
 await eventOf(runtime,next.registration,next.preview.draft.events[0].id);
 const stale={...selection,reading_revision:old.registration.reading_revision};await assert.rejects(runtime.readPage(stale));await assert.rejects(search.metadata(stale));
 await assert.rejects(runtime.demand(selection,{...query,revision:old.registration.reading_revision,mode:'sources',index:'4'}),/REVISION_CHANGED/);
 await assert.rejects(runtime.demand(selection,{...query,revision:old.registration.reading_revision,mode:'events',event_id:next.preview.draft.events[0].id}),/REVISION_CHANGED/);
 assert.equal((await runtime.readPage(R.selectionOf(old.registration))).preview.revision,old.registration.reading_revision);
});
test('normal local page and demand handlers honour successor URLs and refuse stale versions with test-only authentication',async()=>{
 const env={NODE_ENV:'development'},selection=R.selectionOf(next.registration),event='occurrence:801af09b63511473301f4359b94d526197229e338bec51a2822398ccd8b6d010';
 const response=()=>({statusCode:200,setHeader(){},status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});
 const {resolveRegisteredCombinedReadingPage:page}=require('../lib/server/registered-combined-reading-page');
 const {transaction_id,...selectors}=selection;
 for(const view of ['timeline','search']){const result=await page({req:{},res:response(),params:{dealId:transaction_id},query:{dealId:transaction_id,...selectors,view,...(view==='timeline'?{event}:{})},env},{authenticate:()=>true});assert.equal(result.props.registeredCombinedUnavailable,null);}
 const stale=await page({req:{},res:response(),params:{dealId:transaction_id},query:{dealId:transaction_id,...selectors,reading_revision:old.registration.reading_revision},env},{authenticate:()=>true});assert.equal(stale.notFound,true);
 const handler=require('../lib/server/registered-combined-reading-api').createRegisteredCombinedReadingDemandHandler({environment:()=>env,authenticate:()=>true});
 for(const extra of [{mode:'events',event_id:event},{mode:'sources',index:'4'}])for(const bad of [false,true]){const res=response();await handler({method:'GET',query:{...selection,revision:bad?old.registration.reading_revision:selection.reading_revision,preview_id:next.registration.preview_id,...extra}},res);assert.equal(res.statusCode,bad?409:200);}
 const search=require('../lib/server/registered-combined-reading-search-api').createRegisteredCombinedReadingSearchHandler({environment:()=>env,authenticate:()=>true});
 for(const bad of [false,true]){const res=response();await search({method:'GET',query:{...selection,reading_revision:bad?old.registration.reading_revision:selection.reading_revision,index:require('../server-data/metsera-board-valuations-search-binding.json').index_id,q:'Party 1'}},res);assert.equal(res.statusCode,bad?404:200);}
});
