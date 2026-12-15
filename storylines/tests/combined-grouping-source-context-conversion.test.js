'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertSourceContext,verifySourceContextReview}=require('../lib/server/combined-grouping-source-context-conversion');
test('portable held-record quotation is retained as source-only proof, not endpoint evidence',()=>{
 const {fixture,id}=require('./helpers/combined-event-detail-fixture'),{contentId}=require('../lib/storylines/phase0-analysis');
 const {fact_account,source_account}=fixture();
 Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
 for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
 for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)
  record.evidence_span_ids=fact_account.records.find(r=>r.record_ref.record_id===record.record_id).selected_evidence_span_ids;
 fact_account.records[6].checks.model.state='UNRESOLVED';
 fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
 fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
 delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
 const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,source_binding:fact_account.source_binding,items:[],unbound_items:[]};
 const request=require('../lib/server/combined-event-grouping-packet').buildCombinedGroupingPacketRequest({fact_account,source_account,
  reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
  source_units:fact_account.evidence_catalog.map((e,index)=>({index,source_unit_id:e.source_unit_id,text:e.quotation})),
  cases:[{case_id:'portable',record_ids:[1,2,7].map(n=>id('candidate',n)),source_indices:[0,1,6]}],context_record_ids:[]});
 const q=n=>{const e=request.evidence.find(e=>e.evidence_span_id===id('evidence-span',n));return {record_id:id('candidate',n),evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
 const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
  decisions:[1,2,7].map(n=>({record_id:id('candidate',n),disposition:n===7?'UNRESOLVED':'SEPARATE',owner_record_id:null,evidence:[q(n)],rationale:'Synthetic source check.',uncertainty:n===7?['Original record remains held.']:[]})),
  context_edges:[{event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',1),evidence:[q(1),q(2),q(7)],rationale:'Source-only comparison context.'}],
  reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 const binding={request,...require('../lib/server/combined-model-reference-codec').encodeCombinedModelReferences(request)},result=convertSourceContext(raw,binding);
 assert.equal(result.receipt.proofs.length,1);assert.deepEqual(result.output.decisions,raw.decisions);
 assert.equal(result.output.context_edges[0].evidence.length,2);
 assert.equal(result.receipt.proofs[0].source_evidence.record_id,id('candidate',7));
});
function reviewed(){
 const proof={proof_id:'proof:1',event_anchor_record_id:'meeting',context_record_id:'proposal'};
 return {conversion:{receipt:{conversion_id:'conversion:1',proofs:[proof]},validation:{context_edge_bindings:[{edge_id:'edge:1',event_anchor_record_id:'meeting',context_record_id:'proposal'}]}},
 review:{schema:'combined-grouping-source-context-review/1',conversion_id:'conversion:1',fact_acceptance:false,human_review:'NOT_REVIEWED',proofs:[{proof_id:'proof:1',state:'SOURCE_SUPPORTED_CONTEXT_ONLY',held_record_state:'UNRESOLVED',rationale:'The source reports discussion of the proposal, not advice.'}]},
 grouping:{context_edges:[{edge_id:'edge:1',state:'SUPPORTED',rationale:'The source-only proof:1 establishes discussion context.'}]}};
}
test('source-only proof must be consumed by the exact context review without clearing the held record',()=>{
 const x=reviewed();assert.equal(verifySourceContextReview(x.conversion,x.review,x.grouping),true);
 for(const mutate of [x=>x.review.proofs=[],x=>x.review.proofs.push(x.review.proofs[0]),x=>x.review.proofs[0].held_record_state='SUPPORTED',
  x=>x.grouping.context_edges[0].rationale='Unused proof',x=>x.grouping.context_edges[0].state='UNRESOLVED',x=>x.review.conversion_id='foreign',x=>x.review.fact_acceptance=true]){
  const y=reviewed();mutate(y);assert.throws(()=>verifySourceContextReview(y.conversion,y.review,y.grouping));
 }
});
const directory=path.resolve(__dirname,'../.extract-runs/tiffany-grouping-prepared-20261019-v2/packets/combined-event-grouping-request:ae632b7cb4d150542d974bca919971dc998dac3a905c659a8611d64b33317499');
const available=fs.existsSync(path.join(directory,'parsed.json'));
function input(){const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n+'.json')));return {raw:read('parsed').output,binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};}
test('Tiffany exact source proof survives separately while all original decisions and held advice stay unchanged',{skip:!available},()=>{
 const {raw,binding}=input(),before=JSON.stringify(raw),r=convertSourceContext(raw,binding);
 assert.equal(r.receipt.proofs.length,2);assert.equal(JSON.stringify(raw),before);
 for(const p of r.receipt.proofs){assert.equal(p.selected_endpoint_fact,false);assert(r.output.decisions.some(d=>d.disposition==='UNRESOLVED'&&d.evidence.some(e=>e.quotation===p.source_evidence.quotation)));}
});
test('changed source, foreign quote, missing retained proof and held endpoint refuse',{skip:!available},()=>{
 for(const mutate of [x=>x.raw.context_edges[7].evidence[2].quotation+=' invented',
  x=>x.binding.request.source_units.forEach(u=>u.text='foreign'),
  x=>x.raw.decisions[22].evidence=[],
  x=>x.binding.request.records.find(r=>r.record_ref.record_id.endsWith('69fa49be90009247f71fc77af77d03e79acb5686a4296f3aa0c61694d2d993ba')).required_unresolved=true]){
  const x=input();mutate(x);assert.throws(()=>convertSourceContext(x.raw,x.binding));
 }
});
test('recorded replay requires exact source-only review use, not an unread conversion receipt',{skip:!available},t=>{
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'source-context-replay-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json'])fs.copyFileSync(path.join(directory,name),path.join(dir,name));
 const {raw,binding}=input(),converted=convertSourceContext(raw,binding),save=(name,value)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
 save('converted-output.json',converted.output);save('converted-validation.json',converted.validation);save('conversion-receipt.json',converted.receipt);
 const review={schema:'combined-grouping-source-context-review/1',conversion_id:converted.receipt.conversion_id,fact_acceptance:false,human_review:'NOT_REVIEWED',
  proofs:converted.receipt.proofs.map(p=>({proof_id:p.proof_id,state:'SOURCE_SUPPORTED_CONTEXT_ONLY',held_record_state:'UNRESOLVED',rationale:'Exact passage describes proposal and deadline discussion, not substantive advice.'}))};
 const grouping={context_edges:converted.validation.context_edge_bindings.map(e=>({edge_id:e.edge_id,state:'SUPPORTED',rationale:converted.receipt.proofs.filter(p=>p.event_anchor_record_id===e.event_anchor_record_id&&p.context_record_id===e.context_record_id).map(p=>p.proof_id).join(' ')||'Other source check.'}))};
 save('source-context-review.json',review);save('source-review.json',grouping);
 const args={frozen:JSON.parse(fs.readFileSync(path.join(dir,'frozen.json'))),request:binding.request,encoding:{model_request:binding.model_request,reference_binding:binding.reference_binding}};
 const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
 assert.deepEqual(replay(dir,args),converted.output);
 grouping.context_edges.forEach(e=>e.rationale='Proof ignored');save('source-review.json',grouping);assert.throws(()=>replay(dir,args),/must consume/);
});
test('verified source-reviewed governance ownership does not require an invented dedicated reference',{skip:!fs.existsSync(path.join(directory,'source-review.json'))},()=>{
 const verified=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(directory,{require_current_code:false});
 const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
 const input={packet_input:verified.packet_input,request:verified.request,validation:read('converted-validation.json'),source_review:read('source-review.json')};
 const assembled=require('../lib/server/combined-event-grouping-packet').assembleReviewedCombinedGroupingPacket(input);
 assert.equal(assembled.event_account.events.length,11);
 const meeting=assembled.event_account.events.find(e=>e.anchor.record_ref.record_id.includes('69fa49be'));
 assert(meeting.members.some(m=>m.record_ref.record_id.includes('df9804a8')));
 assert(!meeting.members.some(m=>m.record_ref.record_id.includes('af861a8c')));
});
const inphiReview=path.resolve(__dirname,'../.extract-runs/inphi-grouping-packet1-review-20261019.json');
test('Inphi source-reviewed decision joins its meeting without inventing a dedicated reference',{skip:!fs.existsSync(inphiReview)},()=>{
 const review=JSON.parse(fs.readFileSync(inphiReview)),dir=path.resolve(__dirname,'../.extract-runs/inphi-audited-grouping-preparation-20261019-v2/packets',review.request_id);
 const verified=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(dir,{require_current_code:false});
 const validation=JSON.parse(fs.readFileSync(path.join(dir,'validation.json')));
 const body={schema:'combined-event-grouping-packet-source-review/3',...review,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
  decisions:review.decisions.map(r=>({...r,evidence:validation.output.decisions.find(d=>d.record_id===validation.decision_bindings.find(b=>b.decision_id===r.decision_id).record_id).evidence})),
  human_review:'NOT_REVIEWED',fact_acceptance:false};
 const source_review={...body,review_id:require('../lib/storylines/phase0-analysis').contentId('combined-event-grouping-packet-source-review',body)};
 const result=require('../lib/server/combined-event-grouping-packet').assembleReviewedCombinedGroupingPacket({packet_input:verified.packet_input,request:verified.request,validation,source_review});
 assert(result.event_account.events.length>verified.packet_input.prior_grouping_preparation.event_account.events.length);
});
