'use strict';

const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {SCHEMA:WORKLIST_SCHEMA,createInphiConnectedViewWorklist}=require('./prepare-inphi-connected-view-worklist.cjs');
const {createProcessParticipants}=require('../../lib/server/combined-process-participants');
const {createReviewedDocumentHistory}=require('../../lib/server/combined-reading-classifications');
const {createReviewedAdviserWork}=require('../../lib/server/combined-adviser-work');

const SCHEMA='local-inphi-connected-view-source-review-selection/1';
const OUTPUT_SCHEMA='local-inphi-connected-view-reviewed-selections/1';
const clone=structuredClone;
const text=value=>typeof value==='string'&&value.trim().length>0;
const fail=code=>{throw Error(`INPHI_CONNECTED_VIEW_SOURCE_REVIEW_${code}`);};
const refEqual=(left,right)=>isDeepStrictEqual(left,right);
const claimBody=claim=>Object.hasOwn(claim,'fact_account_id')||Object.hasOwn(claim,'membership_id')
  ?{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references}
  :{text:claim.text,references:claim.references};

function itemId(worklistId,view,candidate){
  return contentId('inphi-connected-view-review-item',{worklist_id:worklistId,view,candidate});
}
function verifyWorklist({basis,reading,worklist,inventory}){
  const {worklist_id,...body}=worklist||{};
  const {account_id,...factBody}=basis?.fact_account||{}, {event_account_id,...eventBody}=basis?.event_account||{};
  const {layout_id,...layoutBody}=basis?.layout||{};
  if(body.schema!==WORKLIST_SCHEMA||worklist_id!==contentId('inphi-connected-view-worklist',body)
    ||account_id!==contentId('combined-fact-account',factBody)
    ||event_account_id!==contentId('combined-event-account',eventBody)
    ||layout_id!==contentId('combined-lawyer-reading-layout',layoutBody)
    ||body.fact_account_id!==basis?.fact_account?.account_id||body.event_account_id!==basis?.event_account?.event_account_id
    ||body.reading_revision!==reading?.revision||reading.fact_account_id!==body.fact_account_id
    ||reading.event_account_id!==body.event_account_id||reading.layout_id!==basis?.layout?.layout_id
    ||body.review_required!==true||body.application_performed!==false||body.assembly_performed!==false
    ||body.registration_performed!==false||body.provider_calls!==0||body.fact_acceptance!==false)fail('WORKLIST_INVALID');
  for(const view of ['process','documents','advisers'])if(!Array.isArray(body[view]?.candidates)||!Array.isArray(body[view]?.unsupported))fail('WORKLIST_INVALID');
  const unsupported=[...body.process.unsupported,...body.documents.unsupported,...body.advisers.unsupported];
  if(body.unsupported_count!==unsupported.length)fail('WORKLIST_INVALID');
  let rebuilt;
  try{rebuilt=createInphiConnectedViewWorklist({basis,reading,inventory});}catch{fail('WORKLIST_INVALID');}
  if(!isDeepStrictEqual(rebuilt,worklist))fail('WORKLIST_INVALID');
  return worklist_id;
}
function readingIndex(basis){
  const facts=new Map(),events=new Map(),layouts=new Map(),claims=new Map(),eventClaims=new Map();
  for(const row of basis.fact_account.records){if(facts.has(row.record_ref.record_id))fail('BASIS_DUPLICATE');facts.set(row.record_ref.record_id,row);}
  for(const event of basis.event_account.events){if(events.has(event.event_id))fail('BASIS_DUPLICATE');events.set(event.event_id,event);}
  for(const layout of basis.layout.events){if(layouts.has(layout.event_id))fail('BASIS_DUPLICATE');layouts.set(layout.event_id,layout);}
  for(const [eventId,event] of events){
    const layout=layouts.get(eventId);if(!layout||event.presentation?.membership?.state==='HELD')continue;
    const placed=new Set([layout.title_claim_id,...layout.claims.map(row=>row.claim_id)].filter(Boolean));
    const displayable=new Set(event.presentation?.displayable_claim_ids||[]),rows=[];
    for(const claim of event.claims){
      if(claim.claim_id!==contentId('combined-event-claim',claimBody(claim)))fail('CLAIM_ID_INVALID');
      if(!Array.isArray(claim.references)||claim.references.some(reference=>{
        const record=facts.get(reference?.record_ref?.record_id);
        return !record||!refEqual(record.record_ref,reference.record_ref)||!Array.isArray(reference.evidence_span_ids)
          ||!reference.evidence_span_ids.length||reference.evidence_span_ids.some(id=>!record.selected_evidence_span_ids.includes(id));
      }))fail('CLAIM_BINDING_INVALID');
      if(!placed.has(claim.claim_id)||!displayable.has(claim.claim_id))continue;
      if(claims.has(claim.claim_id))fail('BASIS_DUPLICATE');claims.set(claim.claim_id,{event_id:eventId,claim});rows.push(claim);
    }
    eventClaims.set(eventId,rows);
  }
  return {facts,events,layouts,claims,eventClaims};
}
function fact(index,reference){
  const row=index.facts.get(reference?.record_id);
  if(!row||!refEqual(row.record_ref,reference))fail('CANDIDATE_BINDING_INVALID');
  return row;
}
function claimsFor(index,eventId,recordRef){
  return (index.eventClaims.get(eventId)||[]).filter(claim=>claim.references.some(ref=>refEqual(ref.record_ref,recordRef))).map(claim=>claim.claim_id);
}
function verifyCandidate(view,candidate,index){
  if(candidate?.state!=='REVIEW_REQUIRED'||!text(candidate.required_review))fail('CANDIDATE_BINDING_INVALID');
  if(view==='process'){
    const identity=fact(index,candidate.identity?.record_ref),activity=fact(index,candidate.activity?.record_ref);
    const event=index.events.get(candidate.event_id);
    const identityValues=Array.isArray(candidate.identity.expected_value)?candidate.identity.expected_value:[candidate.identity.expected_value];
    const activityValues=Array.isArray(candidate.activity.expected_value)?candidate.activity.expected_value:[candidate.activity.expected_value];
    if(!event||event.membership_id!==candidate.membership_id||!event.members.some(row=>refEqual(row.record_ref,activity.record_ref))
      ||!['parties','party','bidder','position_owner'].includes(candidate.identity.field)
      ||!['bidder','position_owner','recipient','actors','parties','recipients'].includes(candidate.activity.field)
      ||!identityValues.includes(candidate.party)||!activityValues.includes(candidate.party)
      ||!Object.hasOwn(identity.record.value,candidate.identity.field)||!Object.hasOwn(activity.record.value,candidate.activity.field)
      ||!refEqual(candidate.identity.expected_value,identity.record.value[candidate.identity.field])
      ||!refEqual(candidate.activity.expected_value,activity.record.value[candidate.activity.field])
      ||!refEqual(candidate.identity.evidence_span_ids,identity.selected_evidence_span_ids)
      ||!refEqual(candidate.activity.evidence_span_ids,activity.selected_evidence_span_ids)
      ||!refEqual(candidate.generated_claim_ids,claimsFor(index,candidate.event_id,activity.record_ref)))fail('CANDIDATE_BINDING_INVALID');
  }else if(view==='documents'){
    const identity=fact(index,candidate.title_record_ref),event=index.events.get(candidate.owner_event_id);
    const owner=(index.eventClaims.get(candidate.owner_event_id)||[]).map(claim=>claim.claim_id);
    const identityClaims=claimsFor(index,candidate.owner_event_id,identity.record_ref);
    if(!event||!['process.signing','exclusivity.entered'].includes(identity.record_ref.concept_id)
      ||![...event.members,...event.context].some(row=>refEqual(row.record_ref,identity.record_ref))
      ||!refEqual(candidate.owner_claim_ids,owner)||!refEqual(candidate.identity_claim_ids,identityClaims)
      ||!refEqual(candidate.possible_title_claim_ids,identityClaims)
      ||!refEqual(candidate.evidence_span_ids,identity.selected_evidence_span_ids))fail('CANDIDATE_BINDING_INVALID');
  }else if(view==='advisers'){
    const identity=fact(index,candidate.adviser_record_ref),work=fact(index,candidate.work_record_ref);
    const selected=index.claims.get(candidate.claim_id);
    if(identity.record_ref.concept_id!=='adviser.engagement'||!['adviser.advice','adviser.opinion'].includes(work.record_ref.concept_id)
      ||!text(identity.record.value.adviser)||identity.record.value.adviser!==work.record.value.adviser
      ||!selected||selected.event_id!==candidate.owner_event_id||!refEqual(selected.claim,candidate.claim)
      ||!selected.claim.references.some(ref=>refEqual(ref.record_ref,work.record_ref))
      ||!refEqual(candidate.identity_evidence_span_ids,identity.selected_evidence_span_ids)
      ||!refEqual(candidate.work_evidence_span_ids,work.selected_evidence_span_ids))fail('CANDIDATE_BINDING_INVALID');
  }else fail('VIEW_INVALID');
}
function assessment(value,max=4000){
  return value?.state==='SUPPORTED_PROPOSED'&&value.method==='AGENT_SOURCE_COMPARISON'
    &&text(value.rationale)&&value.rationale.length<=max&&value.human_review==='NOT_REVIEWED'&&value.provider_call===null;
}
function verifySupported(view,candidate,decision){
  if(view==='process'){
    const link=decision.link;
    if(!link||link.event_id!==candidate.event_id||link.membership_id!==candidate.membership_id||link.party!==candidate.party
      ||!refEqual(link.identity,candidate.identity)||!refEqual(link.activity,candidate.activity)
      ||!['PRINCIPAL','REPRESENTATIVES','LEGAL_COUNSEL'].includes(link.capacity)||!assessment(link.source_assessment,3000))fail('SUPPORTED_SELECTION_INVALID');
    return {value:clone(link),unresolved:[]};
  }
  if(view==='documents'){
    const history=decision.history,owner=new Set(candidate.owner_claim_ids),reviewed=history?.claim_reviews?.map(row=>row.claim_id)||[];
    const unresolved=decision.unresolved_claims||[],unresolvedIds=unresolved.map(row=>row?.claim_id),partition=[...reviewed,...unresolvedIds];
    if(!history||!refEqual(history.title_record_ref,candidate.title_record_ref)
      ||!(history.title_claim_id===null||candidate.possible_title_claim_ids.includes(history.title_claim_id))
      ||!Array.isArray(history.claim_reviews)||!history.claim_reviews.length||!Array.isArray(unresolved)
      ||new Set(partition).size!==partition.length||partition.length!==owner.size||partition.some(id=>!owner.has(id))
      ||unresolved.some(row=>!text(row?.rationale)||!Array.isArray(row.reviewed_evidence_span_ids)
        ||!row.reviewed_evidence_span_ids.length||row.reviewed_evidence_span_ids.some(id=>!candidate.evidence_span_ids.includes(id))))fail('SUPPORTED_SELECTION_INVALID');
    return {value:clone(history),unresolved:unresolved.map(row=>({item_id:decision.item_id,candidate:clone(candidate),claim_id:row.claim_id,
      rationale:row.rationale,reviewed_evidence_span_ids:clone(row.reviewed_evidence_span_ids),state:'UNRESOLVED'}))};
  }
  const link=decision.link;
  if(!link||!refEqual(link.adviser_record_ref,candidate.adviser_record_ref)
    ||!refEqual(link.alias_record_refs,candidate.alias_record_refs)||link.owner_event_id!==candidate.owner_event_id
    ||link.claim_id!==candidate.claim_id||!refEqual(link.claim,candidate.claim)||!assessment(link.source_assessment))fail('SUPPORTED_SELECTION_INVALID');
  return {value:clone(link),unresolved:[]};
}
function validateDecisionSet({view,candidates,decisions,worklistId,index}){
  if(!Array.isArray(decisions)||decisions.length!==candidates.length)fail('DECISIONS_INCOMPLETE');
  const expected=new Map();
  for(const candidate of candidates){verifyCandidate(view,candidate,index);const id=itemId(worklistId,view,candidate);if(expected.has(id))fail('CANDIDATE_DUPLICATE');expected.set(id,candidate);}
  const supported=[],unresolved=[],seen=new Set();
  for(const decision of decisions){
    const candidate=expected.get(decision?.item_id);
    if(!candidate||seen.has(decision.item_id))fail('DECISIONS_INCOMPLETE');seen.add(decision.item_id);
    if(decision.state==='SUPPORTED'){
      const checked=verifySupported(view,candidate,decision);supported.push(checked.value);unresolved.push(...checked.unresolved);
    }
    else if(decision.state==='UNRESOLVED'){
      if(!text(decision.rationale)||!Array.isArray(decision.reviewed_evidence_span_ids)||!decision.reviewed_evidence_span_ids.length)fail('UNRESOLVED_INVALID');
      const allowed=new Set(view==='process'?[...candidate.identity.evidence_span_ids,...candidate.activity.evidence_span_ids]
        :view==='documents'?candidate.evidence_span_ids:[...candidate.identity_evidence_span_ids,...candidate.work_evidence_span_ids]);
      if(decision.reviewed_evidence_span_ids.some(id=>!allowed.has(id)))fail('UNRESOLVED_INVALID');
      unresolved.push({item_id:decision.item_id,candidate:clone(candidate),rationale:decision.rationale,
        reviewed_evidence_span_ids:clone(decision.reviewed_evidence_span_ids),state:'UNRESOLVED'});
    }else fail('DECISION_STATE_INVALID');
  }
  return {supported,unresolved};
}

function prepareInphiConnectedViewSourceReviews(input={}){
  if(!input||Object.keys(input).some(key=>!['basis','reading','worklist','inventory','source_review','source_units','canonical_bytes'].includes(key)))fail('CONSTRUCTOR_OVERRIDE_FORBIDDEN');
  const {basis,reading,worklist,inventory,source_review,source_units,canonical_bytes}=input;
  const worklistId=verifyWorklist({basis,reading,worklist,inventory}),index=readingIndex(basis);
  if(source_review?.schema!==SCHEMA||source_review.worklist_id!==worklistId
    ||source_review.fact_account_id!==worklist.fact_account_id||source_review.event_account_id!==worklist.event_account_id
    ||source_review.reading_revision!==worklist.reading_revision||source_review.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||source_review.human_review!=='NOT_REVIEWED'||source_review.provider_calls!==0||source_review.fact_acceptance!==false
    ||!source_review.decisions)fail('SOURCE_REVIEW_INVALID');
  const process=validateDecisionSet({view:'process',candidates:worklist.process.candidates,
    decisions:source_review.decisions.process,worklistId,index});
  const documents=validateDecisionSet({view:'documents',candidates:worklist.documents.candidates,
    decisions:source_review.decisions.documents,worklistId,index});
  const advisers=validateDecisionSet({view:'advisers',candidates:worklist.advisers.candidates,
    decisions:source_review.decisions.advisers,worklistId,index});
  const processReview=process.supported.length?createProcessParticipants({basis,links:process.supported,source_units,canonical_bytes}):null;
  const documentReview=documents.supported.length?createReviewedDocumentHistory({basis,histories:documents.supported,source_units,canonical_bytes}):null;
  const adviserReview=advisers.supported.length?createReviewedAdviserWork({basis,links:advisers.supported,source_units,canonical_bytes}):null;
  const body={schema:OUTPUT_SCHEMA,worklist_id:worklistId,fact_account_id:worklist.fact_account_id,
    event_account_id:worklist.event_account_id,reading_revision:worklist.reading_revision,
    process_review:clone(processReview),document_review:clone(documentReview),adviser_review:clone(adviserReview),
    unresolved:{process:process.unresolved,documents:documents.unresolved,advisers:advisers.unresolved},
    preserved_unsupported:{process:clone(worklist.process.unsupported),documents:clone(worklist.documents.unsupported),
      advisers:clone(worklist.advisers.unsupported)},reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',
    application_performed:false,registration_performed:false,provider_calls:0,fact_acceptance:false};
  return {...body,selection_id:contentId('inphi-connected-view-reviewed-selections',body)};
}

module.exports={SCHEMA,OUTPUT_SCHEMA,itemId,prepareInphiConnectedViewSourceReviews};
