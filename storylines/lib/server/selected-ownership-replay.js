'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createSelectedReferenceResolver}=require('../storylines/selected-reference-resolver');
const {VERIFIED_MEETING_REFERENCE_POLICY}=require('../storylines/meeting-reference-policy');
const {assembleReviewedCombinedGroupingPacket}=require('./combined-event-grouping-packet');
const {createCombinedEventAccount,SELECTED_BID_REFERENCE_POLICY}=require('./combined-event-account');
const fail=reason=>{throw Error(`SELECTED_OWNERSHIP_REPLAY_${reason}`);};

function replaySelectedOwnership({packets}){
  if(!Array.isArray(packets)||!packets.length)fail('PACKETS_REQUIRED');
  let original=null,facts=null,source=null;
  const decisions=new Map(),originalIds=[];
  for(const packet of packets){
    const input=packet?.packet_input;
    if(!input||!equal(input.prior_grouping_preparation||null,original))fail('CHAIN_INVALID');
    if(facts&&(input.fact_account.account_id!==facts.account_id||!equal(input.source_account,source)))fail('SOURCE_CHANGED');
    facts=input.fact_account;source=input.source_account;
    original=assembleReviewedCombinedGroupingPacket(packet);
    originalIds.push({request_id:packet.request.request_id,validation_id:packet.validation.validation_id,
      source_review_id:packet.source_review.review_id,preparation_id:original.preparation_id});
    for(const row of packet.validation.output.decisions){
      if(decisions.has(row.record_id))fail('DUPLICATE_RECORD');
      decisions.set(row.record_id,row);
    }
  }
  if(decisions.size!==facts.records.length||facts.records.some(row=>!decisions.has(row.record_ref.record_id)))fail('POPULATION_INCOMPLETE');
  const resolve=createSelectedReferenceResolver(facts),records=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const draft=structuredClone(original.event_draft),anchors=structuredClone(original.meeting_anchors||{
    schema:'storylines-reading-meeting-anchors/1.2.0',ordinary_chronological_account_id:facts.source_account_id,
    analysis_snapshot_id:facts.source_binding.analysis_snapshot_id,anchors:[],source_links:[]});
  const events=new Map(draft.events.map(event=>[event.anchor.record_ref.record_id,event]));
  const select=row=>({record_ref:structuredClone(row.record_ref),evidence_span_ids:[...row.selected_evidence_span_ids]});
  const attachments=[],unresolved=[];
  for(const decision of decisions.values()){
    if(decision.disposition!=='UNRESOLVED')continue;
    const child=records.get(decision.record_id),value=child.record.value;
    const meeting=value.meeting_reference!=null;
    const bid=child.record_ref.concept_id==='bid.change'&&value.revised_bid_reference!=null;
    if(!meeting&&!bid){unresolved.push({record_id:decision.record_id,reason:'NO_EXPLICIT_OWNERSHIP_REFERENCE'});continue;}
    const own=resolve({kind:'CANDIDATE',candidate_id:decision.record_id,concept_id:child.record_ref.concept_id,
      evidence_span_id:child.selected_evidence_span_ids[0]},child.record_ref.concept_id);
    const target=own.state==='RESOLVED'?resolve(meeting?value.meeting_reference:value.revised_bid_reference,
      meeting?'meeting.occurrence':'bid.proposal'):own;
    if(target.state!=='RESOLVED'){unresolved.push({record_id:decision.record_id,reason:target.reason});continue;}
    const event=events.get(target.record_ref.record_id);
    if(!event){unresolved.push({record_id:decision.record_id,reason:'TARGET_NOT_EXISTING_ANCHOR'});continue;}
    const proof={record_id:decision.record_id,owner_record_id:target.record_ref.record_id,
      policy:meeting?VERIFIED_MEETING_REFERENCE_POLICY:SELECTED_BID_REFERENCE_POLICY,
      original_disposition:'UNRESOLVED',reference:structuredClone(meeting?value.meeting_reference:value.revised_bid_reference),
      selected_evidence:target.evidence};
    event.members.push(select(child));
    if(meeting){
      const childEvidence=evidence.get(child.selected_evidence_span_ids[0]);
      anchors.schema='storylines-reading-meeting-anchors/1.2.0';
      anchors.anchors.push({child_occurrence_id:child.record_ref.occurrence_id,meeting_occurrence_id:target.record_ref.occurrence_id,
        child_candidate_id:decision.record_id,meeting_candidate_id:target.record_ref.record_id,
        document_id:childEvidence.document_id,source_unit_id:childEvidence.source_unit_id,
        child_evidence_span_id:childEvidence.evidence_span_id,meeting_evidence_span_id:target.evidence.evidence_span_id,
        basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',unresolved_reference_id:null,meeting_reference_policy:VERIFIED_MEETING_REFERENCE_POLICY});
    }
    attachments.push(proof);
  }
  const linkIds=new Set(original.membership_links.map(link=>contentId('combined-event-membership-link',link)));
  const linkAssessments=original.assessments.filter(row=>linkIds.has(row.target_id));
  const args={fact_account:facts,source_account:source,event_draft:draft,meeting_anchors:anchors,
    membership_links:original.membership_links,selected_bid_reference_policy:SELECTED_BID_REFERENCE_POLICY};
  const provisional=createCombinedEventAccount({...args,assessments:linkAssessments});
  const currentTargets=new Set(provisional.events.flatMap(event=>[event.membership_id,...event.claims.map(claim=>claim.claim_id)]));
  const assessments=original.assessments.filter(row=>linkIds.has(row.target_id)||currentTargets.has(row.target_id));
  const account=createCombinedEventAccount({...args,assessments});
  const body={schema:'verified-selected-ownership-replay/1',fact_account_id:facts.account_id,
    source_account_id:facts.source_account_id,original_preparation_id:original.preparation_id,original_packets:originalIds,
    event_account:account,event_draft:draft,meeting_anchors:anchors,membership_links:structuredClone(original.membership_links),
    assessments:structuredClone(assessments),attachments,unresolved,held_record_refs:structuredClone(facts.held_records.map(row=>row.record_ref)),
    changed_fact_values:0,changed_original_outputs:0,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED',
    source_review:'EXACT_REFERENCE_BINDINGS_ONLY_NOT_NEW_SEMANTIC_REVIEW'};
  return {...body,replay_id:contentId('verified-selected-ownership-replay',body)};
}
module.exports={replaySelectedOwnership};
