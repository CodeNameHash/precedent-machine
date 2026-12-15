'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {loadCompletedPackageDescriptors,createCompletedReadingRuntimes}=require('../lib/server/completed-reading-packages');
const {processOverview}=require('../components/storylines/LawyerProcessView');
const {ProcessBidderMovement}=require('../components/storylines/ProcessBidderMovement');
test('installed Cougar successor retains its exact Process sources, excludes held search and leaves package bytes unchanged',async t=>{
  const descriptor=loadCompletedPackageDescriptors().find(row=>row.key==='cougar');
  if(!descriptor)return t.skip('Cougar package unavailable');
  assert.equal(descriptor.selection.reading_revision,'e2810026044f855ac88bf8399b35daad852aa3b90fce090a9b5d41b7080a49d7');
  const receipt=JSON.parse(fs.readFileSync(path.join(descriptor.directory,'receipt.json')));
  const files=['receipt.json',...Object.values(receipt.objects).map(row=>row.path)];
  const hashes=()=>files.map(file=>createHash('sha256').update(fs.readFileSync(path.join(descriptor.directory,file))).digest('hex'));
  const before=hashes(),runtime=await createCompletedReadingRuntimes({descriptor}),page=await runtime.reading.readPage(descriptor.selection);
  assert.equal(page.preview.draft.events.length,143);
  const process=await runtime.reading.demand(descriptor.selection,{mode:'view',view:'process',
    revision:descriptor.selection.reading_revision,preview_id:page.binding.preview_id});
  const stats=processOverview(process.events,page.preview.viewSelections.process,{targetName:'Cougar',
    readingRevision:descriptor.selection.reading_revision,typedDataRequired:true,typedDataReady:true}).bidderStats;
  const bidder=stats.find(row=>row.party==='Bidder B');assert.deepEqual(bidder.steps.map(step=>step.value?.value),[28,37,38,38,39,undefined]);
  assert.deepEqual(bidder.increases.map(step=>step.change.delta),[9,1,1]);assert.equal(bidder.unquantifiedIncreases.length,1);
  assert.equal(bidder.latest,null);assert.equal(bidder.change,null);assert.equal(bidder.pricedChange.delta,11);
  const sources=[],tree=ProcessBidderMovement({rows:[bidder],onSource:(...args)=>sources.push(args)});
  const walk=node=>{if(!node||typeof node!=='object')return;if(node.type==='button'&&node.props.children==='Source')node.props.onClick();React.Children.forEach(node.props?.children,walk);};walk(tree);
  assert.deepEqual(sources[0],[bidder.firstEvent.id,[20]]);assert(sources[4][1].includes(117));assert(sources[5][1].includes(120));
  const html=cheerio.load(renderToStaticMarkup(tree));assert.match(html.text(),/Last stated value\$39.00/);
  assert.match(html.text(),/1 further source-stated increase, amount not stated/);assert.doesNotMatch(html.text(),/Final stated value/);
  const index=(await runtime.search.questionInput(descriptor.selection)).index;
  assert.equal(index.records.length,304);assert.equal(index.background_passages.length,130);
  const held=new Set(index.grouping_search_eligibility.held_record_refs.map(row=>row.record_id));assert.equal(held.size,16);
  for(const row of index.records)assert.equal(row.coded_search_eligible,!held.has(row.record_ref.record_id));
  const search=text=>require('../lib/server/combined-search').searchCombinedAccount({index,expected_index_id:index.index_id,
    query:{text,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null}});
  for(const text of ['Cougar','Board','Merrill Lynch','diligence','Bidder B']){
    assert(!search(text).results.flatMap(row=>row.matched_record_refs).some(ref=>held.has(ref.record_id)));
  }
  const opening='candidate:1c5f2a6c0e9d51bedfbe5aa927e35e94b1b3604fe43854eb8d2db6f87b233534';
  assert.equal(index.records.find(row=>row.record_ref.record_id===opening).value.proposal_date,null);
  assert(search('$28.00').results.some(row=>row.matched_record_refs.some(ref=>ref.record_id===opening)));
  for(const pattern of require('../lib/storylines/ordered-query-patterns').PATTERNS){
    const collected=require('../lib/server/ordered-pattern-query').collectStageFacts({index,pattern,label:descriptor.label});
    assert(!collected.facts.some(row=>held.has(row.record_id)));
  }
  assert.deepEqual(hashes(),before);
});
