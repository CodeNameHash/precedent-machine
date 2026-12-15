'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertCitationLabels:convert}=require('../lib/server/combined-grouping-citation-label-conversion');
function portable(){
 const {fixture,id}=require('./helpers/combined-event-detail-fixture');
 const {contentId}=require('../lib/storylines/phase0-analysis');
 const {fact_account,source_account}=fixture();
 for(const row of fact_account.records){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
 for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records){delete record.value.related_event_references;delete record.value.revised_bid_reference;}
 fact_account.records[1].selected_evidence_span_ids.push(id('evidence-span',1));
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
   cases:[{case_id:'portable',record_ids:fact_account.records.slice(1).map(r=>r.record_ref.record_id),source_indices:[0,1,2,3,4,5,6]}],context_record_ids:[id('candidate',1)]});
 const q=n=>{const e=request.evidence.find(e=>e.evidence_span_id===id('evidence-span',n));return {record_id:id('candidate',n),evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
 const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
   decisions:[2,3,4,5,6,7].map(n=>({record_id:id('candidate',n),disposition:'SEPARATE',owner_record_id:null,evidence:[q(n)],rationale:'Synthetic grouping fixture.',uncertainty:[]})),
   context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 raw.decisions[0].evidence.push(q(1));
 return {raw,binding:{request,...require('../lib/server/combined-model-reference-codec').encodeCombinedModelReferences(request)}};
}
test('portable citation label correction changes only the exact selected record label',()=>{
 const {raw,binding}=portable(),before=structuredClone(raw),result=convert(raw,binding);
 const expected=structuredClone(raw);expected.decisions[0].evidence[1].record_id=expected.decisions[0].record_id;
 assert.deepEqual(result.output,expected);assert.deepEqual(raw,before);assert.equal(result.receipt.changes.length,1);
 assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.fact_acceptance,false);
});
test('missing own proof, unselected quote, changed quote, held record and ownership changes refuse',()=>{
 for(const mutate of [
  x=>x.raw.decisions[0].evidence.shift(),
  x=>x.binding.request.records.find(r=>r.record_ref.record_id===x.raw.decisions[0].record_id).evidence_span_ids.shift(),
  x=>x.raw.decisions[0].evidence[1].quotation+=' invented',
  x=>x.binding.request.records[0].required_unresolved=true,
  x=>x.raw.decisions[0].disposition='OWNED',
  x=>x.raw.decisions[0].evidence[1].record_id=x.raw.decisions[1].record_id,
 ]){const next=portable();mutate(next);assert.throws(()=>convert(next.raw,next.binding));}
});
const dir=path.resolve(__dirname,'../.extract-runs/tiffany-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:1596f02ade9fbda99df09ff7c46532f9938c48fbc799d459eaf5de0ebce488d5');
test('saved Tiffany response retains all semantic fields and both exact signing citations',{skip:!fs.existsSync(path.join(dir,'parsed.json'))},()=>{
 const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n+'.json'))),raw=read('parsed').output,before=structuredClone(raw);
 const result=convert(raw,{request:read('request'),reference_binding:read('reference-binding'),model_request:read('model-request')});
 assert.equal(result.receipt.changes.length,2);assert.deepEqual(raw,before);
 for(const change of result.receipt.changes){assert.equal(change.original.quotation,change.replacement.quotation);assert.notEqual(change.original.record_id,change.replacement.record_id);}
 assert.equal(result.output.decisions.length,19);assert.equal(result.output.context_edges.length,6);
 if(fs.existsSync(path.join(dir,'conversion-receipt.json'))){
   const encoding={reference_binding:read('reference-binding'),model_request:read('model-request')};
   const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(dir,{frozen:read('frozen'),request:read('request'),encoding});
   assert.deepEqual(replay,result.output);
 }
});
