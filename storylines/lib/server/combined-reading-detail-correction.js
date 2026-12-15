'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {validateCombinedReadingGeneration}=require('./combined-reading-generation');
const {resolveCombinedFact}=require('./combined-fact-account');
const {resolveCombinedSemanticFields}=require('./combined-semantic-review');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const clone=value=>structuredClone(value);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const seal=(body,key,kind)=>({...body,[key]:contentId(kind,body)});
const fail=code=>{throw Error('READING_DETAIL_CORRECTION_'+code);};
const reviewTypes=[
  ['adviser_work_reviews','combined-adviser-work-review',(basis,review)=>require('./combined-adviser-work').validateReviewedAdviserWork({basis,review})],
  ['reading_limitation_reviews','reading-limitation-review',(basis,review)=>require('./combined-reading-limitation-review').validateReadingLimitationReview(basis,review,{applied:true})]
];
function replaceReviewIds(layout,ids){
  for(const adviser of layout.views.advisers||[])for(const link of adviser.work_links||[]){
    link.review_id=ids.get(link.review_id)||link.review_id;
  }
  if(layout.reading_limitation_review_ids)layout.reading_limitation_review_ids=
    layout.reading_limitation_review_ids.map(id=>ids.get(id)||id);
}
function rebuild(basis,parent=null,reviewChanges=[]){
  const {event_account_id,...events}=basis.event_account;
  basis.event_account=seal(events,'event_account_id','combined-event-account');
  if(parent){
    for(const key of ['fact_account','source_account','semantic_review','original_generations']){
      if(!equal(basis[key],parent[key]))fail('REVIEW_SOURCE_CHANGED');
    }
    const ids=new Map();
    for(const [field,kind,validate] of reviewTypes){
      if(!parent[field]?.length)continue;
      const original=clone(parent[field]);
      const successor=original.map(review=>{
        validate(parent,review);
        const {review_id,...body}=review;
        const updated=seal({...clone(body),event_account_id:basis.event_account.event_account_id},'review_id',kind);
        validate(basis,updated);
        ids.set(review_id,updated.review_id);
        return updated;
      });
      basis[field]=successor;
      reviewChanges.push({field,original,successor:clone(successor)});
    }
    replaceReviewIds(basis.layout,ids);
  }
  const {layout_id,...layout}=basis.layout;
  basis.layout=seal({...layout,event_account_id:basis.event_account.event_account_id},'layout_id','combined-lawyer-reading-layout');
  return createCombinedLawyerReadingDraft(basis);
}
function correctedDetailIds({basis,reading,reference_history}){
  if(basis.detail_text_correction){
    const parent=restoreReadingDetailCorrectionParent({basis,reading,reference_history});
    const ids=correctedDetailIds({...parent,reference_history});
    ids.set(parent.event_id,ids.get(parent.event_id).map(id=>id===parent.original_claim_id?parent.successor_claim_id:id));
    return ids;
  }
  if(!reference_history)fail('REFERENCE_HISTORY_REQUIRED');
  return require('./combined-reference-correction-history').referenceCorrectionDetailWitness({
    ...reference_history,basis,revision:reading.revision});
}
function applyReadingDetailCorrection({reading,basis,correction,reference_history}){
  const {correction_id,...body}=correction||{};
  if(correction_id!==contentId('reading-detail-text-correction',body)
    ||body.schema!=='reading-detail-text-correction/1'
    ||Object.keys(body).sort().join('|')!==['schema','parent_revision','original_generations_sha256','event_id','claim_id','original_claim_sha256','text','rationale','reviewer_kind','human_review','fact_acceptance'].sort().join('|')
    ||body.reviewer_kind!=='AGENT_SOURCE_CORRECTION'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||typeof body.text!=='string'||!body.text.trim()||body.text.length>3000
    ||typeof body.rationale!=='string'||!body.rationale.trim())fail('INVALID');
  if(basis.account_summary_applications?.length)fail('ORIGINAL_BASELINE_REQUIRED');
  if(basis.detail_text_correction)restoreReadingDetailCorrectionParent({reading,basis,reference_history});
  const rendered=createCombinedLawyerReadingDraft(basis);
  if(rendered.revision!==reading.revision||!equal(rendered.draft,reading.draft)
    ||body.parent_revision!==reading.revision||!basis.original_generations?.length
    ||body.original_generations_sha256!==hash(basis.original_generations))fail('PARENT_CHANGED');
  const event=basis.event_account.events.find(e=>e.event_id===body.event_id),layout=basis.layout.events.find(e=>e.event_id===body.event_id);
  const original=event?.claims.find(c=>c.claim_id===body.claim_id),placement=layout?.claims.filter(p=>p.claim_id===body.claim_id);
  if(!original||hash(original)!==body.original_claim_sha256||original.text===body.text)fail('CLAIM_CHANGED');
  if(original.fact_account_id!==basis.fact_account.account_id||original.membership_id!==event.membership_id)fail('CLAIM_BINDING_CHANGED');
  if(placement?.length!==1||placement[0].card_role!=='NONE'||layout.title_claim_id===body.claim_id
    ||JSON.stringify(basis.layout.views).includes(body.claim_id)
    ||basis.layout.events.some(e=>JSON.stringify(e.relationships).includes(body.claim_id)))fail('DETAIL_ONLY_REQUIRED');
  if(original.presentation.state==='HELD'||original.checks.model.state==='CONFLICTING'
    ||original.checks.model.state==='UNRESOLVED')fail('HELD_CLAIM');
  if(basis.reference_correction_application){
    if(!correctedDetailIds({basis,reading,reference_history}).get(body.event_id)?.includes(body.claim_id))fail('ORIGINAL_DETAIL_REQUIRED');
  }else{
  const generations=basis.original_generations.filter(g=>(!g.event_ids||g.event_ids.includes(body.event_id))
    &&g.output.proposed_claims.some(p=>p.event_id===body.event_id));
  if(generations.length!==1)fail('ORIGINAL_DETAIL_REQUIRED');
  for(const generation of generations){
    validateCombinedReadingGeneration(generation.output,generation.request);
    const selected=generation.request.events.find(e=>e.event_id===body.event_id);
    if(generation.request.binding.fact_account_id!==basis.fact_account.account_id
      ||generation.request.binding.source_account_id!==basis.fact_account.source_account_id
      ||!selected||!equal(selected.members,event.members)||!equal(selected.context,event.context))fail('GENERATION_BINDING_CHANGED');
  }
  const generated=generations.flatMap(g=>g.output.proposed_claims.filter(p=>p.event_id===body.event_id)
    .flatMap(p=>Object.values(p.detail).flat())).filter(c=>c.text===original.text&&equal(c.references,original.references));
  if(generated.length!==1)fail('ORIGINAL_DETAIL_REQUIRED');
  }
  for(const reference of original.references){
    const fact=resolveCombinedFact(basis.fact_account,{account_id:basis.fact_account.account_id,record_ref:reference.record_ref});
    if(fact.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state)
      ||!hasSelectedFactEvidence(reference.evidence_span_ids,fact.selected_evidence_span_ids))fail('HELD_SOURCE');
    if(basis.semantic_review){
      const safe=resolveCombinedSemanticFields({fact_account:basis.fact_account,source_account:basis.source_account,
        review:basis.semantic_review,record_ref:reference.record_ref});
      if(!safe.coded_search_eligible||safe.held_fields.length)fail('HELD_SOURCE');
    }
  }
  const claimBody={fact_account_id:original.fact_account_id,membership_id:original.membership_id,
    text:body.text,references:clone(original.references)};
  const successor={...claimBody,claim_id:contentId('combined-event-claim',claimBody),
    checks:{structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'},
    presentation:{state:'DRAFT',reason:null}};
  const next={...basis,event_account:clone(basis.event_account),layout:clone(basis.layout)};
  const changed=next.event_account.events.find(e=>e.event_id===body.event_id);
  if(changed.claims.some(c=>c.claim_id===successor.claim_id))fail('DUPLICATE_SUCCESSOR');
  changed.claims[changed.claims.findIndex(c=>c.claim_id===body.claim_id)]=successor;
  changed.presentation.displayable_claim_ids=changed.presentation.displayable_claim_ids.map(id=>id===body.claim_id?successor.claim_id:id);
  next.layout.events.find(e=>e.event_id===body.event_id).claims.find(p=>p.claim_id===body.claim_id).claim_id=successor.claim_id;
  const reviewChanges=[];
  const nextRendered=rebuild(next,basis,reviewChanges);
  const receipt=seal({schema:'reading-detail-text-correction-receipt/1',correction:clone(correction),
    original_claim:clone(original),successor_claim:clone(successor),successor_revision:nextRendered.revision,
    change:'AUTHORED_DETAIL_TEXT_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false,
    ...(reviewChanges.length?{review_rebindings:reviewChanges}:{}),
    ...(basis.detail_text_correction?{previous_correction:clone(basis.detail_text_correction)}:{})},'receipt_id','reading-detail-text-correction-receipt');
  next.detail_text_correction=receipt;
  return {basis:next,reading:{...reading,...nextRendered,event_account:next.event_account,layout:next.layout,detail_text_correction:receipt},receipt};
}
function restoreReadingDetailCorrectionParent({reading,basis,reference_history}){
  const receipt=basis.detail_text_correction;
  if(!receipt||receipt.receipt_id!==contentId('reading-detail-text-correction-receipt',Object.fromEntries(Object.entries(receipt).filter(([k])=>k!=='receipt_id'))))fail('RECEIPT_CHANGED');
  const parent={...basis,event_account:clone(basis.event_account),layout:clone(basis.layout)};
  if(receipt.review_rebindings){
    const ids=new Map(),seen=new Set();
    for(const {field,original,successor} of receipt.review_rebindings){
      if(!reviewTypes.some(([name])=>name===field)||seen.has(field)||!Array.isArray(original)
        ||!Array.isArray(successor)||original.length!==successor.length||!equal(basis[field],successor))fail('REVIEW_CHANGED');
      seen.add(field);
      original.forEach((review,index)=>ids.set(successor[index].review_id,review.review_id));
      parent[field]=clone(original);
    }
    replaceReviewIds(parent.layout,ids);
  }
  if(receipt.previous_correction)parent.detail_text_correction=clone(receipt.previous_correction);
  else delete parent.detail_text_correction;
  const {event_id,claim_id}=receipt.correction,newId=receipt.successor_claim.claim_id;
  const event=parent.event_account.events.find(e=>e.event_id===event_id),index=event?.claims.findIndex(c=>c.claim_id===newId);
  if(index===undefined||index<0||!equal(event.claims[index],receipt.successor_claim))fail('SUCCESSOR_CHANGED');
  event.claims[index]=clone(receipt.original_claim);
  event.presentation.displayable_claim_ids=event.presentation.displayable_claim_ids.map(id=>id===newId?claim_id:id);
  const placement=parent.layout.events.find(e=>e.event_id===event_id)?.claims.find(p=>p.claim_id===newId);
  if(!placement)fail('SUCCESSOR_CHANGED');placement.claim_id=claim_id;
  const parentReading={...reading,...rebuild(parent),event_account:parent.event_account,layout:parent.layout};
  if(receipt.previous_correction)parentReading.detail_text_correction=clone(receipt.previous_correction);
  else delete parentReading.detail_text_correction;
  const replay=applyReadingDetailCorrection({reading:parentReading,basis:parent,correction:receipt.correction,reference_history});
  if(!equal(replay.receipt,receipt)||!equal(replay.basis.event_account,basis.event_account)
    ||!equal(replay.basis.layout,basis.layout)||!equal(replay.reading.draft,reading.draft)
    ||replay.reading.revision!==reading.revision)fail('REPLAY_CHANGED');
  return {reading:parentReading,basis:parent,original_claim_id:claim_id,successor_claim_id:newId,event_id};
}
function applyReviewedMembershipQuotation({membership_rebind,review,expected_review_id}){
 const assert=require('node:assert/strict'),{assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
 const rebound=require('./reviewed-reading-membership-rebind').rebindReviewedReadingMembership({original_request:membership_rebind.original_request,original_output:membership_rebind.original_output,request:membership_rebind.request,review:membership_rebind.review,expected_review_id:membership_rebind.review.review_id});
 assert.deepEqual(rebound,membership_rebind,'MEMBERSHIP_QUOTATION_REBIND_CHANGED');
 assert.equal(rebound.review.schema,'reviewed-reading-membership-rebind/2','MEMBERSHIP_QUOTATION_SAME_SCHEMA_REQUIRED');
 const {review_id,...body}=review;assert.equal(review_id,expected_review_id);assert.equal(review_id,contentId('reviewed-membership-quotation',body));
 const moveAdvice=body.schema==='reviewed-membership-quotation-advice-reclassification/1';
 keys(body,['schema','membership_derivation_id','event_id','record_ref','evidence_span_ids','section','original_detail','quotation','removed_limitations','rationale','reviewer_kind','human_acceptance',...(moveAdvice?['original_section']:[])]);
 assert(moveAdvice||body.schema==='reviewed-membership-quotation/1');assert.equal(body.membership_derivation_id,rebound.derivation_id);assert.equal(body.reviewer_kind,'INDEPENDENT_AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const request=rebound.request,event=request.events.find(e=>e.event_id===body.event_id);assert(event);assert(event.members.some(r=>equal(r.record_ref,body.record_ref)),'MEMBERSHIP_QUOTATION_FOREIGN_MEMBER');assert(rebound.review.added_record_ids.includes(body.record_ref.record_id));
 const records=request.records.filter(r=>equal(r.record_ref,body.record_ref));assert.equal(records.length,1);const record=records[0],value=require('./combined-reading-generation').originalCombinedReadingRecordValue(request,record);
 assert(['negotiation.event','process.material_event'].includes(body.record_ref.concept_id));
 if(body.record_ref.concept_id==='process.material_event'){assert.equal(value.occurrence_scope,'MEETING_DETAIL');assert.equal(body.section,'discussion');assert.equal(body.quotation,value.description);}
 else{assert.equal(body.section,'terms');assert.equal(body.quotation,value.disclosed_position);}
 assert(Array.isArray(body.evidence_span_ids)&&body.evidence_span_ids.length>0&&new Set(body.evidence_span_ids).size===body.evidence_span_ids.length);
 const spans=body.evidence_span_ids.map(id=>{assert(record.selected_evidence_span_ids.includes(id));const e=request.evidence_bank.find(e=>e.evidence_span_id===id);assert(e);return e;});
 for(let i=1;i<spans.length;i++)assert(spans[i].start_byte>=spans[i-1].end_byte);assert.equal(body.quotation,spans.map(e=>e.quotation).join(' '),'MEMBERSHIP_QUOTATION_NOT_EXACT_SOURCE');
 const output=clone(rebound.output),target=output.proposed_claims.find(c=>c.event_id===body.event_id),details=target.detail[body.section];assert(Array.isArray(details));
 const replacement={text:body.quotation,references:[{record_ref:clone(body.record_ref),evidence_span_ids:clone(body.evidence_span_ids)}]};
 if(moveAdvice){
  assert.equal(body.record_ref.concept_id,'process.material_event');assert.equal(body.original_section,'advice');assert.equal(body.section,'discussion');assert(body.original_detail&&body.original_detail.references.length>0);
  const oldDetails=target.detail.advice,indices=oldDetails.map((d,i)=>equal(d,body.original_detail)?i:-1).filter(i=>i>=0);assert.equal(indices.length,1,'MEMBERSHIP_QUOTATION_OLD_PARAGRAPH_CHANGED');
  for(const reference of body.original_detail.references){
   assert.equal(reference.record_ref.concept_id,'adviser.advice');assert(rebound.original_request.events.find(e=>e.event_id===body.event_id).members.some(r=>equal(r.record_ref,reference.record_ref)),'MEMBERSHIP_QUOTATION_ORIGINAL_MEMBER_REQUIRED');
   const oldRecord=request.records.find(r=>equal(r.record_ref,reference.record_ref));assert(oldRecord);assert(reference.evidence_span_ids.length>0);
   for(const id of reference.evidence_span_ids){assert(oldRecord.selected_evidence_span_ids.includes(id));const oldSpan=request.evidence_bank.find(e=>e.evidence_span_id===id);assert(oldSpan);assert(spans.some(span=>['document_id','source_unit_id','start_byte','end_byte','quotation'].every(key=>equal(oldSpan[key],span[key]))),'MEMBERSHIP_QUOTATION_DIFFERENT_SOURCE');}
   replacement.references.push(clone(reference));
  }
  assert(!details.some(d=>d.text===body.quotation));oldDetails.splice(indices[0],1);details.push(replacement);
 }
 else if(body.original_detail===null){assert(!details.some(d=>d.text===body.quotation));details.push(replacement);}
 else{const indices=details.map((d,i)=>equal(d,body.original_detail)?i:-1).filter(i=>i>=0);assert.equal(indices.length,1,'MEMBERSHIP_QUOTATION_OLD_PARAGRAPH_CHANGED');details[indices[0]]=replacement;}
 assert(Array.isArray(body.removed_limitations)&&new Set(body.removed_limitations).size===body.removed_limitations.length);for(const text of body.removed_limitations){assert.equal(target.limitations.filter(x=>x===text).length,1,'MEMBERSHIP_QUOTATION_LIMITATION_CHANGED');target.limitations=target.limitations.filter(x=>x!==text);}
 validateCombinedReadingGeneration(output,request);
 const result={schema:'reviewed-membership-quotation-result/1',membership_rebind:clone(rebound),review:clone(review),request:clone(request),output,provider_calls:0,human_acceptance:false,publication:false};return {derivation_id:contentId('reviewed-membership-quotation-result',result),...result};
}
module.exports={applyReadingDetailCorrection,restoreReadingDetailCorrectionParent,applyReviewedMembershipQuotation};
