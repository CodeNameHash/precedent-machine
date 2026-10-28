'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount,SELECTED_BID_REFERENCE_POLICY}=require('../lib/server/combined-event-account');
const {createSelectedReferenceResolver}=require('../lib/storylines/selected-reference-resolver');
const {VERIFIED_MEETING_REFERENCE_POLICY,MEETING_REFERENCE_POLICY,resolveMeetingOwnerReferences}=require('../lib/storylines/meeting-reference-policy');
const base=path.resolve(__dirname,'../.extract-runs/taleo-grouping-prepared-20261019-v2');
const available=fs.existsSync(path.join(base,'basis.json'));
function inputs(){const basis=JSON.parse(fs.readFileSync(path.join(base,'basis.json')));return {facts:basis.fact_account,source:basis.source_account};}
function selection(row){return {record_ref:structuredClone(row.record_ref),evidence_span_ids:[...row.selected_evidence_span_ids]};}
function meetingInput(facts,source,child){
  const resolved=createSelectedReferenceResolver(facts)(child.record.value.meeting_reference,'meeting.occurrence');
  assert.equal(resolved.state,'RESOLVED');
  const owner=facts.records.find(row=>row.record_ref.record_id===resolved.record_ref.record_id);
  const evidence=facts.evidence_catalog.find(row=>row.evidence_span_id===child.selected_evidence_span_ids[0]);
  return {fact_account:facts,source_account:source,event_draft:{fact_account_id:facts.account_id,events:[{
    anchor:selection(owner),members:[selection(child)],context:[],claims:[]}]},meeting_anchors:{
    schema:'storylines-reading-meeting-anchors/1.2.0',ordinary_chronological_account_id:facts.source_account_id,
    analysis_snapshot_id:facts.source_binding.analysis_snapshot_id,source_links:[],anchors:[{
      child_occurrence_id:child.record_ref.occurrence_id,meeting_occurrence_id:owner.record_ref.occurrence_id,
      child_candidate_id:child.record_ref.record_id,meeting_candidate_id:owner.record_ref.record_id,
      document_id:evidence.document_id,source_unit_id:evidence.source_unit_id,
      child_evidence_span_id:evidence.evidence_span_id,meeting_evidence_span_id:resolved.evidence.evidence_span_id,
      basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null,meeting_reference_policy:VERIFIED_MEETING_REFERENCE_POLICY}]}};
}
test('actual five-field meeting reference uses selected evidence and leaves legacy policy unchanged',{skip:!available},()=>{
  const {facts,source}=inputs(),child=facts.records.find(row=>row.record.concept_id==='meeting.attendance');
  const before=structuredClone({facts,source}),input=meetingInput(facts,source,child),account=createCombinedEventAccount(input);
  assert.equal(account.events[0].members.length,2);
  assert.equal(account.events[0].presentation.membership.state,'DRAFT');
  assert.deepEqual({facts,source},before);
  for(const key of ['document_id','source_unit_id']){
    const changed=structuredClone(input);changed.meeting_anchors.anchors[0][key]=key==='document_id'?'2'.repeat(64):'source-unit:'+'2'.repeat(64);
    assert.throws(()=>createCombinedEventAccount(changed),/READING_DISPLAY_GROUPS/);
  }
  const legacy=resolveMeetingOwnerReferences(child.record.value,MEETING_REFERENCE_POLICY,[]);
  assert.equal(legacy.conflict,true);
  const foreign=structuredClone(input);foreign.event_draft.events[0].members[0].evidence_span_ids=[facts.evidence_catalog
    .find(row=>!child.selected_evidence_span_ids.includes(row.evidence_span_id)).evidence_span_id];
  assert.throws(()=>createCombinedEventAccount(foreign),/EVIDENCE_OUTSIDE_FACT/);
  const held=structuredClone(input),row=held.fact_account.records.find(row=>row.record_ref.record_id===child.record_ref.record_id);
  row.checks.model.state='UNRESOLVED';delete held.fact_account.account_id;
  held.fact_account.account_id=contentId('combined-fact-account',held.fact_account);held.event_draft.fact_account_id=held.fact_account.account_id;
  assert.throws(()=>createCombinedEventAccount(held),/SELECTED_RECORD_HELD/);
});
test('actual five-field revised-bid reference is separate opt-in and cannot target prior proposal',{skip:!available},()=>{
  const {facts,source}=inputs(),child=facts.records.find(row=>row.record.concept_id==='bid.change'
    &&row.record.value.revised_bid_reference?.kind==='SOURCE_ANCHOR');
  const resolved=createSelectedReferenceResolver(facts)(child.record.value.revised_bid_reference,'bid.proposal');
  assert.equal(resolved.state,'RESOLVED');
  const owner=facts.records.find(row=>row.record_ref.record_id===resolved.record_ref.record_id);
  const input={fact_account:facts,source_account:source,event_draft:{fact_account_id:facts.account_id,events:[{
    anchor:selection(owner),members:[selection(child)],context:[],claims:[]}]}};
  assert.throws(()=>createCombinedEventAccount(input),/MEMBERSHIP_TYPED_TARGET_INVALID/);
  input.selected_bid_reference_policy=SELECTED_BID_REFERENCE_POLICY;
  assert.equal(createCombinedEventAccount(input).events[0].members.length,2);
  const prior=facts.records.find(row=>row.record_ref.record_id===child.record.value.prior_bid_reference?.candidate_id);
  if(prior){input.event_draft.events[0].anchor=selection(prior);
    assert.throws(()=>createCombinedEventAccount(input),/MEMBERSHIP_(TYPED_TARGET_INVALID|DATE_CONFLICT)/);}
});
