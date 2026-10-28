'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const kind='combined-valuation-association-proof';
const clone=value=>structuredClone(value);
const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=reason=>{throw Error('COMBINED_VALUATION_ASSOCIATION_'+reason);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&equal(Object.keys(value).sort(),keys.sort());
const contains=(value,name)=>typeof value==='string'&&value.includes(name);
function sealed(value,key,prefix){const {[key]:id,...body}=value;if(id!==contentId(prefix,body))fail('BINDING_INVALID');}

function validateDualProofValuationAssociation({basis,proof}){
  const {fact_account:facts,event_account:account,source_index:index,layout}=basis;
  sealed(facts,'account_id','combined-fact-account');sealed(account,'event_account_id','combined-event-account');
  sealed(index,'source_index_id','combined-lawyer-reading-source-index');sealed(layout,'layout_id','combined-lawyer-reading-layout');
  if(facts.source_account_id!==contentId('ordinary-chronological-account',basis.source_account)
    ||account.fact_account_id!==facts.account_id||index.fact_account_id!==facts.account_id
    ||layout.fact_account_id!==facts.account_id||layout.event_account_id!==account.event_account_id
    ||layout.source_index_id!==index.source_index_id)fail('BINDING_INVALID');
  const {proof_id,...body}=proof||{};
  if(!exact(body,['schema','fact_account_id','event_account_id','source_index_id','layout_id','source_binding','semantic_review_id',
    'target_event_id','target_record_ref','proposal_name','identity','valuation','calculation_record_ref','rationale',
    'reviewer_kind','human_review','fact_acceptance','provider_calls'])
    ||body.schema!==kind+'/1'||proof_id!==contentId(kind,body)
    ||body.fact_account_id!==facts.account_id||body.event_account_id!==account.event_account_id
    ||body.source_index_id!==index.source_index_id||body.layout_id!==layout.layout_id
    ||!equal(body.source_binding,facts.source_binding)||body.semantic_review_id!==(basis.semantic_review?.review_id||null)
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false||body.provider_calls!==0
    ||typeof body.rationale!=='string'||!body.rationale.trim()||body.rationale.length>4000
    ||typeof body.proposal_name!=='string'||!body.proposal_name.trim())fail('PROOF_INVALID');
  const projected=basis.semantic_review?projectCombinedSemanticFacts({fact_account:facts,source_account:basis.source_account,
    review:basis.semantic_review,expected_review_id:basis.semantic_review.review_id}).records:
    facts.records.filter(row=>row.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state))
      .map(row=>({record_ref:row.record_ref,safe_value:row.record.value,held_fields:[]}));
  const safe=new Map(projected.map(row=>[row.record_ref.record_id,row]));
  const records=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const owners=new Map();
  for(const event of account.events)for(const member of event.members){
    if(owners.has(member.record_ref.record_id))fail('OWNERSHIP_INVALID');owners.set(member.record_ref.record_id,event);
  }
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  function witness(wanted){
    if(!exact(wanted,['event_id','claim','references'])||!Array.isArray(wanted.references))fail('CLAIM_INVALID');
    const event=account.events.find(row=>row.event_id===wanted.event_id),selection=layout.events.find(row=>row.event_id===wanted.event_id);
    const claim=event?.claims.find(row=>row.claim_id===wanted.claim?.claim_id);
    if(!event||event.presentation.membership.state==='HELD'||!claim||!equal(claim,wanted.claim)||claim.presentation.state==='HELD'
      ||!event.presentation.displayable_claim_ids.includes(claim.claim_id)||event.presentation.held_claim_ids.includes(claim.claim_id)
      ||!selection?.claims.some(row=>row.claim_id===claim.claim_id))fail('CLAIM_INVALID');
    if(claim.fact_account_id!==facts.account_id||claim.membership_id!==event.membership_id
      ||claim.claim_id!==contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,
        membership_id:claim.membership_id,text:claim.text,references:claim.references}))fail('CLAIM_INVALID');
    const required=new Map(claim.references.map(ref=>[ref.record_ref.record_id,ref]));
    if(required.size!==wanted.references.length||new Set(wanted.references.map(ref=>ref.record_ref?.record_id)).size!==required.size)fail('EVIDENCE_INVALID');
    for(const ref of wanted.references){
      const row=records.get(ref.record_ref?.record_id),checked=safe.get(ref.record_ref?.record_id),original=required.get(ref.record_ref?.record_id);
      if(!exact(ref,['record_ref','evidence_span_ids'])||!row||!checked||!original||!equal(row.record_ref,ref.record_ref)
        ||!equal(original.record_ref,ref.record_ref)||!equal(checked.record_ref,ref.record_ref)||checked.held_fields.length
        ||!Array.isArray(ref.evidence_span_ids)||!ref.evidence_span_ids.length
        ||new Set(ref.evidence_span_ids).size!==ref.evidence_span_ids.length
        ||!equal([...ref.evidence_span_ids].sort(),[...row.selected_evidence_span_ids].sort())
        ||!original.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id))
        ||ref.evidence_span_ids.some(id=>!evidence.has(id)))fail('EVIDENCE_INVALID');
    }
    return {event,selection,claim};
  }
  const identity=witness(body.identity),valuation=witness(body.valuation);
  const target=owners.get(body.target_record_ref?.record_id),owner=owners.get(body.calculation_record_ref?.record_id);
  if(!target||target.event_id!==body.target_event_id||identity.event.event_id!==target.event_id||identity.selection.kind!=='PROPOSAL'
    ||!equal(target.anchor.record_ref,body.target_record_ref)
    ||!['bid.proposal','negotiation.event'].includes(body.target_record_ref.concept_id)
    ||!identity.claim.references.some(ref=>equal(ref.record_ref,body.target_record_ref))
    ||!owner||owner.event_id!==valuation.event.event_id||valuation.selection.kind!=='BOARD'
    ||body.calculation_record_ref.concept_id!=='process.consideration_calculation'
    ||!valuation.claim.references.some(ref=>equal(ref.record_ref,body.calculation_record_ref)))fail('OWNERSHIP_INVALID');
  const targetValue=safe.get(body.target_record_ref.record_id)?.safe_value;
  const value=safe.get(body.calculation_record_ref.record_id)?.safe_value;
  const namedIdentity=body.target_record_ref.concept_id==='bid.proposal'
    ?targetValue?.proposal_label===body.proposal_name
    :[...String(targetValue?.disclosed_position||'').matchAll(/[“"]([^”"]+)[”"]/g)].some(match=>match[1]===body.proposal_name);
  if(!namedIdentity||!contains(value?.subject,body.proposal_name))fail('IDENTITY_INVALID');
  for(const [recordRef,checkedWitness] of [[body.target_record_ref,body.identity],[body.calculation_record_ref,body.valuation]]){
    const ref=checkedWitness.references.find(ref=>equal(ref.record_ref,recordRef));
    if(!ref?.evidence_span_ids.some(id=>contains(evidence.get(id)?.quotation,body.proposal_name)))fail('IDENTITY_INVALID');
  }
  if(value.result_origin!=='SOURCE_REPORTED'||value.result_unit!=='MONEY'||value.result_basis!=='PER_SHARE'
    ||typeof value.result_amount!=='string'||!/^\d+(?:\.\d+)?$/.test(value.result_amount)
    ||!['CONSIDERATION','PRICE'].includes(value.calculation_kind)
    ||!(/net present value/i.test(value.subject)))fail('VALUATION_INVALID');
  for(const ref of value.related_event_references||[]){
    if(['bid.proposal','negotiation.event'].includes(ref.concept_id)
      &&(ref.kind!=='CANDIDATE'||ref.candidate_id!==body.target_record_ref.record_id
        ||ref.concept_id!==body.target_record_ref.concept_id
        ||!records.get(ref.candidate_id)?.selected_evidence_span_ids.includes(ref.evidence_span_id)))fail('CONFLICTING_TARGET');
  }
  return clone(proof);
}

function createDualProofValuationAssociation({basis,link,source_units,canonical_bytes}){
  if(!exact(link,['target_event_id','target_record_ref','proposal_name','identity','valuation','calculation_record_ref','rationale']))fail('LINK_INVALID');
  const facts=basis.fact_account,binding=facts.source_binding,range=binding.background_range;
  const body={schema:kind+'/1',fact_account_id:facts.account_id,event_account_id:basis.event_account.event_account_id,
    source_index_id:basis.source_index.source_index_id,layout_id:basis.layout.layout_id,source_binding:clone(binding),
    semantic_review_id:basis.semantic_review?.review_id||null,...clone(link),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const proof={...body,proof_id:contentId(kind,body)};
  validateDualProofValuationAssociation({basis,proof});
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256
    ||!Array.isArray(source_units)||new Set(source_units.map(unit=>unit.source_unit_id)).size!==source_units.length)fail('SOURCE_INVALID');
  const ids=new Set([body.identity,body.valuation].flatMap(w=>w.references.flatMap(ref=>ref.evidence_span_ids)));
  for(const id of ids){
    const span=facts.evidence_catalog.find(row=>row.evidence_span_id===id),unit=source_units.find(row=>row.source_unit_id===span.source_unit_id);
    if(!unit||unit.document_id!==binding.document_id||span.document_id!==binding.document_id||!range.source_unit_ids.includes(unit.source_unit_id)
      ||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)||unit.start_byte<range.start_byte
      ||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte||typeof unit.text!=='string'
      ||!Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte))
      ||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)||span.start_byte<unit.start_byte
      ||span.end_byte>unit.end_byte||span.end_byte<=span.start_byte||typeof span.quotation!=='string'
      ||!Buffer.from(span.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)))fail('SOURCE_EVIDENCE_INVALID');
  }
  return proof;
}
function validateReviewedValuationAssociations({basis,review}){
  sealed(basis.layout,'layout_id','combined-lawyer-reading-layout');
  const {review_id,...body}=review||{},reviewKind='combined-calculation-association-review';
  if(!exact(body,['schema','purpose','parent_layout','proofs','reviewer_kind','human_review','fact_acceptance','provider_calls'])
    ||body.schema!==reviewKind+'/2'||body.purpose!=='REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY'
    ||review_id!==contentId(reviewKind,body)||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'
    ||body.fact_acceptance!==false||body.provider_calls!==0||!Array.isArray(body.proofs)||!body.proofs.length)fail('REVIEW_INVALID');
  sealed(body.parent_layout,'layout_id','combined-lawyer-reading-layout');
  const parentIds=body.parent_layout.calculation_association_review_ids||[],currentIds=basis.layout.calculation_association_review_ids||[];
  if(!equal(basis.layout,body.parent_layout)){
    const restored=clone(basis.layout);
    if(!equal(currentIds.slice(0,parentIds.length),parentIds)||currentIds[parentIds.length]!==review_id)fail('PARENT_LAYOUT_INVALID');
    if(Object.hasOwn(body.parent_layout,'calculation_association_review_ids'))restored.calculation_association_review_ids=clone(parentIds);
    else delete restored.calculation_association_review_ids;
    delete restored.layout_id;restored.layout_id=contentId('combined-lawyer-reading-layout',restored);
    if(!equal(restored,body.parent_layout))fail('PARENT_LAYOUT_INVALID');
  }
  const parentBasis={...basis,layout:body.parent_layout},seen=new Set();
  return body.proofs.map(proof=>{
    validateDualProofValuationAssociation({basis:parentBasis,proof});
    const key=proof.target_event_id+'\0'+proof.calculation_record_ref.record_id;
    if(seen.has(key))fail('DUPLICATE_LINK');seen.add(key);
    const references=new Map();
    for(const ref of [...proof.identity.references,...proof.valuation.references]){
      const old=references.get(ref.record_ref.record_id);
      if(old&&!equal(old,ref))fail('EVIDENCE_INVALID');references.set(ref.record_ref.record_id,ref);
    }
    return {proposal_event_id:proof.target_event_id,proposal_record_ref:clone(proof.target_record_ref),
      calculation_owner_event_id:proof.valuation.event_id,calculation_record_ref:clone(proof.calculation_record_ref),
      claim_id:proof.valuation.claim.claim_id,claim:clone(proof.valuation.claim),references:clone([...references.values()]),
      identity_claim_id:proof.identity.claim.claim_id,identity_event_id:proof.identity.event_id,
      valuation_proof_id:proof.proof_id,purpose:body.purpose,rationale:proof.rationale};
  });
}
function createReviewedValuationAssociations({basis,links,source_units,canonical_bytes}){
  if(!Array.isArray(links)||!links.length)fail('LINK_INVALID');
  const body={schema:'combined-calculation-association-review/2',purpose:'REPORTED_VALUATION_PROPOSAL_DISPLAY_ONLY',
    parent_layout:clone(basis.layout),proofs:links.map(link=>createDualProofValuationAssociation({basis,link,source_units,canonical_bytes})),
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const review={...body,review_id:contentId('combined-calculation-association-review',body)};
  validateReviewedValuationAssociations({basis,review});return review;
}
module.exports={createDualProofValuationAssociation,validateDualProofValuationAssociation,
  createReviewedValuationAssociations,validateReviewedValuationAssociations};
