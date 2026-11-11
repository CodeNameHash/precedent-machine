'use strict';

const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {VERIFIED_MEETING_REFERENCE_POLICY,hasDedicatedMeetingPolicy}=require('../storylines/meeting-reference-policy');
const SELECTED_BID_POLICY='VERIFIED_SELECTED_REVISED_BID_V1';
const {projectOrdinaryReadingDisplayGroups,DISPLAY_GROUP_LIST_SCHEMA}
  =require('../storylines/ordinary-reading-display-groups');

const clone=value=>structuredClone(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error(`COMBINED_EVENT_ACCOUNT_${code}`);};
function assertFactAccount(account) {
  const {account_id,...body}=account||{};
  if(!account_id||account_id!==contentId('combined-fact-account',body))fail('FACT_ACCOUNT_INVALID');
}
function presentationDecision(checks) {
  if(checks.structural!=='PASS')return {state:'HELD',reason:'STRUCTURAL_CHECK_FAILED'};
  if(['CONFLICTING','UNRESOLVED'].includes(checks.model.state)) {
    return {state:'HELD',reason:`MODEL_${checks.model.state}`};
  }
  return {state:checks.model.state==='SUPPORTED'?'MODEL_SUPPORTED':'DRAFT',reason:null};
}

function createCombinedEventAccount({fact_account:facts,source_account:source,event_draft:draft,
  meeting_anchors:anchors=null,assessments=[],membership_links:membershipLinks=[],selected_bid_reference_policy=null,draft_correction_input=null,
  pending_record_ids:pendingIds=[]}) {
  assertFactAccount(facts);
  if(selected_bid_reference_policy!==null&&selected_bid_reference_policy!==SELECTED_BID_POLICY)fail('BID_REFERENCE_POLICY_INVALID');
  const verifiedReferences=draft_correction_input!==null||selected_bid_reference_policy!==null
    ||hasDedicatedMeetingPolicy(facts)
    ||anchors?.anchors?.some(row=>row.meeting_reference_policy===VERIFIED_MEETING_REFERENCE_POLICY);
  const resolveSelected=verifiedReferences?createSelectedReferenceResolver(facts,{draft_correction_input}):null;
  if(contentId('ordinary-chronological-account',source)!==facts.source_account_id)fail('SOURCE_ACCOUNT_MISMATCH');
  if(!exact(draft,['fact_account_id','events'])||draft.fact_account_id!==facts.account_id
    ||!Array.isArray(draft.events)||!Array.isArray(assessments)||!Array.isArray(membershipLinks))fail('DRAFT_BINDING_INVALID');
  const targets=new Set(),owned=new Set(),events=[],groups=[],selectedGroups=[];
  const factByRecord=new Map(facts.records.map(fact=>[fact.record_ref.record_id,fact]));
  if(!Array.isArray(pendingIds)||new Set(pendingIds).size!==pendingIds.length
    ||pendingIds.some(id=>!factByRecord.has(id)))fail('PENDING_RECORD_INVALID');
  const pending=new Set(pendingIds);
  function factPresentationHold(references) {
    for(const reference of references) {
      const state=factByRecord.get(reference.record_ref.record_id).checks.model.state;
      if(['CONFLICTING','UNRESOLVED'].includes(state))return {state:'HELD',reason:`FACT_MODEL_${state}`};
    }
    return null;
  }
  function selection(reference) {
    if(!exact(reference,['record_ref','evidence_span_ids']))fail('REFERENCE_INVALID');
    const fact=factByRecord.get(reference.record_ref?.record_id);
    if(!fact||!isDeepStrictEqual(fact.record_ref,reference.record_ref))fail('RECORD_REFERENCE_INVALID');
    if(!hasSelectedFactEvidence(reference.evidence_span_ids,fact.selected_evidence_span_ids))fail('EVIDENCE_OUTSIDE_FACT');
    if(verifiedReferences&&resolveSelected({kind:'CANDIDATE',candidate_id:fact.record_ref.record_id,
      concept_id:fact.record_ref.concept_id,evidence_span_id:reference.evidence_span_ids[0]},fact.record_ref.concept_id).state!=='RESOLVED')fail('SELECTED_RECORD_HELD');
    return {record_ref:clone(fact.record_ref),evidence_span_ids:[...reference.evidence_span_ids].sort()};
  }
  function checked(targetId) {
    targets.add(targetId);
    return {structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'};
  }
  const links=new Map(),usedLinks=new Set();
  for(const proposed of membershipLinks) {
    if(!exact(proposed,['fact_account_id','anchor','member','relation'])
      ||proposed.fact_account_id!==facts.account_id
      ||!['PROPOSAL_COMPONENT','AGREEMENT_TERM','EVENT_COMPONENT'].includes(proposed.relation))fail('MEMBERSHIP_LINK_INVALID');
    const anchor=selection(proposed.anchor),member=selection(proposed.member);
    if(anchor.record_ref.record_id===member.record_ref.record_id)fail('MEMBERSHIP_LINK_INVALID');
    const body={fact_account_id:facts.account_id,anchor,member,relation:proposed.relation};
    const linkId=contentId('combined-event-membership-link',body);
    const key=`${anchor.record_ref.record_id}\0${member.record_ref.record_id}`;
    if(links.has(key))fail('MEMBERSHIP_LINK_DUPLICATE');
    links.set(key,{link_id:linkId,...body,checks:checked(linkId)});
  }
  const occurrences=new Map([...source.dated_occurrences,...source.uncertain_occurrences]
    .map(occurrence=>[occurrence.occurrence_id,occurrence]));
  function nonMeetingLinks(anchor,members) {
    const concept=anchor.record_ref.concept_id;
    if(concept==='adviser.advice'){
      const owner=factByRecord.get(anchor.record_ref.record_id),value=owner.record.value;
      const eligible=fact=>fact.record_ref.concept_id==='adviser.advice'
        &&fact.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state)
        &&fact.record.value.occurrence_scope==='RECURRING_ACTIVITY'&&fact.record.value.attribution_mode==='JOINT_ATTRIBUTION'
        &&fact.record.value.meeting_reference===null&&['recipient','subject','relative_time','adviser'].every(key=>
          typeof fact.record.value[key]==='string'&&fact.record.value[key].trim())
        &&Array.isArray(fact.record.value.joint_attributors)&&fact.record.value.joint_attributors.length>0
        &&fact.record.value.joint_attributors.every(name=>typeof name==='string'&&name.trim());
      const participants=v=>[v.adviser,...v.joint_attributors].sort();
      const substance=({adviser,joint_attributors,...rest})=>rest;
      if(!eligible(owner))fail('RECURRING_ADVICE_SCOPE_INVALID');
      for(const member of members){
        const fact=factByRecord.get(member.record_ref.record_id),other=fact.record.value;
        if(!eligible(fact)||other.adviser===value.adviser
          ||new Set(participants(value)).size!==participants(value).length
          ||!isDeepStrictEqual(participants(value),participants(other))
          ||!isDeepStrictEqual(substance(value),substance(other))
          ||!anchor.evidence_span_ids.some(span=>member.evidence_span_ids.includes(span)
            &&facts.evidence_catalog.some(row=>row.evidence_span_id===span)))fail('RECURRING_ADVICE_BINDING_INVALID');
      }
    }
    const relation=['bid.proposal','negotiation.event'].includes(concept)?'PROPOSAL_COMPONENT':
      ['process.signing','exclusivity.entered'].includes(concept)?'AGREEMENT_TERM':
        ['process.material_event','process.aggregate_activity','adviser.engagement','adviser.advice','contact.event','process.consideration_calculation','governance.decision','exclusivity.request','exclusivity.proposed_term_change'].includes(concept)?'EVENT_COMPONENT':null;
    if(!relation)fail('NON_MEETING_ANCHOR_NOT_SUPPORTED');
    const used=[];
    for(const member of members) {
      if(['meeting.occurrence','meeting.attendance'].includes(member.record_ref.concept_id))fail('NON_MEETING_MEMBER_INVALID');
      const value=factByRecord.get(member.record_ref.record_id).record.value;
      if(value.meeting_reference!=null
        ||(member.record_ref.concept_id==='governance.decision'
          &&(value.related_event_references||[]).some(reference=>reference.concept_id==='meeting.occurrence'))) {
        fail('MEMBERSHIP_TYPED_TARGET_INVALID');
      }
      const anchorTime=occurrences.get(anchor.record_ref.occurrence_id)?.timing;
      const memberTime=occurrences.get(member.record_ref.occurrence_id)?.timing;
      if(anchorTime?.state==='EXACT_DATE'&&memberTime?.state==='EXACT_DATE'
        &&anchorTime.sort_key!==memberTime.sort_key)fail('MEMBERSHIP_DATE_CONFLICT');
      const field=member.record_ref.concept_id==='bid.change'?'revised_bid_reference':
        member.record_ref.concept_id==='adviser.fee'?'engagement_reference':null;
      const reference=field&&value[field];
      if(reference) {
        if(draft_correction_input!==null) {
          const resolved=resolveSelected(reference,concept);
          if(resolved.state!=='RESOLVED'||resolved.record_ref.record_id!==anchor.record_ref.record_id
            ||!anchor.evidence_span_ids.includes(reference.evidence_span_id))fail('MEMBERSHIP_TYPED_TARGET_INVALID');
          continue;
        }
        if(selected_bid_reference_policy===SELECTED_BID_POLICY&&member.record_ref.concept_id==='bid.change') {
          const resolved=resolveSelected(reference,'bid.proposal');
          if(resolved.state!=='RESOLVED'||resolved.record_ref.record_id!==anchor.record_ref.record_id
            ||!anchor.evidence_span_ids.includes(reference.evidence_span_id))fail('MEMBERSHIP_TYPED_TARGET_INVALID');
          continue;
        }
        const candidate=exact(reference,['kind','candidate_id','concept_id','evidence_span_id'])&&reference.kind==='CANDIDATE';
        const sourceAnchor=exact(reference,['kind','concept_id','evidence_span_id'])&&reference.kind==='SOURCE_ANCHOR';
        const matching=facts.records.filter(fact=>fact.record_ref.concept_id===concept
          &&fact.selected_evidence_span_ids.includes(reference.evidence_span_id)
          &&(sourceAnchor||(candidate&&fact.record_ref.record_id===reference.candidate_id)));
        if((!candidate&&!sourceAnchor)||reference.concept_id!==concept||matching.length!==1
          ||matching[0].record_ref.record_id!==anchor.record_ref.record_id
          ||!anchor.evidence_span_ids.includes(reference.evidence_span_id))fail('MEMBERSHIP_TYPED_TARGET_INVALID');
        continue;
      }
      const link=links.get(`${anchor.record_ref.record_id}\0${member.record_ref.record_id}`);
      if(!link||link.relation!==relation
        ||!hasSelectedFactEvidence(link.anchor.evidence_span_ids,anchor.evidence_span_ids)
        ||!hasSelectedFactEvidence(link.member.evidence_span_ids,member.evidence_span_ids))fail('MEMBERSHIP_PROOF_REQUIRED');
      used.push(link);usedLinks.add(link.link_id);
    }
    return used;
  }
  for(const proposed of draft.events) {
    if(!exact(proposed,['anchor','members','context','claims'])
      ||!Array.isArray(proposed.members)||!Array.isArray(proposed.context)||!Array.isArray(proposed.claims))fail('EVENT_INVALID');
    const anchor=selection(proposed.anchor),members=[anchor,...proposed.members.map(selection)],context=proposed.context.map(selection);
    const ids=members.map(row=>row.record_ref.record_id),contextIds=context.map(row=>row.record_ref.record_id);
    if(new Set(ids).size!==ids.length||ids.some(id=>owned.has(id))
      ||new Set(contextIds).size!==contextIds.length||contextIds.some(id=>ids.includes(id)))fail('MEMBERSHIP_DUPLICATE');
    ids.forEach(id=>owned.add(id));
    const eventId=anchor.record_ref.occurrence_id;
    if(events.some(event=>event.event_id===eventId))fail('ANCHOR_DUPLICATE');
    const memberOccurrences=[...new Set(members.map(row=>row.record_ref.occurrence_id))];
    let eventLinks=[];
    if(members.length>1) {
      if(anchor.record_ref.concept_id==='meeting.occurrence') {
        groups.push({anchor_occurrence_id:eventId,member_occurrence_ids:memberOccurrences.filter(id=>id!==eventId),
          supporting_evidence_span_ids:[...new Set(members.flatMap(row=>row.evidence_span_ids))],basis:'BOARD_MEETING_CARD'});
        selectedGroups.push({anchor_occurrence_id:eventId,anchor_record_id:anchor.record_ref.record_id,
          member_record_ids:members.slice(1).map(row=>row.record_ref.record_id)});
      } else eventLinks=nonMeetingLinks(anchor,members.slice(1));
    }
    const all=new Map([...members,...context].map(row=>[row.record_ref.record_id,row]));
    const membershipBody={fact_account_id:facts.account_id,event_id:eventId,anchor,members,context};
    if(eventLinks.length)membershipBody.membership_link_ids=eventLinks.map(link=>link.link_id).sort();
    const membershipId=contentId('combined-event-membership',membershipBody);
    const seenClaims=new Set();
    const claims=proposed.claims.map(claim=>{
      if(!exact(claim,['text','references'])||typeof claim.text!=='string'||!claim.text.trim()
        ||claim.text.length>3000||!Array.isArray(claim.references)||!claim.references.length)fail('CLAIM_INVALID');
      const references=claim.references.map(selection),seen=new Set();
      for(const reference of references) {
        const selected=all.get(reference.record_ref.record_id);
        if(!selected||seen.has(reference.record_ref.record_id)
          ||!hasSelectedFactEvidence(reference.evidence_span_ids,selected.evidence_span_ids))fail('CLAIM_OUTSIDE_EVENT');
        seen.add(reference.record_ref.record_id);
      }
      const body={fact_account_id:facts.account_id,membership_id:membershipId,text:claim.text,references};
      const claimId=contentId('combined-event-claim',body);
      if(seenClaims.has(claimId))fail('CLAIM_DUPLICATE');
      seenClaims.add(claimId);
      return {claim_id:claimId,...body,checks:checked(claimId)};
    });
    events.push({event_id:eventId,membership_id:membershipId,anchor,members,context,
      ...(eventLinks.length?{membership_links:eventLinks}:{}),
      membership_checks:checked(membershipId),claims});
  }
  if(usedLinks.size!==links.size)fail('MEMBERSHIP_LINK_UNUSED');
  if(pendingIds.some(id=>owned.has(id)))fail('PENDING_RECORD_ASSIGNED');
  const displayRecords=facts.records.filter(row=>!pending.has(row.record_ref.record_id)&&!(row.record_ref.concept_id==='process.material_event'
    &&row.record.value?.occurrence_scope==='MEETING_DETAIL'
    &&['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state)
    &&!owned.has(row.record_ref.record_id)));
  projectOrdinaryReadingDisplayGroups(source,displayRecords.map(row=>row.record_ref.record_id),{
    schema:DISPLAY_GROUP_LIST_SCHEMA,ordinary_chronological_account_id:facts.source_account_id,
    analysis_snapshot_id:facts.source_binding.analysis_snapshot_id,read_scope:source.read_scope,display_groups:groups},anchors,
  {records:displayRecords.map(row=>({...row.record,evidence_span_ids:row.selected_evidence_span_ids})),groups:selectedGroups,
    ...(verifiedReferences?{fact_account:facts,...(pendingIds.length?{pending_record_ids:[...pendingIds]}:{})}:{})},{draft_correction_input});
  const byTarget=new Map();
  for(const assessment of assessments) {
    if(!exact(assessment,['target_id','state','assessment_id'])||!targets.has(assessment.target_id)
      ||byTarget.has(assessment.target_id)||!['SUPPORTED','CONFLICTING','UNRESOLVED'].includes(assessment.state)
      ||typeof assessment.assessment_id!=='string'||!assessment.assessment_id.trim())fail('ASSESSMENT_BINDING_INVALID');
    byTarget.set(assessment.target_id,{state:assessment.state,assessment_id:assessment.assessment_id});
  }
  for(const link of links.values()) {
    const assessment=byTarget.get(link.link_id);
    if(assessment?.state!=='SUPPORTED')fail('MEMBERSHIP_LINK_NOT_SUPPORTED');
    link.checks.model=clone(assessment);
  }
  for(const event of events) {
    if(byTarget.has(event.membership_id))event.membership_checks.model=clone(byTarget.get(event.membership_id));
    for(const claim of event.claims)if(byTarget.has(claim.claim_id))claim.checks.model=clone(byTarget.get(claim.claim_id));
    const membership=factPresentationHold(event.members)||presentationDecision(event.membership_checks);
    for(const claim of event.claims) {
      const decision=factPresentationHold(claim.references)||presentationDecision(claim.checks);
      claim.presentation=membership.state==='HELD'?{state:'HELD',reason:`MEMBERSHIP_${membership.reason}`}:
        decision.state==='MODEL_SUPPORTED'&&membership.state==='DRAFT'?{state:'DRAFT',reason:null}:decision;
    }
    event.presentation={membership,
      displayable_claim_ids:event.claims.filter(claim=>claim.presentation.state!=='HELD').map(claim=>claim.claim_id),
      held_claim_ids:event.claims.filter(claim=>claim.presentation.state==='HELD').map(claim=>claim.claim_id)};
  }
  const body={schema:'storylines-combined-event-account/1.0.0',fact_account_id:facts.account_id,
    ...(pendingIds.length?{pending_record_ids:[...pendingIds].sort()}:{}),
    ...(selected_bid_reference_policy?{selected_bid_reference_policy}:{}),
    events,unassigned_fact_refs:facts.records.filter(row=>!owned.has(row.record_ref.record_id)).map(row=>clone(row.record_ref)),
    held_fact_refs:facts.held_records.map(row=>clone(row.record_ref)),
    source_examination:facts.coverage.source_examination};
  return {...body,event_account_id:contentId('combined-event-account',body)};
}

function resolveCombinedEvent({event_account:account,fact_account:facts,event_id,expected_event_account_id}) {
  assertFactAccount(facts);
  const {event_account_id,...body}=account;
  if(event_account_id!==expected_event_account_id||event_account_id!==contentId('combined-event-account',body)
    ||account.fact_account_id!==facts.account_id)fail('VERSION_MISMATCH');
  const event=account.events.find(row=>row.event_id===event_id);
  if(!event)fail('EVENT_NOT_FOUND');
  const byId=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const records=[...event.members,...event.context].map(row=>{
    const fact=byId.get(row.record_ref.record_id);
    if(!fact||!isDeepStrictEqual(fact.record_ref,row.record_ref))fail('RECORD_REFERENCE_INVALID');
    return clone(fact);
  });
  const evidenceIds=new Set(records.flatMap(row=>row.selected_evidence_span_ids));
  return {event_account_id,event:{...clone(event),claims:clone(event.claims.filter(claim=>claim.presentation.state!=='HELD'))},
    held_claims:clone(event.claims.filter(claim=>claim.presentation.state==='HELD')),records,
    evidence:clone(facts.evidence_catalog.filter(row=>evidenceIds.has(row.evidence_span_id)))};
}
module.exports={createCombinedEventAccount,resolveCombinedEvent,SELECTED_BID_REFERENCE_POLICY:SELECTED_BID_POLICY};
