'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const clone=value=>structuredClone(value);
function applyReadingSummaryGroup({basis,review,expected_review_id}) {
  const parent=createCombinedLawyerReadingDraft(basis);
  const {review_id,...body}=review;
  assert.equal(review_id,expected_review_id,'Review selection changed');
  assert.equal(review_id,contentId('combined-reading-summary-group-review',body));
  assert.equal(body.schema,'combined-reading-summary-group-review/1');
  assert.equal(body.parent_revision,parent.revision);
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
  assert.equal(body.human_review,'NOT_REVIEWED');
  assert.equal(body.fact_acceptance,false);
  assert(body.event_ids.length>=2&&new Set(body.event_ids).size===body.event_ids.length);
  const events=body.event_ids.map(id=>{
    const event=basis.event_account.events.find(row=>row.event_id===id);
    assert(event&&event.presentation.membership.state!=='HELD');
    assert(['event','board'].includes(parent.draft.events.find(row=>row.id===id)?.card.kind));
    assert.notEqual(event.anchor.record_ref.concept_id,'meeting.occurrence','Formal meetings stay separate');
    assert(!(basis.layout.views.timeline_groups||[]).some(row=>row.event_ids.includes(id)));
    return event;
  });
  assert.deepEqual(body.anchor_refs,events.map(row=>row.anchor.record_ref),'Selected anchors changed');
  const refs=events.map(row=>clone(row.anchor));
  assert.equal(body.evidence.length,refs.length);
  for(const [index,proof]of body.evidence.entries()) {
    assert.equal(proof.record_id,refs[index].record_ref.record_id);
    assert(refs[index].evidence_span_ids.includes(proof.evidence_span_id));
    const span=basis.fact_account.evidence_catalog.find(row=>row.evidence_span_id===proof.evidence_span_id);
    assert(span&&span.quotation===proof.quotation&&span.source_unit_id===proof.source_unit_id,'Source proof changed');
    const record=basis.fact_account.records.find(row=>row.record_ref.record_id===proof.record_id);
    assert(!['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state),'Held source record');
    if(basis.semantic_review){
      const fields=require('./combined-semantic-review').resolveCombinedSemanticFields({fact_account:basis.fact_account,
        source_account:basis.source_account,review:basis.semantic_review,record_ref:record.record_ref});
      assert(fields.coded_search_eligible&&!fields.held_fields.length,'Held summary source field');
    }
    refs[index].evidence_span_ids=[proof.evidence_span_id];
  }
  assert(typeof body.rationale==='string'&&body.rationale.trim());
  for(const field of ['title','summary','date_label'])assert(typeof body[field]==='string'&&body[field].trim());
  const draft={fact_account_id:basis.fact_account.account_id,events:basis.event_account.events.map(event=>({
    anchor:clone(event.anchor),members:clone(event.members.slice(1)),context:clone(event.context),
    claims:event.claims.map(row=>({text:row.text,references:clone(row.references)}))}))};
  const owner=draft.events.find(row=>row.anchor.record_ref.record_id===refs[0].record_ref.record_id);
  for(const ref of refs.slice(1))if(![owner.anchor,...owner.members,...owner.context].some(row=>row.record_ref.record_id===ref.record_ref.record_id))owner.context.push(ref);
  const start=owner.claims.length;
  for(const field of ['title','summary','date_label'])owner.claims.push({text:body[field],references:clone(refs)});
  const links=basis.event_account.events.flatMap(event=>(event.membership_links||[]).map(row=>
    Object.fromEntries(['fact_account_id','anchor','member','relation'].map(key=>[key,clone(row[key])]))));
  const assessments=basis.event_account.events.flatMap(event=>(event.membership_links||[]).filter(row=>row.checks.model.assessment_id).map(row=>({
    target_id:row.link_id,...clone(row.checks.model)})));
  const build=selected=>createCombinedEventAccount({source_account:basis.source_account,fact_account:basis.fact_account,
    event_draft:draft,meeting_anchors:basis.meeting_anchors,membership_links:links,assessments:selected,
    selected_bid_reference_policy:basis.event_account.selected_bid_reference_policy||null,
    draft_correction_input:basis.draft_correction_input||null});
  let account=build(assessments);
  const mapping=new Map();
  for(const old of basis.event_account.events){
    const next=account.events.find(row=>row.event_id===old.event_id);
    assert.deepEqual(next.members,old.members,'Ownership changed');
    old.claims.forEach((claim,index)=>mapping.set(claim.claim_id,next.claims[index].claim_id));
    for(const [oldId,newId,checks]of [[old.membership_id,next.membership_id,old.membership_checks],
      ...old.claims.map((claim,index)=>[claim.claim_id,next.claims[index].claim_id,claim.checks])]){
      if(checks?.model?.assessment_id&&(oldId===newId||['CONFLICTING','UNRESOLVED'].includes(checks.model.state)))
        assessments.push({target_id:newId,...clone(checks.model)});
    }
  }
  account=build(assessments);
  const replace=value=>typeof value==='string'?(mapping.get(value)||value):Array.isArray(value)?value.map(replace):
    value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,replace(item)])):value;
  const layout=replace(basis.layout),newOwner=account.events.find(row=>row.event_id===events[0].event_id);
  layout.event_account_id=account.event_account_id;
  const group={group_id:contentId('combined-timeline-group',{fact_account_id:basis.fact_account.account_id,event_ids:body.event_ids}),
    event_ids:clone(body.event_ids),title_claim_id:newOwner.claims[start].claim_id,
    summary_claim_id:newOwner.claims[start+1].claim_id,date_claim_id:newOwner.claims[start+2].claim_id};
  layout.views.timeline_groups=[...(layout.views.timeline_groups||[]),group];
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const nextBasis={...basis,event_account:account,layout};
  delete nextBasis.presentation_hints;
  const reading=createCombinedLawyerReadingDraft(nextBasis);
  const receipt={schema:'combined-reading-summary-group/1',parent_revision:parent.revision,revision:reading.revision,
    review_id,group_id:group.group_id,changed_fact_values:0,changed_event_ownership:0,provider_calls:0,
    fact_acceptance:false,human_review:'NOT_REVIEWED',search_state:'REBUILD_REQUIRED'};
  return {basis:nextBasis,reading,receipt};
}
module.exports={applyReadingSummaryGroup};
