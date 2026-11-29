'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {id,seal}=require('./helpers/combined-semantic-review-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedSearchIndex,searchCombinedAccount}=require('../lib/server/combined-search');
const {buildCombinedReferenceLimitations}=require('../lib/server/combined-reference-limitations');
function fixture({concept='process.aggregate_activity',held=false,participants=['Mr. Ottensmeyer','Party A','Mr. Creel']}={}){
 const text='Thereafter, Mr. Ottensmeyer communicated the conclusions to Party A and Mr. Creel.',bytes=Buffer.from(text),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
 const document_id='a'.repeat(64),unit={source_unit_id:id('source-unit',1),document_id,start_byte:0,end_byte:bytes.length,text,index:0};
 const value={activity_kind:'CONTACTED',activity_description:text,reported_count:null,count_unit:'CONTACTS',count_qualifier:'UNKNOWN',period:'Thereafter',known_participants:participants,conditions:[]};
 const ref={record_kind:'DRAFT_PROPOSAL',record_id:id('candidate',1),selected_revision_id:id('revision',1),concept_id:concept,occurrence_id:id('occurrence',1)};
 const record={...ref,value,evidence_span_ids:[id('evidence-span',1)]};
 const snapshot=seal('analysis-snapshot',{documents:[{document_id,canonical_sha256:sha(bytes),canonical_byte_derivation:{canonical_byte_length:bytes.length}}],source_units:[unit],candidates:[{candidate_id:ref.record_id,concept_id:concept,value}],unresolved_references:[]},'analysis_snapshot_id');
 const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[],uncertain_occurrences:[{occurrence_id:ref.occurrence_id,records:[record]}]};
 const fact_account=seal('combined-fact-account',{source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:snapshot.analysis_snapshot_id,document_id,canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:[unit.source_unit_id]}},records:[{record_ref:ref,record,selected_evidence_span_ids:record.evidence_span_ids,checks:{structural:{state:'PASS'},model:{state:held?'UNRESOLVED':'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}},history_reference:{record_ref:ref}}],evidence_catalog:[{evidence_span_id:id('evidence-span',1),document_id,source_unit_id:unit.source_unit_id,start_byte:0,end_byte:bytes.length,quotation:text}]},'account_id');
 const event_account=seal('combined-event-account',{fact_account_id:fact_account.account_id,events:[]},'event_account_id');
 const reference_limitations=buildCombinedReferenceLimitations({snapshot,fact_account,source_units:[unit],canonical_bytes:bytes});
 return {fact_account,source_account,event_account,reference_limitations,background_source:{snapshot,canonical_bytes:bytes}};
}
const search=(index,patch)=>searchCombinedAccount({index,expected_index_id:index.index_id,query:{text:null,concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null,...patch}});
test('aggregate named participants remain party-searchable without an invented roster, count, date or owner',()=>{
 const input=fixture(),before=JSON.stringify(input),index=createCombinedSearchIndex(input);
 for(const party of ['Party A','Mr. Creel','Mr. Ottensmeyer']){
  const result=search(index,{party});assert.equal(result.results.length,1,party);assert.equal(result.results[0].kind,'UNOWNED_RECORD');
 }
 assert.equal(search(index,{party:'CPRL'}).results.length,0);
 assert.equal(search(index,{date_from:'2020-09-02',date_to:'2020-09-02'}).results.length,0);
 assert.equal(index.records[0].value.reported_count,null);assert.equal(index.records[0].value.count_qualifier,'UNKNOWN');assert.equal(index.records[0].value.period,'Thereafter');
 assert.equal(index.events.length,0);assert.equal(JSON.stringify(input),before);
});
test('participant search does not infer names from prose or use the field on another concept',()=>{
 for(const input of [fixture({participants:[]}),fixture({concept:'contact.event'})]){
  const index=createCombinedSearchIndex(input);
  assert.equal(search(index,{text:'Party A'}).results.length,1);
  assert.equal(search(index,{party:'Party A'}).results.length,0);
 }
});
test('held aggregate participants cannot enter factual party results',()=>{
 const index=createCombinedSearchIndex(fixture({held:true}));
 assert.equal(index.records.length,0);assert.equal(search(index,{party:'Party A'}).results.length,0);
 assert.equal(index.excluded_record_refs.length,1);
});
