'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {validateCombinedReadingViewLinks}=require('./combined-reading-view-linking');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {createCombinedSearchIndex}=require('./combined-search');
const {createHash}=require('node:crypto');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const clone=value=>structuredClone(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_READING_CLASSIFICATIONS_'+code);};

function applyReviewedReadingClassifications({input,request,output,review,reading,background_source=null}={}){
  const checked=validateCombinedReadingViewLinks(output,request,input),basis=input.basis;
  const original=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(original).some(key=>!equal(reading[key],original[key]))
    ||['event_account','source_index','layout'].some(key=>Object.hasOwn(reading,key)&&!equal(reading[key],basis[key])))fail('READING_CHANGED');
  if(reading.presentation_hints)require('./combined-reading-delivery').validateCombinedReadingPresentationHints(reading.presentation_hints,reading,basis);
  if(!exact(review,['schema','request_id','output_id','parent_layout_id','reviewer_kind','human_review','fact_acceptance','decisions','review_id'])
    ||review.schema!=='combined-reading-classification-review/1'||review.request_id!==request.request_id
    ||review.output_id!==contentId('combined-reading-view-link-output',output)||review.parent_layout_id!==basis.layout.layout_id
    ||review.reviewer_kind!=='AGENT_SOURCE_REVIEW'||review.human_review!=='NOT_REVIEWED'||review.fact_acceptance!==false
    ||!Array.isArray(review.decisions)||review.decisions.length!==request.items.length)fail('REVIEW_INVALID');
  const {review_id,...reviewBody}=review;
  if(review_id!==contentId('combined-reading-classification-review',reviewBody))fail('REVIEW_CHANGED');
  const layout=clone(basis.layout),applied=[],unapplied=[],seen=new Set();
  for(const decision of review.decisions){
    if(!exact(decision,['item_id','state','evidence_span_ids','rationale'])||seen.has(decision.item_id)
      ||!['SUPPORTED','UNRESOLVED'].includes(decision.state)||typeof decision.rationale!=='string'
      ||!decision.rationale.trim()||decision.rationale.length>4000)fail('REVIEW_DECISION_INVALID');
    seen.add(decision.item_id);
    const item=request.items.find(row=>row.item_id===decision.item_id),model=output.decisions.find(row=>row.item_id===decision.item_id);
    const record=item&&request.records.find(row=>equal(row.record_ref,item.record_ref));
    if(!record||!hasSelectedFactEvidence(decision.evidence_span_ids,record.selected_evidence_span_ids))fail('REVIEW_EVIDENCE_INVALID');
    if(decision.state!=='SUPPORTED'){unapplied.push({item_id:item.item_id,state:'UNRESOLVED',reason:decision.rationale});continue;}
    if(model.state!=='SUPPORTED')fail('UNRESOLVED_MODEL_CANNOT_BE_UPGRADED');
    if(!['process','documents'].includes(item.view)||!equal(model.identity_record_ref,item.record_ref)){
      unapplied.push({item_id:item.item_id,state:'NOT_APPLIED',reason:'CROSS_RECORD_RELATIONSHIP_APPLICATION_REQUIRED'});continue;
    }
    if(model.relationship_claim.references.length!==1||!equal(model.relationship_claim.references[0].record_ref,item.record_ref)
      ||!hasSelectedFactEvidence(model.relationship_claim.references[0].evidence_span_ids,decision.evidence_span_ids))fail('REVIEW_EVIDENCE_INVALID');
    const owner=basis.event_account.events.find(event=>event.event_id===model.relationship_claim.owner_event_id);
    const selected=layout.events.find(row=>row.event_id===owner?.event_id);
    if(!owner||!selected||owner.presentation.membership.state==='HELD'
      ||!owner.members.some(ref=>equal(ref.record_ref,item.record_ref)))fail('OWNING_EVENT_REQUIRED');
    if(item.view==='process'){
      const duplicate=layout.views.process.find(row=>row.party_record_id===item.record_ref.record_id
        &&row.party_label===model.party_label);
      if(duplicate){if(!duplicate.event_ids.includes(owner.event_id))duplicate.event_ids.push(owner.event_id);}
      else layout.views.process.push({party_record_id:item.record_ref.record_id,party_label:model.party_label,event_ids:[owner.event_id]});
    } else {
      const claims=owner.claims.filter(claim=>owner.presentation.displayable_claim_ids.includes(claim.claim_id)
        &&selected.claims.some(row=>row.claim_id===claim.claim_id)
        &&claim.references.length===1&&equal(claim.references[0].record_ref,item.record_ref));
      if(!claims.length)fail('OWN_RECORD_CLAIMS_REQUIRED');
      const claim_ids=claims.map(row=>row.claim_id),title=claim_ids.includes(selected.title_claim_id)?selected.title_claim_id:null;
      const duplicate=layout.views.documents.find(row=>row.title_record_id===item.record_ref.record_id);
      if(duplicate)fail('DOCUMENT_ALREADY_SELECTED');
      layout.views.documents.push({title_record_id:item.record_ref.record_id,...(title?{title_claim_id:title}:{}),claim_ids});
    }
    applied.push({item_id:item.item_id,view:item.view,record_ref:clone(item.record_ref),event_id:owner.event_id});
  }
  if(request.items.some(item=>!seen.has(item.item_id)))fail('REVIEW_COVERAGE_INVALID');
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const receiptBody={schema:'combined-reading-classification-application/1',parent_layout_id:basis.layout.layout_id,
    layout_id:layout.layout_id,request_id:request.request_id,output_id:review.output_id,review_id,applied,unapplied,
    changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,
    source_semantics:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...receiptBody,application_id:contentId('combined-reading-classification-application',receiptBody)};
  const nextBasis={...basis,layout,view_classification_applications:[...(basis.view_classification_applications||[]),receipt]};
  const nextReading={...reading,...createCombinedLawyerReadingDraft(nextBasis),event_account:basis.event_account,
    source_index:basis.source_index,layout};
  if(reading.presentation_hints){
    nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:nextReading.revision};
    nextBasis.presentation_hints=clone(nextReading.presentation_hints);
  }
  const search_index=background_source?createCombinedSearchIndex({...nextBasis,background_source}):null;
  return {reading:nextReading,basis:nextBasis,receipt,review:clone(review),
    unresolved:unapplied,remaining_items:checked.remaining_items,search_index,
    search_state:search_index?'REBUILT_EXACT_ACCOUNTS':'SEARCH_REBUILD_REQUIRED',
    parent_revision:reading.revision,source_semantics:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
}
function validateReviewedDocumentHistory({basis,review}){
  const {review_id,...body}=review||{},facts=basis.fact_account;
  if(!exact(body,['schema','fact_account_id','source_account_id','event_account_id','source_binding','histories','reviewer_kind','human_review','fact_acceptance'])
    ||body.schema!=='combined-document-history-review/1'||review_id!==contentId('combined-document-history-review',body)
    ||body.fact_account_id!==facts.account_id||body.source_account_id!==facts.source_account_id
    ||typeof body.event_account_id!=='string'||!equal(body.source_binding,facts.source_binding)
    ||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||!Array.isArray(body.histories)||!body.histories.length)fail('DOCUMENT_HISTORY_REVIEW_INVALID');
  const {account_id,...factBody}=facts,{event_account_id,...eventBody}=basis.event_account;
  if(contentId('combined-fact-account',factBody)!==account_id||contentId('combined-event-account',eventBody)!==event_account_id
    ||contentId('ordinary-chronological-account',basis.source_account)!==facts.source_account_id)fail('DOCUMENT_HISTORY_ACCOUNT_INVALID');
  const projected=basis.semantic_review?projectCombinedSemanticFacts({fact_account:facts,source_account:basis.source_account,
    review:basis.semantic_review,expected_review_id:basis.semantic_review.review_id}):null;
  const safe=new Map((projected?projected.records:facts.records.filter(row=>row.checks.structural.state==='PASS'
    &&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state)).map(row=>({record_ref:row.record_ref,
      safe_value:row.record.value,held_fields:[]}))).map(row=>[row.record_ref.record_id,row]));
  const records=new Map(facts.records.map(row=>[row.record_ref.record_id,row])),claims=new Map(),retainedClaims=new Map(),anchors=new Set(),claimed=new Set();
  for(const event of basis.event_account.events){
    const layout=basis.layout.events.find(row=>row.event_id===event.event_id);
    if(!layout||event.presentation.membership.state==='HELD')continue;
    for(const claim of event.claims)if(event.presentation.displayable_claim_ids.includes(claim.claim_id)){
      retainedClaims.set(claim.claim_id,{claim,event,layout});
      if(layout.claims.some(row=>row.claim_id===claim.claim_id))claims.set(claim.claim_id,{claim,event,layout});
    }
  }
  for(const history of body.histories){
    if(!exact(history,['title_record_ref','title_claim_id','claim_reviews',...(Object.hasOwn(history,'party_identity')?['party_identity']:[]),
      ...(Object.hasOwn(history,'redundant_claims')?['redundant_claims']:[])])||!Array.isArray(history.claim_reviews)||!history.claim_reviews.length
      ||anchors.has(history.title_record_ref?.record_id))fail('DOCUMENT_HISTORY_INVALID');
    anchors.add(history.title_record_ref.record_id);
    const identity=records.get(history.title_record_ref.record_id),safeIdentity=safe.get(history.title_record_ref.record_id);
    if(!identity||!equal(identity.record_ref,history.title_record_ref)||!safeIdentity||safeIdentity.held_fields.length
      ||!['process.signing','negotiation.event','process.material_event','exclusivity.entered'].includes(identity.record_ref.concept_id))fail('DOCUMENT_HISTORY_IDENTITY_INVALID');
    const owners=basis.event_account.events.filter(event=>[...event.members,...event.context].some(ref=>equal(ref.record_ref,identity.record_ref)));
    if(!owners.some(event=>event.presentation.membership.state!=='HELD'&&basis.layout.events.some(row=>row.event_id===event.event_id&&row.kind!=='PROPOSAL')))
      fail('DOCUMENT_HISTORY_IDENTITY_INVALID');
    if(history.party_identity!==undefined){
      const party=history.party_identity;
      if(!exact(party,['label','references','rationale'])||typeof party.label!=='string'||!party.label.trim()
        ||typeof party.rationale!=='string'||!party.rationale.trim()||party.rationale.length>4000
        ||!Array.isArray(party.references)||!party.references.length)fail('DOCUMENT_HISTORY_PARTY_INVALID');
      let named=false,document=false;
      for(const ref of party.references){
        const record=records.get(ref?.record_ref?.record_id),selected=safe.get(ref?.record_ref?.record_id);
        if(!exact(ref,['record_ref','field','expected_value','evidence_span_ids'])||!record||!selected
          ||!equal(record.record_ref,ref.record_ref)||selected.held_fields.some(hold=>[ref.field,'concept_id'].includes(hold.field))
          ||!['parties','bidder','position_owner','actors','subject'].includes(ref.field)
          ||!(typeof ref.expected_value==='string'?ref.expected_value.trim():Array.isArray(ref.expected_value)
            &&ref.expected_value.length&&ref.expected_value.every(value=>typeof value==='string'&&value.trim()))
          ||!equal(selected.safe_value[ref.field],ref.expected_value)
          ||!hasSelectedFactEvidence(ref.evidence_span_ids,record.selected_evidence_span_ids))fail('DOCUMENT_HISTORY_PARTY_INVALID');
        if(['parties','bidder','position_owner'].includes(ref.field)
          &&(Array.isArray(ref.expected_value)?ref.expected_value.includes(party.label):ref.expected_value===party.label))named=true;
        if(equal(ref.record_ref,history.title_record_ref))document=true;
      }
      if(!named||!document)fail('DOCUMENT_HISTORY_PARTY_INVALID');
    }
    if(history.title_claim_id!==null){
      const title=retainedClaims.get(history.title_claim_id)?.claim;
      if(!title||title.fact_account_id!==facts.account_id
        ||title.claim_id!==contentId('combined-event-claim',{fact_account_id:title.fact_account_id,membership_id:title.membership_id,
          text:title.text,references:title.references})
        ||!title.references.some(ref=>equal(ref.record_ref,identity.record_ref))
        ||title.references.some(ref=>{
          const record=records.get(ref.record_ref.record_id),projected=safe.get(ref.record_ref.record_id);
          return !record||!equal(record.record_ref,ref.record_ref)||!projected||projected.held_fields.length
            ||!hasSelectedFactEvidence(ref.evidence_span_ids,record.selected_evidence_span_ids);
        }))fail('DOCUMENT_HISTORY_TITLE_INVALID');
    }
    for(const item of history.claim_reviews){
      if(!exact(item,['claim_id','references','state','rationale',...(Object.hasOwn(item,'date_reference')?['date_reference']:[]),
        ...(Object.hasOwn(item,'source_statement_support')?['source_statement_support']:[])])||item.state!=='SUPPORTED_PROPOSED'||typeof item.rationale!=='string'
        ||!item.rationale.trim()||item.rationale.length>4000||!Array.isArray(item.references)||claimed.has(item.claim_id))fail('DOCUMENT_HISTORY_CLAIM_INVALID');
      claimed.add(item.claim_id);
      const selected=claims.get(item.claim_id),claim=selected?.claim;
      if(!claim)fail('DOCUMENT_HISTORY_CLAIM_INVALID');
      if(claim.claim_id!==contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,
        text:claim.text,references:claim.references}))fail('DOCUMENT_HISTORY_CLAIM_INVALID');
      const heldAssessments=(basis.semantic_review?.assessments||[]).filter(assessment=>
        claim.references.some(ref=>equal(ref.record_ref,assessment.record_ref)));
      const support=item.source_statement_support;
      if(support!==undefined&&(!heldAssessments.length||!exact(support,['semantic_review_id','claim','held_assessments','rationale'])
        ||support.semantic_review_id!==basis.semantic_review?.review_id||!equal(support.claim,claim)
        ||!equal(support.held_assessments,heldAssessments)||heldAssessments.some(row=>row.field==='concept_id')
        ||typeof support.rationale!=='string'||!support.rationale.trim()||support.rationale.length>4000))
        fail('DOCUMENT_HISTORY_SOURCE_STATEMENT_INVALID');
      const expected=new Map(claim.references.map(ref=>[ref.record_ref.record_id,ref]));
      if(!expected.has(identity.record_ref.record_id))expected.set(identity.record_ref.record_id,{record_ref:identity.record_ref,
        evidence_span_ids:identity.selected_evidence_span_ids});
      if(item.references.length!==expected.size||new Set(item.references.map(ref=>ref?.record_ref?.record_id)).size!==expected.size)fail('DOCUMENT_HISTORY_EVIDENCE_INVALID');
      for(const ref of item.references){
        const required=expected.get(ref?.record_ref?.record_id),record=records.get(ref?.record_ref?.record_id),safeRecord=safe.get(ref?.record_ref?.record_id);
        if(!exact(ref,['record_ref','evidence_span_ids'])||!required||!record||!equal(record.record_ref,ref.record_ref)||!safeRecord
          ||(safeRecord.held_fields.length&&(!support||!claim.references.some(row=>equal(row.record_ref,ref.record_ref))))
          ||!hasSelectedFactEvidence(ref.evidence_span_ids,record.selected_evidence_span_ids)
          ||!required.evidence_span_ids.every(id=>ref.evidence_span_ids.includes(id)))fail('DOCUMENT_HISTORY_EVIDENCE_INVALID');
      }
      if(Object.hasOwn(item,'date_reference')){
        const date=item.date_reference,rule={ 'process.material_event':['event_date','DOCUMENTATION'],
          'process.signing':['signing_date','EXECUTION'] }[identity.record_ref.concept_id];
        const proof=item.references.find(ref=>equal(ref.record_ref,identity.record_ref));
        if(!exact(date,['record_ref','evidence_span_ids','field','expected_value','purpose'])||!rule
          ||!equal(date.record_ref,identity.record_ref)||!proof||!equal(date.evidence_span_ids,proof.evidence_span_ids)
          ||date.field!==rule[0]||date.purpose!==rule[1]||date.expected_value!==safeIdentity.safe_value[date.field]
          ||typeof date.expected_value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date.expected_value)
          ||!Number.isFinite(Date.parse(date.expected_value))
          ||new Date(date.expected_value).toISOString().slice(0,10)!==date.expected_value)fail('DOCUMENT_HISTORY_DATE_INVALID');
      }
    }
    if(history.redundant_claims!==undefined){
      if(!Array.isArray(history.redundant_claims)||!history.redundant_claims.length)fail('DOCUMENT_HISTORY_REDUNDANCY_INVALID');
      const reviewed=new Set(history.claim_reviews.map(row=>row.claim_id)),omitted=new Set();
      for(const row of history.redundant_claims){
        if(!exact(row,['claim_id','retained_claim_ids','rationale'])||!reviewed.has(row.claim_id)||omitted.has(row.claim_id)
          ||typeof row.rationale!=='string'||!row.rationale.trim()||row.rationale.length>4000
          ||!Array.isArray(row.retained_claim_ids)||!row.retained_claim_ids.length
          ||new Set(row.retained_claim_ids).size!==row.retained_claim_ids.length
          ||row.retained_claim_ids.some(id=>id===row.claim_id||!reviewed.has(id)))fail('DOCUMENT_HISTORY_REDUNDANCY_INVALID');
        omitted.add(row.claim_id);
        const original=claims.get(row.claim_id),retained=row.retained_claim_ids.map(id=>claims.get(id));
        if(!require('./reviewed-claim-consolidation').sameEventEvidenceCovered(original,retained))
          fail('DOCUMENT_HISTORY_REDUNDANCY_EVIDENCE_INVALID');
      }
      if(history.redundant_claims.some(row=>row.retained_claim_ids.some(id=>omitted.has(id))))fail('DOCUMENT_HISTORY_REDUNDANCY_INVALID');
    }
  }
  return clone(body.histories);
}

function createReviewedDocumentHistory({basis,histories,source_units,canonical_bytes}){
  const original=createCombinedLawyerReadingDraft(basis),facts=basis.fact_account,binding=facts.source_binding,range=binding.background_range;
  const sha=value=>createHash('sha256').update(value).digest('hex');
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256||!Array.isArray(source_units)
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256)fail('DOCUMENT_HISTORY_SOURCE_INVALID');
  const body={schema:'combined-document-history-review/1',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    event_account_id:basis.event_account.event_account_id,source_binding:clone(binding),histories:clone(histories),
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const review={...body,review_id:contentId('combined-document-history-review',body)};
  validateReviewedDocumentHistory({basis,review});
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  for(const id of new Set(histories.flatMap(history=>[...history.claim_reviews.flatMap(item=>item.references),
    ...(history.party_identity?.references||[])].flatMap(ref=>ref.evidence_span_ids)))){
    const span=evidence.get(id),unit=span&&source_units.find(row=>row.source_unit_id===span.source_unit_id);
    if(!unit||unit.document_id!==binding.document_id||span.document_id!==binding.document_id||!range.source_unit_ids.includes(unit.source_unit_id)
      ||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)||unit.start_byte<range.start_byte
      ||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte||typeof unit.text!=='string'
      ||!Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte))
      ||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)||span.start_byte<unit.start_byte
      ||span.end_byte>unit.end_byte||span.end_byte<=span.start_byte||typeof span.quotation!=='string'
      ||!Buffer.from(span.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)))fail('DOCUMENT_HISTORY_SOURCE_EVIDENCE_INVALID');
  }
  return {review,parent_revision:original.revision,source_semantics:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
}

function applyReviewedDocumentHistory({basis,reading,review}){
  const original=createCombinedLawyerReadingDraft(basis);
  if(!reading||Object.keys(original).some(key=>!equal(reading[key],original[key])))fail('READING_CHANGED');
  if(basis.document_history_reviews?.some(row=>row.review_id===review?.review_id))fail('DOCUMENT_HISTORY_ALREADY_APPLIED');
  const histories=validateReviewedDocumentHistory({basis,review}),layout=clone(basis.layout),approved=new Set(histories.flatMap(row=>row.claim_reviews.map(item=>item.claim_id)));
  const merged=new Map(histories.map(row=>[row.title_record_ref.record_id,row]));
  layout.views.documents=layout.views.documents.flatMap(row=>{
    if(merged.has(row.title_record_id))return [];
    const claim_ids=row.claim_ids.filter(id=>!approved.has(id));
    return claim_ids.length?[{...row,claim_ids,...(row.identity_links?{identity_links:row.identity_links.filter(link=>claim_ids.includes(link.claim_id))}:{}),
      ...(row.history_links?{history_links:row.history_links.filter(link=>claim_ids.includes(link.claim_id))}:{})}]:[];
  });
  for(const history of histories){
    const prior=basis.layout.views.documents.find(row=>row.title_record_id===history.title_record_ref.record_id);
    const omitted=new Set((history.redundant_claims||[]).map(row=>row.claim_id));
    const claim_ids=[...new Set([...(prior?.claim_ids||[]),...history.claim_reviews.map(item=>item.claim_id)])].filter(id=>!omitted.has(id));
    layout.views.documents.push({...(prior||{}),title_record_id:history.title_record_ref.record_id,
      ...(history.title_claim_id?{title_claim_id:history.title_claim_id}:{}),claim_ids,
      history_links:[...(prior?.history_links||[]).filter(link=>!approved.has(link.claim_id)),
        ...history.claim_reviews.filter(item=>!omitted.has(item.claim_id)).map(item=>({claim_id:item.claim_id,review_id:review.review_id}))]});
  }
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const receiptBody={schema:'combined-document-history-application/1',review_id:review.review_id,parent_layout_id:basis.layout.layout_id,
    layout_id:layout.layout_id,changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,
    previous_document_rows:clone(basis.layout.views.documents),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...receiptBody,application_id:contentId('combined-document-history-application',receiptBody)};
  const nextBasis={...basis,layout,document_history_reviews:[...(basis.document_history_reviews||[]),clone(review)],
    document_history_applications:[...(basis.document_history_applications||[]),receipt]};
  const nextReading={...reading,...createCombinedLawyerReadingDraft(nextBasis),event_account:basis.event_account,source_index:basis.source_index,layout};
  if(reading.presentation_hints){nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:nextReading.revision};
    nextBasis.presentation_hints=clone(nextReading.presentation_hints);}
  return {basis:nextBasis,reading:nextReading,receipt,parent_revision:reading.revision,source_semantics:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
}
function restoreReviewedDocumentHistoryParent(basis){
  const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
  createCombinedLawyerReadingDraft(basis);
  const receipt=basis.document_history_applications?.at(-1),review=basis.document_history_reviews?.at(-1);
  if(!receipt||!review||receipt.review_id!==review.review_id||receipt.layout_id!==basis.layout.layout_id
    ||!Array.isArray(receipt.previous_document_rows))fail('DOCUMENT_HISTORY_REPLAY_REQUIRED');
  const layout=clone(basis.layout);
  layout.views.documents=clone(receipt.previous_document_rows);
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  if(layout.layout_id!==receipt.parent_layout_id)fail('DOCUMENT_HISTORY_PARENT_CHANGED');
  const parent={...basis,layout,document_history_reviews:basis.document_history_reviews.slice(0,-1),
    document_history_applications:basis.document_history_applications.slice(0,-1)};
  const reading=createCombinedLawyerReadingDraft(parent);
  const replay=applyReviewedDocumentHistory({basis:parent,reading,review});
  if(!equal(replay.receipt,receipt)||!equal(replay.basis.layout,basis.layout))fail('DOCUMENT_HISTORY_REPLAY_CHANGED');
  return parent;
}
module.exports={applyReviewedReadingClassifications,createReviewedDocumentHistory,validateReviewedDocumentHistory,applyReviewedDocumentHistory,restoreReviewedDocumentHistoryParent};
