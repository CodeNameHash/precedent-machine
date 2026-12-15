'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const clone=value=>structuredClone(value),sha=value=>createHash('sha256').update(value).digest('hex');
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&equal(Object.keys(value).sort(),[...keys].sort());
const text=value=>typeof value==='string'&&value.trim().length>0;
const fail=code=>{throw Error('COMBINED_ADVISER_WORK_'+code);};

function validateReviewedAdviserWork({basis,review}){
  const facts=basis.fact_account,{review_id,...body}=review||{};
  if(!exact(body,['schema','fact_account_id','source_account_id','event_account_id','source_binding','links','human_review','fact_acceptance'])
    ||body.schema!=='combined-adviser-work-review/1'||review_id!==contentId('combined-adviser-work-review',body)
    ||body.fact_account_id!==facts.account_id||body.source_account_id!==facts.source_account_id
    ||body.event_account_id!==basis.event_account.event_account_id||!equal(body.source_binding,facts.source_binding)
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false||!Array.isArray(body.links)||!body.links.length)fail('BINDING_INVALID');
  const {account_id,...factBody}=facts,{event_account_id,...eventBody}=basis.event_account;
  if(account_id!==contentId('combined-fact-account',factBody)||event_account_id!==contentId('combined-event-account',eventBody)
    ||contentId('ordinary-chronological-account',basis.source_account)!==facts.source_account_id)fail('ACCOUNT_INVALID');
  const projected=basis.semantic_review?projectCombinedSemanticFacts({fact_account:facts,source_account:basis.source_account,
    review:basis.semantic_review,expected_review_id:basis.semantic_review.review_id}):null;
  const safe=new Map((projected?projected.records:facts.records.filter(row=>row.checks.structural.state==='PASS'
    &&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state)).map(row=>({record_ref:row.record_ref,safe_value:row.record.value,held_fields:[]})))
    .map(row=>[row.record_ref.record_id,row]));
  const records=new Map(facts.records.map(row=>[row.record_ref.record_id,row])),seen=new Set();
  for(const link of body.links){
    if(!exact(link,['adviser_record_ref','alias_record_refs','owner_event_id','claim_id','claim','references','source_assessment'])
      ||!Array.isArray(link.alias_record_refs)||!Array.isArray(link.references))fail('LINK_INVALID');
    const key=link.adviser_record_ref?.record_id+'\0'+link.claim_id;if(seen.has(key))fail('LINK_DUPLICATE');seen.add(key);
    const identity=records.get(link.adviser_record_ref?.record_id),identitySafe=safe.get(link.adviser_record_ref?.record_id);
    if(!identity||!equal(identity.record_ref,link.adviser_record_ref)||identity.record_ref.concept_id!=='adviser.engagement'
      ||!identitySafe||identitySafe.held_fields.some(hold=>['adviser','client','disclosed_role'].includes(hold.field))
      ||!text(identitySafe.safe_value.adviser)||!text(identitySafe.safe_value.client)||!text(identitySafe.safe_value.disclosed_role))fail('IDENTITY_INVALID');
    const names=new Set([identitySafe.safe_value.adviser]);
    for(const ref of link.alias_record_refs){const row=safe.get(ref?.record_id);
      if(!row||!equal(row.record_ref,ref)||ref.concept_id!=='entity.alias'||row.held_fields.length
        ||![row.safe_value.entity_name,row.safe_value.alias].includes(identitySafe.safe_value.adviser))fail('ALIAS_INVALID');
      names.add(row.safe_value.entity_name);names.add(row.safe_value.alias);
    }
    const owner=basis.event_account.events.find(event=>event.event_id===link.owner_event_id),selected=basis.layout.events.find(row=>row.event_id===link.owner_event_id);
    const claim=owner?.claims.find(row=>row.claim_id===link.claim_id);
    if(!claim||!equal(claim,link.claim)||owner.presentation.membership.state==='HELD'
      ||!owner.presentation.displayable_claim_ids.includes(link.claim_id)||!selected?.claims.some(row=>row.claim_id===link.claim_id))fail('CLAIM_INVALID');
    if(!claim.references.some(ref=>{const row=safe.get(ref.record_ref.record_id);return row
      &&['adviser.advice','adviser.opinion'].includes(row.record_ref.concept_id)&&names.has(row.safe_value.adviser);}))fail('WORK_IDENTITY_INVALID');
    const required=new Map(claim.references.map(ref=>[ref.record_ref.record_id,ref]));
    for(const ref of [identity.record_ref,...link.alias_record_refs])if(!required.has(ref.record_id))required.set(ref.record_id,
      {record_ref:ref,evidence_span_ids:records.get(ref.record_id).selected_evidence_span_ids});
    if(link.references.length!==required.size||new Set(link.references.map(ref=>ref?.record_ref?.record_id)).size!==required.size)fail('EVIDENCE_INVALID');
    for(const ref of link.references){const row=records.get(ref?.record_ref?.record_id),wanted=required.get(ref?.record_ref?.record_id),safeRow=safe.get(ref?.record_ref?.record_id);
      if(!exact(ref,['record_ref','evidence_span_ids'])||!row||!wanted||!equal(row.record_ref,ref.record_ref)||!safeRow
        ||safeRow.held_fields.length||!hasSelectedFactEvidence(ref.evidence_span_ids,row.selected_evidence_span_ids)
        ||!wanted.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id)))fail('EVIDENCE_INVALID');
    }
    const assessment=link.source_assessment;
    if(!exact(assessment,['state','method','rationale','human_review','provider_call'])||assessment.state!=='SUPPORTED_PROPOSED'
      ||assessment.method!=='AGENT_SOURCE_COMPARISON'||!text(assessment.rationale)||assessment.rationale.length>4000
      ||assessment.human_review!=='NOT_REVIEWED'||assessment.provider_call!==null)fail('ASSESSMENT_INVALID');
  }
  return clone(body.links);
}

function createReviewedAdviserWork({basis,links,source_units,canonical_bytes}){
  const facts=basis.fact_account,binding=facts.source_binding,range=binding.background_range;
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256||!Array.isArray(source_units)
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256)fail('SOURCE_INVALID');
  const body={schema:'combined-adviser-work-review/1',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    event_account_id:basis.event_account.event_account_id,source_binding:clone(binding),links:clone(links),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const review={...body,review_id:contentId('combined-adviser-work-review',body)};
  validateReviewedAdviserWork({basis,review});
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

function applyReviewedAdviserWork({basis,reading,review}){
  const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
  const original=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(original).some(key=>!equal(reading[key],original[key])))fail('READING_CHANGED');
  const links=validateReviewedAdviserWork({basis,review}),layout=clone(basis.layout);
  if(basis.adviser_work_reviews?.some(row=>row.review_id===review.review_id))fail('ALREADY_APPLIED');
  for(const link of links){
    const row=layout.views.advisers.find(row=>row.adviser_record_id===link.adviser_record_ref.record_id);if(!row)fail('VIEW_IDENTITY_MISSING');
    if(!row.claim_ids.includes(link.claim_id))row.claim_ids.push(link.claim_id);
    row.work_links=[...(row.work_links||[]),{claim_id:link.claim_id,review_id:review.review_id}];
  }
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const body={schema:'combined-adviser-work-application/1',review_id:review.review_id,parent_layout_id:basis.layout.layout_id,
    layout_id:layout.layout_id,changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...body,application_id:contentId('combined-adviser-work-application',body)};
  const nextBasis={...basis,layout,adviser_work_reviews:[...(basis.adviser_work_reviews||[]),clone(review)],
    adviser_work_applications:[...(basis.adviser_work_applications||[]),receipt]};
  const nextReading={...reading,...createCombinedLawyerReadingDraft(nextBasis),event_account:basis.event_account,source_index:basis.source_index,layout};
  if(reading.presentation_hints){nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:nextReading.revision};nextBasis.presentation_hints=clone(nextReading.presentation_hints);}
  return {basis:nextBasis,reading:nextReading,receipt};
}
module.exports={createReviewedAdviserWork,validateReviewedAdviserWork,applyReviewedAdviserWork};
