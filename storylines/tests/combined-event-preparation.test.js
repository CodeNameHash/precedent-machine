'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareCombinedEvents}=require('../lib/server/combined-event-preparation');
const id=(kind,n)=>`${kind}:${n.toString(16).padStart(64,'0')}`;
const reference=(n,concept='meeting.occurrence')=>({kind:'CANDIDATE',candidate_id:id('candidate',n),concept_id:concept,evidence_span_id:id('evidence-span',n)});
test('omitted correction input preserves preparation bytes and unverified correction input refuses',()=>{
  const f=fixture([{concept:'meeting.occurrence',value:{meeting_date:'2025-08-12'}}]);
  assert.deepEqual(prepareCombinedEvents(f),prepareCombinedEvents({...f,draft_correction_input:null}));
  assert.throws(()=>prepareCombinedEvents({...f,draft_correction_input:{}}));
});
function fixture(specs) {
  const rows=specs.map((spec,i)=>{
    const ref={occurrence_id:id('occurrence',spec.occurrence||i+1),concept_id:spec.concept,record_kind:'DRAFT_PROPOSAL',
      record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1)};
    return {record_ref:ref,record:{...ref,value:spec.value||{},evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},
      selected_evidence_span_ids:[id('evidence-span',i+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  const occurrences=new Map();rows.forEach((row,i)=>{
    const occurrence=row.record_ref.occurrence_id;
    if(!occurrences.has(occurrence))occurrences.set(occurrence,{occurrence_id:occurrence,timing:{state:'EXACT_DATE',sort_key:specs[i].date||'2025-08-13'},records:[]});
    occurrences.get(occurrence).records.push(row.record);
  });
  const source={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:rows.length,occurrence_count:occurrences.size,dated_occurrences:[...occurrences.values()],uncertain_occurrences:[]};
  const facts={schema:'storylines-combined-fact-account/1.0.0',source_binding:{analysis_snapshot_id:source.analysis_snapshot_id},records:rows,held_records:[],
    evidence_catalog:rows.map((row,i)=>({evidence_span_id:id('evidence-span',i+1),quotation:'Same date and quotation do not establish ownership.'})),coverage:{source_examination:'NOT_ESTABLISHED'}};
  return rebind({fact_account:facts,source_account:source});
}
function rebind(f) {
  f.fact_account.source_account_id=contentId('ordinary-chronological-account',f.source_account);
  delete f.fact_account.account_id;f.fact_account.account_id=contentId('combined-fact-account',f.fact_account);return f;
}
const state=(result,n)=>result.record_dispositions.find(row=>row.record_ref.record_id===id('candidate',n));

test('unambiguous typed meeting members assemble through the existing contract without claims or invented review',()=>{
  const f=fixture([{concept:'meeting.occurrence'},{concept:'meeting.attendance',value:{meeting_reference:reference(1)}},
    {concept:'governance.decision',value:{meeting_reference:reference(1)}},
    {concept:'adviser.advice',value:{meeting_reference:reference(1)}},{concept:'governance.decision',value:{decision_action:'Same date, no meeting proof.'}}]);
  const before=JSON.stringify(f),result=prepareCombinedEvents(f);
  assert.equal(JSON.stringify(f),before);assert.equal(result.event_account.events.length,1);
  assert.equal(result.event_account.events[0].members.length,4);assert.equal(result.typed_membership_proofs.length,3);
  assert.equal(state(result,5).state,'UNASSIGNED');assert.equal(result.event_account.events[0].claims.length,0);
  assert.equal(result.event_account.events[0].membership_checks.model.state,'NOT_CHECKED');
  assert.equal(result.semantic_grouping_check,'NOT_RUN');assert.equal(result.provider_calls,0);assert.equal(result.fact_acceptance,false);
});
test('only revised proposal and engagement-fee references prove non-meeting ownership',()=>{
  const f=fixture([{concept:'bid.proposal'},{concept:'bid.proposal'},
    {concept:'bid.change',value:{prior_bid_reference:reference(1,'bid.proposal'),revised_bid_reference:reference(2,'bid.proposal')}},
    {concept:'adviser.engagement'},{concept:'adviser.fee',value:{engagement_reference:reference(4,'adviser.engagement')}},
    {concept:'process.material_event',value:{related_event_references:[reference(2,'bid.proposal')]}}]);
  const result=prepareCombinedEvents(f);
  assert.equal(state(result,3).event_id,id('occurrence',2));assert.equal(state(result,5).event_id,id('occurrence',4));
  assert.equal(state(result,6).state,'UNASSIGNED');
  assert(result.unresolved_links.some(row=>row.field_path==='prior_bid_reference'&&row.reason==='RELATED_REFERENCE_DOES_NOT_PROVE_MEMBERSHIP'));
  assert(result.event_account.events.every(event=>event.context.length===0));
});
test('historical target evidence and a missing second meeting reference cannot be treated as unambiguous',()=>{
  const f=fixture([{concept:'meeting.occurrence'},
    {concept:'governance.decision',value:{meeting_reference:reference(1),related_event_references:[reference(99)]}}]);
  let result=prepareCombinedEvents(f);assert.equal(state(result,2).state,'UNASSIGNED');
  const g=fixture([{concept:'meeting.occurrence'},{concept:'meeting.attendance',value:{meeting_reference:{...reference(1),evidence_span_id:id('evidence-span',99)}}}]);
  g.fact_account.records[0].record.evidence_span_ids.push(id('evidence-span',99));rebind(g);
  result=prepareCombinedEvents(g);assert.equal(state(result,2).state,'UNASSIGNED');
  assert(result.unresolved_links.some(row=>row.reason==='TARGET_OR_EVIDENCE_NOT_SELECTED'));
});
test('ambiguous source anchors remain unresolved even when the referenced quotation is shared',()=>{
  const f=fixture([{concept:'meeting.occurrence'},{concept:'meeting.occurrence'},
    {concept:'meeting.attendance',value:{meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',1)}}}]);
  f.fact_account.records[1].selected_evidence_span_ids=[id('evidence-span',1)];f.fact_account.records[1].record.evidence_span_ids=[id('evidence-span',1)];rebind(f);
  const result=prepareCombinedEvents(f);assert.equal(state(result,3).state,'UNASSIGNED');
  assert.equal(result.unresolved_links[0].reason,'AMBIGUOUS_SELECTED_TARGET');assert.equal(result.unresolved_links[0].candidate_targets.length,2);
});
test('outside-meeting wording and conflicting dates fail the existing membership validator',()=>{
  for(const spec of [{date:'2025-08-14',value:{meeting_reference:reference(1)}},
    {value:{meeting_reference:reference(1),relative_time:'After the Board meeting'}}]) {
    const result=prepareCombinedEvents(fixture([{concept:'meeting.occurrence'},{concept:'adviser.advice',...spec}]));
    assert.equal(state(result,2).state,'UNASSIGNED');assert.equal(result.unresolved_links[0].reason,'EXISTING_TYPED_CONTRACT_REJECTED');
  }
});
test('model-held facts and structurally-held facts are separately accounted for; human acceptance does not override the hold',()=>{
  const f=fixture([{concept:'meeting.occurrence'},{concept:'meeting.attendance',value:{meeting_reference:reference(1)}},{concept:'process.material_event'}]);
  f.fact_account.records[1].checks.model={state:'CONFLICTING'};f.fact_account.records[1].checks.human={state:'ACCEPTED'};
  const failed=f.fact_account.records.pop();f.fact_account.held_records=[{record_ref:failed.record_ref,checks:{structural:{state:'FAIL'}}}];rebind(f);
  const result=prepareCombinedEvents(f);assert.equal(state(result,2).state,'HELD');assert.equal(state(result,3).state,'HELD');
  assert.deepEqual(result.coverage,{selected_record_count:3,owned_record_count:1,unassigned_record_count:0,held_record_count:2,event_count:1,multi_record_event_count:0});
});
test('two typed meetings remain separate and a shared occurrence cannot be assigned by input order',()=>{
  const f=fixture([{concept:'meeting.occurrence'},{concept:'meeting.occurrence'},
    {concept:'governance.decision',occurrence:3,value:{meeting_reference:reference(1)}},
    {concept:'governance.decision',occurrence:3,value:{meeting_reference:reference(2)}}]);
  let result=prepareCombinedEvents(f);assert.equal(result.event_account.events.length,2);
  for(const n of [3,4])assert.equal(state(result,n).reason,'OCCURRENCE_SHARED_BETWEEN_GROUPS');
  f.fact_account.records.reverse();rebind(f);const reversed=prepareCombinedEvents(f);
  assert.deepEqual(reversed.record_dispositions,result.record_dispositions);
});
test('shared NDA terms and later communications stay unassigned, not copied into signings or meetings',()=>{
  const f=fixture([{concept:'process.signing'},{concept:'process.signing'},
    {concept:'process.material_event',value:{related_event_references:[reference(1,'process.signing'),reference(2,'process.signing')]}},
    {concept:'meeting.occurrence'},{concept:'contact.event',value:{related_event_references:[reference(4)],relative_time:'After the Board meeting'}}]);
  const result=prepareCombinedEvents(f);assert.equal(result.coverage.owned_record_count,1);assert.equal(result.coverage.unassigned_record_count,4);
  assert.equal(result.event_account.events[0].members.length,1);assert.equal(result.unresolved_links.length,3);
});
test('September 12 VDR access is not a meeting member merely because its generic related reference points to that meeting',()=>{
  const f=fixture([{concept:'meeting.occurrence',date:'2025-09-12',value:{meeting_date:'2025-09-12'}},
    {concept:'process.material_event',date:'2025-09-12',value:{event_date:'2025-09-12',relative_time:null,
      description:'Party 3 was granted access to Metsera’s virtual data room.',related_event_references:[reference(1)]}},
    {concept:'governance.decision',value:{decision_action:'A decision related to the meeting.',related_event_references:[reference(1)]}}]);
  f.fact_account.evidence_catalog[1].quotation='On September 12, 2025, members of Metsera management met with members of Party 3 management to discuss a potential transaction, and Party 3 was granted access to Metsera’s virtual data room.';
  rebind(f);
  const result=prepareCombinedEvents(f);
  assert.equal(result.event_account.events[0].members.length,1);
  for(const n of [2,3])assert.equal(state(result,n).state,'UNASSIGNED');
  assert(result.unresolved_links.every(row=>row.reason==='RELATED_REFERENCE_DOES_NOT_PROVE_MEMBERSHIP'));
});
test('duplicate anchor occurrences and nested owner roles are left unresolved rather than arbitrarily selected',()=>{
  const f=fixture([{concept:'meeting.occurrence',occurrence:1},{concept:'meeting.occurrence',occurrence:1}]);
  assert.equal(prepareCombinedEvents(f).coverage.owned_record_count,0);
  const g=fixture([{concept:'meeting.occurrence'},{concept:'adviser.engagement',value:{meeting_reference:reference(1)}},
    {concept:'adviser.fee',value:{engagement_reference:reference(2,'adviser.engagement')}}]);
  const result=prepareCombinedEvents(g);assert.equal(state(result,2).state,'UNASSIGNED');assert.equal(state(result,3).state,'UNASSIGNED');
  assert.equal(result.event_account.events[0].members.length,1);
});
test('changed selected revisions change proof identities and stale account bodies are rejected',()=>{
  const f=fixture([{concept:'meeting.occurrence'},{concept:'meeting.attendance',value:{meeting_reference:reference(1)}}]);
  const before=prepareCombinedEvents(f);f.fact_account.records[1].record_ref.selected_revision_id=id('revision',99);
  f.fact_account.records[1].record.selected_revision_id=id('revision',99);
  assert.throws(()=>prepareCombinedEvents(f),/FACT_ACCOUNT_INVALID/);rebind(f);
  const after=prepareCombinedEvents(f);assert.notEqual(before.typed_membership_proofs[0].proof_id,after.typed_membership_proofs[0].proof_id);
});
test('unique selected source-anchor references work for meetings and engagement fees',()=>{
  const f=fixture([{concept:'meeting.occurrence'},
    {concept:'meeting.attendance',value:{meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',evidence_span_id:id('evidence-span',1)}}},
    {concept:'adviser.engagement'},
    {concept:'adviser.fee',value:{engagement_reference:{kind:'SOURCE_ANCHOR',concept_id:'adviser.engagement',evidence_span_id:id('evidence-span',3)}}}]);
  const result=prepareCombinedEvents(f);assert.equal(result.coverage.owned_record_count,4);assert.equal(result.typed_membership_proofs.length,2);
});
test('the comparison distinguishes reproduced ownership from unresolved context and rejects stale comparison references',()=>{
  const {comparePreparedEvents}=require('../scripts/experiments/compare-metsera-event-preparation.cjs');
  const f=fixture([{concept:'meeting.occurrence'},{concept:'meeting.attendance',value:{meeting_reference:reference(1)}},{concept:'contact.event'}]);
  const preparation=prepareCombinedEvents(f),proposed=structuredClone(preparation.event_account);
  let report=comparePreparedEvents({preparation,fact_account:f.fact_account,proposed_event_account:proposed});
  assert.equal(report.full_membership_reproduced_count,1);
  const row=f.fact_account.records[2];proposed.events[0].context=[{record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids}];
  const reseal=()=>{delete proposed.event_account_id;proposed.event_account_id=contentId('combined-event-account',proposed);};reseal();
  report=comparePreparedEvents({preparation,fact_account:f.fact_account,proposed_event_account:proposed});
  assert.equal(report.ownership_reproduced_count,1);assert.equal(report.full_membership_reproduced_count,0);
  assert.equal(report.groups[0].status,'OWNERSHIP_REPRODUCED_CONTEXT_PENDING');
  proposed.events[0].context[0].record_ref={...row.record_ref,selected_revision_id:id('revision',99)};reseal();
  assert.throws(()=>comparePreparedEvents({preparation,fact_account:f.fact_account,proposed_event_account:proposed}),/SELECTED_REFERENCE_INVALID/);
});
