'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {audit,classifyRecordDispositions,applyRecordedSupersession}=require('../scripts/experiments/audit-metsera-grouping-coverage.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const ref=id=>({record_id:id,occurrence_id:'occurrence:'+id,concept_id:'process.material_event',record_kind:'DRAFT_PROPOSAL',selected_revision_id:'revision:'+id});
const selection=id=>({record_ref:ref(id),evidence_span_ids:['evidence:'+id]});
const outcome=(id,disposition,extra={})=>({record_ref:ref(id),disposition,owner_record_id:null,decision_id:'decision:'+id,
  review_state:'SUPPORTED',review_id:'review:'+id,reason:'Recorded source reason',context_anchor_record_ids:[],...extra});
function fixture(){return {selected_records:['a','b','c','d','e'].map(id=>({record_ref:ref(id),selected_evidence_span_ids:['evidence:'+id]})),
  planned_record_ids:['a','b','c','d','e'],events:[{event_id:'event:a',anchor:selection('a'),members:[selection('a'),selection('b')],context:[selection('c')]}],
  outcomes:[outcome('a','SEPARATE'),outcome('b','OWNED',{owner_record_id:'a'}),outcome('c','CONTEXT',{context_anchor_record_ids:['a']}),
    outcome('d','UNRESOLVED',{review_state:'UNRESOLVED'})],
  field_holds:[{record_ref:ref('b'),field:'role',assessment_id:'assessment:b'}]};}

test('partial coverage separates owned, context-only, unresolved and pending, with field holds independent',()=>{
  const input=fixture(),before=structuredClone(input),result=classifyRecordDispositions(input);
  assert.deepEqual(result.counts,{OWNED:2,CONTEXT_ONLY:1,UNRESOLVED_HELD:1,PENDING:1});
  assert.equal(result.records.find(row=>row.record_ref.record_id==='b').field_holds.length,1);
  assert.equal(result.disposition_coverage,'PARTIAL');assert.deepEqual(input,before);
});

function supersessionFixture(){
  const ids=Array.from({length:9},(_,index)=>'held-'+index),request={request_id:'new-request',
    activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',owned_record_ids:ids,context_record_ids:['context']};
  const outcomes=[outcome('untouched','SEPARATE'),...ids.map(id=>outcome(id,'UNRESOLVED',{
    review_state:'UNRESOLVED',request_id:'old-request',review_id:'old-review'}))];
  const body={schema:'metsera-grouping-reconsideration-binding/1',activity_scope:request.activity_scope,
    original_request_id:'old-request',original_source_review_id:'old-review',record_ids:ids,context_record_ids:['context'],
    selected_fact_changes:false,human_review:'NOT_REVIEWED',fact_acceptance:false,
    superseded:outcomes.slice(1).map(row=>({record_ref:row.record_ref,decision_id:row.decision_id,
      original_decision:{record_id:row.record_ref.record_id,disposition:'UNRESOLVED',owner_record_id:null},
      original_source_review:{decision_id:row.decision_id,state:'UNRESOLVED',rationale:row.reason}}))};
  const binding={...body,binding_id:contentId('metsera-grouping-reconsideration-binding',body)};
  const receiptBody={schema:'metsera-grouping-reconsideration-receipt/1',request_id:request.request_id,binding,
    launcher_sha256:'a'.repeat(64),provider_calls:0};
  return {outcomes,successor_outcomes:ids.map((id,index)=>outcome(id,index===8?'UNRESOLVED':'SEPARATE',{
    request_id:request.request_id,review_id:'new-review',decision_id:'new-decision:'+id,
    review_state:index===8?'UNRESOLVED':'SUPPORTED'})),expected_binding:structuredClone(binding),request,
    receipt:{...receiptBody,receipt_id:contentId('metsera-grouping-reconsideration-receipt',receiptBody)}};
}
function resealReceipt(input){const {receipt_id,...body}=input.receipt;
  input.receipt.receipt_id=contentId('metsera-grouping-reconsideration-receipt',body);}
test('exact recorded supersession replaces only nine unresolved outcomes and retains full original history',()=>{
  const input=supersessionFixture(),before=structuredClone(input),result=applyRecordedSupersession(input);
  assert.deepEqual(input,before);assert.equal(result.outcomes.length,10);assert.equal(result.history.length,9);
  assert.deepEqual(result.outcomes[0],input.outcomes[0]);
  assert.deepEqual(result.outcomes.slice(1),input.successor_outcomes);
  assert(result.history.every(row=>row.original_outcome.disposition==='UNRESOLVED'));
  assert.equal(result.outcomes.at(-1).review_state,'UNRESOLVED');
  assert.deepEqual(result.history[0].original_source_review,input.receipt.binding.superseded[0].original_source_review);
});
test('supersession rejects altered receipt, binding, policy, scope, revision and already-supported original outcomes',()=>{
  const cases=[
    input=>{input.receipt.provider_calls=1;},
    input=>{input.receipt.binding.selected_fact_changes=true;resealReceipt(input);},
    input=>{input.request.request_id='other';},
    input=>{input.request.activity_scope=null;},
    input=>{input.request.owned_record_ids.pop();},
    input=>{input.request.context_record_ids.push('foreign');},
    input=>{input.successor_outcomes.pop();},
    input=>{input.successor_outcomes[0].record_ref.selected_revision_id='new-fact';},
    input=>{input.successor_outcomes[0].request_id='unrecorded';},
    input=>{input.outcomes[1].disposition='SEPARATE';input.outcomes[1].review_state='SUPPORTED';},
    input=>{input.outcomes[1].reason='Different review';},
    input=>{input.outcomes[1].decision_id='different';},
    input=>{input.outcomes[1].record_ref.selected_revision_id='stale';},
    input=>{input.outcomes.splice(1,1);},
    input=>{input.outcomes.push(structuredClone(input.outcomes[1]));},
    input=>{input.expected_binding.prior_preparation_id='changed';}
  ];
  for(const change of cases){const input=supersessionFixture();change(input);assert.throws(()=>applyRecordedSupersession(input),/SUPERSESSION_/);}
});

const runBase=path.join(__dirname,'../.extract-runs/metsera-grouping-packets-20260913');
const repairDirectory=fs.existsSync(runBase)?fs.readdirSync(runBase).map(name=>path.join(runBase,name)).find(directory=>
  fs.existsSync(path.join(directory,'superseded-decisions.json'))&&fs.existsSync(path.join(directory,'reviewed-preparation.json'))):null;
test('actual completed nine-record repair replays the full packet27 predecessor and retains superseded history',{
  skip:repairDirectory?false:'Completed recorded repair is not yet available; no model call or fixture predecessor is fabricated.'
},async()=>{
  const result=await audit({preparation_file:path.join(repairDirectory,'reviewed-preparation.json')});
  const launcher=require(path.join(runBase,'freeze-packet1-ongoing-reconsideration.cjs'));
  assert.equal(result.selected_record_count,349);assert.equal(result.supersession_history.length,9);
  assert.deepEqual(result.supersession_history.map(row=>row.record_ref.record_id),launcher.RECORD_IDS);
  assert(result.packet_steps.some(row=>row.packet_index===27));assert.equal(result.packet_steps.at(-1).packet_index,0);
  assert.equal(result.supersession_receipts.length,1);assert.equal(result.provider_calls,0);
  assert.equal(result.human_review,'NOT_REVIEWED');assert.equal(result.fact_acceptance,false);
  assert(result.supersession_history.every(row=>row.original_outcome.review_state==='UNRESOLVED'));
});
test('a complete disposition audit may retain justified unresolved records',()=>{
  const input=fixture();input.outcomes.push(outcome('e','UNRESOLVED',{review_state:'UNRESOLVED'}));
  const result=classifyRecordDispositions(input);assert.equal(result.disposition_coverage,'COMPLETE');
  assert.equal(result.counts.UNRESOLVED_HELD,2);
});
test('an incidentally supplied context record is pending without its own reviewed outcome',()=>{
  const input=fixture();input.events[0].context.push(selection('e'));
  const row=classifyRecordDispositions(input).records.find(row=>row.record_ref.record_id==='e');
  assert.equal(row.state,'PENDING');assert.deepEqual(row.context_event_ids,['event:a']);
});
test('owned records may recur as reviewed context without being counted twice',()=>{
  const input=fixture();input.events.push({event_id:'event:e',anchor:selection('e'),members:[selection('e')],context:[selection('b')]});
  input.outcomes.push(outcome('e','SEPARATE'));input.outcomes[1].context_anchor_record_ids.push('e');
  const result=classifyRecordDispositions(input);assert.equal(result.counts.OWNED,3);assert.equal(result.owned_context_overlap,1);
});
test('missing facts, missing owned members, ownership changes, held records and unreviewed edges are rejected',()=>{
  const cases=[
    [input=>input.planned_record_ids.pop(),/PLAN_SCOPE_INVALID/],
    [input=>input.events[0].members.pop(),/REVIEWED_OWNERSHIP_LOST/],
    [input=>input.outcomes[1].owner_record_id='c',/OWNER_CHANGED/],
    [input=>input.events[0].members.push(selection('d')),/HELD_RECORD_DISPLAYED/],
    [input=>input.outcomes[2].context_anchor_record_ids=[],/CONTEXT_WITHOUT_RETAINED_EDGE/],
    [input=>input.events[0].members.push(selection('b')),/DUPLICATE_OWNERSHIP/],
    [input=>input.outcomes.push(input.outcomes[0]),/SUPERSESSION_NOT_IMPLEMENTED/],
    [input=>input.events[0].members[1].record_ref.selected_revision_id='stale',/EVENT_REFERENCE_INVALID/],
    [input=>input.events[0].context[0].evidence_span_ids=['outside'],/EVENT_REFERENCE_INVALID/]
  ];
  for(const [mutate,error] of cases){const input=fixture();mutate(input);assert.throws(()=>classifyRecordDispositions(input),error);}
});
test('a supported child of a held owner has an explicit dependency reason, not an unexplained omission',()=>{
  const input=fixture();input.events=[];input.outcomes[0].review_state='UNRESOLVED';
  input.outcomes[2].withheld_reason='DEPENDENT_DECISION_NOT_SUPPORTED';input.outcomes[2].context_anchor_record_ids=[];
  const result=classifyRecordDispositions(input);
  assert.equal(result.records.find(row=>row.record_ref.record_id==='b').reason,'OWNER_DECISION_HELD');
  assert.equal(result.records.find(row=>row.record_ref.record_id==='c').reason,'DEPENDENT_DECISION_NOT_SUPPORTED');
});
test('audit requires an explicit file and refuses paths outside recorded grouping runs',async()=>{
  await assert.rejects(audit({}),/EXPLICIT_PREPARATION_REQUIRED/);
  await assert.rejects(audit({preparation_file:__filename}),/FILE_OUTSIDE_RUN/);
});
const saved='.extract-runs/metsera-grouping-packets-20260913/combined-event-grouping-request:01dc42cc04e83a85401672df7e20dc2085418a54cbd43ef3cc2682811ce76686/reviewed-preparation.json';
test('saved packet15 replays ten packet steps and22 reuse outcomes with exact partial counts',{
  skip:fs.existsSync(path.join(__dirname,'..',saved))?false:'Private recorded Metsera grouping data unavailable.'
},async()=>{
  const result=await audit({preparation_file:saved});
  assert.deepEqual(result.counts,{OWNED:180,CONTEXT_ONLY:10,UNRESOLVED_HELD:10,PENDING:149});
  assert.equal(result.selected_record_count,349);assert.equal(result.packet_steps.length,10);
  assert.equal(result.reused_outcome_count,22);assert.equal(result.recorded_outcome_count,200);
  const reused=result.records.filter(row=>row.outcome?.reuse_preparation_id);
  assert.equal(reused.length,22);
  assert(reused.every(row=>/^combined-event-grouping-decision:[a-f0-9]{64}$/.test(row.outcome.decision_id)));
  assert.equal(result.context_use_count,54);assert.equal(result.owned_context_overlap,27);
  assert.equal(result.records.filter(row=>row.field_holds.length).length,2);
  const held=result.records.filter(row=>row.state==='UNRESOLVED_HELD');assert(held.every(row=>row.reason));
  assert(held.some(row=>row.record_ref.record_id==='candidate:b000996ba3d5a9ed8cd6418ce9dee7fa187e548aa34f37673d80042e69a8d82e'));
  assert.equal(result.human_review,'NOT_REVIEWED');assert.equal(result.fact_acceptance,false);
  assert.equal(result.new_source_comparison,'NOT_RUN');assert.equal(result.provider_calls,0);
});
