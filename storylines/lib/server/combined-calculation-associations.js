'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const clone=value=>structuredClone(value),sha=value=>createHash('sha256').update(value).digest('hex');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_CALCULATION_ASSOCIATIONS_'+code);};
const text=value=>typeof value==='string'&&value.trim().length>0;
const reviewKind='combined-calculation-association-review';

function validateReviewedCalculationAssociations({basis,review}){
  if(review?.schema==='combined-calculation-association-review/2')return require('./combined-valuation-association-proof').validateReviewedValuationAssociations({basis,review});
  const {fact_account:facts,event_account:account,layout,source_index:sourceIndex}=basis;
  const {account_id,...factBody}=facts,{event_account_id,...eventBody}=account,{layout_id,...layoutBody}=layout;
  if(account_id!==contentId('combined-fact-account',factBody)||event_account_id!==contentId('combined-event-account',eventBody)
    ||layout_id!==contentId('combined-lawyer-reading-layout',layoutBody)||account.fact_account_id!==account_id
    ||layout.fact_account_id!==account_id||layout.event_account_id!==event_account_id
    ||layout.source_index_id!==sourceIndex.source_index_id
    ||contentId('ordinary-chronological-account',basis.source_account)!==facts.source_account_id)fail('ACCOUNT_INVALID');
  const {source_index_id,...indexBody}=sourceIndex;
  if(source_index_id!==contentId('combined-lawyer-reading-source-index',indexBody)||indexBody.fact_account_id!==account_id)fail('ACCOUNT_INVALID');
  const {review_id,...body}=review||{};
  if(!exact(body,['schema','purpose','fact_account_id','event_account_id','source_index_id','source_binding','semantic_review_id',
    'links','reviewer_kind','human_review','fact_acceptance','provider_calls'])
    ||body.schema!==reviewKind+'/1'||body.purpose!=='CALCULATION_PROPOSAL_DISPLAY_ONLY'
    ||review_id!==contentId(reviewKind,body)||body.fact_account_id!==account_id||body.event_account_id!==event_account_id
    ||body.source_index_id!==sourceIndex.source_index_id||!equal(body.source_binding,facts.source_binding)
    ||body.semantic_review_id!==(basis.semantic_review?.review_id||null)||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false||body.provider_calls!==0
    ||!Array.isArray(body.links)||!body.links.length)fail('REVIEW_INVALID');
  const projected=basis.semantic_review?projectCombinedSemanticFacts({fact_account:facts,source_account:basis.source_account,
    review:basis.semantic_review,expected_review_id:basis.semantic_review.review_id}).records:
    facts.records.filter(row=>row.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state))
      .map(row=>({record_ref:row.record_ref,safe_value:row.record.value,held_fields:[]}));
  const safe=new Map(projected.map(row=>[row.record_ref.record_id,row])),records=new Map(facts.records.map(row=>[row.record_ref.record_id,row])),seen=new Set();
  const owners=new Map();
  for(const event of account.events)for(const member of event.members){
    if(owners.has(member.record_ref.record_id))fail('DUPLICATE_OWNER');owners.set(member.record_ref.record_id,event);
  }
  for(const link of body.links){
    if(!exact(link,['proposal_event_id','proposal_record_ref','calculation_owner_event_id','calculation_record_ref',
      'claim_id','claim','references','rationale'])||!text(link.rationale)||link.rationale.length>4000||!Array.isArray(link.references))fail('LINK_INVALID');
    const key=link.proposal_event_id+'\0'+link.calculation_record_ref?.record_id;
    if(seen.has(key))fail('DUPLICATE_LINK');seen.add(key);
    const proposal=owners.get(link.proposal_record_ref?.record_id),owner=owners.get(link.calculation_record_ref?.record_id);
    const selected=layout.events.find(row=>row.event_id===proposal?.event_id),ownerSelection=layout.events.find(row=>row.event_id===owner?.event_id);
    if(!proposal||proposal.event_id!==link.proposal_event_id||selected?.kind!=='PROPOSAL'
      ||!equal(proposal.anchor.record_ref,link.proposal_record_ref)||link.proposal_record_ref.concept_id!=='bid.proposal'
      ||!owner||owner.event_id!==link.calculation_owner_event_id||!ownerSelection
      ||link.calculation_record_ref.concept_id!=='process.consideration_calculation'
      ||[proposal,owner].some(event=>event.presentation.membership.state==='HELD'))fail('OWNERSHIP_INVALID');
    const claim=owner.claims.find(row=>row.claim_id===link.claim_id);
    if(!claim||!equal(claim,link.claim)||claim.presentation.state==='HELD'
      ||!owner.presentation.displayable_claim_ids.includes(link.claim_id)||owner.presentation.held_claim_ids.includes(link.claim_id)
      ||!ownerSelection.claims.some(row=>row.claim_id===link.claim_id))fail('CLAIM_INVALID');
    const proposalRefs=claim.references.filter(ref=>ref.record_ref.concept_id==='bid.proposal');
    if(proposalRefs.length!==1||!equal(proposalRefs[0].record_ref,link.proposal_record_ref)
      ||!claim.references.some(ref=>equal(ref.record_ref,link.calculation_record_ref)))fail('CLAIM_ASSOCIATION_AMBIGUOUS');
    const required=new Map(claim.references.map(ref=>[ref.record_ref.record_id,ref]));
    if(link.references.length!==required.size||new Set(link.references.map(ref=>ref?.record_ref?.record_id)).size!==required.size)fail('EVIDENCE_INVALID');
    for(const ref of link.references){
      const row=records.get(ref?.record_ref?.record_id),checked=safe.get(ref?.record_ref?.record_id),wanted=required.get(ref?.record_ref?.record_id);
      if(!exact(ref,['record_ref','evidence_span_ids'])||!row||!checked||!wanted||!equal(row.record_ref,ref.record_ref)
        ||!equal(checked.record_ref,ref.record_ref)||checked.held_fields.length
        ||!hasSelectedFactEvidence(ref.evidence_span_ids,row.selected_evidence_span_ids)
        ||!row.selected_evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id))
        ||!wanted.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id)))fail('EVIDENCE_INVALID');
    }
    const value=safe.get(link.proposal_record_ref.record_id)?.safe_value;
    if(!text(value?.bidder)||value.bidder===value.target)fail('PROPOSAL_IDENTITY_INVALID');
    const calculation=safe.get(link.calculation_record_ref.record_id)?.safe_value;
    if((calculation?.related_event_references||[]).some(ref=>ref.concept_id==='bid.proposal'
      &&(ref.kind!=='CANDIDATE'||ref.candidate_id!==link.proposal_record_ref.record_id
        ||!records.get(ref.candidate_id)?.selected_evidence_span_ids.includes(ref.evidence_span_id))))fail('CONFLICTING_PROPOSAL_REFERENCE');
  }
  return clone(body.links);
}

function createReviewedCalculationAssociations({basis,links,source_units,canonical_bytes}){
  const facts=basis.fact_account,binding=facts.source_binding,range=binding.background_range;
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256||!Array.isArray(source_units)
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256
    ||new Set(source_units.map(row=>row.source_unit_id)).size!==source_units.length)fail('SOURCE_INVALID');
  const body={schema:reviewKind+'/1',purpose:'CALCULATION_PROPOSAL_DISPLAY_ONLY',fact_account_id:facts.account_id,
    event_account_id:basis.event_account.event_account_id,source_index_id:basis.source_index.source_index_id,
    source_binding:clone(binding),semantic_review_id:basis.semantic_review?.review_id||null,links:clone(links),
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const review={...body,review_id:contentId(reviewKind,body)};
  validateReviewedCalculationAssociations({basis,review});
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  for(const id of new Set(links.flatMap(link=>link.references.flatMap(ref=>ref.evidence_span_ids)))){
    const span=evidence.get(id),unit=span&&source_units.find(row=>row.source_unit_id===span.source_unit_id);
    if(!unit||unit.document_id!==binding.document_id||span.document_id!==binding.document_id||!range.source_unit_ids.includes(unit.source_unit_id)
      ||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)||unit.start_byte<range.start_byte
      ||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte||typeof unit.text!=='string'
      ||!Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte))
      ||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)||span.start_byte<unit.start_byte
      ||span.end_byte>unit.end_byte||span.end_byte<=span.start_byte||typeof span.quotation!=='string'
      ||!Buffer.from(span.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)))fail('SOURCE_EVIDENCE_INVALID');
  }
  return review;
}

function selectReviewedCalculationAssociations({basis}){
  if(basis.detail_consolidation_review||Object.hasOwn(basis.layout,'detail_consolidation_review_id')){
    require('./combined-event-detail-consolidation').validateAppliedEventDetailConsolidation(basis);
    basis={...basis,layout:basis.detail_consolidation_review.parent_layout};
  }
  const reviews=basis.calculation_association_reviews||[],ids=basis.layout.calculation_association_review_ids;
  if(!Array.isArray(reviews))fail('SELECTION_INVALID');
  if(ids===undefined){if(reviews.length)fail('SELECTION_INVALID');return [];}
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||!equal(ids,reviews.map(row=>row.review_id)))fail('SELECTION_INVALID');
  const seen=new Set();
  return reviews.flatMap(review=>validateReviewedCalculationAssociations({basis,review}).map(link=>{
    const key=link.proposal_event_id+'\0'+link.calculation_record_ref.record_id;
    if(seen.has(key))fail('DUPLICATE_LINK');seen.add(key);
    return {...link,review_id:review.review_id};
  }));
}

function applyReviewedCalculationAssociations({basis,reading,review}){
  const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
  const original=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(original).some(key=>!equal(reading[key],original[key])))fail('READING_CHANGED');
  validateReviewedCalculationAssociations({basis,review});
  if(basis.calculation_association_reviews?.some(row=>row.review_id===review.review_id))fail('ALREADY_APPLIED');
  const layout=clone(basis.layout);
  layout.calculation_association_review_ids=[...(layout.calculation_association_review_ids||[]),review.review_id];
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const next={...basis,layout,calculation_association_reviews:[...(basis.calculation_association_reviews||[]),clone(review)]};
  const result=createCombinedLawyerReadingDraft(next);
  const body={schema:'combined-calculation-association-application/1',review_id:review.review_id,
    parent_revision:original.revision,reading_revision:result.revision,parent_layout_id:basis.layout.layout_id,layout_id:layout.layout_id,
    changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...body,application_id:contentId('combined-calculation-association-application',body)};
  next.calculation_association_applications=[...(basis.calculation_association_applications||[]),receipt];
  return {basis:next,reading:result,receipt};
}
function rebaseReviewedCalculationAssociations({parent_basis,basis,review,parent_revision,reading_revision,source_units,canonical_bytes}){
  const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
  if(!parent_revision||!reading_revision
    ||createCombinedLawyerReadingDraft(parent_basis).revision!==parent_revision
    ||createCombinedLawyerReadingDraft(basis).revision!==reading_revision)fail('REBASE_VERSION_CHANGED');
  for(const key of ['source_account','fact_account','source_index','semantic_review','reference_limitations']){
    if(!equal(parent_basis[key],basis[key]))fail('REBASE_DEPENDENCY_CHANGED');
  }
  const links=validateReviewedCalculationAssociations({basis:parent_basis,review});
  const rebased=createReviewedCalculationAssociations({basis,links,source_units,canonical_bytes});
  const body={schema:'combined-calculation-association-rebase/1',parent_revision,reading_revision,
    prior_review_id:review.review_id,review_id:rebased.review_id,source_binding:clone(review.source_binding),
    unchanged_links:true,changed_fact_records:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {review:rebased,receipt:{...body,rebase_id:contentId('combined-calculation-association-rebase',body)}};
}
module.exports={createReviewedCalculationAssociations,validateReviewedCalculationAssociations,selectReviewedCalculationAssociations,
  applyReviewedCalculationAssociations,rebaseReviewedCalculationAssociations};
