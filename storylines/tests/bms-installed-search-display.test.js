'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {loadCompletedPackageDescriptors,createCompletedReadingRuntimes}=require('../lib/server/completed-reading-packages');
const {collectStageFacts}=require('../lib/server/ordered-pattern-query');
const {getOrderedPattern}=require('../lib/storylines/ordered-query-patterns');
const {adviserMatrix}=require('../components/storylines/LawyerAdvisersView');
const {proposalHistoryPresentation,orderedConsiderationTerm,considerationBreakdown}=require('../components/storylines/LawyerProposalHistory');
const {proposalTermReview,isConsideration}=require('../lib/storylines/proposal-term-review');
const {separateProposalConditions}=require('../lib/storylines/proposal-price-display');
const loaded=new Map();
async function fixture(key){
  if(!loaded.has(key))loaded.set(key,(async()=>{
    const descriptor=loadCompletedPackageDescriptors().find(row=>row.key===key);assert(descriptor,key+' must be installed');
    const runtime=await createCompletedReadingRuntimes({descriptor}),page=await runtime.reading.readPage(descriptor.selection),events=[];
    for(let i=0;i<page.preview.draft.events.length;i+=4)events.push(...(await runtime.reading.demand(descriptor.selection,
      {mode:'events',revision:page.preview.revision,preview_id:page.preview.previewId,
        event_id:page.preview.draft.events.slice(i,i+4).map(row=>row.id)})).events);
    return {descriptor,runtime,page,events};
  })());
  return loaded.get(key);
}
test('installed 2seventy unilateral signature pages are not an exclusivity grant in search',async()=>{
  const {descriptor,runtime}=await fixture('2seventy');
  const prepared=await runtime.search.questionInput(descriptor.selection),index=prepared.index;
  const signing=index.records.filter(row=>row.record_ref.concept_id==='process.signing'&&/exclusivity/i.test(row.value.agreement_name));
  assert.equal(signing.length,2);
  for(const row of signing){assert.equal(row.value.parties.length,1);assert.match(row.value.conditions.join(' '),/countersignature/i);}
  assert.equal(index.records.filter(row=>row.record_ref.concept_id==='exclusivity.entered').length,0);
  const stage=collectStageFacts({index,label:descriptor.label,pattern:getOrderedPattern('exclusivity-resisted-then-granted')});
  assert.equal(stage.facts.filter(row=>row.stageIndex===1).length,0);
  const source=index.background_passages.find(row=>row.source_index===99);assert(source);
  assert.match(source.text,/did not further pursue, and did not execute, the proposed exclusivity agreement/);
  const metadata=await runtime.search.metadata(descriptor.selection);
  const result=await runtime.search.search(descriptor.selection,{mode:'search',index:metadata.indexId,concept:'exclusivity.entered'});
  assert.deepEqual(result.results,[]);
});
test('all four installed BMS adviser matrices have two company columns and no alias-only rows',async()=>{
  const expected={
    '2seventy':[['Goldman Sachs & Co. LLC'],['Gordon Dyal & Co. Advisory Group LP'],['Goodwin Procter LLP'],['Covington & Burling LLP']],
    karuna:[['Goldman Sachs'],['Gordon Dyal & Co.','Citi Bank, N.A.'],['Simpson Thacher & Bartlett LLP'],['Covington & Burling LLP']],
    rayzebio:[['Centerview'],['BofA Securities, Inc.'],['Cooley LLP'],['Covington & Burling LLP']],
    mirati:[['Centerview Partners LLC'],['Morgan Stanley','Evercore'],['Skadden, Arps, Slate, Meagher and Flom LLP'],['Kirkland & Ellis LLP']]
  };
  for(const key of Object.keys(expected)){
    const {descriptor,page}=await fixture(key),parties=descriptor.label.split(' / ');
    const original=JSON.stringify(page.preview.viewSelections.advisers);
    const matrix=adviserMatrix(page.preview.viewSelections.advisers,parties[0],parties,descriptor.label);
    assert.deepEqual(matrix.parties,parties);assert.deepEqual(matrix.rows.map(row=>row.type),['Financial adviser','Legal adviser']);
    assert.deepEqual(matrix.rows.flatMap(row=>parties.map(party=>row.values.get(party))),expected[key]);
    assert.equal(JSON.stringify(page.preview.viewSelections.advisers),original);
  }
});
test('installed ITI and Cougar advisers use their full company columns',async()=>{
  for(const key of ['intra-cellular','cougar']){
    const {descriptor,page}=await fixture(key),parties=descriptor.label.split(' / ');
    const original=JSON.stringify(page.preview.viewSelections.advisers);
    const matrix=adviserMatrix(page.preview.viewSelections.advisers,parties[0],parties,descriptor.label);
    assert.deepEqual(matrix.parties,parties);
    assert(matrix.rows.find(row=>row.type==='Financial adviser').values.get(parties[0]).length);
    assert(matrix.rows.find(row=>row.type==='Legal adviser').values.get(parties[0]).length);
    if(key==='intra-cellular')assert.deepEqual(matrix.rows[0].values.get(parties[0]),['Jefferies LLC','Centerview Partners LLC']);
    assert.equal(JSON.stringify(page.preview.viewSelections.advisers),original);
  }
});
test('installed proposal totals retain a price bound, unvalued CVR and valued milestone CVR',async()=>{
  const rows={};
  for(const key of ['karuna','rayzebio']){
    const {page,events}=await fixture(key);
    const entries=proposalHistoryPresentation(events,page.preview.presentation?.proposal_history,page.preview.revision);
    rows[key]=proposalTermReview(events,entries,events).priceRows.map(row=>({...row,breakdown:considerationBreakdown(
      separateProposalConditions(orderedConsiderationTerm(row.terms.find(isConsideration),row.entry?.values)).consideration)}));
  }
  const bounded=rows.karuna.find(row=>row.party==='Party A'&&/below \$330/.test(row.breakdown.full));assert(bounded);
  assert.equal(bounded.breakdown.total,'below $330.00 per share');
  const unknownCvr=rows.karuna.filter(row=>/Bristol-Myers/.test(row.party)&&/\$320/.test(row.breakdown.full));
  assert.equal(unknownCvr.length,2);
  for(const row of unknownCvr){assert.equal(row.breakdown.total,null);assert.equal(row.breakdown.cvr,'Amount not stated');}
  const valued=rows.rayzebio.find(row=>row.party==='Party A'&&/\$41/.test(row.breakdown.full));assert(valued);
  assert.equal(valued.breakdown.total,'Up to $45 per share');assert.equal(valued.breakdown.cvr,'$4.00 per Share');
  assert.match(valued.breakdown.cvrDetail,/initiation of a Phase 3 first-line small-cell lung cancer study/);
});
