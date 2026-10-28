'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {validateCombinedReadingViewLinks}=require('./combined-reading-view-linking');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const clone=value=>structuredClone(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_PROCESS_VIEW_LINKS_'+code);};

function applyReviewedProcessViewLinks({input,request,output,review,reading,rebind_existing_view_reviews=false}){
  if(typeof rebind_existing_view_reviews!=='boolean')fail('REBIND_OPTION_INVALID');
  const checked=validateCombinedReadingViewLinks(output,request,input),basis=input.basis;
  const original=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(original).some(key=>!equal(original[key],reading[key]))
    ||['event_account','source_index','layout'].some(key=>Object.hasOwn(reading,key)&&!equal(reading[key],basis[key])))fail('READING_CHANGED');
  if(reading.presentation_hints)require('./combined-reading-delivery').validateCombinedReadingPresentationHints(reading.presentation_hints,reading,basis);
  const {review_id,...body}=review||{};
  if(!exact(body,['schema','request_id','output_id','parent_layout_id','reviewer_kind','human_review','fact_acceptance','decisions'])
    ||body.schema!=='combined-reading-classification-review/1'||body.request_id!==request.request_id
    ||body.output_id!==contentId('combined-reading-view-link-output',output)||body.parent_layout_id!==basis.layout.layout_id
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||review_id!==contentId('combined-reading-classification-review',body)||!Array.isArray(body.decisions)
    ||body.decisions.length!==request.items.length)fail('REVIEW_INVALID');
  const semantic=input.semantic_review===undefined?basis.semantic_review:input.semantic_review;
  const projected=semantic?projectCombinedSemanticFacts({fact_account:basis.fact_account,source_account:basis.source_account,
    review:semantic,expected_review_id:semantic.review_id}):null;
  const safe=new Map((projected?projected.records:basis.fact_account.records.filter(row=>row.checks.structural.state==='PASS'
    &&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state)).map(row=>({record_ref:row.record_ref,
      safe_value:row.record.value,held_fields:[]}))).map(row=>[row.record_ref.record_id,row]));
  const account=clone(basis.event_account),layout=clone(basis.layout),seen=new Set(),applied=[],unresolved=[];
  let addedClaims=0;
  const parties=new Set(original.viewSelections.process.map(row=>row.party));
  for(const assessment of body.decisions){
    if(!exact(assessment,['item_id','state','evidence_span_ids','rationale'])||seen.has(assessment.item_id)
      ||!['SUPPORTED','UNRESOLVED'].includes(assessment.state)||typeof assessment.rationale!=='string'
      ||!assessment.rationale.trim()||assessment.rationale.length>4000)fail('REVIEW_DECISION_INVALID');
    seen.add(assessment.item_id);
    const item=request.items.find(row=>row.item_id===assessment.item_id),decision=output.decisions.find(row=>row.item_id===assessment.item_id);
    if(!item||item.view!=='process')fail('PROCESS_SCOPE_REQUIRED');
    const sourceRecord=request.records.find(row=>equal(row.record_ref,item.record_ref));
    if(assessment.state==='UNRESOLVED'){
      if(!hasSelectedFactEvidence(assessment.evidence_span_ids,sourceRecord.selected_evidence_span_ids))fail('REVIEW_EVIDENCE_INVALID');
      unresolved.push({item_id:item.item_id,state:'UNRESOLVED',reason:assessment.rationale});continue;
    }
    if(decision.state!=='SUPPORTED')fail('MODEL_UNRESOLVED');
    const identity=decision.identity_record_ref,claim=decision.relationship_claim;
    if(equal(identity,item.record_ref)||!parties.has(decision.party_label))fail('CHECKED_PARTY_REQUIRED');
    const owner=account.events.find(row=>row.event_id===claim.owner_event_id),selected=layout.events.find(row=>row.event_id===owner?.event_id);
    if(!owner||!selected||owner.presentation.membership.state==='HELD'
      ||!owner.members.some(row=>equal(row.record_ref,item.record_ref)))fail('ITEM_OWNER_REQUIRED');
    const identityOwner=account.events.find(row=>row.members.some(ref=>equal(ref.record_ref,identity)));
    if(!identityOwner||identityOwner.presentation.membership.state==='HELD'
      ||!layout.events.some(row=>row.event_id===identityOwner.event_id))fail('IDENTITY_OWNER_REQUIRED');
    const ids=new Set([item.record_ref.record_id,identity.record_id]);
    if(claim.references.length!==2||claim.references.some(ref=>!ids.has(ref.record_ref.record_id)))fail('EXACT_TWO_REFERENCES_REQUIRED');
    for(const ref of claim.references){const record=safe.get(ref.record_ref.record_id);
      if(!record||!equal(record.record_ref,ref.record_ref)||record.held_fields.length)fail('HELD_REFERENCE');}
    const evidence=[...new Set(claim.references.flatMap(ref=>ref.evidence_span_ids))];
    if(!equal([...evidence].sort(),[...new Set(assessment.evidence_span_ids)].sort())
      ||assessment.evidence_span_ids.length!==evidence.length)fail('REVIEW_EVIDENCE_INVALID');
    const claimBody={fact_account_id:basis.fact_account.account_id,membership_id:owner.membership_id,
      text:claim.text,references:claim.references.map(ref=>({...clone(ref),evidence_span_ids:[...ref.evidence_span_ids].sort()}))};
    const claim_id=contentId('combined-event-claim',claimBody);
    const existing=owner.claims.find(row=>row.claim_id===claim_id);
    if(existing&&(!equal(Object.fromEntries(Object.keys(claimBody).map(key=>[key,existing[key]])),claimBody)
      ||existing.presentation.state==='HELD'))fail('EXISTING_CLAIM_CONFLICT');
    if(!existing){addedClaims++;owner.claims.push({claim_id,...claimBody,checks:{structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},
      human:'NOT_REVIEWED'},presentation:{state:'DRAFT',reason:null}});owner.presentation.displayable_claim_ids.push(claim_id);}
    let lane=layout.views.process.find(row=>row.party_record_id===identity.record_id&&row.party_label===decision.party_label);
    if(!lane){lane={party_record_id:identity.record_id,party_label:decision.party_label,event_ids:[]};layout.views.process.push(lane);}
    if(lane.event_ids.includes(owner.event_id))fail('ALREADY_LINKED');
    lane.event_ids.push(owner.event_id);lane.identity_links=[...(lane.identity_links||[]),{event_id:owner.event_id,relationship_claim_id:claim_id}];
    applied.push({item_id:item.item_id,event_id:owner.event_id,party_record_id:identity.record_id,party_label:decision.party_label,claim_id});
  }
  if(request.items.some(item=>!seen.has(item.item_id)))fail('REVIEW_COVERAGE_INVALID');
  delete account.event_account_id;account.event_account_id=contentId('combined-event-account',account);
  layout.event_account_id=account.event_account_id;delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const nextBasis={...basis,event_account:account,layout},reviewRebindings=[];
  if(rebind_existing_view_reviews&&addedClaims){
    const {validateReviewedAdviserWork,createReviewedAdviserWork}=require('./combined-adviser-work');
    const {validateReviewedDocumentHistory,createReviewedDocumentHistory}=require('./combined-reading-classifications');
    const refreshed=new Map();
    if(basis.adviser_work_reviews)nextBasis.adviser_work_reviews=basis.adviser_work_reviews.map(prior=>{
      const links=validateReviewedAdviserWork({basis,review:prior});
      const current=createReviewedAdviserWork({basis:nextBasis,links,source_units:input.source_units,canonical_bytes:input.canonical_bytes});
      refreshed.set(prior.review_id,current.review_id);reviewRebindings.push({kind:'ADVISER_WORK',prior_review:clone(prior),review_id:current.review_id,
        method:'UNCHANGED_CLAIMS_AND_SELECTED_SOURCE_RECHECKED'});return current;
    });
    for(const row of layout.views.advisers)for(const link of row.work_links||[]){
      if(!refreshed.has(link.review_id))fail('WORK_REVIEW_UNBOUND');link.review_id=refreshed.get(link.review_id);
    }
    delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
    if(basis.document_history_reviews)nextBasis.document_history_reviews=basis.document_history_reviews.map(prior=>{
      const histories=validateReviewedDocumentHistory({basis,review:prior});
      const current=createReviewedDocumentHistory({basis:nextBasis,histories,source_units:input.source_units,canonical_bytes:input.canonical_bytes}).review;
      refreshed.set(prior.review_id,current.review_id);reviewRebindings.push({kind:'DOCUMENT_HISTORY',prior_review:clone(prior),review_id:current.review_id,
        method:'UNCHANGED_CLAIMS_AND_SELECTED_SOURCE_RECHECKED'});return current;
    });
    for(const row of layout.views.documents)for(const link of row.history_links||[]){
      if(!refreshed.has(link.review_id))fail('DOCUMENT_REVIEW_UNBOUND');link.review_id=refreshed.get(link.review_id);
    }
    delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  }
  const receiptBody={schema:'combined-reading-classification-application/1',parent_layout_id:basis.layout.layout_id,layout_id:layout.layout_id,
    parent_event_account_id:basis.event_account.event_account_id,event_account_id:account.event_account_id,request_id:request.request_id,
    output_id:body.output_id,review_id,applied,unapplied:unresolved,changed_fact_records:0,changed_existing_event_claims:0,
    added_relationship_claims:addedClaims,changed_event_memberships:0,source_semantics:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,
    ...(reviewRebindings.length?{review_rebindings:reviewRebindings}:{})};
  const receipt={...receiptBody,application_id:contentId('combined-reading-classification-application',receiptBody)};
  nextBasis.view_classification_applications=[...(basis.view_classification_applications||[]),receipt];
  const nextReading={...reading,...createCombinedLawyerReadingDraft(nextBasis),event_account:account,source_index:basis.source_index,layout};
  if(!equal(nextReading.draft.events,original.draft.events))fail('EXISTING_DISPLAY_CHANGED');
  if(reading.presentation_hints){nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:nextReading.revision};
    nextBasis.presentation_hints=clone(nextReading.presentation_hints);}
  return {reading:nextReading,basis:nextBasis,receipt,review:clone(review),unresolved,remaining_items:checked.remaining_items,
    search_state:'SEARCH_REBUILD_REQUIRED',parent_revision:reading.revision,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
}
module.exports={applyReviewedProcessViewLinks};
