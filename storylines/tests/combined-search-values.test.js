'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateValueFilter,valueMatches}=require('../lib/server/combined-search-values');
const {searchCombinedAccount}=require('../lib/server/combined-search');
const {runLocalSearch}=require('../lib/server/combined-reading-search');
const index=require('../.extract-runs/combined-product-metsera-20260913/combined-search-versions/ad83d5678e45b3e4ad693ef863695bdfa9b46db8c9470b71754d94918fdbf396/search-index.json');
const row=prefix=>index.records.find(item=>item.record_ref.record_id.startsWith('candidate:'+prefix));
const filter=changes=>({min:'47.5',max:'47.50',kind:'COMPONENT',unit:'MONEY',currency:'$',basis:'PER_SHARE',timing:'ANY',...changes});
const query=value=>({text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null,value});
test('decimal equality and dimensions apply to one typed component, never prose or another input',()=>{
  const pfizer=row('b574825c'),party2=row('c7591317');assert(pfizer&&party2);
  assert.equal(valueMatches(pfizer,filter()).length,1);
  assert.equal(valueMatches(pfizer,filter({timing:'UPFRONT'})).length,0);
  assert.equal(valueMatches(pfizer,filter({timing:'UNSPECIFIED'})).length,1);
  assert.equal(valueMatches(party2,filter({timing:'UPFRONT'})).length,1);
  assert.equal(valueMatches(party2,filter({timing:'CONTINGENT'})).length,1);
  assert.equal(valueMatches(party2,filter({currency:'USD'})).length,0);
  assert.equal(valueMatches(party2,filter({basis:'AGGREGATE'})).length,0);
});
test('three contingent components remain separate matches within one fact',()=>{
  const matches=valueMatches(row('c0af8e6a'),filter({min:'10',max:'10',timing:'CONTINGENT'}));
  assert.equal(matches.length,3);assert.equal(new Set(matches.map(item=>item.path)).size,3);
});
test('percentages and fees are distinct from purchase consideration and preserve qualifications',()=>{
  assert.equal(valueMatches(row('60d721a7'),filter({min:'53',max:'53',kind:'RESULT',unit:'PERCENT',currency:null,basis:'UNSPECIFIED'})).length,1);
  assert.equal(valueMatches(row('60d721a7'),filter({min:'53',max:'53',kind:'RESULT'})).length,0);
  assert.equal(valueMatches(row('0295b670'),filter({min:'10000000',max:'10000000',kind:'FEE',basis:'AGGREGATE',timing:'CONTINGENT'})).length,1);
  assert.equal(valueMatches(row('0295b670'),filter({min:'10000000',max:'10000000',kind:'COMPONENT',basis:'AGGREGATE'})).length,0);
  const approximate=row('c95a68a1'),matches=valueMatches(approximate,filter({min:'90.68',max:'90.68',kind:'RESULT'}));
  assert.equal(matches.length,1);assert.equal(matches[0].label,approximate.value.subject);
});
test('held fields and invalid value queries cannot enter results',()=>{
  for(const field of ['inputs','inputs[0].amount']){
    const changed=structuredClone(row('b574825c'));changed.held_fields.push({field,state:'UNRESOLVED'});
    assert.deepEqual(valueMatches(changed,filter()),[]);
  }
  for(const value of [filter({min:'1e3'}),filter({min:'-1'}),filter({min:'100',max:'10'}),filter({unit:'PERCENT'}),filter({currency:null}),filter({min:null,max:null})])assert.throws(()=>validateValueFilter(value),/QUERY_INVALID/);
});
test('value range search preserves originals, exact matching paths and cursor binding',()=>{
  const before=JSON.stringify(index),value=filter({min:'10',max:'100',kind:'RESULT'});
  const result=searchCombinedAccount({index,expected_index_id:index.index_id,query:{...query(value),limit:1}});
  assert(result.results.length);assert(result.results[0].matched_values.length);assert(result.next_cursor);
  assert.equal(result.background_passages.state,'NOT_SEARCHED_TYPED_FILTERS');
  assert.throws(()=>searchCombinedAccount({index,expected_index_id:index.index_id,query:{...query({...value,min:'20'}),limit:1,cursor:result.next_cursor}}),/CURSOR_INVALID/);
  assert.equal(JSON.stringify(index),before);
});
test('HTTP adapter returns typed value matches and refuses value filters in detail or source mode',async()=>{
  const input={index:index.index_id,value_min:'70',value_max:'70',value_kind:'RESULT',value_unit:'MONEY',value_currency:'$',value_basis:'PER_SHARE'};
  const result=await runLocalSearch(input,{prepared:{index}});
  assert(result.results.length);assert(result.results.every(event=>event.matched_records.every(record=>record.value_matches.length)));
  for(const mode of ['detail','passages'])await assert.rejects(runLocalSearch({...input,mode},{prepared:{index}}),/QUERY_INVALID/);
});
test('party and date filters use only the explicitly linked proposal and expose its evidence',()=>{
  const value=filter({min:'70',max:'70',kind:'RESULT'}),q={...query(value),party:'Pfizer',date_from:'2025-09-21',date_to:'2025-09-21'};
  const search=current=>searchCombinedAccount({index:current,expected_index_id:current.index_id,query:q});
  const result=search(index);assert.equal(result.results.length,1);
  assert.equal(result.results[0].filter_references[0].fields.bidder,'Pfizer');
  assert.equal(result.results[0].filter_references[0].fields.proposal_date,'2025-09-21');
  assert(result.results[0].filter_references[0].source[0].quotation);
  for(const mutate of [
    r=>{r.value.related_event_references=[];},
    r=>{r.value.related_event_references.push(structuredClone(r.value.related_event_references[0]));},
    r=>{r.value.related_event_references[0].kind='SOURCE_ANCHOR';},
    r=>{r.held_fields.push({field:'related_event_references'});},
    (r,p)=>{p.held_fields.push({field:'bidder'});},
    (r,p)=>{p.held_fields.push({field:'proposal_date'});},
    (r,p)=>{p.owner_event_id='other';},
    (r,p)=>{p.record_ref.selected_revision_id='other';},
    (r,p)=>{p.source=[];}
    ,(r,p)=>{p.source=p.source.map(source=>({...source,quotation:'changed quotation'}));}
  ]){
    const copy=structuredClone(index),record=copy.records.find(r=>r.record_ref.record_id===row('b574825c').record_ref.record_id);
    const proposal=copy.records.find(r=>r.record_ref.record_id===record.value.related_event_references[0].candidate_id);
    mutate(record,proposal);delete copy.index_id;copy.index_id=require('../lib/storylines/phase0-analysis').contentId('combined-search-index',copy);
    assert.equal(search(copy).results.length,0,mutate.toString());
  }
});
test('meaning candidates retain the same value and referenced-proposal evidence as literal matches',()=>{
  const {createCombinedMeaningCandidates}=require('../lib/server/combined-search');
  const value=filter({min:'70',max:'70',kind:'RESULT'}),q={...query(value),text:'not a literal phrase',party:'Pfizer',date_from:'2025-09-21',date_to:'2025-09-21'};
  const candidates=createCombinedMeaningCandidates({index,query_text:q.text,record_refs:[row('b574825c').record_ref]});
  const result=searchCombinedAccount({index,expected_index_id:index.index_id,query:q,meaning_candidates:candidates});
  assert.equal(result.results.length,0);assert.equal(result.meaning_candidates.results.length,1);
  const match=result.meaning_candidates.results[0];
  assert.equal(match.matched_values[0].items[0].amount,'70.00');
  assert.equal(match.filter_references[0].fields.bidder,'Pfizer');
  assert.equal(match.filter_references[0].fields.proposal_date,'2025-09-21');
});
