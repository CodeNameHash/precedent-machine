'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertDuplicateProof:convert}=require('../lib/server/combined-grouping-duplicate-proof-conversion');
function portable(){
 const {fixture,id}=require('./helpers/combined-event-detail-fixture');
 const {contentId}=require('../lib/storylines/phase0-analysis');
 const {fact_account,source_account}=fixture();
 for(const row of fact_account.records){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
 for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records){delete record.value.related_event_references;delete record.value.revised_bid_reference;}
 Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
 for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
 for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)
   record.evidence_span_ids=fact_account.records.find(r=>r.record_ref.record_id===record.record_id).selected_evidence_span_ids;
 fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
 fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
 delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
 const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,source_binding:fact_account.source_binding,items:[],unbound_items:[]};
 const request=require('../lib/server/combined-event-grouping-packet').buildCombinedGroupingPacketRequest({fact_account,source_account,
   reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
   source_units:fact_account.evidence_catalog.map((e,index)=>({index,source_unit_id:e.source_unit_id,text:e.quotation})),
   cases:[{case_id:'portable',record_ids:fact_account.records.map(r=>r.record_ref.record_id),source_indices:[0,1,2,3,4,5,6]}]});
 const q=n=>{const e=request.evidence.find(e=>e.evidence_span_id===id('evidence-span',n));return {record_id:id('candidate',n),evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
 const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
   decisions:[1,2,3,4,5,6,7].map(n=>({record_id:id('candidate',n),disposition:'SEPARATE',owner_record_id:null,evidence:[q(n)],rationale:'Synthetic grouping fixture.',uncertainty:[]})),
   context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 raw.decisions[1].evidence.push({...q(1),record_id:id('candidate',2)});
 return {raw,binding:{request,...require('../lib/server/combined-model-reference-codec').encodeCombinedModelReferences(request)}};
}
test('portable conversion removes only duplicate proof already retained on its selected record',()=>{
 const {raw,binding}=portable(),before=structuredClone(raw),result=convert(raw,binding);
 const expected=structuredClone(raw);expected.decisions[1].evidence.pop();
 assert.deepEqual(result.output,expected);assert.deepEqual(raw,before);assert.equal(result.receipt.changes.length,1);
 assert.deepEqual(result.receipt.changes[0].retained,raw.decisions[0].evidence[0]);
 assert.equal(result.receipt.fact_acceptance,false);
});
test('unretained, modified, held, ambiguous and missing-own proof refuse',()=>{
 for(const mutate of [
   x=>x.raw.decisions[0].evidence=[],
   x=>x.raw.decisions[1].evidence[1].quotation+=' invented',
   x=>x.raw.decisions[1].evidence[1].source_unit_id='foreign',
   x=>x.binding.request.records[0].required_unresolved=true,
   x=>x.binding.request.records[1].required_unresolved=true,
   x=>x.raw.decisions[1].evidence.shift(),
   x=>x.raw.decisions[0].evidence.push(structuredClone(x.raw.decisions[0].evidence[0])),
   x=>x.raw.decisions[1].disposition='OWNED',
 ]){const next=portable();mutate(next);assert.throws(()=>convert(next.raw,next.binding));}
});
test('correctly labelled foreign proof is removed only when separately retained',()=>{
 const {raw,binding}=portable();raw.decisions[1].evidence[1].record_id=raw.decisions[0].record_id;
 const before=structuredClone(raw),result=convert(raw,binding),expected=structuredClone(raw);
 expected.decisions[1].evidence.pop();assert.deepEqual(result.output,expected);assert.deepEqual(raw,before);
 assert.equal(result.receipt.changes[0].operation,'REMOVE_FOREIGN_DUPLICATE_PROOF');
 for(const mutate of [
   x=>x.raw.decisions[0].disposition='CONTEXT',
   x=>x.raw.decisions[0].evidence=[],
   x=>x.raw.decisions[1].evidence.shift(),
   x=>x.raw.decisions[1].evidence[1].record_id=x.raw.decisions[2].record_id,
 ]){const x=portable();x.raw.decisions[1].evidence[1].record_id=x.raw.decisions[0].record_id;mutate(x);assert.throws(()=>convert(x.raw,x.binding));}
});
const dir=path.resolve(__dirname,'../.extract-runs/kcs-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:f6bd97758f8dfdc6dc30579a98e5ffbdf21af0dcef074e858830e05b6e51c63e');
test('saved KCS response retains both opinions, their full quotations and all decisions',{skip:!fs.existsSync(path.join(dir,'parsed.json'))},()=>{
 const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n+'.json'))),raw=read('parsed').output,before=structuredClone(raw);
 const result=convert(raw,{request:read('request'),reference_binding:read('reference-binding'),model_request:read('model-request')});
 assert.equal(result.receipt.changes.length,2);assert.deepEqual(raw,before);assert.equal(result.output.decisions.length,30);
 for(const index of [13,14]){assert.equal(result.output.decisions[index].disposition,'SEPARATE');assert.equal(result.output.decisions[index].evidence.length,1);assert.match(result.output.decisions[index].evidence[0].quotation,/subsequently confirmed in writing/);}
 if(fs.existsSync(path.join(dir,'conversion-receipt.json'))){
   const verified=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(dir,{require_current_code:false});
   assert.deepEqual(require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(dir,verified),result.output);
 }
});
