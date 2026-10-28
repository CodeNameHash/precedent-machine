'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedGroupingRequest,validateCombinedGrouping,assembleReviewedCombinedGrouping,OUTPUT_SCHEMA}=require('../lib/server/combined-event-grouping-generation');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');
const {buildCombinedGroupingContextRequest,validateCombinedGroupingContext,assembleReviewedCombinedContext,CONTEXT_SCHEMA}=require('../lib/server/combined-event-grouping-generation');
const {buildCombinedGroupingResolutionRequest,validateCombinedGroupingResolution,expandGroupingResolutionRecordHandles}=require('../lib/server/combined-event-grouping-generation');
const id=(kind,n)=>`${kind}:${n.toString(16).padStart(64,'0')}`;
const ref=(n,concept='meeting.occurrence')=>({kind:'CANDIDATE',candidate_id:id('candidate',n),concept_id:concept,evidence_span_id:id('evidence-span',n)});
test('default grouping requests keep their identity and unchecked correction inputs refuse',()=>{
  const f=fixture();assert.deepEqual(buildCombinedGroupingRequest(f),buildCombinedGroupingRequest({...f,draft_correction_input:null}));
  assert.throws(()=>buildCombinedGroupingRequest({...f,draft_correction_input:{}}));
});
function fixture() {
  const specs=[['meeting.occurrence',{meeting_date:'2025-06-03'},'The Board held a meeting.'],
    ['meeting.attendance',{meeting_reference:ref(1)},'Management attended the meeting.'],
    ['governance.decision',{related_event_references:[ref(1)],relative_time:'At the meeting'},'At the meeting the Board directed continued negotiation.'],
    ['negotiation.event',{related_event_references:[ref(1)],relative_time:'Following the Board meeting'},'Following the Board meeting management sent a rejection letter.'],
    ['bid.proposal',{bidder:'Buyer',consideration:'$30 cash'},'Buyer proposed $30 cash.'],
    ['process.consideration_calculation',{related_event_references:[ref(5,'bid.proposal')]},'The proposal price was $30 cash.']];
  const rows=specs.map(([concept,value],i)=>{
    const r={occurrence_id:id('occurrence',i+1),concept_id:concept,record_kind:'DRAFT_PROPOSAL',record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1)};
    return {record_ref:r,record:{...r,value,evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},selected_evidence_span_ids:[id('evidence-span',i+1)],
      checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  const source={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:rows.length,occurrence_count:rows.length,
    dated_occurrences:rows.map(row=>({occurrence_id:row.record_ref.occurrence_id,timing:{state:'EXACT_DATE',sort_key:'2025-06-03'},records:[row.record]})),uncertain_occurrences:[]};
  const facts={schema:'storylines-combined-fact-account/1.0.0',source_binding:{analysis_snapshot_id:source.analysis_snapshot_id},records:rows,held_records:[],
    evidence_catalog:specs.map((s,i)=>({evidence_span_id:id('evidence-span',i+1),source_unit_id:id('source-unit',1),quotation:s[2]})),coverage:{source_examination:'NOT_ESTABLISHED'}};
  const f={fact_account:facts,source_account:source,source_units:[{index:0,source_unit_id:id('source-unit',1),text:specs.map(s=>s[2]).join(' ')}],
    cases:[{case_id:'case-a',record_ids:rows.map(r=>r.record_ref.record_id),source_indices:[0]}]};return rebind(f);
}
function rebind(f){f.fact_account.source_account_id=contentId('ordinary-chronological-account',f.source_account);delete f.fact_account.account_id;f.fact_account.account_id=contentId('combined-fact-account',f.fact_account);return f;}
test('explicit material meeting detail cannot be separated or moved to a proposal by grouping',()=>{
  const f=fixture(),row=f.fact_account.records[1];
  row.record_ref.concept_id='process.material_event';row.record.concept_id='process.material_event';
  row.record.value={meeting_reference:ref(1),occurrence_scope:'MEETING_DETAIL',
    description:'Participants discussed why a private bidder might pay a higher price.',
    conditions:['The possible outcome was not certain.']};
  const request=buildCombinedGroupingRequest(rebind(f));
  assert.equal(request.records.find(item=>item.record_ref.record_id===row.record_ref.record_id).locked_owner_record_id,id('candidate',1));
  assert.doesNotThrow(()=>validateCombinedGrouping(output(request),request));
  for(const owner of [null,id('candidate',5)]){
    const changed=output(request),decision=changed.decisions.find(item=>item.record_id===row.record_ref.record_id);
    decision.disposition=owner?'OWNED':'SEPARATE';decision.owner_record_id=owner;
    assert.throws(()=>validateCombinedGrouping(changed,request),/TYPED_OWNER_OVERRIDDEN/);
  }
});
function meetingDetailFixture(){
  const f=fixture();
  const set=(index,concept,value)=>{
    const row=f.fact_account.records[index];row.record_ref.concept_id=concept;
    row.record.concept_id=concept;row.record.value=value;
  };
  set(1,'process.material_event',{meeting_reference:ref(1),occurrence_scope:'MEETING_DETAIL',
    description:'The directors discussed possible outcomes.',conditions:['No outcome was certain.']});
  set(4,'meeting.occurrence',{meeting_date:'2025-06-03'});
  set(5,'process.material_event',{meeting_reference:ref(5),occurrence_scope:'MEETING_DETAIL',
    description:'The directors discussed a different subject.',conditions:[]});
  return rebind(f);
}
test('multiple explicit meeting details retain their distinct owners and unresolved targets refuse',()=>{
  const f=meetingDetailFixture(),before=structuredClone(f),q=buildCombinedGroupingRequest(f);
  assert.equal(q.records.find(r=>r.record_ref.record_id===id('candidate',2)).locked_owner_record_id,id('candidate',1));
  assert.equal(q.records.find(r=>r.record_ref.record_id===id('candidate',6)).locked_owner_record_id,id('candidate',5));
  assert.deepEqual(f,before);
  const plan=require('../lib/server/combined-event-grouping-plan').prepareCombinedGroupingPlan({
    ...f,record_origins:f.fact_account.records.map(row=>({record_ref:row.record_ref,source_unit_id:f.source_units[0].source_unit_id})),
    structural_groups:[{structural_group_id:'structure:one',members:[{source_unit_id:f.source_units[0].source_unit_id}]}]});
  assert.equal(plan.coverage.blocked_packet_count,0);
  assert.equal(plan.coverage.selected_record_count,6);
  assert.equal(plan.packets.length,1);
  for(const mutate of [
    x=>{x.fact_account.records[1].record.value.meeting_reference=null;},
    x=>{x.fact_account.records[0].checks.model.state='UNRESOLVED';},
    x=>{x.fact_account.records[1].record.value.meeting_reference.evidence_span_id=id('evidence-span',99);},
    x=>{x.fact_account.records[1].record.value.meeting_reference={kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',
      evidence_span_id:id('evidence-span',99),document_id:id('document',1),source_unit_id:id('source-unit',1)};},
    x=>{x.fact_account.records[1].record.value.meeting_reference={kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',
      evidence_span_id:id('evidence-span',1),document_id:id('document',1),source_unit_id:id('source-unit',1)};
      x.fact_account.records[4].selected_evidence_span_ids.push(id('evidence-span',1));},
    x=>{x.fact_account.records[5].record_ref.occurrence_id=x.fact_account.records[1].record_ref.occurrence_id;
      x.fact_account.records[5].record.occurrence_id=x.fact_account.records[1].record_ref.occurrence_id;}
  ]){
    const changed=meetingDetailFixture();mutate(changed);
    assert.throws(()=>buildCombinedGroupingRequest(rebind(changed)));
  }
});
test('held meeting detail stays in grouping and cannot gain an event owner',()=>{
  for(const state of ['UNRESOLVED','CONFLICTING']){
    const f=meetingDetailFixture();f.fact_account.records[1].checks.model.state=state;
    rebind(f);const before=structuredClone(f),request=buildCombinedGroupingRequest(f);
    const record=request.records.find(row=>row.record_ref.record_id===id('candidate',2));
    assert.equal(request.records.length,6);
    assert.equal(record.required_unresolved,true);
    assert.deepEqual(record.value,f.fact_account.records[1].record.value);
    assert.throws(()=>validateCombinedGrouping(output(request),request),/UNRESOLVED_TARGET_OVERRIDDEN/);
    const unresolved=output(request),decision=unresolved.decisions.find(row=>row.record_id===id('candidate',2));
    Object.assign(decision,{disposition:'UNRESOLVED',owner_record_id:null,context_anchor_record_ids:[],evidence:[quote(request,2)],
      uncertainty:['Independent source check held this record.']});
    assert.doesNotThrow(()=>validateCombinedGrouping(unresolved,request));
    assert.deepEqual(f,before);
  }
});
test('current meeting detail with a distinct historical related meeting currently refuses rather than changing owner',()=>{
  const f=meetingDetailFixture();
  f.fact_account.records[1].record.value.related_event_references=[ref(5)];
  rebind(f);const before=structuredClone(f);
  assert.throws(()=>buildCombinedGroupingRequest(f),/ORDINARY_READING_DISPLAY_GROUPS_INVALID/);
  assert.deepEqual(f,before);
});
test('2.14 dedicated owner retains distinct historical context through grouping and strict display validation',()=>{
  const f=meetingDetailFixture();
  f.fact_account.evidence_catalog.forEach(row=>{row.document_id='1'.repeat(64);});
  f.fact_account.records[1].record.value.related_event_references=[ref(5)];
  const candidates=[1,5].map(index=>{
    const row=f.fact_account.records[index],body={concept_id:row.record.concept_id,value:structuredClone(row.record.value),
      document_id:'1'.repeat(64),source_unit_id:id('source-unit',1),
      evidence:structuredClone(f.fact_account.evidence_catalog[index]),producer_model_run_id:id('model-run',1),
      extraction_profile_id:'storylines-process-extraction',extraction_profile_version:'2.14.0',field_evidence:{}};
    const candidate_id=contentId('candidate',body),old=row.record_ref.record_id;
    row.record_ref.record_id=candidate_id;row.record.record_id=candidate_id;
    f.cases[0].record_ids=f.cases[0].record_ids.map(value=>value===old?candidate_id:value);
    return {candidate_id,...body};
  });
  f.fact_account.meeting_owner_policy_proof=require('../lib/storylines/meeting-reference-policy')
    .dedicatedMeetingPolicyFromSnapshot({candidates});
  f.fact_account.source_binding.meeting_reference_policy={version:f.fact_account.meeting_owner_policy_proof.version,
    proof_id:f.fact_account.meeting_owner_policy_proof.proof_id};
  rebind(f);const before=structuredClone(f),request=buildCombinedGroupingRequest(f);
  assert.equal(request.records.find(row=>row.record_ref.record_id===candidates[0].candidate_id).locked_owner_record_id,id('candidate',1));
  assert.equal(request.records.find(row=>row.record_ref.record_id===candidates[0].candidate_id).required_unresolved,false);
  const plan=require('../lib/server/combined-event-grouping-plan').prepareCombinedGroupingPlan({
    ...f,record_origins:f.fact_account.records.map(row=>({record_ref:row.record_ref,source_unit_id:f.source_units[0].source_unit_id})),
    structural_groups:[{structural_group_id:'structure:dedicated',members:[{source_unit_id:f.source_units[0].source_unit_id}]}]});
  assert.equal(plan.coverage.blocked_packet_count,0);
  assert.equal(plan.coverage.selected_record_count,6);
  assert(!JSON.stringify(plan).includes('meeting_owner_policy_proof'));
  assert.deepEqual(f,before);
  for(const mutate of [
    x=>{x.fact_account.records[1].record.value.meeting_reference=null;},
    x=>{x.fact_account.records[1].record.value.meeting_reference.evidence_span_id=id('evidence-span',99);},
    x=>{x.fact_account.records[0].checks.model.state='UNRESOLVED';},
    x=>{x.fact_account.records[5].record_ref.occurrence_id=x.fact_account.records[1].record_ref.occurrence_id;
      x.fact_account.records[5].record.occurrence_id=x.fact_account.records[1].record_ref.occurrence_id;},
    x=>{x.source_account.dated_occurrences[1].timing.sort_key='2025-06-04';},
    x=>{x.fact_account.records[1].record.value.meeting_reference={kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',
      document_id:id('document',99),source_unit_id:id('source-unit',1),evidence_span_id:id('evidence-span',1)};}
  ]){
    const changed=structuredClone(f);mutate(changed);assert.throws(()=>buildCombinedGroupingRequest(rebind(changed)));
  }
  for(const state of ['UNRESOLVED','CONFLICTING']){
    const changed=structuredClone(f);changed.fact_account.records[1].checks.model.state=state;
    const held=buildCombinedGroupingRequest(rebind(changed));
    assert.equal(held.records.length,request.records.length);
    assert.equal(held.records.find(row=>row.record_ref.record_id===candidates[0].candidate_id).required_unresolved,true);
  }
  for(const change of [
    x=>{x.fact_account.source_binding.meeting_reference_policy='PROFILE_214_DEDICATED_MEETING_OWNER_V1';},
    x=>{x.fact_account.meeting_owner_policy_proof.candidates[0].extraction_profile_version='2.13.0';},
    x=>{x.fact_account.meeting_owner_policy_proof.candidates=[];}
  ]){
    const changed=structuredClone(f);change(changed);assert.throws(()=>buildCombinedGroupingRequest(rebind(changed)),/DEDICATED_MEETING_POLICY/);
  }
  const legacy=meetingDetailFixture();
  legacy.fact_account.evidence_catalog.forEach(row=>{row.document_id='1'.repeat(64);});
  legacy.fact_account.source_binding.meeting_reference_policy=structuredClone(f.fact_account.source_binding.meeting_reference_policy);
  legacy.fact_account.meeting_owner_policy_proof=structuredClone(f.fact_account.meeting_owner_policy_proof);
  assert.throws(()=>buildCombinedGroupingRequest(rebind(legacy)),/DEDICATED_MEETING_POLICY_RECORD_CHANGED/);
});
function quote(request,n){const r=request.records.find(r=>r.record_ref.record_id===id('candidate',n)),e=request.evidence.find(e=>e.evidence_span_id===r.evidence_span_ids[0]);return {record_id:r.record_ref.record_id,evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};}
function output(request){return {schema:OUTPUT_SCHEMA,request_id:request.request_id,decisions:[1,2,3,4,5,6].map(n=>{
  const owner=({2:1,3:1,6:5})[n]||null,contexts=n===5?[1]:[];
  return {record_id:id('candidate',n),disposition:owner?'OWNED':'SEPARATE',owner_record_id:owner?id('candidate',owner):null,
    context_anchor_record_ids:contexts.map(n=>id('candidate',n)),evidence:[n,...(owner?[owner]:[]),...contexts].map(n=>quote(request,n)),
    rationale:'The exact source states this relationship.',uncertainty:[]};
}),source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};}
function review(validation,overrides={}){const body={schema:'combined-event-grouping-source-review/1',validation_id:validation.validation_id,request_id:validation.request_id,
  reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,decisions:validation.decision_bindings.map(b=>({decision_id:b.decision_id,
    state:overrides[b.record_id]||'SUPPORTED',rationale:'Separate source review supports this relation.',evidence:validation.output.decisions.find(d=>d.record_id===b.record_id).evidence,
    context_links:validation.output.decisions.find(d=>d.record_id===b.record_id).context_anchor_record_ids.map(id=>({anchor_record_id:id,state:'SUPPORTED',rationale:'The record supplies context to this destination.'}))})),
  human_review:'NOT_REVIEWED',fact_acceptance:false};return {...body,review_id:contentId('combined-event-grouping-source-review',body)};}
function resolutionFixture() {
  const f=fixture(),owner=f.fact_account.records[5];
  const body={fact_account_id:f.fact_account.account_id,source_account_id:f.fact_account.source_account_id,source_binding:f.fact_account.source_binding,
    items:[{unresolved_reference_id:id('unresolved-reference',1),related_record_ref:owner.record_ref,evidence:f.fact_account.evidence_catalog[5]}],unbound_items:[]};
  const limitations={...body,reference_limitations_id:contentId('combined-reference-limitations',body)};
  const r=buildCombinedGroupingResolutionRequest({...f,reference_limitations:limitations});
  const o={...output(r),schema:'combined-event-grouping-output/2',reference_resolutions:[{unresolved_reference_id:id('unresolved-reference',1),
    owner_record_ref:owner.record_ref,selected_value:structuredClone(owner.record.value),state:'PROPOSED_TARGETS',target_field:'related_event_references',
    proposed_target_record_refs:[f.fact_account.records[4].record_ref],evidence:[quote(r,6),quote(r,5)],rationale:'Source identifies the proposal.',reference_list_complete:false}]};
  return {f,r,o};
}
test('v2 reference proposal preserves current fields and flows grouping through unchanged legacy validation',()=>{
  const {r,o}=resolutionFixture(),before=JSON.stringify(r),v=validateCombinedGroupingResolution(o,r);
  assert.equal(v.selected_fact_mutations,0);assert.equal(v.grouping_validation.structural_state,'PASS');assert.equal(JSON.stringify(r),before);
  assert.equal(v.reference_resolution_bindings.length,1);assert.equal(v.source_review,'REQUIRED');
});
test('v2 refuses invented fields, targets, owner changes, completeness and unsupported endpoint evidence',()=>{
  for(const mutate of [o=>o.reference_resolutions[0].target_field='invented',o=>o.reference_resolutions[0].selected_value={},
    o=>o.reference_resolutions[0].owner_record_ref.selected_revision_id='other',o=>o.reference_resolutions[0].reference_list_complete=true,
    o=>o.reference_resolutions[0].proposed_target_record_refs[0].record_id='unknown',o=>o.reference_resolutions[0].evidence.pop(),
    o=>o.reference_resolutions=[],o=>o.reference_resolutions[0].evidence[0].quotation+=' invented']) {
    const {r,o}=resolutionFixture(),changed=structuredClone(o);mutate(changed);assert.throws(()=>validateCombinedGroupingResolution(changed,r));
  }
});
test('v2 insufficient reference remains unresolved without forcing a target or weakening typed ownership',()=>{
  const {r,o}=resolutionFixture(),row=o.reference_resolutions[0];Object.assign(row,{state:'UNRESOLVED',target_field:null,proposed_target_record_refs:[],evidence:[quote(r,6)]});
  assert.equal(validateCombinedGroupingResolution(o,r).structural_state,'PASS');
  o.decisions[1].disposition='SEPARATE';o.decisions[1].owner_record_id=null;
  assert.throws(()=>validateCombinedGroupingResolution(o,r),/TYPED_OWNER_OVERRIDDEN/);
});
test('v2 aliases round-trip exact current values and proposed target refs without changing source quotations',()=>{
  const {r,o}=resolutionFixture(),encoding=encodeCombinedModelReferences(r),handles=new Map(encoding.reference_binding.dictionary.map(d=>[d.id,d.handle]));
  const wire=JSON.parse(JSON.stringify(o).replace(/[a-z][a-z0-9-]*:[a-f0-9]{64}/g,id=>handles.get(id)||id));
  const decoded=decodeCombinedModelReferences(wire,{request:r,...encoding});assert.deepEqual(decoded,o);
  assert.equal(validateCombinedGroupingResolution(decoded,r).structural_state,'PASS');
});
test('scalar reference handles expand only to exact request refs, preserving the raw response and all meaning fields',()=>{
  const {r,o}=resolutionFixture(),encoding=encodeCombinedModelReferences(r),handles=new Map(encoding.reference_binding.dictionary.map(d=>[d.id,d.handle]));
  const raw=structuredClone(o),row=raw.reference_resolutions[0];row.owner_record_ref=handles.get(row.owner_record_ref.record_id);
  row.proposed_target_record_refs=row.proposed_target_record_refs.map(ref=>handles.get(ref.record_id));
  const before=JSON.stringify(raw),expanded=expandGroupingResolutionRecordHandles(raw,{request:r,...encoding});
  assert.deepEqual(expanded.output,o);assert.equal(JSON.stringify(raw),before);assert.equal(expanded.receipt.changes.length,2);
  row.owner_record_ref='ref9999';assert.throws(()=>expandGroupingResolutionRecordHandles(raw,{request:r,...encoding}),/UNKNOWN_HANDLE/);
});

test('request contains exact selected source/facts and typed locks, not development answers',()=>{
  const f=fixture(),before=JSON.stringify(f),r=buildCombinedGroupingRequest(f);
  assert.equal(JSON.stringify(f),before);assert.equal(r.records.length,6);assert.equal(r.records[1].locked_owner_record_id,id('candidate',1));
  assert.equal(r.records[2].locked_owner_record_id,null);assert.equal(r.development_membership_included,false);
  assert.equal(r.authored_claims_included,false);assert.equal(r.source_units[0].text,f.source_units[0].text);
});
test('source evidence and source closure must be exact',()=>{
  const f=fixture();f.source_units[0].text='Different passage';assert.throws(()=>buildCombinedGroupingRequest(f),/SOURCE_EVIDENCE_INVALID/);
});
test('wire handles round trip without changing quotations or selected fields',()=>{
  const r=buildCombinedGroupingRequest(fixture()),o=output(r),encoded=encodeCombinedModelReferences(r);
  const handle=new Map(encoded.reference_binding.dictionary.map(d=>[d.id,d.handle]));
  const wire=JSON.parse(JSON.stringify(o).replace(/candidate:[a-f0-9]{64}|evidence-span:[a-f0-9]{64}|source-unit:[a-f0-9]{64}|combined-event-grouping-request:[a-f0-9]{64}/g,id=>handle.get(id)||id));
  assert.deepEqual(decodeCombinedModelReferences(wire,{request:r,...encoded}),o);assert.equal(validateCombinedGrouping(o,r).structural_state,'PASS');
});
test('every candidate appears once, with no unknown IDs or extra fields',()=>{
  const r=buildCombinedGroupingRequest(fixture());for(const mutate of [o=>o.decisions.pop(),o=>o.decisions.push(o.decisions[0]),
    o=>o.decisions[0].record_id=id('candidate',99),o=>o.decisions[0].accepted=true]){
    const o=output(r);mutate(o);assert.throws(()=>validateCombinedGrouping(o,r));
  }
});
test('wrong quotations, wrong record evidence and missing owner evidence are rejected',()=>{
  const r=buildCombinedGroupingRequest(fixture());for(const mutate of [o=>o.decisions[2].evidence[0].quotation+=' invented',
    o=>o.decisions[2].evidence[0]=quote(r,4),o=>o.decisions[2].evidence.pop()]){
    const o=output(r);mutate(o);assert.throws(()=>validateCombinedGrouping(o,r),/EVIDENCE/);
  }
});
test('explicit typed ownership cannot be overridden or made separate',()=>{
  const r=buildCombinedGroupingRequest(fixture()),o=output(r);o.decisions[1].owner_record_id=null;o.decisions[1].disposition='SEPARATE';
  assert.throws(()=>validateCombinedGrouping(o,r),/TYPED_OWNER_OVERRIDDEN/);
});
test('conflicting typed targets stay unresolved even if a model chooses one',()=>{
  const f=fixture();f.fact_account.records[1].record.value.related_event_references=[ref(99)];rebind(f);
  const r=buildCombinedGroupingRequest(f);assert.equal(r.records[1].required_unresolved,true);
  assert.throws(()=>validateCombinedGrouping(output(r),r),/UNRESOLVED_TARGET_OVERRIDDEN/);
});
test('multiple generic typed meeting targets require unresolved ownership, not a selected winner',()=>{
  const f=fixture();f.fact_account.records[2].record.value.related_event_references.push(ref(99));rebind(f);
  const r=buildCombinedGroupingRequest(f);assert.equal(r.records[2].required_unresolved,true);
  assert.throws(()=>validateCombinedGrouping(output(r),r),/UNRESOLVED_TARGET_OVERRIDDEN/);
});
test('nested owners and cross-case links cannot be introduced',()=>{
  const r=buildCombinedGroupingRequest(fixture()),o=output(r);o.decisions[2].owner_record_id=id('candidate',2);o.decisions[2].evidence=[quote(r,3),quote(r,2)];
  assert.throws(()=>validateCombinedGrouping(o,r),/NESTED_OR_UNRESOLVED_OWNER/);
  const f=fixture();f.cases=[{case_id:'a',record_ids:[1,2,3,4].map(n=>id('candidate',n)),source_indices:[0]},
    {case_id:'b',record_ids:[5,6].map(n=>id('candidate',n)),source_indices:[0]}];
  const split=buildCombinedGroupingRequest(f);assert.throws(()=>validateCombinedGrouping(output(split),split),/CROSS_CASE_LINK/);
});
test('syntax validation is not a source review or human acceptance',()=>{
  const f=fixture(),r=buildCombinedGroupingRequest(f),v=validateCombinedGrouping(output(r),r);
  assert.equal(v.source_review,'REQUIRED');assert.throws(()=>assembleReviewedCombinedGrouping({validation:v,request:r,...f}),/SOURCE_REVIEW_INVALID/);
});
test('separate review flows through existing membership validator with exact link hash binding',()=>{
  const f=fixture(),r=buildCombinedGroupingRequest(f),v=validateCombinedGrouping(output(r),r),s=review(v);
  const result=assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:s});
  assert.equal(result.event_account.events.length,3);assert.equal(result.event_account.events[0].members.length,3);
  assert.equal(result.membership_links.length,1);assert.equal(result.assessments[0].assessment_id,s.review_id);
  assert.equal(result.assessments[0].target_id,contentId('combined-event-membership-link',result.membership_links[0]));
  assert(result.event_account.events.every(e=>e.membership_checks.human==='NOT_REVIEWED'));
});
test('later letter cannot be absorbed even by a source review saying supported',()=>{
  const f=fixture(),r=buildCombinedGroupingRequest(f),o=output(r),letter=o.decisions[3];letter.disposition='OWNED';letter.owner_record_id=id('candidate',1);letter.evidence.push(quote(r,1));
  const v=validateCombinedGrouping(o,r);assert.throws(()=>assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:review(v)}),/DISPLAY_GROUPS_INVALID/);
});
test('changed decisions, selected facts and review bindings cannot reuse prior support',()=>{
  const f=fixture(),r=buildCombinedGroupingRequest(f),v=validateCombinedGrouping(output(r),r),s=review(v);
  v.output.decisions[2].rationale+=' changed';assert.throws(()=>assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:s}),/VALIDATION_BINDING_INVALID/);
});
test('a held anchor does not leave its otherwise supported children silently assigned',()=>{
  const f=fixture(),r=buildCombinedGroupingRequest(f),v=validateCombinedGrouping(output(r),r),s=review(v,{[id('candidate',1)]:'CONFLICTING'});
  const result=assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:s});
  assert(result.unresolved_record_ids.includes(id('candidate',1)));assert(result.unresolved_record_ids.includes(id('candidate',2)));
  assert(result.unresolved_record_ids.includes(id('candidate',3)));assert.equal(result.event_account.events.length,2);
});
test('context direction can be held without discarding independently supported ownership',()=>{
  const f=fixture(),r=buildCombinedGroupingRequest(f),v=validateCombinedGrouping(output(r),r),s=review(v);
  const row=s.decisions.find(d=>d.context_links.length);row.context_links[0].state='UNRESOLVED';row.context_links[0].rationale='The output rationale reverses the stated destination.';
  delete s.review_id;s.review_id=contentId('combined-event-grouping-source-review',s);
  const result=assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:s});
  assert.equal(result.event_account.events.length,3);assert.equal(result.event_account.events[0].context.length,0);
  assert.equal(result.withheld_context_links.length,1);assert.equal(result.unresolved_record_ids.length,0);
});
function contextFixture() {
  const f=fixture(),r=buildCombinedGroupingRequest(f),v=validateCombinedGrouping(output(r),r),s=review(v);
  const prepared=assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:s});
  const request=buildCombinedGroupingContextRequest({validation:v,request:r,...f,source_review:s});
  const edge={event_anchor_record_id:id('candidate',4),context_record_id:id('candidate',5),evidence:[quote(r,4),quote(r,5)],rationale:'The proposal provides context for the separate rejection letter.'};
  const result={schema:CONTEXT_SCHEMA,request_id:request.request_id,context_edges:[edge],record_checks:request.records.map(row=>({
    record_id:row.record_ref.record_id,state:row.record_ref.record_id===id('candidate',5)?'CONTEXT_EDGES_PROPOSED':'NO_CONTEXT_EDGE',
    evidence:[quote(r,Number.parseInt(row.record_ref.record_id.split(':')[1],16))],rationale:'The source was checked for outgoing context links.'})),source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {f,prepared,request,result};
}
function contextReview(v){const body={schema:'combined-event-context-source-review/2',validation_id:v.validation_id,reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,
  edges:v.edge_bindings.map(e=>({edge_id:e.edge_id,state:'SUPPORTED',rationale:'The source supports this exact directed context edge.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,review_id:contentId('combined-event-context-source-review',body)};}
test('context-only request excludes prior context answers and freezes proposed ownership',()=>{
  const {request}=contextFixture();assert.equal(request.previous_context_answers_included,false);
  assert.equal(request.memberships.length,3);assert(request.memberships.every(m=>Object.keys(m).sort().join('|')==='event_anchor_record_id|owned_record_ids'));
  assert.equal(request.output,undefined);assert.equal(request.context_edges,undefined);
});
test('explicit context edge places its source only into its destination, with no inferred reverse edge or ownership change',()=>{
  const {f,prepared,request,result}=contextFixture(),v=validateCombinedGroupingContext(result,request);
  const assembled=assembleReviewedCombinedContext({validation:v,request,grouping_preparation:prepared,...f,source_review:contextReview(v)});
  const letter=assembled.event_account.events.find(e=>e.anchor.record_ref.record_id===id('candidate',4));
  const proposal=assembled.event_account.events.find(e=>e.anchor.record_ref.record_id===id('candidate',5));
  assert(letter.context.some(c=>c.record_ref.record_id===id('candidate',5)));
  assert(!proposal.context.some(c=>c.record_ref.record_id===id('candidate',4)));
  assert.equal(letter.members.length,1);assert.equal(proposal.members.length,2);
});
test('context output cannot smuggle ownership or put a destination member back into its own context',()=>{
  const {request,result}=contextFixture();result.context_edges[0].owner_record_id=id('candidate',1);
  assert.throws(()=>validateCombinedGroupingContext(result,request),/CONTEXT_EDGE_INVALID/);
  delete result.context_edges[0].owner_record_id;result.context_edges[0].event_anchor_record_id=id('candidate',5);result.context_edges[0].context_record_id=id('candidate',6);
  assert.throws(()=>validateCombinedGroupingContext(result,request),/CONTEXT_DIRECTION_OR_OWNERSHIP_INVALID/);
});
test('reversing both valid endpoint IDs changes the edge binding and cannot reuse its prior source review',()=>{
  const {f,prepared,request,result}=contextFixture();
  const first=validateCombinedGroupingContext(result,request),checked=contextReview(first);
  const edge=result.context_edges[0];[edge.event_anchor_record_id,edge.context_record_id]=[edge.context_record_id,edge.event_anchor_record_id];
  for(const row of result.record_checks)row.state=row.record_id===edge.context_record_id?'CONTEXT_EDGES_PROPOSED':'NO_CONTEXT_EDGE';
  const reversed=validateCombinedGroupingContext(result,request);
  assert.notEqual(first.edge_bindings[0].edge_id,reversed.edge_bindings[0].edge_id);
  assert.throws(()=>assembleReviewedCombinedContext({validation:reversed,request,grouping_preparation:prepared,...f,source_review:checked}),/CONTEXT_REVIEW_INVALID/);
  assert.equal(reversed.source_review,'REQUIRED');
});
test('one context record can serve multiple meetings without gaining a second owner',()=>{
  for(const concept of ['bid.proposal','process.signing']) {
    const f=fixture();f.fact_account.records[3].record_ref.concept_id='meeting.occurrence';f.fact_account.records[3].record.concept_id='meeting.occurrence';
    f.fact_account.records[3].record.value={meeting_date:'2025-06-03'};
    f.fact_account.records[4].record_ref.concept_id=concept;f.fact_account.records[4].record.concept_id=concept;rebind(f);
    const r=buildCombinedGroupingRequest(f),o=output(r);o.decisions[4].context_anchor_record_ids=[];o.decisions[4].evidence=[quote(r,5)];
    const v=validateCombinedGrouping(o,r),s=review(v),prepared=assembleReviewedCombinedGrouping({validation:v,request:r,...f,source_review:s});
    const request=buildCombinedGroupingContextRequest({validation:v,request:r,...f,source_review:s});
    const result={schema:CONTEXT_SCHEMA,request_id:request.request_id,context_edges:[1,4].map(n=>({event_anchor_record_id:id('candidate',n),context_record_id:id('candidate',5),
      evidence:[quote(r,n),quote(r,5)],rationale:'The earlier record supplies context, not ownership.'})),record_checks:r.records.map(row=>({record_id:row.record_ref.record_id,
        state:row.record_ref.record_id===id('candidate',5)?'CONTEXT_EDGES_PROPOSED':'NO_CONTEXT_EDGE',evidence:[quote(r,parseInt(row.record_ref.record_id.split(':')[1],16))],rationale:'Checked source relation.'})),
      source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
    const checked=validateCombinedGroupingContext(result,request),assembled=assembleReviewedCombinedContext({validation:checked,request,grouping_preparation:prepared,...f,source_review:contextReview(checked)});
    assert.equal(assembled.event_account.events.filter(e=>e.context.some(c=>c.record_ref.record_id===id('candidate',5))).length,2);
    assert.equal(assembled.event_account.events.flatMap(e=>e.members).filter(m=>m.record_ref.record_id===id('candidate',5)).length,1);
  }
});
