'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertSiblingEvidence:convert}=require('../lib/server/combined-grouping-sibling-evidence-conversion');
const dir=path.resolve(__dirname,'../.extract-runs/inphi-audited-grouping-preparation-20261019-v2/packets/combined-event-grouping-request:f0bf9040a1b63fc9e3df99af0fbe39cc135b184c68c1b029fa4ae098d6514d5d');
const available=fs.existsSync(path.join(dir,'parsed.json'));
function portable(){
 const {fixture,id}=require('./helpers/combined-event-detail-fixture');
 const {contentId}=require('../lib/storylines/phase0-analysis');
 const {fact_account,source_account}=fixture();
 for(const row of fact_account.records){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
 for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records){delete record.value.related_event_references;delete record.value.revised_bid_reference;}
 Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
   analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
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
   cases:[{case_id:'portable',record_ids:fact_account.records.map(r=>r.record_ref.record_id),source_indices:[0,1,2,3,4,5,6]}],context_record_ids:[]});
 const q=n=>{const e=request.evidence.find(e=>e.evidence_span_id===id('evidence-span',n));return {record_id:id('candidate',n),
   evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
 const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
   decisions:[1,2,3,4,5,6,7].map(n=>({record_id:id('candidate',n),disposition:[3,4,5,6].includes(n)?'OWNED':'SEPARATE',
     owner_record_id:[3,4,5,6].includes(n)?id('candidate',2):null,evidence:([3,4,5,6].includes(n)?[n,2]:[n]).map(q),
     rationale:'Synthetic grouping fixture.',uncertainty:[]})),context_edges:[],reference_resolutions:[],
   source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 raw.decisions[2].evidence.push(q(4));
 return {raw,binding:{request,...require('../lib/server/combined-model-reference-codec').encodeCombinedModelReferences(request)}};
}
test('portable sibling conversion preserves quote at its own separately owned record',()=>{
 const {raw,binding}=portable(),result=convert(raw,binding);
 assert.equal(result.receipt.changes.length,1);
 assert.deepEqual(result.output.decisions[3].evidence,raw.decisions[3].evidence);
 assert.equal(result.output.decisions[2].evidence.length,2);
 for(const mutate of [r=>r.decisions[3].owner_record_id=r.decisions[0].record_id,
   r=>r.decisions[2].evidence[2].quotation='Invented',r=>r.decisions[3].evidence=[]]){
   const next=portable();mutate(next.raw);assert.throws(()=>convert(next.raw,next.binding));
 }
});
function input(){const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n+'.json')));
 return {raw:read('parsed').output,binding:{request:read('request'),reference_binding:read('reference-binding'),model_request:read('model-request')}};}
test('exact sibling citation remains with its separately owned condition, without changing model decisions',{skip:!available},()=>{
 const {raw,binding}=input(),before=JSON.stringify(raw),result=convert(raw,binding);
 assert.equal(result.receipt.changes.length,1);assert.equal(result.receipt.changes[0].retained_at,'decisions[13].evidence');
 assert.equal(result.output.decisions[12].evidence.length,2);
 assert(result.output.decisions[13].evidence.some(q=>q.quotation===result.receipt.changes[0].original.quotation));
 assert.equal(JSON.stringify(raw),before);assert.equal(result.receipt.fact_acceptance,false);
 assert.equal(result.validation.validation_id,'combined-event-grouping-validation:d201cd0e795aae8b8f946fcabbd3770df59b00520aabc76d8de131c5296f0f39');
});
test('changed quote, different owner, missing retained citation and changed disposition refuse',{skip:!available},()=>{
 for(const mutate of [r=>r.decisions[12].evidence[2].quotation+=' invented',
   r=>r.decisions[13].owner_record_id=r.decisions[2].owner_record_id,
   r=>r.decisions[13].evidence=[],r=>r.decisions[13].disposition='UNRESOLVED']){
   const {raw,binding}=input();mutate(raw);assert.throws(()=>convert(raw,binding));
 }
});
