'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {holdUnresolvedContext}=require('../lib/server/combined-grouping-unresolved-context-hold');
const directory=path.resolve(__dirname,'../.extract-runs/bms-rayzebio-grouping-sol-20261110/packets/combined-event-grouping-request:2dc58765bbd39b18723c615cb9e7cfb94495a33c0ed7a3d777e784cb1a689e8f');
const exists=fs.existsSync(path.join(directory,'parsed.json'));
function portable(){
  const {fixture,id}=require('./helpers/combined-event-detail-fixture');
  const {contentId}=require('../lib/storylines/phase0-analysis');
  const {fact_account,source_account}=fixture();
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)
    record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
    source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  const request=require('../lib/server/combined-event-grouping-packet').buildCombinedGroupingPacketRequest({fact_account,source_account,
    reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
    source_units:fact_account.evidence_catalog.map((row,index)=>({index,source_unit_id:row.source_unit_id,text:row.quotation})),
    cases:[{case_id:'unresolved-context',record_ids:[1,2].map(n=>id('candidate',n)),source_indices:[0,1]}]});
  const quote=n=>{const span=request.evidence.find(row=>row.evidence_span_id===id('evidence-span',n));
    return {record_id:id('candidate',n),evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation};};
  const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:[1,2].map(n=>({record_id:id('candidate',n),disposition:n===1?'UNRESOLVED':'SEPARATE',owner_record_id:null,
      evidence:[quote(n)],rationale:n===1?'Identity unresolved.':'Separate current proposal.',uncertainty:n===1?['Identity unresolved.']:[]})),
    context_edges:[{event_anchor_record_id:id('candidate',2),context_record_id:id('candidate',1),
      evidence:[quote(2),quote(1)],rationale:'Contradictory link to unresolved record.'}],
    reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {raw,binding:{request,...require('../lib/server/combined-model-reference-codec').encodeCombinedModelReferences(request)}};
}
test('portable hold removes no fact, source evidence or ownership decision',()=>{
  const x=portable(),before=structuredClone(x),r=holdUnresolvedContext(x.raw,x.binding);
  assert.deepEqual(x,before);assert.deepEqual(r.output.decisions,x.raw.decisions);
  assert.deepEqual(r.output.context_edges,[]);assert.equal(r.receipt.withheld_context_edges.length,1);
  assert.deepEqual(r.receipt.withheld_context_edges[0].original_edge,x.raw.context_edges[0]);
  assert.deepEqual(r.receipt.withheld_context_edges[0].unresolved_decision,x.raw.decisions[0]);
  assert.equal(r.validation.structural_state,'PASS');assert.equal(r.receipt.fact_acceptance,false);
  x.raw.decisions[0].disposition='SEPARATE';x.raw.decisions[0].uncertainty=[];
  assert.throws(()=>holdUnresolvedContext(x.raw,x.binding),/UNRESOLVED_CONTEXT_FAILURE_REQUIRED/);
});
function input(){
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
  return {raw:read('parsed').output,binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};
}
test('withholds only a context edge contradicting the original unresolved decision',{skip:!exists},()=>{
  const x=input(),before=structuredClone(x),result=holdUnresolvedContext(x.raw,x.binding);
  assert.deepEqual(x,before);
  const decoded=require('../lib/server/combined-model-reference-codec').decodeCombinedModelReferences(x.raw,x.binding);
  assert.deepEqual(result.output.decisions,decoded.decisions);
  assert.deepEqual(result.output.reference_resolutions,decoded.reference_resolutions);
  assert.equal(result.receipt.withheld_context_edges.length,1);
  assert.deepEqual(result.receipt.withheld_context_edges[0].original_edge,decoded.context_edges[3]);
  assert.deepEqual(result.output.context_edges,decoded.context_edges.filter((_,index)=>index!==3));
  assert.equal(result.receipt.fact_acceptance,false);
  assert.equal(result.receipt.grouping_decision_mutations,0);
  assert.deepEqual(holdUnresolvedContext(x.raw,x.binding),result);
});
test('refuses source changes, malformed evidence, a different error and valid context removal',{skip:!exists},()=>{
  for(const mutate of [
    x=>x.raw.context_edges[3].evidence[0].quotation+=' invented',
    x=>x.raw.context_edges[3].evidence.pop(),
    x=>x.raw.context_edges[3].other='not allowed',
    x=>x.raw.decisions[33].disposition='SEPARATE',
    x=>x.raw.context_edges.splice(3,1),
    x=>x.raw.decisions[0].owner_record_id='unknown',
    x=>x.binding.request.source_units[0].text='changed'
  ]){const x=input();mutate(x);assert.throws(()=>holdUnresolvedContext(x.raw,x.binding),mutate.toString());}
});
