'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {sameEventEvidenceCovered}=require('./reviewed-claim-consolidation');
const clone=x=>structuredClone(x),sha=x=>createHash('sha256').update(x).digest('hex');
const fail=code=>{throw Error('EVENT_DETAIL_CONSOLIDATION_'+code);};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&equal(Object.keys(x).sort(),keys.slice().sort());
const dense=x=>Array.isArray(x)&&Reflect.ownKeys(x).length===x.length+1&&Array.from({length:x.length},(_,i)=>Object.hasOwn(x,i)).every(Boolean);
const seal=(kind,x,key)=>{const body=clone(x);delete body[key];return {...body,[key]:contentId(kind,body)};};
function validateReviewedEventDetailConsolidation({basis,review}){
  const {review_id,...body}=review||{},facts=basis.fact_account,account=basis.event_account;
  if(!exact(body,['schema','reading_revision','parent_layout','fact_account_id','event_account_id','source_account_id','source_binding','semantic_review_id','entries','evidence','reviewer_kind','human_review','fact_acceptance','provider_call'])
    ||!['reviewed-event-detail-consolidation/1','reviewed-event-detail-consolidation/2'].includes(body.schema)||review_id!==contentId('event-detail-consolidation-review',body)
    ||!/^([a-f0-9]{64})$/.test(body.reading_revision)||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false||body.provider_call!==null
    ||body.fact_account_id!==facts.account_id||body.event_account_id!==account.event_account_id
    ||body.source_account_id!==facts.source_account_id||!equal(body.source_binding,facts.source_binding)
    ||body.semantic_review_id!==(basis.semantic_review?.review_id||null)
    ||!dense(body.entries)||!body.entries.length||!dense(body.evidence))fail('REVIEW_INVALID');
  const parent=body.parent_layout;
  if(!parent||seal('combined-lawyer-reading-layout',parent,'layout_id').layout_id!==parent.layout_id
    ||parent.fact_account_id!==facts.account_id||parent.event_account_id!==account.event_account_id
    ||Object.hasOwn(parent,'detail_consolidation_review_id'))fail('PARENT_INVALID');
  const omitted=new Set(),required=new Set();
  const associationClaims=new Set(),associationRecords=new Set();
  for(const association of basis.calculation_association_reviews||[]){
    for(const proof of association.proofs||[]){
      for(const witness of [proof.identity,proof.valuation]){
        if(witness?.claim?.claim_id)associationClaims.add(witness.claim.claim_id);
        for(const ref of witness?.references||[])associationRecords.add(ref.record_ref.record_id);
      }
      associationRecords.add(proof.target_record_ref?.record_id);associationRecords.add(proof.calculation_record_ref?.record_id);
    }
    for(const link of association.links||[]){
      associationClaims.add(link.claim_id);associationRecords.add(link.proposal_record_ref?.record_id);associationRecords.add(link.calculation_record_ref?.record_id);
      for(const ref of link.references||[])associationRecords.add(ref.record_ref.record_id);
    }
  }
  for(const row of body.entries){
    if(!exact(row,['event_id','claim','retained_claims','rationale'])||!row.claim||!dense(row.retained_claims)||!row.retained_claims.length
      ||typeof row.rationale!=='string'||!row.rationale.trim()||row.rationale.length>4000
      ||omitted.has(row.claim.claim_id))fail('ENTRY_INVALID');
    omitted.add(row.claim.claim_id);
    if(associationClaims.has(row.claim.claim_id)||row.claim.references?.some(ref=>associationRecords.has(ref.record_ref.record_id)))fail('CALCULATION_PARTICIPANT');
    const event=account.events.find(e=>e.event_id===row.event_id),selected=parent.events.find(e=>e.event_id===row.event_id);
    if(!event||!selected||event.presentation.membership.state==='HELD')fail('EVENT_INVALID');
    const placement=selected.claims.find(p=>p.claim_id===row.claim.claim_id);
    if(!placement||(body.schema==='reviewed-event-detail-consolidation/1'&&placement.card_role!=='NONE')||selected.title_claim_id===row.claim.claim_id
      ||selected.relationships.some(r=>r.claim_id===row.claim.claim_id))fail('PLACEMENT_INVALID');
    if(new Set(row.retained_claims.map(c=>c.claim_id)).size!==row.retained_claims.length
      ||row.retained_claims.some(c=>c.claim_id===row.claim.claim_id))fail('ENTRY_INVALID');
    for(const claim of [row.claim,...row.retained_claims]){
      if(!equal(event.claims.find(c=>c.claim_id===claim.claim_id),claim)
        ||!event.presentation.displayable_claim_ids.includes(claim.claim_id)||claim.presentation.state==='HELD'
        ||!selected.claims.some(p=>p.claim_id===claim.claim_id))fail('CLAIM_CHANGED');
      for(const ref of claim.references){
        const record=facts.records.find(r=>equal(r.record_ref,ref.record_ref));
        if(!record||record.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state)
          ||basis.semantic_review?.assessments?.some(a=>equal(a.record_ref,ref.record_ref)&&!['SUPPORTED','SUPPORTED_PROPOSED'].includes(a.state)))fail('HELD_RECORD');
        if(!dense(ref.evidence_span_ids)||!ref.evidence_span_ids.length||ref.evidence_span_ids.some(id=>!record.selected_evidence_span_ids.includes(id)))fail('EVIDENCE_INVALID');
        ref.evidence_span_ids.forEach(id=>required.add(id));
      }
    }
    if(!sameEventEvidenceCovered({event,claim:row.claim},row.retained_claims.map(claim=>({event,claim}))))fail('COVERAGE_INVALID');
  }
  if(body.entries.some(row=>row.retained_claims.some(c=>omitted.has(c.claim_id))))fail('CIRCULAR_OMISSION');
  if(body.evidence.length!==required.size)fail('EVIDENCE_INVALID');
  for(const proof of body.evidence){
    const ev=facts.evidence_catalog.find(e=>e.evidence_span_id===proof?.evidence_span_id);
    if(!required.delete(proof?.evidence_span_id)||!equal(ev,proof)
      ||!facts.source_binding.background_range.source_unit_ids.includes(proof.source_unit_id))fail('EVIDENCE_INVALID');
  }
  return body.entries;
}
function derivedLayout(review){
  const layout=clone(review.parent_layout),omitted=new Set(review.entries.map(x=>x.claim.claim_id));
  for(const event of layout.events)event.claims=review.schema==='reviewed-event-detail-consolidation/2'
    ?event.claims.map(x=>omitted.has(x.claim_id)?{...x,detail_visibility:'SUPPRESSED_BY_REVIEW'}:x)
    :event.claims.filter(x=>!omitted.has(x.claim_id));
  layout.detail_consolidation_review_id=review.review_id;
  return seal('combined-lawyer-reading-layout',layout,'layout_id');
}
function validateAppliedEventDetailConsolidation(basis){
  const review=basis.detail_consolidation_review;
  if(!review||basis.layout.detail_consolidation_review_id!==review.review_id)fail('REVIEW_REQUIRED');
  validateReviewedEventDetailConsolidation({basis,review});
  if(!equal(basis.layout,derivedLayout(review)))fail('LAYOUT_CHANGED');
}
function createReviewedEventDetailConsolidation({basis,reading,entries,source_units,canonical_bytes,mode='OMIT_PLACEMENT'}){
  if(!['OMIT_PLACEMENT','DETAIL_ONLY'].includes(mode))fail('MODE_INVALID');
  const create=require('./combined-lawyer-reading-draft').createCombinedLawyerReadingDraft;
  if(!equal(create(basis),reading)||Object.hasOwn(basis.layout,'detail_consolidation_review_id'))fail('READING_CHANGED');
  const binding=basis.fact_account.source_binding,range=binding.background_range;
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256||!dense(source_units)
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256||!dense(entries))fail('SOURCE_INVALID');
  const rows=entries.map(row=>{
    if(!exact(row,['event_id','claim_id','retained_claim_ids','rationale'])||!dense(row.retained_claim_ids))fail('ENTRY_INVALID');
    const event=basis.event_account.events.find(e=>e.event_id===row.event_id);
    if(!event)fail('EVENT_INVALID');
    return {event_id:row.event_id,claim:clone(event.claims.find(c=>c.claim_id===row.claim_id)),retained_claims:row.retained_claim_ids.map(id=>clone(event.claims.find(c=>c.claim_id===id))),rationale:row.rationale};
  });
  if(rows.some(r=>!r.claim||r.retained_claims.some(c=>!c)))fail('CLAIM_CHANGED');
  const ids=[...new Set(rows.flatMap(r=>[r.claim,...r.retained_claims].flatMap(c=>c.references.flatMap(ref=>ref.evidence_span_ids))))];
  const evidence=ids.map(id=>{
    const ev=basis.fact_account.evidence_catalog.find(e=>e.evidence_span_id===id),unit=source_units.find(u=>u.source_unit_id===ev?.source_unit_id);
    if(!ev||!unit||unit.document_id!==binding.document_id||ev.document_id!==binding.document_id
      ||!range.source_unit_ids.includes(unit.source_unit_id)||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)
      ||unit.start_byte<range.start_byte||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte
      ||!Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte))
      ||!Number.isSafeInteger(ev.start_byte)||!Number.isSafeInteger(ev.end_byte)||ev.start_byte<unit.start_byte||ev.end_byte>unit.end_byte||ev.end_byte<=ev.start_byte
      ||!Buffer.from(ev.quotation).equals(canonical_bytes.subarray(ev.start_byte,ev.end_byte)))fail('SOURCE_EVIDENCE_INVALID');
    return clone(ev);
  });
  const review=seal('event-detail-consolidation-review',{schema:mode==='DETAIL_ONLY'?'reviewed-event-detail-consolidation/2':'reviewed-event-detail-consolidation/1',reading_revision:reading.revision,parent_layout:clone(basis.layout),
    fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,source_account_id:basis.fact_account.source_account_id,
    source_binding:clone(binding),semantic_review_id:basis.semantic_review?.review_id||null,entries:rows,evidence,
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_call:null},'review_id');
  validateReviewedEventDetailConsolidation({basis,review});return review;
}
function applyReviewedEventDetailConsolidation({basis,reading,review}){
  const create=require('./combined-lawyer-reading-draft').createCombinedLawyerReadingDraft;
  if(!equal(create(basis),reading)||!equal(basis.layout,review?.parent_layout)||reading.revision!==review?.reading_revision)fail('READING_CHANGED');
  validateReviewedEventDetailConsolidation({basis,review});
  const next={...basis,layout:derivedLayout(review),detail_consolidation_review:clone(review)},result=create(next);
  const receipt=seal('event-detail-consolidation-application',{schema:'event-detail-consolidation-application/1',review_id:review.review_id,
    parent_revision:reading.revision,reading_revision:result.revision,parent_layout_id:basis.layout.layout_id,layout_id:next.layout.layout_id,
    changed_fact_records:0,changed_event_claims:0,changed_evidence:0,human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'application_id');
  return {basis:next,reading:result,receipt};
}
module.exports={createReviewedEventDetailConsolidation,validateReviewedEventDetailConsolidation,applyReviewedEventDetailConsolidation,validateAppliedEventDetailConsolidation};
