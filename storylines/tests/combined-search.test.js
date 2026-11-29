'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,seal,id}=require('./helpers/combined-semantic-review-fixture');
const {importCombinedSemanticReview}=require('../lib/server/combined-semantic-review');
const {createCombinedSearchIndex,searchCombinedAccount,createCombinedMeaningCandidates,searchCombinedBackgroundPassages}=require('../lib/server/combined-search');
const {contentId}=require('../lib/storylines/phase0-analysis');
function sealEvents(f) {
  for(const event of f.event_account.events) {
    const body={fact_account_id:f.fact_account.account_id,event_id:event.event_id,anchor:event.anchor,members:event.members,context:event.context};
    event.membership_id=contentId('combined-event-membership',body);
    event.membership_checks={structural:'PASS',model:{state:'NOT_CHECKED'}};
    for(const claim of event.claims) {
      Object.assign(claim,{fact_account_id:f.fact_account.account_id,membership_id:event.membership_id,checks:{structural:'PASS',model:{state:'NOT_CHECKED'}}});
      claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});
    }
  }
  f.event_account=seal('combined-event-account',f.event_account,'event_account_id');return f;
}

function prepared() {
  const f=fixture();
  f.fact_account.evidence_catalog=f.fact_account.records.map((row,i)=>{
    const unit=f.snapshot.source_units[i?1:0];return {evidence_span_id:row.selected_evidence_span_ids[0],
      source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:unit.start_byte,end_byte:unit.end_byte,
      quotation:f.canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8')};
  });
  f.fact_account=seal('combined-fact-account',f.fact_account,'account_id');
  const selection=i=>({record_ref:structuredClone(f.fact_account.records[i].record_ref),evidence_span_ids:[id('evidence-span',i+1)]});
  const event={event_id:id('occurrence',2),membership_id:id('membership',1),anchor:selection(1),members:[selection(1),selection(2)],context:[],
    claims:[{claim_id:'claim:bad-role',text:'Engagement expressly excluded an opinion.',references:[selection(1)],presentation:{state:'DRAFT'}},
      {claim_id:'claim:fee',text:'Fee payable at closing.',references:[selection(2)],presentation:{state:'DRAFT'}}],presentation:{membership:{state:'DRAFT'}}};
  f.event_account=seal('combined-event-account',{schema:'storylines-combined-event-account/1.0.0',fact_account_id:f.fact_account.account_id,events:[event],unassigned_fact_refs:[selection(0).record_ref],held_fact_refs:[]},'event_account_id');
  f.semantic_review=importCombinedSemanticReview(f);return sealEvents(f);
}
const query=changes=>({text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null,...changes});
const search=(index,changes,meaning_candidates=null)=>searchCombinedAccount({index,expected_index_id:index.index_id,query:query(changes),meaning_candidates});

test('verified immutable indexes retain exact results and cannot change after cached verification',()=>{
  const {verifyAndFreezeSearchIndex}=require('../lib/server/combined-search');
  const index=createCombinedSearchIndex(prepared()),before=search(index,{text:'expense'});
  assert.equal(verifyAndFreezeSearchIndex(index),index);
  assert(Object.isFrozen(index.records[0].value));
  assert.throws(()=>{index.records[0].literal_text='changed';},TypeError);
  assert.deepEqual(search(index,{text:'expense'}),before);
  assert.deepEqual(search(index,{text:'expense'}),before);
  assert.throws(()=>searchCombinedAccount({index,expected_index_id:'old',query:query({})}),/INDEX_VERSION_MISMATCH/);
  const copy=structuredClone(index);copy.records[0].literal_text='changed';
  assert.throws(()=>verifyAndFreezeSearchIndex(copy),/INDEX_VERSION_MISMATCH/);
  assert.throws(()=>search(copy,{}),/INDEX_VERSION_MISMATCH/);
});

test('mutable and shallow-frozen indexes never reuse a previous successful check',()=>{
  for(const shallow of [false,true]) {
    const index=createCombinedSearchIndex(prepared());
    if(shallow)Object.freeze(index);
    search(index,{});
    index.records[0].literal_text='changed';
    assert.throws(()=>search(index,{}),/INDEX_VERSION_MISMATCH/);
  }
});

test('full written calendar dates are searchable without treating ranges or relative dates as exact',()=>{
  for(const [date,count]of [['January 13, 2012',1],['January 13, 2012 or later',0],['Between January 13, 2012 and January 16, 2012',0],['February 30, 2012',0],['January 2012',0]]){
    const f=prepared(),row=f.fact_account.records[2];row.record.value.event_date=date;
    f.fact_account=seal('combined-fact-account',f.fact_account,'account_id');
    f.event_account.fact_account_id=f.fact_account.account_id;
    f.semantic_review=importCombinedSemanticReview(f);sealEvents(f);
    const index=createCombinedSearchIndex(f);
    assert.equal(search(index,{text:'10000000',date_from:'2012-01-13',date_to:'2012-01-13'}).results.length,count,date);
    assert.equal(index.records.find(r=>r.record_ref.record_id===row.record_ref.record_id).value.event_date,date);
  }
});

test('coded search cannot find the false deal jump or withheld BofA role',()=>{
  const f=prepared(),index=createCombinedSearchIndex(f);
  assert.equal(search(index,{concept_id:'process.deal_jump'}).results.length,0);
  assert.equal(search(index,{text:'expressly excluded'}).results.length,0);
  assert.equal(search(index,{text:'expense'}).results.length,1);
  assert.equal(search(index,{}).coverage.excluded_semantic_record_count,1);
});
test('matching one detailed record returns its entire owner event, with exact source and original references',()=>{
  const f=prepared(),index=createCombinedSearchIndex(f),result=search(index,{text:'10000000'}).results[0];
  assert.equal(result.kind,'OWNER_EVENT');assert.equal(result.owner_event.members.length,2);
  assert.deepEqual(result.matched_record_refs,[f.fact_account.records[2].record_ref]);
  assert.deepEqual(result.owner_event.members[1].source,[f.fact_account.evidence_catalog[2]]);
  assert.equal(result.owner_event.members[0].value.disclosed_role,null);
  assert.equal(result.owner_event.members[0].value.adviser,'BofA');
  assert.equal(result.owner_event.claims.length,1);assert.equal(result.owner_event.withheld_claims[0].claim_id,f.event_account.events[0].claims[0].claim_id);
});
test('literal terms must occur in the same safe detailed record',()=>{
  const index=createCombinedSearchIndex(prepared());
  assert.equal(search(index,{text:'10000000 reimbursement'}).results.length,0);
  assert.equal(search(index,{text:'10000000 closing'}).results.length,1);
});
test('date search cannot turn the held letter date into an adviser service-start date',()=>{
  const index=createCombinedSearchIndex(prepared()),result=search(index,{concept_id:'adviser.engagement',date_from:'2025-09-21'});
  assert.equal(result.results.length,0);assert.equal(result.coverage.excluded_unknown_date_count,1);
  assert.equal(search(index,{party:'BofA'}).results.length,1);
});
test('unowned matched records remain unowned and retain explicit context event references',()=>{
  const f=prepared(),event=f.event_account.events[0];event.context=[event.members.pop()];
  sealEvents(f);
  const index=createCombinedSearchIndex(f),result=search(index,{text:'10000000'}).results[0];
  assert.equal(result.kind,'UNOWNED_RECORD');assert.equal(result.owner_event,null);
  assert.equal(result.unowned_records.length,1);assert.equal(result.context_event_refs[0].event_id,event.event_id);
  assert.equal(search(index,{text:'expense'}).results[0].owner_event.context.length,1);
});
test('meaning candidates are separate unchecked candidates, not claimed semantic matches',()=>{
  const f=prepared(),index=createCombinedSearchIndex(f),meaning=createCombinedMeaningCandidates({index,query_text:'contingent adviser compensation',record_refs:[f.fact_account.records[2].record_ref]});
  const result=search(index,{text:'contingent adviser compensation'},meaning);
  assert.equal(result.results.length,0);assert.equal(result.meaning_candidates.results.length,1);
  assert.equal(result.meaning_candidates.semantic_check,'NOT_RUN');assert.equal(result.embeddings_run,false);
  assert.equal(result.model_check_run,false);
  assert.throws(()=>search(index,{text:'different question'},meaning),/MEANING_BINDING_INVALID/);
  assert.throws(()=>createCombinedMeaningCandidates({index,query_text:'jump',record_refs:[f.fact_account.records[0].record_ref]}),/MEANING_REFERENCE_INVALID/);
});
test('stale record references and duplicate ownership cannot enter the index',()=>{
  for(const mutate of [event=>{event.members[1].record_ref.selected_revision_id='revision:old';},event=>{event.members.push(structuredClone(event.members[1]));}]){
    const f=prepared();mutate(f.event_account.events[0]);sealEvents(f);
    assert.throws(()=>createCombinedSearchIndex(f),/REFERENCE_INVALID|OWNER_DUPLICATE/);
  }
});
test('cursors and meaning candidates bind to the exact index; consumption does not mutate input',()=>{
  const f=prepared(),event=f.event_account.events[0];event.context=[event.members.pop()];sealEvents(f);
  const before=JSON.stringify(f),index=createCombinedSearchIndex(f),page=search(index,{limit:1});
  assert(page.next_cursor);assert.equal(search(index,{limit:1,cursor:page.next_cursor}).results.length,1);
  const changed=structuredClone(index);changed.records[0].literal_text='changed';
  assert.throws(()=>search(changed,{}),/INDEX_VERSION_MISMATCH/);
  assert.throws(()=>searchCombinedAccount({index,expected_index_id:'old',query:query({})}),/INDEX_VERSION_MISMATCH/);
  assert.equal(JSON.stringify(f),before);
});
test('meaning retrieval relaxes literal terms only, never concept, party or explicit date filters',()=>{
  const f=prepared(),index=createCombinedSearchIndex(f),meaning=createCombinedMeaningCandidates({index,query_text:'compensation',record_refs:[f.fact_account.records[2].record_ref]});
  assert.equal(search(index,{text:'compensation',party:'BofA',concept_id:'adviser.fee'},meaning).meaning_candidates.results.length,1);
  for(const filter of [{party:'Pfizer'},{concept_id:'adviser.engagement'},{date_from:'2025-09-21'}])
    assert.equal(search(index,{text:'compensation',...filter},meaning).meaning_candidates.results.length,0);
});
test('held membership returns safe facts without asserting their owner group',()=>{
  const f=prepared();f.event_account.events[0].presentation.membership={state:'HELD'};
  f.event_account=seal('combined-event-account',f.event_account,'event_account_id');
  const result=search(createCombinedSearchIndex(f),{text:'10000000'}).results[0];
  assert.equal(result.kind,'UNOWNED_RECORD');assert.equal(result.owner_event,null);
  assert.equal(result.withheld_group_refs[0].state,'HELD');assert.equal(result.unowned_records.length,1);
});
test('resealing the outer account cannot conceal stale membership or claim identities',()=>{
  for(const mutate of [event=>{event.membership_id='membership:stale';},event=>{event.claims[1].text='Changed meaning';},
    event=>{event.claims[1].fact_account_id='account:other';}]) {
    const f=prepared();mutate(f.event_account.events[0]);f.event_account=seal('combined-event-account',f.event_account,'event_account_id');
    assert.throws(()=>createCombinedSearchIndex(f),/MEMBERSHIP_INVALID|CLAIM_INVALID/);
  }
});
test('uncoded Background text is retrieved separately with exact passage identity and no inferred ownership',()=>{
  const f=prepared(),index=createCombinedSearchIndex({...f,background_source:{snapshot:f.snapshot,canonical_bytes:f.canonical_bytes}});
  const result=search(index,{text:'renewed discussions'});
  assert.equal(result.results.length,0);assert.equal(result.background_passages.results.length,1);
  const passage=result.background_passages.results[0];
  assert.equal(passage.kind,'BACKGROUND_PASSAGE');assert.equal(passage.owner_event_id,null);assert.equal(passage.classification,null);
  assert.equal(passage.source_unit_id,f.snapshot.source_units[0].source_unit_id);
  assert.equal(passage.text,f.canonical_bytes.subarray(passage.start_byte,passage.end_byte).toString('utf8'));
  for(const filter of [{concept_id:'process.deal_jump'},{party:'Metsera'},{date_from:'2025-09-04'}]) {
    const filtered=search(index,{text:'renewed discussions',...filter});
    assert.equal(filtered.background_passages.state,'NOT_SEARCHED_TYPED_FILTERS');assert.deepEqual(filtered.background_passages.results,[]);
  }
});
test('Background passage pagination binds index and query; modified original unit bounds fail import',()=>{
  const f=prepared(),input={snapshot:f.snapshot,canonical_bytes:f.canonical_bytes};
  const index=createCombinedSearchIndex({...f,background_source:input});
  const first=searchCombinedBackgroundPassages({index,expected_index_id:index.index_id,text:'a',limit:1});
  assert(first.next_cursor);assert.equal(first.matched_passage_count,2);
  const second=searchCombinedBackgroundPassages({index,expected_index_id:index.index_id,text:'a',limit:1,cursor:first.next_cursor});
  assert.notEqual(first.results[0].passage_id,second.results[0].passage_id);assert.equal(second.next_cursor,null);
  assert.throws(()=>searchCombinedBackgroundPassages({index,expected_index_id:index.index_id,text:'changed',limit:1,cursor:first.next_cursor}),/BACKGROUND_CURSOR_INVALID/);
  input.snapshot=structuredClone(f.snapshot);input.snapshot.source_units[0].end_byte--;
  assert.throws(()=>createCombinedSearchIndex({...f,background_source:input}),/BACKGROUND_SNAPSHOT_INVALID/);
});
test('advice and proposal-change event dates are indexed as explicit dates',()=>{
  for(const [concept,field] of [['adviser.advice','advice_date'],['bid.change','change_date']]) {
    const f=prepared(),record=f.fact_account.records[2];
    record.record_ref.concept_id=concept;record.record.concept_id=concept;record.record.value[field]='2025-08-13';
    f.fact_account=seal('combined-fact-account',f.fact_account,'account_id');
    f.event_account.fact_account_id=f.fact_account.account_id;
    for(const event of f.event_account.events)for(const selection of [...event.members,...event.context,...event.claims.flatMap(claim=>claim.references)])
      if(selection.record_ref.record_id===record.record_ref.record_id)selection.record_ref.concept_id=concept;
    sealEvents(f);f.semantic_review=importCombinedSemanticReview(f);
    const index=createCombinedSearchIndex(f),result=search(index,{concept_id:concept,date_from:'2025-08-13',date_to:'2025-08-13'});
    assert.equal(result.coverage.matched_record_count,1);assert.equal(result.coverage.excluded_unknown_date_count,0);
  }
});
