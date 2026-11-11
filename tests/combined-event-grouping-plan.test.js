'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareCombinedGroupingPlan,approveOversizeSourceComponents}=require('../lib/server/combined-event-grouping-plan');
const id=(kind,n)=>`${kind}:${n.toString(16).padStart(64,'0')}`;
const reference=(n,concept)=>({kind:'CANDIDATE',candidate_id:id('candidate',n),concept_id:concept,evidence_span_id:id('evidence-span',n)});
test('omitted correction input preserves grouping plan bytes and unverified correction input refuses',()=>{
  const f=fixture();
  assert.deepEqual(prepareCombinedGroupingPlan(f),prepareCombinedGroupingPlan({...f,draft_correction_input:null}));
  assert.throws(()=>prepareCombinedGroupingPlan({...f,draft_correction_input:{}}));
});
function fixture() {
  const specs=[['bid.proposal',0,{proposal_label:'August 11 Pfizer Proposal'},'Pfizer made the August 11 Pfizer Proposal.'],
    ['meeting.occurrence',1,{meeting_date:'2025-08-12'},'The Board held a meeting.'],
    ['meeting.attendance',1,{meeting_reference:reference(2,'meeting.occurrence')},'Management attended the Board meeting.'],
    ['bid.collective_offer_label',2,{label:'August 11 Proposals',member_bid_references:[reference(5,'bid.proposal')]},'Together with the August 11 Pfizer Proposal, the August 11 Proposals.'],
    ['bid.proposal',2,{proposal_label:'August 11 Party 2 Proposal'},'Party 2 made its proposal.']];
  const rows=specs.map(([concept,,value],i)=>{
    const ref={record_id:id('candidate',i+1),concept_id:concept,record_kind:'DRAFT_PROPOSAL',occurrence_id:id('occurrence',i+1),selected_revision_id:id('revision',i+1)};
    return {record_ref:ref,record:{...ref,value,evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},selected_evidence_span_ids:[id('evidence-span',i+1)],
      checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  const units=[0,1,2,3].map(index=>({index,source_unit_id:id('source-unit',index+1),text:specs.filter(s=>s[1]===index).map(s=>s[3]).join(' ')||'Additional Background passage without selected records.'}));
  const source={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),
    record_count:rows.length,occurrence_count:rows.length,dated_occurrences:rows.map(r=>({occurrence_id:r.record_ref.occurrence_id,timing:{state:'EXACT_DATE',sort_key:'2025-08-12'},records:[r.record]})),uncertain_occurrences:[]};
  const facts={schema:'storylines-combined-fact-account/1.0.0',source_binding:{analysis_snapshot_id:source.analysis_snapshot_id,background_range:{source_unit_ids:units.map(u=>u.source_unit_id)}},
    records:rows,held_records:[],evidence_catalog:specs.map((s,i)=>({evidence_span_id:id('evidence-span',i+1),source_unit_id:units[s[1]].source_unit_id,quotation:s[3]})),coverage:{source_examination:'NOT_ESTABLISHED'}};
  facts.source_account_id=contentId('ordinary-chronological-account',source);facts.account_id=contentId('combined-fact-account',facts);
  return {fact_account:facts,source_account:source,source_units:units,record_origins:rows.map((r,i)=>({record_ref:r.record_ref,source_unit_id:units[specs[i][1]].source_unit_id})),
    structural_groups:units.map((u,i)=>({structural_group_id:id('structural-group',i+1),members:[{source_unit_id:u.source_unit_id}]})),
    unresolved_references:[{unresolved_reference_id:id('unresolved-reference',1),related_candidate_id:id('candidate',4),source_unit_id:units[2].source_unit_id,
      evidence_span_id:id('evidence-span',4),evidence:{quotation:specs[3][3]},reference_text:'August 11 Pfizer Proposal, the other member, is owned by an earlier group.',state:'UNRESOLVED'}],
    source_outline:{events:[{id:'s1',source_units:[0,2],summary:'DO_NOT_SEND_THE_OUTLINE_ANSWER'},{id:'s2',source_units:[2]}]},
    limits:{max_owned_source_units:1,max_owned_records:3,max_model_request_bytes:50000}};
}
test('all records and Background passages receive exactly one review packet without inferring event ownership',()=>{
  const f=fixture(),before=JSON.stringify(f),p=prepareCombinedGroupingPlan(f);
  assert.equal(JSON.stringify(f),before);assert.equal(p.packets.length,4);assert.equal(p.coverage.source_unit_count,4);
  assert.equal(new Set(p.packets.flatMap(p=>p.input.owned_record_ids)).size,5);
  assert.equal(p.coverage.owned_record_count,4);assert.equal(p.coverage.unassigned_record_count,1);
  assert(p.packets.every(p=>p.state==='PREPARED_NOT_AUTHORISED'));assert.equal(p.provider_calls,0);
});
test('larger bounded packets preserve every source and selected record exactly once',()=>{
  const f=fixture(),p=prepareCombinedGroupingPlan({...f,limits:{max_owned_source_units:24,max_owned_records:64,max_model_request_bytes:120000}});
  assert.equal(p.packets.length,1);
  assert.deepEqual(p.packets[0].owned_source_indices,[0,1,2,3]);
  assert.equal(new Set(p.packets[0].input.owned_record_ids).size,5);
  assert(p.packets.every(row=>row.model_input_bytes<=120000&&row.owned_record_count<=64&&row.owned_source_indices.length<=24));
  assert.equal(p.coverage.blocked_packet_count,0);
});
test('outline spans expand full source context but their prose and suggested grouping never enter a packet',()=>{
  const p=prepareCombinedGroupingPlan(fixture());
  assert(p.packets[0].input.source_units.some(u=>u.index===2));
  assert(p.packets[2].input.source_units.some(u=>u.index===0));
  assert(p.packets[0].input.context_only_record_ids.includes(id('candidate',4)));
  for(const packet of p.packets)assert(!JSON.stringify(packet.input).includes('DO_NOT_SEND_THE_OUTLINE_ANSWER'));
  assert(p.diagnostics.outline_events.every(e=>e.relationship_state==='SOURCE_OVERLAP_ONLY_NOT_IDENTITY'));
});
test('contiguous source-led spans stay in one review component without being declared one event',()=>{
  const f=fixture();f.source_outline.events[0].source_units=[0,1];
  const p=prepareCombinedGroupingPlan(f);assert.equal(p.coverage.source_component_count,3);
  assert.equal(p.coverage.structural_component_count,4);assert.deepEqual(p.packets[0].owned_source_indices,[0,1]);
  assert.equal(p.packets[0].input.events,undefined);assert.equal(p.packets[0].input.memberships,undefined);
});
test('partial collective member lists carry exact unresolved reference and target candidate without a silent correction',()=>{
  const p=prepareCombinedGroupingPlan(fixture()),packet=p.packets.find(p=>p.owned_source_indices.includes(2));
  const collective=packet.input.records.find(r=>r.record_ref.record_id===id('candidate',4));
  assert.equal(collective.value.member_bid_references.length,1);assert.equal(collective.reference_completeness,'RECORDED_UNRESOLVED_NOT_COMPLETE');
  assert(packet.input.context_only_record_ids.includes(id('candidate',1)));
  assert.equal(packet.input.unresolved_references[0].reference_list_complete,false);
  assert.equal(p.coverage.recorded_unresolved_reference_count,1);assert.equal(p.coverage.records_with_unresolved_references,1);
});
test('generic related references do not merge independent source components',()=>{
  const p=prepareCombinedGroupingPlan(fixture());assert.equal(p.coverage.source_component_count,4);
  assert.deepEqual(p.packets.find(p=>p.owned_source_indices.includes(2)).owned_source_indices,[2]);
});
test('complete structural fragments stay together even when an input cap cannot fit them',()=>{
  const f=fixture();f.structural_groups=[{structural_group_id:id('structural-group',1),members:f.source_units.slice(0,2).map(u=>({source_unit_id:u.source_unit_id}))},...f.structural_groups.slice(2)];
  const p=prepareCombinedGroupingPlan(f);assert.deepEqual(p.packets[0].owned_source_indices,[0,1]);
  assert.equal(p.packets[0].state,'BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT');
});
test('source identity, selected revision and original selected quotation are strict dependencies',()=>{
  for(const mutate of [f=>f.record_origins[0].record_ref={...f.record_origins[0].record_ref,selected_revision_id:'stale'},
    f=>f.source_units[0].text='Different source.',f=>f.source_units[0].source_unit_id=id('source-unit',99),f=>f.record_origins.pop()]) {
    const f=fixture();mutate(f);assert.throws(()=>prepareCombinedGroupingPlan(f));
  }
});
test('historical unresolved evidence remains labelled for reassessment, not silently treated as a current repair',()=>{
  const f=fixture();f.unresolved_references[0].evidence_span_id=id('evidence-span',99);
  const p=prepareCombinedGroupingPlan(f),issue=p.packets.flatMap(p=>p.input.unresolved_references)[0];
  assert.equal(issue.current_selected_evidence,false);assert.equal(issue.state,'RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK');
});
test('unbound original issues reach their owned source packet without inventing a record owner',()=>{
  const f=fixture();f.unresolved_references[0].related_candidate_id=null;
  const p=prepareCombinedGroupingPlan(f),owned=p.packets.find(p=>p.owned_source_indices.includes(2));
  assert.equal(owned.input.unbound_reference_issues[0].related_record_ref,null);
  assert.equal(owned.input.unbound_reference_issues[0].role,'OWNED_SOURCE_ISSUE_FOR_REVIEW');
  assert.equal(p.coverage.unbound_unresolved_reference_count,1);
  assert.equal(p.packets.flatMap(p=>p.input.unbound_reference_issues).filter(i=>i.role==='OWNED_SOURCE_ISSUE_FOR_REVIEW').length,1);
});
test('an exact one-source oversize component can be approved without changing packet boundaries',()=>{
  const indices=[51,52,53,54,55,56,57,58,59];
  const packet={state:'BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT',owned_source_indices:indices,
    owned_record_count:11,model_input_bytes:30900};
  packet.packet_id=contentId('combined-grouping-planned-packet',packet);
  const plan={schema:'combined-event-grouping-plan/1',packets:[packet],coverage:{blocked_packet_count:1},
    diagnostics:{outline_events:[{packet_ids:[packet.packet_id]}]}};
  plan.plan_id=contentId('combined-event-grouping-plan',plan);
  const approved=approveOversizeSourceComponents(plan,[indices]);
  assert.equal(approved.packets[0].state,'PREPARED_NOT_AUTHORISED');
  assert.deepEqual(approved.packets[0].owned_source_indices,indices);
  assert.equal(approved.coverage.blocked_packet_count,0);
  assert.equal(approved.diagnostics.outline_events[0].packet_ids[0],approved.packets[0].packet_id);
  assert.notEqual(approved.plan_id,plan.plan_id);
  assert.equal(plan.packets[0].state,'BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT');
});
test('oversize approval rejects broad, inexact, duplicate and unsafe exceptions',()=>{
  const indices=[51,52,53,54,55,56,57,58,59];
  const make=owned=>{const packet={state:'BLOCKED_UNSPLITTABLE_SOURCE_COMPONENT',owned_source_indices:owned,
    owned_record_count:11,model_input_bytes:30900};packet.packet_id=contentId('combined-grouping-planned-packet',packet);
    return {packets:[packet],coverage:{blocked_packet_count:1},diagnostics:{outline_events:[]},plan_id:'old'};};
  assert.throws(()=>approveOversizeSourceComponents(make(indices),[[51,52]]));
  assert.throws(()=>approveOversizeSourceComponents(make(indices),[indices,indices]));
  assert.throws(()=>approveOversizeSourceComponents(make([...indices,60]),[[...indices,60]]));
  const unsafe=make(indices);unsafe.packets[0].owned_record_count=33;
  assert.throws(()=>approveOversizeSourceComponents(unsafe,[indices]));
});
