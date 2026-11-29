'use strict';
const assert=require('node:assert/strict'),{isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const clone=structuredClone,sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const seal=(kind,body,key)=>({...body,[key]:contentId(kind,body)});
function checked(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body));return body;}
function applyReviewedBidBindingCorrection({snapshot,fact_account:originalFacts,source_account:originalSource,
  preparation:prior,outcomes,steps,canonical_bytes,review}){
  checked(snapshot,'analysis_snapshot_id','analysis-snapshot');checked(originalFacts,'account_id','combined-fact-account');
  checked(prior,'preparation_id','combined-reviewed-grouping-packet-preparation');
  const body=checked(review,'review_id','reviewed-bid-binding-correction');
  assert.deepEqual(Object.keys(body).sort(),['schema','fact_account_id','preparation_id','analysis_snapshot_id','canonical_sha256',
    'record_ref','field','expected_value','replacement_value','evidence','rationale','reviewer_kind','human_review','fact_acceptance'].sort());
  assert.equal(body.schema,'reviewed-bid-binding-correction/1');assert.equal(body.fact_account_id,originalFacts.account_id);
  assert.equal(body.preparation_id,prior.preparation_id);assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);
  assert.equal(body.canonical_sha256,sha(canonical_bytes));assert.equal(body.canonical_sha256,originalFacts.source_binding.canonical_sha256);
  assert.equal(contentId('ordinary-chronological-account',originalSource),originalFacts.source_account_id);
  assert.equal(body.field,'source_binding_characterisation');assert.equal(body.replacement_value,null);
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert(typeof body.rationale==='string'&&body.rationale.trim());assert.equal(body.record_ref.concept_id,'bid.proposal');
  const original=originalFacts.records.find(row=>equal(row.record_ref,body.record_ref));assert(original);
  const candidate=snapshot.candidates.find(row=>row.candidate_id===body.record_ref.record_id);
  assert(candidate&&equal(candidate.value,original.record.value));
  assert.equal(original.checks.structural.state,'PASS');assert(!['CONFLICTING','UNRESOLVED'].includes(original.checks.model.state));
  assert.equal(original.checks.human.state,'NOT_REVIEWED');assert.equal(original.record.value[body.field],body.expected_value);
  assert(typeof body.expected_value==='string'&&body.expected_value.trim());
  assert(Array.isArray(body.evidence)&&body.evidence.length>0);
  for(const quote of body.evidence){
    assert.deepEqual(Object.keys(quote).sort(),['record_id','evidence_span_id','source_unit_id','quotation'].sort());
    assert.equal(quote.record_id,original.record_ref.record_id);assert(original.selected_evidence_span_ids.includes(quote.evidence_span_id));
    const span=originalFacts.evidence_catalog.find(row=>row.evidence_span_id===quote.evidence_span_id);assert(span);
    assert.equal(span.source_unit_id,quote.source_unit_id);assert.equal(span.quotation,quote.quotation);
    assert.equal(span.document_id,originalFacts.source_binding.document_id);
    assert(Buffer.from(quote.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)));
  }
  const id=original.record_ref.record_id,history=steps.filter(step=>step.output.decisions.some(row=>row.record_id===id));
  assert.equal(history.length,1);const step=history[0],decision=step.output.decisions.find(row=>row.record_id===id);
  assert.equal(decision.disposition,'SEPARATE');assert.equal(decision.owner_record_id,null);
  const oldOutcome=outcomes.find(row=>row.record_ref.record_id===id);assert(oldOutcome&&oldOutcome.review_state==='UNRESOLVED');
  assert(oldOutcome.reason.includes(body.field),'The source review must identify the exact held field');
  assert(!prior.event_account.events.some(event=>[...event.members,...event.context].some(row=>row.record_ref.record_id===id)));
  const value={...clone(original.record.value),[body.field]:null};
  require('../storylines/process-profile-runtime').validateProcessValueForProfile(snapshot.extraction_profile,'bid.proposal',value);
  const replacementRef={...clone(original.record_ref),selected_revision_id:contentId('revision',{
    prior_record_ref:original.record_ref,source_review_id:review.review_id,proposed_value:value})};
  const source=clone(originalSource),facts=clone(originalFacts);delete facts.account_id;
  const changed={...clone(original.record),...replacementRef,value};let replaced=0;
  for(const occurrence of [...source.dated_occurrences,...source.uncertain_occurrences])for(let n=0;n<occurrence.records.length;n++){
    if(occurrence.records[n].record_id!==id)continue;
    assert(equal(occurrence.records[n].value,original.record.value));occurrence.records[n]=clone(changed);replaced++;
  }
  assert.equal(replaced,1);
  const lineage={review_id:review.review_id,original_fact_account_id:originalFacts.account_id,
    original_source_account_id:originalFacts.source_account_id,original_record_ref:clone(original.record_ref),
    replacement_record_ref:clone(replacementRef),field:body.field,expected_value:body.expected_value,replacement_value:null,
    original_record_sha256:sha(JSON.stringify(original)),original_snapshot_sha256:sha(JSON.stringify(snapshot)),
    source_review:clone(review),human_review:'NOT_REVIEWED',fact_acceptance:false};
  source.reviewed_bid_binding_correction=clone(lineage);facts.source_account_id=contentId('ordinary-chronological-account',source);
  facts.source_binding.reviewed_bid_binding_correction=clone(lineage);
  for(const row of facts.records){
    row.history_reference.source_account_id=facts.source_account_id;
    if(row.record_ref.record_id===id){row.record_ref=clone(replacementRef);row.record=clone(changed);
      row.history_reference.record_ref=clone(replacementRef);row.reviewed_bid_binding_correction=clone(lineage);}
  }
  facts.account_id=contentId('combined-fact-account',facts);
  const select=recordId=>{const row=facts.records.find(r=>r.record_ref.record_id===recordId);assert(row);
    return {record_ref:clone(row.record_ref),evidence_span_ids:[...row.selected_evidence_span_ids].sort()};};
  const draft=clone(prior.event_draft);draft.fact_account_id=facts.account_id;
  const restored=step.output.decisions.filter(row=>row.disposition==='OWNED'&&row.owner_record_id===id).map(row=>{
    const outcome=outcomes.find(o=>o.record_ref.record_id===row.record_id);assert(outcome&&outcome.review_state==='SUPPORTED');
    assert(!prior.event_account.events.some(event=>event.members.some(m=>m.record_ref.record_id===row.record_id)));
    return row.record_id;
  });
  const event={anchor:select(id),members:restored.map(select),context:[],claims:[]};draft.events.push(event);
  const anchors=clone(prior.meeting_anchors);if(anchors)anchors.ordinary_chronological_account_id=facts.source_account_id;
  const links=clone(prior.membership_links),targetMap=new Map();
  for(const link of links){const oldId=contentId('combined-event-membership-link',link);link.fact_account_id=facts.account_id;
    targetMap.set(oldId,contentId('combined-event-membership-link',link));}
  const addedAssessments=[];
  for(const member of event.members){
    const fact=facts.records.find(row=>row.record_ref.record_id===member.record_ref.record_id);
    if(fact.record_ref.concept_id==='bid.change'&&fact.record.value.revised_bid_reference)continue;
    const link={fact_account_id:facts.account_id,anchor:clone(event.anchor),member:clone(member),relation:'PROPOSAL_COMPONENT'};
    links.push(link);addedAssessments.push({target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:review.review_id});
  }
  const args={fact_account:facts,source_account:source,event_draft:draft,meeting_anchors:anchors,membership_links:links};
  const linkAssessments=prior.assessments.filter(row=>targetMap.has(row.target_id))
    .map(row=>({...clone(row),target_id:targetMap.get(row.target_id)}));
  const provisional=createCombinedEventAccount({...args,assessments:linkAssessments.concat(addedAssessments)});
  for(const old of prior.event_account.events){const next=provisional.events.find(row=>row.event_id===old.event_id);assert(next);
    targetMap.set(old.membership_id,next.membership_id);assert.equal(old.claims.length,next.claims.length);
    old.claims.forEach((claim,n)=>{assert.equal(claim.text,next.claims[n].text);targetMap.set(claim.claim_id,next.claims[n].claim_id);});}
  const assessments=prior.assessments.map(row=>{assert(targetMap.has(row.target_id),'Unknown prior assessment target');return {...clone(row),target_id:targetMap.get(row.target_id)};}).concat(addedAssessments);
  const account=createCombinedEventAccount({...args,assessments});
  const correctedEvent=account.events.find(row=>row.anchor.record_ref.record_id===id);assert(correctedEvent&&correctedEvent.presentation.membership.state!=='HELD');
  const nextOutcomes=clone(outcomes);const changedOutcome=nextOutcomes.find(row=>row.record_ref.record_id===id);
  Object.assign(changedOutcome,{record_ref:clone(replacementRef),review_state:'SUPPORTED',review_id:review.review_id,
    reason:body.rationale,withheld_reason:null});
  const {preparation_id,...priorBody}=prior;
  const receiptBody={schema:'reviewed-bid-binding-correction-receipt/1',...lineage,
    original_preparation_id:prior.preparation_id,original_grouping_decision:clone(decision),original_review_outcome:clone(oldOutcome),
    original_review_holds:outcomes.filter(row=>row.review_state!=='SUPPORTED').map(row=>clone(row)),
    restored_owner_record_id:id,restored_member_record_ids:restored,
    fact_account_id:facts.account_id,source_account_id:facts.source_account_id,event_account_id:account.event_account_id,
    changed_selected_fields:1,changed_original_candidates:0,changed_original_grouping_decisions:0,provider_calls:0};
  const receipt=seal('reviewed-bid-binding-correction-receipt',receiptBody,'receipt_id');
  const preparation=seal('combined-reviewed-grouping-packet-preparation',{...clone(priorBody),event_account:account,event_draft:draft,
    meeting_anchors:anchors,membership_links:links,assessments,reviewed_bid_binding_correction:receipt},'preparation_id');
  return {fact_account:facts,source_account:source,preparation,outcomes:nextOutcomes,receipt};
}
module.exports={applyReviewedBidBindingCorrection};
