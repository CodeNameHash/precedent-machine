'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedGroupingPacketRequest,convertRecordedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const {encodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');
const {convertHeldComparatorOutput}=require('../lib/server/combined-grouping-held-comparator-conversion');
function setup(){
 const {fact_account,source_account}=fixture();
 Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
  analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
 for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
 for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)
  record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
 fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
 fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
 delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
 const limitations={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
  source_binding:fact_account.source_binding,items:[],unbound_items:[]};
 const request=buildCombinedGroupingPacketRequest({fact_account,source_account,
  reference_limitations:{...limitations,reference_limitations_id:contentId('combined-reference-limitations',limitations)},
  source_units:fact_account.evidence_catalog.map((row,index)=>({index,source_unit_id:row.source_unit_id,text:row.quotation})),
  cases:[{case_id:'held',record_ids:[1,2,3,4,5,6,7].map(n=>id('candidate',n)),source_indices:[0,1,2,3,4,5,6]}]});
 for(const n of [2,6]){const row=request.records.find(row=>row.record_ref.record_id===id('candidate',n));row.required_unresolved=true;row.unresolved_reason='FACT_CHECK_HELD';}
 delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
 const quote=n=>{const span=request.evidence.find(row=>row.evidence_span_id===id('evidence-span',n));return {record_id:id('candidate',n),
  evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation};};
 const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
  decisions:[1,2,3,4,5,6,7].map(n=>({record_id:id('candidate',n),disposition:[2,4,6].includes(n)?'UNRESOLVED':'SEPARATE',
   owner_record_id:null,evidence:n===4?[quote(4),quote(2)]:[quote(n)],rationale:'Source review remains separate.',
   uncertainty:[2,4,6].includes(n)?['Owner remains held.']:[]})),context_edges:[],reference_resolutions:[],
  source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 return {raw,request,encoding:{request,...encodeCombinedModelReferences(request)}};
}
test('explicit held-comparator conversion preserves uncertainty and all meanings',()=>{
 const {raw,encoding}=setup(),before=structuredClone(raw);
 assert.throws(()=>convertRecordedGroupingPacket(raw,encoding),/CONVERSION_UNRESOLVED_COMPARATOR_INVALID/);
 const result=convertHeldComparatorOutput(raw,encoding);assert.deepEqual(raw,before);
 assert.equal(result.validation.structural_state,'PASS');assert.equal(result.receipt.changes.length,1);
 assert.deepEqual(result.output.decisions[1],raw.decisions[1]);
 assert.deepEqual(result.output.decisions[3],{...raw.decisions[3],evidence:[raw.decisions[3].evidence[0]]});
 assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.fact_acceptance,false);
});
test('held-comparator conversion refuses changed quote, missing proof, wrong state and unheld comparator',()=>{
 for(const change of [
  ({raw})=>{raw.decisions[3].evidence[1].quotation+=' changed';},
  ({raw})=>{raw.decisions[1].evidence=[];},
  ({raw})=>{raw.decisions[1].disposition='SEPARATE';},
  ({request})=>{request.records.find(row=>row.record_ref.record_id===id('candidate',2)).required_unresolved=false;}
 ]){const value=setup();change(value);assert.throws(()=>convertHeldComparatorOutput(value.raw,value.encoding));}
});
test('saved QTS two-premium refusal converts without a repeat call or uncertainty change',t=>{
 const directory=path.resolve(__dirname,'../.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution/packet-5');
 if(!fs.existsSync(path.join(directory,'response.json'))){t.skip('Private QTS response unavailable');return;}
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),raw=read('response.json').output;
 const result=convertHeldComparatorOutput(raw,{request:read('request.json'),model_request:read('model-request.json'),reference_binding:read('reference-binding.json')});
 assert.equal(result.receipt.changes.length,2);assert.equal(result.validation.structural_state,'PASS');
 assert.deepEqual(result.output.decisions.filter(row=>row.disposition==='UNRESOLVED').map(row=>row.record_id),
  read('decoded-output.json').decisions.filter(row=>row.disposition==='UNRESOLVED').map(row=>row.record_id));
 assert.deepEqual(read('response.json').output,raw);assert(fs.existsSync(path.join(directory,'failure.json')));
});
