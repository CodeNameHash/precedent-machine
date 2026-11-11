'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createSourceEventOrder}=require('../lib/server/source-event-order');
const {queryOrderedPattern}=require('../lib/server/ordered-pattern-query');
const {queryEventSequence}=require('../lib/server/completed-event-sequence');
const selection={selection_kind:'COMBINED_READING',registration_key:'source-order',transaction_id:'a'.repeat(64),reading_revision:'b'.repeat(64)};
const deal={label:'Target / Buyer',selection,revision:selection.reading_revision};
const first='Target refused to grant exclusivity to Buyer';
const last='Target and Buyer entered into an exclusivity agreement';
function fixture(text,{a=first,b=last,dateA='2025-01-01',dateB='2025-01-01',quoteA=a,quoteB=b}={}) {
  const passage={passage_id:'passage',document_id:'document',source_unit_id:'unit',start_byte:100,end_byte:100+Buffer.byteLength(text),text};
  const record=(id,statement,date,quotation)=>{
    const start=text.indexOf(quotation);assert(start>=0,quotation);
    return {record_ref:{record_id:id,concept_id:'negotiation.event'},owner_event_id:'event-'+id,coded_search_eligible:true,held_fields:[],
      value:{negotiation_date:date,disclosed_position:statement,actors:['Target','Buyer']},party_values:['Target','Buyer'],explicit_dates:date?[date]:[],
      source:[{evidence_span_id:'span-'+id,document_id:passage.document_id,source_unit_id:passage.source_unit_id,
        start_byte:100+Buffer.byteLength(text.slice(0,start)),end_byte:100+Buffer.byteLength(text.slice(0,start+quotation.length)),quotation}]};
  };
  return {records:[record('a',a,dateA,quoteA),record('b',b,dateB,quoteB)],background_passages:[passage]};
}
const run=index=>queryOrderedPattern({index,deal,patternKey:'exclusivity-resisted-then-granted'});
const fact=record=>({record_id:record.record_ref.record_id,event_id:record.owner_event_id,date:record.value.negotiation_date});

test('later-that-day and afterward require two exact event anchors and preserve source identities',()=>{
  for(const cue of ['Later that day','Later the same day','Afterward','Afterwards','Subsequently']){
    const text=`${first}. ${cue}, ${last}.`,index=fixture(text,{quoteB:`${cue}, ${last}.`}),before=JSON.stringify(index);
    const result=run(index);assert.equal(result.matches.length,1,cue);
    const match=result.matches[0];assert.equal(match.elapsedDays,0);
    assert.equal(match.orderEvidence[0].basis,'SOURCE_RELATIVE');assert.equal(match.orderEvidence[0].sources[0].quotation,text);
    assert.deepEqual(match.orderEvidence[0].anchorEvidence.map(row=>row.evidence_span_id),['span-a','span-b']);
    assert.deepEqual(match.steps.map(step=>step.evidence),index.records.map(record=>record.source));
    assert.equal(result.coverage.sameDayOrderUnresolved,false);assert.equal(JSON.stringify(index),before);
    assert.deepEqual(run({...index,records:[...index.records].reverse()}).matches,result.matches);
  }
});

test('before and after clauses establish direction rather than paragraph order',()=>{
  for(const [text,expected] of [
    [`After ${first}, ${last}.`,true],
    [`Before ${last}, ${first}.`,true],
    [`${first} before ${last}.`,true],
    [`${last} after ${first}.`,true],
    [`Before ${first}, ${last}.`,false],
    [`After ${last}, ${first}.`,false],
    [`${first} after ${last}.`,false]]){
    assert.equal(run(fixture(text)).matches.length,expected?1:0,text);
  }
});

test('relative wording does not create a date or elapsed-day count',()=>{
  const index=fixture(`${first}. Afterwards, ${last}.`,{dateA:null,dateB:null,quoteB:`Afterwards, ${last}.`});
  index.records[1].value.relative_time='Afterwards';
  const result=run(index);assert.equal(result.matches.length,1);assert.equal(result.matches[0].elapsedDays,null);
  assert.deepEqual(result.matches[0].steps.map(step=>step.date),[null,null]);assert.equal(result.matches[0].steps[1].dateLabel,'Afterwards');
  assert.equal(queryOrderedPattern({index,deal,patternKey:'exclusivity-resisted-then-granted',filters:{from:'2025-01-01'}}).matches.length,0);
});

test('unknown same-day order, unanchored cues and intervening narrative remain unresolved',()=>{
  for(const [text,options] of [
    [`${first}. ${last}.`,{}],
    [`${first}. An unrelated meeting occurred. Later that day, ${last}.`,{quoteB:`Later that day, ${last}.`}],
    [`${first}. Not later that day, ${last}.`,{}],
    [`If ${first}, afterwards ${last}.`,{}],
    [`${first}. Later that day, ${last}.`,{quoteA:`${first}. Later that day, ${last}.`,quoteB:`${first}. Later that day, ${last}.`}]
  ])assert.equal(run(fixture(text,options)).matches.length,0,text);
  const plain=run(fixture(`${first}. ${last}.`));assert.equal(plain.coverage.sameDayOrderUnresolved,true);
  const separate=fixture(`${first}. Later that day, ${last}.`,{quoteB:`Later that day, ${last}.`});
  separate.records[0].source[0].source_unit_id='other-unit';assert.equal(run(separate).matches.length,0);
  const missing=fixture(`${first}. Later that day, ${last}.`);missing.records[0].source=[];assert.equal(run(missing).matches.length,0);
});

test('same-day order never joins another bidder, corrupt source coordinates, another document or contradictory dates',()=>{
  const base=()=>fixture(`${first}. Later that day, ${last}.`,{quoteB:`Later that day, ${last}.`});
  const party=base();party.records[1].value.actors=['Target','Other Buyer'];party.records[1].value.disclosed_position=last.replace('Buyer','Other Buyer');
  party.records.push({record_ref:{record_id:'other-bid',concept_id:'bid.proposal'},value:{bidder:'Other Buyer'}});assert.equal(run(party).matches.length,0);
  for(const mutate of [index=>index.records[1].source[0].start_byte++,index=>index.records[1].source[0].document_id='foreign',
    index=>index.records[1].value.negotiation_date='2024-12-31',index=>index.records[1].owner_event_id=index.records[0].owner_event_id]){
    const index=base();mutate(index);assert.equal(run(index).matches.length,0);
  }
});

test('explicit same-day clock times are source-backed and require compatible time zones',()=>{
  const a=`At 9:00 a.m. Eastern Time, ${first}.`,b=`At 2:00 p.m. Eastern Time, ${last}.`;
  const index=fixture(`${a} ${b}`,{quoteA:a,quoteB:b});
  index.records[0].value.relative_time='9:00 a.m. Eastern Time';index.records[1].value.relative_time='2:00 p.m. Eastern Time';
  const result=run(index);assert.equal(result.matches.length,1);assert.equal(result.matches[0].elapsedDays,0);
  assert.equal(result.matches[0].orderEvidence[0].basis,'SOURCE_TIME');
  const reverse=fixture(`At 3:00 p.m. Eastern Time, ${first}. ${b}`,{quoteA:`At 3:00 p.m. Eastern Time, ${first}.`,quoteB:b});
  reverse.records[0].value.relative_time='3:00 p.m. Eastern Time';reverse.records[1].value.relative_time='2:00 p.m. Eastern Time';
  assert.equal(run(reverse).matches.length,0);
  const unsupported=structuredClone(index);unsupported.records[0].value.relative_time='8:00 a.m. Eastern Time';assert.equal(run(unsupported).matches.length,0);
  const mixed=fixture(`${a} At 2:00 p.m. Pacific Time, ${last}.`,{quoteA:a,quoteB:`At 2:00 p.m. Pacific Time, ${last}.`});
  mixed.records[0].value.relative_time='9:00 a.m. Eastern Time';mixed.records[1].value.relative_time='2:00 p.m. Pacific Time';assert.equal(run(mixed).matches.length,0);
  for(const zone of ['EDT','Eastern Daylight Time','Eastern Time']){
    const aTime='At 1:00 a.m. EST, '+first+'.',bTime=`At 1:30 a.m. ${zone}, ${last}.`;
    const mismatch=fixture(`${aTime} ${bTime}`,{quoteA:aTime,quoteB:bTime});
    mismatch.records[0].value.relative_time='1:00 a.m. EST';mismatch.records[1].value.relative_time=`1:30 a.m. ${zone}`;
    assert.equal(run(mismatch).matches.length,0,'Explicit standard and daylight offsets must not be equated');
    mismatch.records[0].value.relative_time='1:00 a.m.';mismatch.records[1].value.relative_time='1:30 a.m.';
    assert.equal(run(mismatch).matches.length,0,'Source zones must not disappear when absent from the extracted clock');
  }
  for(const prefix of ['Not at','Approximately','Before','No earlier than','By','Until','Since','From','Between','As of','At least','At most']){
    const text=`${prefix} 9:00 a.m. Eastern Time, ${first}.`,qualified=fixture(`${text} ${b}`,{quoteA:text,quoteB:b});
    qualified.records[0].value.relative_time='9:00 a.m. Eastern Time';qualified.records[1].value.relative_time='2:00 p.m. Eastern Time';
    assert.equal(run(qualified).matches.length,0,prefix);
  }
  const earlier=`At 8:30 a.m., ${first}.`,by=`By 9:00 a.m., ${last}.`;
  const bounded=fixture(`${earlier} ${by}`,{quoteA:earlier,quoteB:by});
  bounded.records[0].value.relative_time='8:30 a.m.';bounded.records[1].value.relative_time='9:00 a.m.';
  assert.equal(run(bounded).matches.length,0,'By 9:00 does not establish that acceptance followed 8:30');
});

test('generic event sequences accept source ordering without loosening party matching',()=>{
  const index=fixture(`${first}. Later that day, ${last}.`,{quoteB:`Later that day, ${last}.`});
  const filters={event1:'negotiation.event',event2:'negotiation.event'};
  const result=queryEventSequence({index,deal,filters});assert.equal(result.matches.length,1);
  assert.equal(result.matches[0].orderEvidence[0].basis,'SOURCE_RELATIVE');
  index.records[1].party_values=['Target','Other Buyer'];assert.equal(queryEventSequence({index,deal,filters}).matches.length,0);
});

test('source helper refuses a reversed relative direction even when supplied dates suggest forward order',()=>{
  const index=fixture(`Before ${first}, ${last}.`,{dateA:'2025-01-01',dateB:'2025-01-02'}),ordering=createSourceEventOrder(index);
  assert.equal(ordering.compare(...index.records.map(fact)),null);assert.equal(run(index).matches.length,0);
});
test('a leading dependent clause must not reverse the prior sentence and current event',()=>{
  const a='Representatives of Target granted Buyer access to the virtual data room.';
  const b='Following admission to the virtual data room, representatives of Buyer and Target held due diligence meetings.';
  const index=fixture(`${a} ${b}`,{a,b,quoteA:a,quoteB:b,dateA:'2025-01-01',dateB:null}),ordering=createSourceEventOrder(index);
  assert.equal(ordering.compare(...index.records.map(fact)),null);
});
test('a missing requested event date cannot borrow another explicit date',()=>{
  const index=fixture(`${first}. ${last}.`,{dateA:null,dateB:'2025-01-02'});
  index.records[0].explicit_dates=['2025-01-01'];index.records[0].value.proposal_date='2025-01-01';
  const timing=createSourceEventOrder(index).metadata(index.records[0],'negotiation_date');
  assert.equal(timing.date,null);assert.equal(run(index).matches.length,0);
});
test('an explicit date with a within-day time remains a source-stated date',()=>{
  const a=`At 9:00 a.m. Eastern Time, ${first}.`,b=`At 2:00 p.m. Eastern Time, ${last}.`;
  const index=fixture(`${a} ${b}`,{quoteA:a,quoteB:b,dateA:'January 1, 2025, at 9:00 a.m. Eastern Time',dateB:'January 1, 2025, at 2:00 p.m. Eastern Time'});
  const result=run(index);assert.equal(result.matches.length,1);
  assert.deepEqual(result.matches[0].steps.map(step=>step.date),['2025-01-01','2025-01-01']);assert.equal(result.matches[0].elapsedDays,0);
});
test('held timing or event-anchor fields cannot establish same-day order',()=>{
  const a=`At 9:00 a.m. Eastern Time, ${first}.`,b=`At 2:00 p.m. Eastern Time, ${last}.`;
  const index=fixture(`${a} ${b}`,{quoteA:a,quoteB:b});
  index.records[0].value.relative_time='9:00 a.m. Eastern Time';index.records[1].value.relative_time='2:00 p.m. Eastern Time';
  index.records[0].held_fields=[{field:'relative_time'}];assert.equal(run(index).matches.length,0);
  const anchor=fixture(`${first}. Later that day, ${last}.`,{quoteB:`Later that day, ${last}.`});
  anchor.records[0].held_fields=['disclosed_position'];assert.equal(run(anchor).matches.length,0);
});
test('an ambiguously ordered intervening event prevents an adjacent sequence',()=>{
  const index=fixture(`${first}. Later that day, ${last}.`,{quoteB:`Later that day, ${last}.`});
  const unknown=structuredClone(index.records[0]);unknown.record_ref.record_id='unknown';unknown.owner_event_id='event-unknown';
  unknown.source=[{evidence_span_id:'unknown-span',quotation:'Another event occurred on the same day.'}];
  index.records.push(unknown);
  assert.equal(queryEventSequence({index,deal,filters:{event1:'negotiation.event',event2:'negotiation.event'}}).matches.length,0);
});
test('saved Karuna signing precedes data-room access through the exact later-that-day source',async()=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {searchRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const savedDeal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='karuna');assert(savedDeal);
  const runtime=await searchRuntimeForSelection(savedDeal.selection),{index}=await runtime.questionInput(savedDeal.selection);
  const firstId='candidate:bb0a63ab9eb89a0eb815b807324aab2a223440d20421be47e13d23984ad4b92e';
  const lastId='candidate:2e88bcc9dba65e33e283dc79bfdc5550797b6d04e8dd46297d2dd8e594867d61';
  const before=JSON.stringify(index);
  const result=queryEventSequence({index,deal:savedDeal,filters:{event1:'process.signing',event2:'process.material_event'}});
  const match=result.matches.find(row=>row.steps[0].record_id===firstId&&row.steps[1].record_id===lastId);assert(match);
  assert.equal(match.party,'Party A');assert.equal(match.elapsedDays,0);
  assert.deepEqual(match.steps.map(step=>step.date),['2023-10-20','2023-10-20']);
  assert.equal(match.orderEvidence[0].basis,'SOURCE_RELATIVE');assert.match(match.orderEvidence[0].sources[0].quotation,/Later that day, Karuna provided Party A/);
  assert.deepEqual(match.orderEvidence[0].anchorEvidence.map(row=>row.evidence_span_id),[
    'evidence-span:de97f3f82f67d79d662eea1a07bc4117ca011869edf00a7d209892c9d3574611',
    'evidence-span:0af36c0a4d0943b63eb5c3e58d0560e871a7c41832b526977e5a83a9d7da8ade']);
  assert.equal(JSON.stringify(index),before);
});
