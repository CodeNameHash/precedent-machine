'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {applyReviewedReadingClassifications}=require('../../lib/server/combined-reading-classifications');
const {applyReviewedAdviserWork,validateReviewedAdviserWork,createReviewedAdviserWork}=require('../../lib/server/combined-adviser-work');
const {applyReviewedProcessViewLinks}=require('../../lib/server/combined-process-view-links');
const {createCombinedSearchIndex}=require('../../lib/server/combined-search');
const {loadSavedPreparation,savePreparation}=require('./prepare-metsera-combined-search.cjs');
const {createRegisteredCombinedReadingRegistration}=require('../../lib/server/registered-combined-reading-binding');
const {METSERA_COMBINED_READING_FINAL_20260914:PRIOR,selectionOf,SOURCE_DIRECTORY}=require('../../lib/server/registered-combined-reading-runtime');
const {DEFAULT_SEARCH_BINDINGS}=require('../../lib/server/registered-combined-reading-search');
const {saveSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{throw Error('FINAL_VIEW_SUCCESSOR_'+code);};

function verifyAddedProcessClaims(before,after,receipt){
  const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
  if(!equal(omit(before,['event_account_id','events']),omit(after,['event_account_id','events']))
    ||before.events.length!==after.events.length)fail('HISTORY_ACCOUNT_CHANGED');
  const additions=[];
  before.events.forEach((event,index)=>{
    const next=after.events[index];
    if(!equal(omit(event,['claims','presentation']),omit(next,['claims','presentation']))
      ||!equal(event.claims,next.claims.slice(0,event.claims.length))
      ||!equal(omit(event.presentation,['displayable_claim_ids']),omit(next.presentation,['displayable_claim_ids'])))fail('HISTORY_EXISTING_CONTENT_CHANGED');
    const added=next.claims.slice(event.claims.length);
    if(!equal(next.presentation.displayable_claim_ids,[...event.presentation.displayable_claim_ids,...added.map(c=>c.claim_id)]))fail('HISTORY_PRESENTATION_CHANGED');
    for(const claim of added){
      if(!receipt.applied.some(row=>row.event_id===event.event_id&&row.claim_id===claim.claim_id))fail('HISTORY_UNREVIEWED_CLAIM');
      additions.push(claim.claim_id);
    }
  });
  if(additions.length!==receipt.added_relationship_claims)fail('HISTORY_CLAIM_COUNT_CHANGED');
  return additions;
}
function compose({process_replay,history_replay=null,adviser_review,prior_search,snapshot,registration_key}){
  const {input,request,output,review,lineage,conversion}=process_replay;
  if(!lineage||!conversion||!input?.basis||input.basis.layout.layout_id!==PRIOR.layout_id
    ||!equal(input.basis.fact_account.account_id,PRIOR.fact_account_id)||!equal(input.basis.event_account.event_account_id,PRIOR.event_account_id)
    ||typeof registration_key!=='string'||!registration_key.trim()||registration_key===PRIOR.registration_key)fail('INPUT_INVALID');
  const prior=createCombinedLawyerReadingDraft(input.basis);
  if(prior.revision!==PRIOR.reading_revision)fail('PRIOR_CHANGED');
  const processResult=applyReviewedReadingClassifications({input,request,output,review,reading:prior});
  if(processResult.receipt.unapplied.length||processResult.receipt.applied.length!==1
    ||processResult.receipt.applied[0].view!=='process'||!equal(processResult.basis.event_account,input.basis.event_account)
    ||!equal(processResult.basis.fact_account,input.basis.fact_account))fail('CLASSIFICATION_CHANGED');
  let selected=processResult,historyResult=null,addedClaims=[],currentAdviserReview=adviser_review;
  if(history_replay){
    if(!history_replay.lineage||!equal(history_replay.input.basis,processResult.basis))fail('HISTORY_PARENT_CHANGED');
    if(history_replay.source_correction){
      const corrected=require('../../lib/server/combined-process-identity-source-correction').correctReviewedProcessViewIdentity({
        input:history_replay.input,request:history_replay.request,output:history_replay.native_output,correction:history_replay.source_correction});
      if(!equal(corrected.output,history_replay.output)||!equal(corrected.receipt,history_replay.source_correction_receipt)
        ||!history_replay.native_review||!history_replay.native_lineage)fail('HISTORY_CORRECTION_CHANGED');
    }
    historyResult=applyReviewedProcessViewLinks({...history_replay,reading:processResult.reading});
    addedClaims=verifyAddedProcessClaims(processResult.basis.event_account,historyResult.basis.event_account,historyResult.receipt);
    if(!equal(historyResult.basis.fact_account,input.basis.fact_account)||!equal(historyResult.reading.draft.events,prior.draft.events))fail('HISTORY_READING_CHANGED');
    selected=historyResult;
    const links=validateReviewedAdviserWork({basis:input.basis,review:adviser_review});
    currentAdviserReview=createReviewedAdviserWork({basis:selected.basis,links,source_units:input.source_units,canonical_bytes:input.canonical_bytes});
  }
  const result=applyReviewedAdviserWork({basis:selected.basis,reading:selected.reading,review:currentAdviserReview});
  const record={request,output,review,lineage,conversion};
  result.basis.view_classification_records=[...(input.basis.view_classification_records||[]),structuredClone(record)];
  if(historyResult){
    const {request,output,review,lineage,conversion}=history_replay;
    result.basis.view_classification_records.push(structuredClone({request,output,review,lineage,...(conversion?{conversion}:{}),
      ...(history_replay.source_correction?Object.fromEntries(['source_correction','source_correction_receipt','native_output','native_review','native_lineage']
        .map(key=>[key,history_replay[key]])):{} )}));
    const reuse={schema:'combined-adviser-work-review-reuse/1',parent_review:adviser_review,current_review_id:currentAdviserReview.review_id,
      parent_event_account_id:input.basis.event_account.event_account_id,event_account_id:selected.basis.event_account.event_account_id,
      links_unchanged:true,source_bytes_rechecked:true,process_application_id:historyResult.receipt.application_id,
      human_review:'NOT_REVIEWED',fact_acceptance:false};
    result.basis.adviser_work_review_reuse=[{...reuse,receipt_id:contentId('combined-adviser-work-review-reuse',reuse)}];
  }
  const {reading,basis}=result;
  if(!equal(basis.event_account,selected.basis.event_account))fail('EVENT_ACCOUNT_CHANGED');
  for(const field of ['fact_account','source_account','source_index','account_summary_records','account_summary_output_lineage',
    'account_summary_source_reviews','original_generations','original_generation_runs','adviser_identity_links','document_history_reviews',
    'proposal_chart_reuse_receipts','display_preferences'])if(!equal(basis[field],input.basis[field]))fail('PRESERVED_DATA_CHANGED');
  if(!equal(reading.draft.events,prior.draft.events)||!equal(basis.layout.events,input.basis.layout.events)
    ||!equal(basis.layout.views.proposal_chart,input.basis.layout.views.proposal_chart)
    ||!equal(basis.layout.views.documents,input.basis.layout.views.documents))fail('READING_CHANGED');
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',
    ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision'].map(key=>[key,reading[key]])),
    draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:input.source_units.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const {registration_id,...previous}=PRIOR;
  const registration=createRegisteredCombinedReadingRegistration({...previous,registration_key,reading_revision:reading.revision,
    preview_id:preview.preview_id,layout_id:reading.layout_id,event_account_id:reading.event_account_id});
  const index=createCombinedSearchIndex({...basis,background_source:{snapshot,canonical_bytes:input.canonical_bytes}});
  if((!historyResult&&!equal(index,prior_search.index))||!equal(basis.semantic_review,prior_search.semantic_review))fail('UNCHANGED_SEARCH_DEPENDENCY_CHANGED');
  const {preparation_id,...preparationBody}=prior_search.preparation;
  const preparedBody={...preparationBody,reading_revision:reading.revision,basis:{...preparationBody.basis,event_account_id:reading.event_account_id},index_id:index.index_id,files:{'semantic-review.json':sha(JSON.stringify(basis.semantic_review)),
    'search-index.json':sha(JSON.stringify(index))}};
  const search={preparation:{...preparedBody,preparation_id:contentId('metsera-combined-search-preparation',preparedBody)},
    index,semantic_review:basis.semantic_review};
  const search_binding={...DEFAULT_SEARCH_BINDINGS[1],registration_id:registration.registration_id,
    reading_revision:reading.revision,preparation_id:search.preparation.preparation_id,index_id:index.index_id};
  const receiptBody={schema:'combined-final-view-successor/1',parent_revision:PRIOR.reading_revision,reading_revision:reading.revision,
    registration_id:registration.registration_id,process_application_id:processResult.receipt.application_id,
    process_request_id:request.request_id,process_native_lineage:lineage,adviser_application_id:result.receipt.application_id,
    adviser_review_id:currentAdviserReview.review_id,search_index_id:index.index_id,search_rebuilt:true,search_content_unchanged:equal(index,prior_search.index),
    ...(historyResult?{history_application_id:historyResult.receipt.application_id,history_request_id:history_replay.request.request_id,
      added_relationship_claim_ids:addedClaims,meaning_answer_reuse:'REQUIRES_EXACT_DEPENDENCY_CHECK',
      ...(history_replay.source_correction?{history_source_correction_id:history_replay.source_correction.correction_id}:{} )}:{}),
    changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,latest_changed:false,
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {reading,basis,preview,registration,search_binding,search,receipt:{...receiptBody,
    receipt_id:contentId('combined-final-view-successor',receiptBody)}};
}

function prepare({registration_key='metsera-combined-reading-views-20260914',history_replay=null}={}){
  const root=path.resolve(__dirname,'../..'),read=file=>JSON.parse(fs.readFileSync(path.join(root,file)));
  const process_replay=require(path.join(root,'.extract-runs/combined-process-classification-20260914/replay.cjs')).replay();
  const adviser_review=read('.extract-runs/combined-reading-view-reviews-20260914/adviser-work-final-v1.json');
  const prior_search=loadSavedPreparation({directory:path.join(root,SOURCE_DIRECTORY,'combined-search-versions'),
    preparation_id:DEFAULT_SEARCH_BINDINGS[1].preparation_id});
  const snapshot=read('.extract-runs/combined-summer-diligence-repair-20260914/grouping/combined-event-grouping-request:d0133de2fb6a5d270e62363dc03f7b32d473ce8835bfa58fc7fc31f645b49a05/selection-snapshot.json');
  return compose({process_replay,history_replay,adviser_review,prior_search,snapshot,registration_key});
}

function applyOrdering({prepared,review,registration_key='metsera-combined-reading-ordered-20260914'}){
  const bound=require('../../lib/server/combined-reading-relationships').bindReviewedReadingRelationships({basis:prepared.basis,review});
  const basis={...prepared.basis,layout:bound.layout,reading_relationship_reviews:[...(prepared.basis.reading_relationship_reviews||[]),structuredClone(review)]};
  const reading={...prepared.reading,...bound.reading,layout:bound.layout};
  if(reading.presentation_hints){reading.presentation_hints={...reading.presentation_hints,draft_revision:reading.revision};basis.presentation_hints=reading.presentation_hints;}
  for(const event of prepared.reading.draft.events){
    const current=reading.draft.events.find(row=>row.id===event.id);
    if(!current||Object.keys(event).some(key=>key!=='related'&&!equal(event[key],current[key])))fail('ORDER_CHANGED_CARD');
  }
  const {preview_id:unusedPreview,...oldPreview}=prepared.preview;
  const body={...oldPreview,revision:reading.revision,layout_id:reading.layout_id,draft:reading.draft,viewSelections:reading.viewSelections};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const {registration_id:unusedRegistration,...oldRegistration}=prepared.registration;
  const registration=createRegisteredCombinedReadingRegistration({...oldRegistration,registration_key,reading_revision:reading.revision,
    layout_id:reading.layout_id,preview_id:preview.preview_id});
  const {preparation_id:unusedPreparation,...oldPreparation}=prepared.search.preparation;
  const searchBody={...oldPreparation,reading_revision:reading.revision};
  const search={...prepared.search,preparation:{...searchBody,preparation_id:contentId('metsera-combined-search-preparation',searchBody)}};
  const search_binding={...prepared.search_binding,registration_id:registration.registration_id,reading_revision:reading.revision,
    preparation_id:search.preparation.preparation_id};
  const receiptBody={schema:'combined-reading-order-successor/1',parent_revision:prepared.reading.revision,reading_revision:reading.revision,
    review:structuredClone(review),prior_composition_receipt:prepared.receipt,registration_id:registration.registration_id,
    changed_fact_records:0,changed_event_claims:0,changed_event_memberships:0,search_index_id:search.index.index_id,
    search_content_unchanged:true,latest_changed:false,human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {reading,basis,preview,registration,search_binding,search,receipt:{...receiptBody,
    receipt_id:contentId('combined-reading-order-successor',receiptBody)}};
}

function applyContext({prepared,context_replay,snapshot,registration_key='metsera-combined-reading-context-20260914'}){
  if(!context_replay?.input||!equal(prepared.basis,context_replay.input.basis)
    ||prepared.reading.revision!==context_replay.request?.ownership_provenance?.reading_revision
    ||typeof registration_key!=='string'||!registration_key.trim()||registration_key===prepared.registration.registration_key)fail('CONTEXT_PARENT_CHANGED');
  const result=require('../../lib/server/combined-current-context-reading').rebindReviewedCurrentContextReading(context_replay);
  const {basis,reading}=result;
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',
    ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision'].map(key=>[key,reading[key]])),
    draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:context_replay.input.source_units.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const {registration_id:priorRegistration,...oldRegistration}=prepared.registration;
  const registration=createRegisteredCombinedReadingRegistration({...oldRegistration,registration_key,reading_revision:reading.revision,
    event_account_id:reading.event_account_id,layout_id:reading.layout_id,preview_id:preview.preview_id});
  const index=createCombinedSearchIndex({...basis,background_source:{snapshot,canonical_bytes:context_replay.input.canonical_bytes}});
  const {preparation_id:priorPreparation,...oldPreparation}=prepared.search.preparation;
  const searchBody={...oldPreparation,reading_revision:reading.revision,index_id:index.index_id,
    basis:{...oldPreparation.basis,event_account_id:reading.event_account_id},
    files:{'semantic-review.json':sha(JSON.stringify(basis.semantic_review)),'search-index.json':sha(JSON.stringify(index))}};
  const search={preparation:{...searchBody,preparation_id:contentId('metsera-combined-search-preparation',searchBody)},index,semantic_review:basis.semantic_review};
  const search_binding={...prepared.search_binding,registration_id:registration.registration_id,reading_revision:reading.revision,
    preparation_id:search.preparation.preparation_id,index_id:index.index_id};
  const receiptBody={schema:'combined-reading-context-successor/1',parent_revision:prepared.reading.revision,
    reading_revision:reading.revision,parent_composition_receipt:prepared.receipt,context_rebind_receipt:result.receipt,
    registration_id:registration.registration_id,search_index_id:index.index_id,prior_search_index_id:prepared.search.index.index_id,
    search_rebuilt:true,meaning_answer_reuse:'REQUIRES_EXACT_DEPENDENCY_CHECK',latest_changed:false,
    changed_fact_records:0,changed_claim_texts:0,changed_owned_members:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {reading,basis,preview,registration,search_binding,search,receipt:{...receiptBody,
    receipt_id:contentId('combined-reading-context-successor',receiptBody)}};
}

function save({prepared,directory,package_directory}){
  if(!path.isAbsolute(directory)||!path.isAbsolute(package_directory))fail('DIRECTORY_INVALID');
  const saved=saveSharedReadingPreview({directory,preview:prepared.preview,basis:prepared.basis,basis_serialisation:'COMPACT_JSON'});
  savePreparation(prepared.search,path.join(directory,SOURCE_DIRECTORY,'combined-search-versions'));
  fs.mkdirSync(package_directory,{recursive:true});
  for(const [name,value] of Object.entries({'registration.json':prepared.registration,'search-binding.json':prepared.search_binding,'composition-receipt.json':prepared.receipt})){
    const file=path.join(package_directory,name),bytes=JSON.stringify(value)+'\n';
    try{fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST'||fs.readFileSync(file,'utf8')!==bytes)throw error;}
  }
  return {...saved,normal_path:`/storylines/deals/${prepared.registration.transaction_id}?${new URLSearchParams({
    selection_kind:'COMBINED_READING',registration_key:prepared.registration.registration_key,reading_revision:saved.revision})}`,
    shared_path:'/storylines/admin/prototype/lawyer-timeline?'+new URLSearchParams({source:'shared',revision:saved.revision}),selection:selectionOf(prepared.registration),latest_changed:false};
}
module.exports={prepare,compose,save,verifyAddedProcessClaims,applyOrdering,applyContext};
if(require.main===module){
  if(process.argv.length!==3||process.argv[2]!=='--prepare')throw Error('Use --prepare; saving is an explicit API operation');
  const result=prepare();console.log(JSON.stringify({receipt:result.receipt,registration:result.registration,
    compact_basis_bytes:Buffer.byteLength(JSON.stringify(result.basis)+'\n'),selected:false}));
}
