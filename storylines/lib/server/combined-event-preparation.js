'use strict';

const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {hasDedicatedMeetingPolicy,hasDedicatedMeetingOwner}=require('../storylines/meeting-reference-policy');

const SCHEMA='storylines-combined-event-preparation/1.0.0';
const ANCHORS=new Set(['meeting.occurrence','bid.proposal','adviser.engagement']);
const clone=value=>structuredClone(value);
function references(value,path='',found=[]) {
  if(!value||typeof value!=='object')return found;
  if(['CANDIDATE','SOURCE_ANCHOR'].includes(value.kind)){found.push({field_path:path,reference:value});return found;}
  for(const [key,item] of Object.entries(value))references(item,path?`${path}.${key}`:key,found);
  return found;
}
function held(row) {
  return row.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state);
}

function prepareCombinedEvents({fact_account:facts,source_account:source,draft_correction_input=null}) {
  if(draft_correction_input!==null)draft_correction_input=require('./draft-correction-selection').createDraftCorrectionContext(draft_correction_input);
  const resolve=draft_correction_input===null&&!hasDedicatedMeetingPolicy(facts)
    ?null:createSelectedReferenceResolver(facts,{draft_correction_input});
  const build=events=>createCombinedEventAccount({fact_account:facts,source_account:source,
    event_draft:{fact_account_id:facts.account_id,events},draft_correction_input});
  const rows=[...facts.records].sort((a,b)=>a.record_ref.record_id.localeCompare(b.record_ref.record_id));
  const byId=new Map(rows.map(row=>[row.record_ref.record_id,row]));
  const select=row=>({record_ref:clone(row.record_ref),evidence_span_ids:[...row.selected_evidence_span_ids].sort()});
  const requiredMeetings=new Map();
  for(const member of rows.filter(row=>row.record_ref.concept_id==='process.material_event'
    &&row.record.value.occurrence_scope==='MEETING_DETAIL'&&!held(row))) {
    const ref=member.record.value.meeting_reference,resolved=ref&&resolve?.(ref,'meeting.occurrence');
    const targets=rows.filter(row=>row.record_ref.concept_id==='meeting.occurrence'&&!held(row)
      &&ref?.concept_id==='meeting.occurrence'&&row.selected_evidence_span_ids.includes(ref.evidence_span_id)
      &&(resolve?resolved?.state==='RESOLVED'&&row.record_ref.record_id===resolved.record_ref.record_id
        :ref.kind==='CANDIDATE'?row.record_ref.record_id===ref.candidate_id:ref.kind==='SOURCE_ANCHOR'));
    if(targets.length!==1)throw Error('COMBINED_EVENT_PREPARATION_REQUIRED_MEETING_UNRESOLVED');
    const target=targets[0],id=target.record_ref.record_id;
    if(!requiredMeetings.has(id))requiredMeetings.set(id,{anchor:select(target),members:[],context:[],claims:[]});
    requiredMeetings.get(id).members.push(select(member));
  }
  // Intermediate probes must keep mandatory meeting details assigned; the final account still validates the complete draft.
  const check=events=>{
    if(!requiredMeetings.size)return build(events);
    const assigned=new Set(events.flatMap(event=>[event.anchor,...event.members].map(row=>row.record_ref.record_id)));
    const completed=clone(events);
    for(const required of requiredMeetings.values()) {
      const members=required.members.filter(row=>!assigned.has(row.record_ref.record_id));
      if(!members.length)continue;
      const existing=completed.find(event=>event.anchor.record_ref.record_id===required.anchor.record_ref.record_id);
      if(existing)existing.members.push(...members);
      else completed.push({...clone(required),members});
    }
    return build(completed);
  };
  check([]);
  const anchors=rows.filter(row=>ANCHORS.has(row.record_ref.concept_id)&&!held(row));
  const anchorById=new Map(anchors.map(row=>[row.record_ref.record_id,row]));
  const excludedAnchors=new Map(),blockedMembers=new Map(),proposals=[],candidateEdges=new Map();
  const anchorOccurrences=new Map();
  for(const row of anchors) {
    const occurrence=row.record_ref.occurrence_id;
    anchorOccurrences.set(occurrence,[...(anchorOccurrences.get(occurrence)||[]),row.record_ref.record_id]);
  }
  for(const ids of anchorOccurrences.values())if(ids.length>1)for(const id of ids)excludedAnchors.set(id,'AMBIGUOUS_ANCHOR_OCCURRENCE');

  for(const member of rows) {
    const id=member.record_ref.record_id,ownership=[],relatedMeetings=[];
    for(const item of references(member.record.value)) {
      const ref=item.reference;
      const resolved=resolve?.(ref,ref.concept_id);
      const matching=resolve?rows.filter(row=>resolved.state==='RESOLVED'&&row.record_ref.record_id===resolved.record_ref.record_id):rows.filter(row=>row.record_ref.concept_id===ref.concept_id
        &&row.selected_evidence_span_ids.includes(ref.evidence_span_id)
        &&(ref.kind==='SOURCE_ANCHOR'||row.record_ref.record_id===ref.candidate_id));
      const meeting=item.field_path==='meeting_reference'&&ref.concept_id==='meeting.occurrence';
      const revised=member.record_ref.concept_id==='bid.change'&&item.field_path==='revised_bid_reference';
      const fee=member.record_ref.concept_id==='adviser.fee'&&item.field_path==='engagement_reference';
      const requiredConcept=meeting?'meeting.occurrence':revised?'bid.proposal':fee?'adviser.engagement':null;
      const proposal={member:select(member),field_path:item.field_path,reference:clone(ref),
        candidate_targets:matching.map(select),relation:requiredConcept?'POSSIBLE_TYPED_MEMBERSHIP':'RELATED_REFERENCE_ONLY',
        state:'NEEDS_SOURCE_GROUPING_CHECK',reason:null};
      proposals.push(proposal);
      if(!requiredConcept){
        proposal.reason='RELATED_REFERENCE_DOES_NOT_PROVE_MEMBERSHIP';
        if(ref.concept_id==='meeting.occurrence')relatedMeetings.push(proposal);
        continue;
      }
      ownership.push(proposal);
      if(ref.concept_id!==requiredConcept){proposal.reason='WRONG_TYPED_TARGET_CONCEPT';continue;}
      if(matching.length!==1){proposal.reason=matching.length?'AMBIGUOUS_SELECTED_TARGET':'TARGET_OR_EVIDENCE_NOT_SELECTED';continue;}
      const target=matching[0],targetId=target.record_ref.record_id;
      if(held(member)||held(target)){proposal.reason='FACT_HELD';continue;}
      if(id===targetId){proposal.reason='SELF_REFERENCE';continue;}
      if(excludedAnchors.has(targetId)){proposal.reason=excludedAnchors.get(targetId);continue;}
      try {
        const pair=check([{anchor:select(target),members:[select(member)],context:[],claims:[]}]);
        if(pair.events[0].presentation.membership.state==='HELD'){proposal.reason='MEMBERSHIP_HELD';continue;}
        proposal.reason='EXISTING_TYPED_CONTRACT_PASS';
        proposal.target_record_id=targetId;
      } catch(error) {
        proposal.reason='EXISTING_TYPED_CONTRACT_REJECTED';proposal.validation_error=error.message;
      }
    }
    if(ownership.length) {
      const valid=ownership.filter(row=>row.reason==='EXISTING_TYPED_CONTRACT_PASS');
      const targets=[...new Set(valid.map(row=>row.target_record_id))];
      if(valid.length!==ownership.length||targets.length!==1)blockedMembers.set(id,
        targets.length>1?'CONFLICTING_TYPED_OWNERSHIP':'UNRESOLVED_TYPED_MEMBERSHIP');
      else if(!hasDedicatedMeetingOwner(facts,member.record)&&valid.some(row=>row.reference.concept_id==='meeting.occurrence')&&relatedMeetings.some(row=>
        row.candidate_targets.length!==1||row.candidate_targets[0].record_ref.record_id!==targets[0]))
        blockedMembers.set(id,'UNRESOLVED_RELATED_MEETING_CONTEXT');
      else candidateEdges.set(id,{anchor_id:targets[0],proposals:valid});
    }
  }

  // The event interface has one owner, not nested ownership. Do not choose between competing roles.
  for(const [id] of candidateEdges)if(anchorById.has(id))excludedAnchors.set(id,'ANCHOR_MEMBER_ROLE_CONFLICT');
  for(const [id,edge] of candidateEdges) {
    if(excludedAnchors.has(id)||excludedAnchors.has(edge.anchor_id)) {
      blockedMembers.set(id,'ANCHOR_MEMBER_ROLE_CONFLICT');candidateEdges.delete(id);
    }
  }
  const occurrenceOwners=new Map();
  for(const anchor of anchors)if(!excludedAnchors.has(anchor.record_ref.record_id)) {
    occurrenceOwners.set(anchor.record_ref.occurrence_id,new Set([anchor.record_ref.record_id]));
  }
  for(const [id,edge] of candidateEdges) {
    const occurrence=byId.get(id).record_ref.occurrence_id;
    if(!occurrenceOwners.has(occurrence))occurrenceOwners.set(occurrence,new Set());
    occurrenceOwners.get(occurrence).add(edge.anchor_id);
  }
  for(const [id] of candidateEdges)if(occurrenceOwners.get(byId.get(id).record_ref.occurrence_id).size>1) {
    blockedMembers.set(id,'OCCURRENCE_SHARED_BETWEEN_GROUPS');candidateEdges.delete(id);
  }

  const draft=anchors.filter(row=>!excludedAnchors.has(row.record_ref.record_id)).map(anchor=>({
    anchor:select(anchor),members:[...candidateEdges].filter(([,edge])=>edge.anchor_id===anchor.record_ref.record_id)
      .map(([id])=>select(byId.get(id))),context:[],claims:[]}));
  const event_account=build(draft);
  const owners=new Map(event_account.events.flatMap(event=>event.members.map(member=>[member.record_ref.record_id,event.event_id])));
  const proofs=[];
  for(const [id,edge] of candidateEdges) {
    const body={fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
      anchor:select(byId.get(edge.anchor_id)),member:select(byId.get(id)),
      references:edge.proposals.map(row=>({field_path:row.field_path,reference:row.reference})),validation:'EXISTING_TYPED_CONTRACT_PASS'};
    proofs.push({...body,proof_id:contentId('combined-event-typed-membership-proof',body)});
    for(const proposal of edge.proposals)proposal.state='MECHANICALLY_ASSEMBLED';
  }
  const unresolved=proposals.filter(row=>row.state!=='MECHANICALLY_ASSEMBLED').map(row=>{
    const {target_record_id,...body}=row;
    if(body.reason==='EXISTING_TYPED_CONTRACT_PASS')body.reason=blockedMembers.get(body.member.record_ref.record_id)||'GROUPING_NOT_ASSEMBLED';
    return {...body,proposal_id:contentId('combined-event-unresolved-link',{fact_account_id:facts.account_id,...body})};
  });
  const dispositions=rows.map(row=>({record_ref:clone(row.record_ref),state:held(row)?'HELD':owners.has(row.record_ref.record_id)?'OWNED':'UNASSIGNED',
    event_id:owners.get(row.record_ref.record_id)||null,
    reason:held(row)?'FACT_CHECK_HELD':owners.has(row.record_ref.record_id)?null:
      excludedAnchors.get(row.record_ref.record_id)||blockedMembers.get(row.record_ref.record_id)||'NO_TYPED_MEMBERSHIP_PROOF'}));
  dispositions.push(...facts.held_records.map(row=>({record_ref:clone(row.record_ref),state:'HELD',event_id:null,reason:'FACT_STRUCTURAL_CHECK_HELD'})));
  if(new Set(dispositions.map(row=>row.record_ref.record_id)).size!==dispositions.length
    ||owners.size!==dispositions.filter(row=>row.state==='OWNED').length)throw Error('COMBINED_EVENT_PREPARATION_ACCOUNTING_INVALID');
  const body={schema:SCHEMA,fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    method:'SELECTED_TYPED_REFERENCES_ONLY',event_account,typed_membership_proofs:proofs,unresolved_links:unresolved,
    record_dispositions:dispositions,coverage:{selected_record_count:dispositions.length,
      owned_record_count:dispositions.filter(row=>row.state==='OWNED').length,
      unassigned_record_count:dispositions.filter(row=>row.state==='UNASSIGNED').length,
      held_record_count:dispositions.filter(row=>row.state==='HELD').length,
      event_count:event_account.events.length,multi_record_event_count:event_account.events.filter(row=>row.members.length>1).length},
    limits:['Only meeting, proposal and adviser-engagement anchors are prepared. Other records remain unassigned.',
      'Typed membership passing the existing contract is not an independent source-meaning assessment.',
      'Related references do not prove event membership. No context or display claims are automatically attached.'],
    semantic_grouping_check:'NOT_RUN',provider_calls:0,human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,preparation_id:contentId('combined-event-preparation',body)};
}

module.exports={SCHEMA,prepareCombinedEvents};
