'use strict';
const {createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {applyReviewedCurrentCombinedContext}=require('./combined-current-context-request');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {validateReviewedDocumentHistory,createReviewedDocumentHistory}=require('./combined-reading-classifications');
const {validateReviewedAdviserWork,createReviewedAdviserWork}=require('./combined-adviser-work');
const clone=value=>structuredClone(value),sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=code=>{throw Error('COMBINED_CURRENT_CONTEXT_READING_'+code);};
const claimSlots=new Set(['id','record_id','claim_id','title_claim_id','date_claim_id','relationship_claim_id',
  'record_ids','claim_ids','relationship_claim_ids','relationship_record_ids']);
function mappedIds(value,ids,key=''){
  if(typeof value==='string'&&ids.has(value)){
    if(!claimSlots.has(key))fail('UNRECOGNISED_CLAIM_SLOT');
    return ids.get(value);
  }
  if(Array.isArray(value))return value.map(item=>mappedIds(item,ids,key));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([name,item])=>[name,mappedIds(item,ids,name)]));
  return value;
}
const sealLayout=layout=>{const {layout_id,...body}=layout;return {...body,layout_id:contentId('combined-lawyer-reading-layout',body)};};
function validNativeLineage(lineage,request){
  return !!lineage&&lineage.request_sha256===sha(request)&&lineage.provider_calls===1&&lineage.changed_native_output===0
    &&Number.isFinite(lineage.elapsed_ms)&&lineage.elapsed_ms>=0&&typeof lineage.generation_id==='string'&&!!lineage.generation_id.trim()
    &&['native_final_sha256','parsed_sha256','transport_sha256','result_sha256'].every(key=>/^[a-f0-9]{64}$/.test(lineage[key]||''))
    &&['input_tokens','output_tokens'].every(key=>Number.isSafeInteger(lineage.usage?.[key])&&lineage.usage[key]>=0);
}
function rebindReviewedCurrentContextReading({input,request,output,review,lineage,
  native_output,native_review,native_lineage,source_correction,source_correction_receipt}={}){
  if(!validNativeLineage(lineage,request))fail('NATIVE_LINEAGE_REQUIRED');
  const corrected=[native_output,native_review,native_lineage,source_correction,source_correction_receipt].some(value=>value!==undefined);
  if(corrected){
    if(!native_output||!native_review||!validNativeLineage(native_lineage,request)||!source_correction||!source_correction_receipt)fail('SOURCE_CORRECTION_REQUIRED');
    const checked=require('./combined-current-context-source-correction').correctReviewedCurrentContextIdentity({
      input,request,output:native_output,correction:source_correction});
    if(!equal(checked.output,output)||!equal(checked.receipt,source_correction_receipt)
      ||Object.keys(native_lineage).some(key=>!equal(native_lineage[key],lineage[key]))
      ||lineage.output_origin!=='RECORDED_MODEL_PLUS_EXPLICIT_AGENT_SOURCE_CORRECTION'
      ||lineage.source_correction_id!==source_correction.correction_id
      ||lineage.source_correction_receipt_id!==source_correction_receipt.receipt_id
      ||lineage.corrected_output_id!==contentId('combined-event-context-output',output))fail('SOURCE_CORRECTION_CHANGED');
    applyReviewedCurrentCombinedContext({input,request,output:native_output,review:native_review});
  }else if(lineage.output_origin||lineage.source_correction_id)fail('SOURCE_CORRECTION_REQUIRED');
  const parent=input.basis,previous=createCombinedLawyerReadingDraft(parent);
  const applied=applyReviewedCurrentCombinedContext({input,request,output,review});
  if(applied.state!=='REBIND_REQUIRED')fail('SUPPORTED_CONTEXT_REQUIRED');
  const ids=new Map(applied.application.id_changes.flatMap(event=>event.claims.map(claim=>[claim.prior_claim_id,claim.claim_id])));
  const inverse=new Map([...ids].map(([oldId,newId])=>[newId,oldId]));
  const layout=sealLayout({...mappedIds(parent.layout,ids),event_account_id:applied.event_account.event_account_id});
  const basis={...parent,event_account:applied.event_account,layout};
  delete basis.canonical_bytes;
  const reviewIds=new Map(),proofChanges=[];
  const temporaryLayout=sealLayout({...clone(layout),views:{...clone(layout.views),documents:[],advisers:[]}});
  const temporaryBasis={...basis,layout:temporaryLayout,document_history_reviews:[],adviser_work_reviews:[]};
  const documentReviews=(parent.document_history_reviews||[]).map(original=>{
    const histories=mappedIds(validateReviewedDocumentHistory({basis:parent,review:original}),ids);
    const rebuilt=createReviewedDocumentHistory({basis:temporaryBasis,histories,source_units:input.source_units,
      canonical_bytes:input.canonical_bytes}).review;
    reviewIds.set(original.review_id,rebuilt.review_id);
    proofChanges.push({kind:'DOCUMENT_HISTORY',prior_review_id:original.review_id,review_id:rebuilt.review_id,
      method:'UNCHANGED_SELECTED_SOURCE_REFERENCES_RECHECKED'});
    return rebuilt;
  });
  const claims=new Map(basis.event_account.events.flatMap(event=>event.claims.map(claim=>[claim.claim_id,claim])));
  const adviserReviews=(parent.adviser_work_reviews||[]).map(original=>{
    const links=validateReviewedAdviserWork({basis:parent,review:original}).map(link=>{
      const claim_id=ids.get(link.claim_id)||link.claim_id,claim=claims.get(claim_id);
      if(!claim||!equal(claim.text,link.claim.text)||!equal(claim.references,link.claim.references))fail('ADVISER_CLAIM_CHANGED');
      return {...link,claim_id,claim:clone(claim)};
    });
    const rebuilt=createReviewedAdviserWork({basis,links,source_units:input.source_units,canonical_bytes:input.canonical_bytes});
    reviewIds.set(original.review_id,rebuilt.review_id);
    proofChanges.push({kind:'ADVISER_WORK',prior_review_id:original.review_id,review_id:rebuilt.review_id,
      method:'UNCHANGED_SELECTED_SOURCE_REFERENCES_RECHECKED'});
    return rebuilt;
  });
  if(parent.document_history_reviews)basis.document_history_reviews=documentReviews;
  if(parent.adviser_work_reviews)basis.adviser_work_reviews=adviserReviews;
  for(const row of basis.layout.views.documents)for(const link of row.history_links||[]){
    if(!reviewIds.has(link.review_id))fail('DOCUMENT_REVIEW_UNBOUND');link.review_id=reviewIds.get(link.review_id);
  }
  for(const row of basis.layout.views.advisers)for(const link of row.work_links||[]){
    if(!reviewIds.has(link.review_id))fail('ADVISER_REVIEW_UNBOUND');link.review_id=reviewIds.get(link.review_id);
  }
  basis.layout=sealLayout(basis.layout);
  const reading=createCombinedLawyerReadingDraft(basis);
  if(!equal(mappedIds(reading.draft,inverse),previous.draft))fail('EXISTING_READING_CHANGED');
  const normalisedViews=mappedIds(reading.viewSelections,inverse);normalisedViews.draft_revision=previous.revision;
  if(!equal(normalisedViews,previous.viewSelections))fail('EXISTING_VIEWS_CHANGED');
  if(parent.presentation_hints)basis.presentation_hints={...clone(parent.presentation_hints),draft_revision:reading.revision};
  const contextPurposes=corrected?source_correction_receipt.changes.map(change=>({
    event_id:applied.event_account.events.find(event=>event.anchor.record_ref.record_id===change.added_edge.event_anchor_record_id).event_id,
    context_record_id:change.added_edge.context_record_id,participant_label:change.participant_label,
    purpose:change.purpose,excluded_inferences:clone(change.excluded_inferences),
    source_correction_receipt_id:source_correction_receipt.receipt_id})):[];
  const remaining=applied.application.id_changes.filter(change=>!basis.layout.views.process.some(row=>row.event_ids.includes(change.event_id)))
    .map(change=>({event_id:change.event_id,state:'CHECKED_VIEW_LINK_REQUIRED',
      context_purposes:contextPurposes.filter(purpose=>purpose.event_id===change.event_id),
      reason:'Context is available. No new Process identity claim or lane membership was inferred.'}));
  const history={context_application:applied.application,historical_events:applied.historical_events,
    prior_layout:clone(parent.layout),prior_document_history_reviews:clone(parent.document_history_reviews||[]),
    prior_adviser_work_reviews:clone(parent.adviser_work_reviews||[]),
    prior_presentation_hints:clone(parent.presentation_hints||null),request:clone(request),output:clone(output),review:clone(review),
    ...(corrected?{native_output:clone(native_output),native_review:clone(native_review),source_correction:clone(source_correction),
      source_correction_receipt:clone(source_correction_receipt)}:{})};
  const body={schema:'combined-current-context-reading-rebind/1',parent_reading_revision:previous.revision,
    reading_revision:reading.revision,parent_basis_sha256:sha(parent),event_account_id:basis.event_account.event_account_id,
    layout_id:basis.layout.layout_id,context_application:applied.application,native_lineage:clone(corrected?native_lineage:lineage),
    original_native_output_sha256:sha(corrected?native_output:output),applied_output_sha256:sha(output),
    original_native_files:'UNCHANGED',output_origin:corrected?'RECORDED_MODEL_PLUS_EXPLICIT_AGENT_SOURCE_CORRECTION':'RECORDED_MODEL',
    source_correction_id:corrected?source_correction.correction_id:null,
    source_correction_receipt_id:corrected?source_correction_receipt.receipt_id:null,context_purposes:contextPurposes,
    proof_changes:proofChanges,history_sha256:sha(history),changed_fact_records:0,changed_claim_texts:0,
    changed_owned_members:0,changed_context_events:applied.application.id_changes.length,
    summary_state:'UNCHANGED_PRESENTATION_WITH_EXPLICIT_NEW_CLAIM_IDS',
    historical_receipts:'ORIGINAL_REQUESTS_OUTPUTS_AND_REVISION_BINDINGS_RETAINED',
    current_view_checks:'EXACT_SELECTED_REFERENCES_RECHECKED',search_state:'REBUILD_REQUIRED',
    registration_state:'NOT_REGISTERED',remaining_process_links:remaining,
    fact_acceptance:false,human_review:'NOT_REVIEWED',provider_calls:0};
  const receipt={...body,receipt_id:contentId('combined-current-context-reading-rebind',body)};
  basis.context_reading_rebindings=[...(parent.context_reading_rebindings||[]),{history,receipt}];
  return {state:'READING_REBOUND_SEARCH_REQUIRED',basis,reading,receipt};
}
function validateReboundCurrentContextReading({candidate,...input}={}){
  if(!equal(candidate,rebindReviewedCurrentContextReading(input)))fail('REBOUND_CHANGED');
  return true;
}
module.exports={rebindReviewedCurrentContextReading,validateReboundCurrentContextReading};
