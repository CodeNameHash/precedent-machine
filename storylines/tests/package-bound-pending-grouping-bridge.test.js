'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path');
const { fixture, id } = require('./helpers/combined-event-detail-fixture');
const { contentId } = require('../lib/storylines/phase0-analysis');
const packet = require('../lib/server/combined-event-grouping-packet');
function source() {
  const { fact_account, source_account } = fixture({boardMeeting:true});
  Object.assign(source_account, {scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const row of fact_account.records) row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences) for(const row of occurrence.records)
    row.evidence_span_ids=fact_account.records.find(f=>f.record_ref.record_id===row.record_id).selected_evidence_span_ids;
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limitations={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
    source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  return {fact_account,source_account,source_units:fact_account.evidence_catalog.map((row,index)=>({
    index,source_unit_id:row.source_unit_id,text:row.quotation})),
    reference_limitations:{...limitations,reference_limitations_id:contentId('combined-reference-limitations',limitations)},
    cases:[{case_id:'first',record_ids:[id('candidate',1)],source_indices:[0]}],context_record_ids:[]};
}
function reviewed(input) {
  const request=packet.buildCombinedGroupingPacketRequest(input);
  const output={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:request.owned_record_ids.map(record_id=>{
      const row=request.records.find(r=>r.record_ref.record_id===record_id),span=request.evidence.find(e=>row.evidence_span_ids.includes(e.evidence_span_id));
      return {record_id,disposition:'SEPARATE',owner_record_id:null,evidence:[{record_id,
        evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation}],
      rationale:'Synthetic review.',uncertainty:[]};
    }),context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const validation=packet.validateCombinedGroupingPacket(output,request);
  const review={schema:'combined-event-grouping-packet-source-review/3',validation_id:validation.validation_id,
    request_id:request.request_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
    decisions:validation.decision_bindings.map(binding=>({decision_id:binding.decision_id,state:'SUPPORTED',
      rationale:'Synthetic review.',evidence:output.decisions.find(r=>r.record_id===binding.record_id).evidence})),
    context_edges:[],human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {request,packet_input:input,output,validation,source_review:{...review,
    review_id:contentId('combined-event-grouping-packet-source-review',review)}};
}
test('pending bridge replays identical packet zero and permits packet one without inventing future ownership',()=>{
  const api=require('../scripts/experiments/package-bound-pending-grouping-bridge.cjs');
  const first=reviewed(source()),basis={fact_account:first.packet_input.fact_account,source_account:first.packet_input.source_account};
  const result=api.replayPendingPacket({original:{basis,plan:{packets:[0,1]},prepared:first},
    target:{basis:structuredClone(basis),plan:{packets:[0,1]},prepared:structuredClone(first)},
    output:first.output,validation:first.validation,source_review:first.source_review},path.resolve(__dirname,'..'));
  assert.equal(result.pending_record_policy,'DEFER_UNPROCESSED_GROUPING_RECORDS_V1');
  assert.equal(result.event_account.events.length,1);
  assert.equal(result.event_account.pending_record_ids.length,6);
  const next={...source(),prior_grouping_preparation:result,cases:[{case_id:'second',
    record_ids:[2,3,4,5,6,7].map(n=>id('candidate',n)),source_indices:[1,2,3,4,5,6]}]};
  assert.equal(packet.buildCombinedGroupingPacketRequest(next).owned_record_ids.length,6);
  for(const change of [
    value=>{value.target.basis.fact_account.records[0].record.value.bidder='changed';},
    value=>{value.target.prepared.request.request_id='changed';},
    value=>{value.output.decisions[0].owner_record_id=id('candidate',2);},
    value=>{value.source_review.decisions[0].state='UNRESOLVED';},
  ]){
    const value={original:{basis,plan:{packets:[0,1]},prepared:first},
      target:{basis,plan:{packets:[0,1]},prepared:first},output:first.output,validation:first.validation,source_review:first.source_review};
    const changed=JSON.parse(JSON.stringify(value));change(changed);
    assert.throws(()=>api.replayPendingPacket(changed,path.resolve(__dirname,'..')));
  }
});
