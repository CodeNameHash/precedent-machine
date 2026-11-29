'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {connectCombinedReadingDelivery}=require('./combined-reading-delivery');
const {createGeneratedSamplePreview}=require('./generated-reading-preview');
const {saveSharedReadingPreview}=require('./save-shared-reading-preview');
const {loadLawyerReadingPreview,inspectSharedPreview,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH:FOLDER,
  SHARED_PREVIEW_LATEST_RELATIVE_PATH:LATEST}=require('./lawyer-reading-preview');
const {createBoundSharedEventDetails}=require('./lawyer-reading-prepared-detail');
const {createCombinedSearchIndex}=require('./combined-search');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {applyReviewedReadingClassifications}=require('./combined-reading-classifications');
const {validateCombinedReadingAccountSummary,validateAppliedCombinedReadingAccountSummary}=require('./combined-reading-account-summary');
const bytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const sha=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{const error=Error('COMBINED_LOCAL_PREVIEW_'+code);error.code='COMBINED_LOCAL_PREVIEW_'+code;throw error;};
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
let cachedLoad=null;
function frozen(value,seen=new WeakSet()){
  if(value&&typeof value==='object'&&!seen.has(value)){seen.add(value);for(const child of Object.values(value))frozen(child,seen);Object.freeze(value);}
  return value;
}

function summaryHistory(basis,readingRevision){
  const applications=basis.account_summary_applications,records=basis.account_summary_records;
  if(applications===undefined&&records===undefined)return null;
  if(!Array.isArray(applications)||!applications.length||!Array.isArray(records)
    ||records.length!==applications.length)fail('SUMMARY_LINEAGE_CHANGED');
  for(const [index,application] of applications.entries()){
    const {application_id,...body}=application,record=records[index];
    if(application_id!==contentId('combined-reading-account-summary-application',body)
      ||!record?.request||!record.output||application.request_id!==record.request.request_id
      ||application.output_sha256!==sha(Buffer.from(JSON.stringify(record.output)))
      ||application.human_review_state!=='NOT_REVIEWED'||application.fact_acceptance!==false
      ||application.parent_reading_revision!==record.request.binding.reading_revision
      ||application.parent_event_account_id!==record.request.binding.event_account_id
      ||record.request.binding.fact_account_id!==basis.fact_account.account_id
      ||!equal(record.request.binding.source_binding,basis.fact_account.source_binding)
      ||(index>0&&(application.parent_reading_revision!==applications[index-1].revision
        ||application.parent_event_account_id!==applications[index-1].event_account_id)))fail('SUMMARY_LINEAGE_CHANGED');
    if(!equal(validateCombinedReadingAccountSummary(record.output,record.request),application.validation))fail('SUMMARY_LINEAGE_CHANGED');
  }
  const last=applications.at(-1),record=records.at(-1);
  if(last.revision!==readingRevision)fail('SUMMARY_LINEAGE_CHANGED');
  validateAppliedCombinedReadingAccountSummary({basis,application:last,request:record.request,output:record.output});
  return {account_summary_applications_sha256:sha(bytes(applications)),account_summary_records_sha256:sha(bytes(records))};
}

function prepareCombinedReadingLocalPreview({assembled,background_source,classifications=[]}={}){
  if(!assembled?.reading||!assembled.basis||!Array.isArray(assembled.source_units)||!assembled.coverage)fail('ASSEMBLY_REQUIRED');
  const {reading,basis,coverage,source_units}=assembled,binding=basis.reviewed_grouping_binding;
  const summaryBinding=summaryHistory(basis,reading.revision);
  if(summaryBinding&&!equal(reading.account_summary_applications,basis.account_summary_applications))fail('SUMMARY_LINEAGE_CHANGED');
  const {binding_id,...bindingBody}=binding||{};
  if(!binding_id||binding_id!==contentId('reviewed-grouping-reading-basis',bindingBody)
    ||binding.fact_account_id!==basis.fact_account.account_id||binding.source_account_id!==basis.fact_account.source_account_id
    ||coverage.fact_account_id!==binding.fact_account_id||coverage.source_account_id!==binding.source_account_id
    ||coverage.event_account_id!==binding.event_account_id||coverage.preparation_id!==binding.grouping_preparation_id
    ||coverage.disposition_coverage!=='COMPLETE'||coverage.counts?.PENDING!==0)fail('GROUPING_BINDING_INVALID');
  if(!Array.isArray(reading.generation_lineage)||!reading.generation_lineage.length
    ||!Array.isArray(basis.generation_runs)||basis.generation_runs.length!==reading.generation_lineage.length
    ||new Set(basis.generation_runs.map(row=>row.generation_id)).size!==basis.generation_runs.length
    ||basis.generation_runs.some(row=>typeof row.generation_id!=='string'||!row.generation_id
      ||!['request_sha256','result_sha256','native_final_sha256'].every(key=>digest(row[key])))
    ||reading.generation_lineage.some(row=>row.current_fact_account_id!==basis.fact_account.account_id))fail('GENERATION_LINEAGE_INVALID');
  if(!Array.isArray(classifications)||classifications.length>20)fail('CLASSIFICATION_INPUT_INVALID');
  if(basis.grouping_coverage&&!equal(basis.grouping_coverage,coverage))fail('GROUPING_BINDING_INVALID');
  let delivery=connectCombinedReadingDelivery({reading,basis:{...basis,grouping_coverage:coverage},background_source});
  const originalDelivery=delivery,classificationRecords=[],classificationApplications=[];
  let unsupported=delivery.view_derivation.unsupported_candidates;
  for(const entry of classifications){
    if(!entry||!equal(Object.keys(entry).sort(),['output','request','review','source_units']))fail('CLASSIFICATION_INPUT_INVALID');
    const request=entry.request;
    if(request?.identity_scope!=='CLASSIFY_SELECTED_RECORD_ONLY')fail('CLASSIFICATION_SCOPE_INVALID');
    const result=applyReviewedReadingClassifications({input:{basis:delivery.basis,source_units:entry.source_units,
      canonical_bytes:background_source.canonical_bytes,items:request.items?.map(({view,record_ref})=>({view,record_ref})),
      identity_scope:request.identity_scope},request,output:entry.output,review:entry.review,reading:delivery.reading});
    unsupported=unsupported.filter(row=>!result.receipt.applied.some(applied=>applied.view===row.view&&equal(applied.record_ref,row.record_ref)));
    classificationRecords.push(structuredClone(entry));classificationApplications.push(result.receipt);
    delivery={...delivery,reading:result.reading,basis:result.basis};
  }
  if(classifications.length){
    const search_index=createCombinedSearchIndex({...delivery.basis,background_source});
    delivery={...delivery,search_index,basis:{...delivery.basis,view_classification_records:classificationRecords,
      view_classification_coverage:{unsupported_candidates:unsupported,
        applied_item_ids:classificationApplications.flatMap(row=>row.applied.map(item=>item.item_id))}}};
  }
  const sourceBinding=basis.fact_account.source_binding,sourceIds=require('./combined-source-collection').selectedSourceIds(sourceBinding);
  const expected=delivery.search_index.background_passages;
  if(source_units.length!==expected.length||source_units.length!==sourceIds.length)fail('SOURCE_UNITS_CHANGED');
  for(const [index,unit] of source_units.entries()){
    const canonical=expected[index];
    if(unit.index!==index||unit.source_unit_id!==sourceIds[index]
      ||unit.text!==canonical.text||['document_id','start_byte','end_byte','text_sha256']
        .some(key=>Object.hasOwn(unit,key)&&unit[key]!==canonical[key]))fail('SOURCE_UNITS_CHANGED');
  }
  const generatedIds=reading.generation_lineage.flatMap(row=>row.selected_event_ids);
  const displayedIds=delivery.reading.draft.events.map(row=>row.id);
  if(new Set(generatedIds).size!==generatedIds.length||!equal([...generatedIds].sort(),[...displayedIds].sort()))fail('GENERATION_COVERAGE_CHANGED');
  let preview;
  if(displayedIds.length<delivery.basis.event_account.events.length){
    preview=createGeneratedSamplePreview({reading:delivery.reading,source_units});
  } else {
    if(!equal([...displayedIds].sort(),delivery.basis.event_account.events.map(row=>row.event_id).sort()))fail('GENERATION_COVERAGE_CHANGED');
    const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',
      ...(delivery.reading.source_origin_id?{source_origin_id:delivery.reading.source_origin_id}:{}),
      ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision']
        .map(key=>[key,delivery.reading[key]])),draft:structuredClone(delivery.reading.draft),
      viewSelections:structuredClone(delivery.reading.viewSelections),sourceUnits:source_units.map(({index,text})=>({index,text}))};
    preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
    if(inspectSharedPreview(preview).length)fail('PREVIEW_BINDING_CHANGED');
  }
  const savedBasis={...delivery.basis,generation_lineage:structuredClone(reading.generation_lineage),
    ...(delivery.reading.presentation_hints?{presentation_hints:structuredClone(delivery.reading.presentation_hints)}:{}),
    grouping_coverage:structuredClone(coverage),view_derivation:delivery.view_derivation,
    registration:'IMMUTABLE_ALTERNATE_ONLY_NO_SELECTION',source_semantics:'NOT_NEWLY_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  const index=delivery.search_index;
  const core={schema:'combined-reading-local-delivery/1',revision:preview.revision,preview_id:preview.preview_id,
    source_account_id:preview.source_account_id,fact_account_id:preview.fact_account_id,event_account_id:preview.event_account_id,
    source_index_id:preview.source_index_id,layout_id:preview.layout_id,search_index_id:index.index_id,
    reviewed_grouping_binding_id:binding_id,original_generated_revision:reading.revision,
    generation_lineage_sha256:sha(bytes(reading.generation_lineage)),generation_runs_sha256:sha(bytes(basis.generation_runs)),
    ...(summaryBinding||{}),
    files:{preview:{name:preview.revision+'.json',sha256:sha(bytes(preview))},
      basis:{name:preview.revision+'.basis.json',sha256:sha(bytes(savedBasis))},
      search:{name:preview.revision+'.search.json',sha256:sha(bytes(index))}},
    ...(classifications.length?{original_delivery:{revision:originalDelivery.reading.revision,layout_id:originalDelivery.basis.layout.layout_id,
      search_index_id:originalDelivery.search_index.index_id,derivation_id:originalDelivery.view_derivation.derivation_id},
      classification_application_ids:classificationApplications.map(row=>row.application_id),
      classification_records_sha256:sha(bytes(classificationRecords))}:{}),
    unsupported_view_candidate_count:unsupported.length,
    provider_calls:0,selected_as_latest:false,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...core,delivery_id:contentId('combined-reading-local-delivery',core)};
  return {preview,basis:savedBasis,search_index:index,receipt,
    href:`/storylines/admin/prototype/lawyer-timeline?source=shared&revision=${preview.revision}`,
    source_semantics:'NOT_NEWLY_CHECKED',provider_calls:0};
}

function folderAt(directory,create=false){
  if(typeof directory!=='string'||!path.isAbsolute(directory)||fs.realpathSync(directory)!==directory)fail('DIRECTORY_INVALID');
  let current=directory;
  for(const part of FOLDER.split('/')){current=path.join(current,part);
    if(!fs.existsSync(current)){if(!create)fail('NOT_SAVED');fs.mkdirSync(current,{mode:0o700});}
    if(fs.lstatSync(current).isSymbolicLink()||!fs.lstatSync(current).isDirectory())fail('DIRECTORY_INVALID');
  }
  return current;
}
function readRegular(file){const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>20000000)fail('FILE_INVALID');return fs.readFileSync(file);}
function optional(file){try{return readRegular(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function immutable(file,value){const data=bytes(value),existing=optional(file);
  if(existing){if(!existing.equals(data))fail('SAVED_CONTENT_CHANGED');return;}
  fs.writeFileSync(file,data,{flag:'wx',mode:0o600});
}
function saveCombinedReadingLocalPreview({directory,...input}={}){
  const prepared=prepareCombinedReadingLocalPreview(input),folder=folderAt(directory,true);
  const pointer=path.join(directory,LATEST),before=optional(pointer);
  const files={[prepared.receipt.files.preview.name]:prepared.preview,[prepared.receipt.files.basis.name]:prepared.basis,
    [prepared.receipt.files.search.name]:prepared.search_index,[prepared.preview.revision+'.delivery.json']:prepared.receipt};
  for(const [name,value] of Object.entries(files)){const existing=optional(path.join(folder,name));
    if(existing&&!existing.equals(bytes(value)))fail('SAVED_CONTENT_CHANGED');}
  saveSharedReadingPreview({directory,preview:prepared.preview,basis:prepared.basis});
  immutable(path.join(folder,prepared.receipt.files.search.name),prepared.search_index);
  immutable(path.join(folder,prepared.preview.revision+'.delivery.json'),prepared.receipt);
  if(!equal(optional(pointer),before))fail('LATEST_CHANGED_DURING_SAVE');
  return {saved:true,revision:prepared.preview.revision,preview_id:prepared.preview.preview_id,
    delivery_id:prepared.receipt.delivery_id,search_index_id:prepared.search_index.index_id,
    href:prepared.href,selected_as_latest:false,provider_calls:0};
}

async function readCombinedReadingLocalPreview({directory,revision}={}){
  if(!digest(revision))fail('EXPLICIT_REVISION_REQUIRED');
  const folder=folderAt(directory);
  let receiptBytes;
  try{receiptBytes=readRegular(path.join(folder,revision+'.delivery.json'));}
  catch(error){if(error.code==='ENOENT')fail('DELIVERY_NOT_REGISTERED');throw error;}
  const receipt=JSON.parse(receiptBytes);
  const {delivery_id,...body}=receipt;
  if(receipt.schema!=='combined-reading-local-delivery/1'||receipt.revision!==revision
    ||delivery_id!==contentId('combined-reading-local-delivery',body)||receipt.selected_as_latest!==false)fail('DELIVERY_BINDING_CHANGED');
  const values={};
  for(const [key,suffix] of [['preview','.json'],['basis','.basis.json'],['search','.search.json']]){
    if(receipt.files?.[key]?.name!==revision+suffix)fail('FILE_BINDING_CHANGED');
    const raw=readRegular(path.join(folder,revision+suffix));if(sha(raw)!==receipt.files[key].sha256)fail('FILE_BINDING_CHANGED');
    values[key]=JSON.parse(raw);
  }
  const preview=await loadLawyerReadingPreview({directory,source:'shared',revision});
  if(preview.previewId!==receipt.preview_id||preview.revision!==revision)fail('PREVIEW_BINDING_CHANGED');
  if(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id']
    .some(key=>values.preview[key]!==receipt[key]))fail('PREVIEW_BINDING_CHANGED');
  const prepared_detail=createBoundSharedEventDetails({preview,basis:values.basis});
  const summaryBinding=summaryHistory(values.basis,receipt.original_generated_revision);
  if(summaryBinding?Object.entries(summaryBinding).some(([key,value])=>receipt[key]!==value)
    :receipt.account_summary_applications_sha256!==undefined||receipt.account_summary_records_sha256!==undefined)fail('SUMMARY_LINEAGE_CHANGED');
  const {index_id,...indexBody}=values.search;
  if(index_id!==receipt.search_index_id||index_id!==contentId('combined-search-index',indexBody)
    ||['source_account_id','fact_account_id','event_account_id'].some(key=>values.search[key]!==receipt[key])
    ||sha(bytes(values.basis.generation_lineage))!==receipt.generation_lineage_sha256
    ||sha(bytes(values.basis.generation_runs))!==receipt.generation_runs_sha256)fail('SEARCH_OR_LINEAGE_CHANGED');
  if(receipt.classification_application_ids){
    const applications=values.basis.view_classification_applications;
    if(!Array.isArray(applications)||sha(bytes(values.basis.view_classification_records))!==receipt.classification_records_sha256
      ||!equal(applications.map(row=>row.application_id),receipt.classification_application_ids)
      ||applications.some(({application_id,...body})=>application_id!==contentId('combined-reading-classification-application',body)))fail('CLASSIFICATION_LINEAGE_CHANGED');
  }
  const rebuilt=createCombinedSearchIndex(values.basis);
  const {index_id:rebuiltId,background_passages:unused,...rebuiltBody}=rebuilt;
  const {background_passages,...withoutBackground}=indexBody;
  if(!equal(rebuiltBody,withoutBackground)||!Array.isArray(background_passages)||background_passages.length!==preview.sourceUnits.length
    ||background_passages.some((row,index)=>row.source_index!==index||row.source_unit_id!==values.basis.source_index.source_units[index].source_unit_id
      ||row.text!==preview.sourceUnits[index].text||row.text_sha256!==sha(Buffer.from(row.text))))fail('SEARCH_OR_LINEAGE_CHANGED');
  const reading={...createCombinedLawyerReadingDraft(values.basis),event_account:values.basis.event_account,
    source_index:values.basis.source_index,layout:values.basis.layout,generation_lineage:values.basis.generation_lineage,
    ...(values.basis.account_summary_applications?{account_summary_applications:values.basis.account_summary_applications}:{}),
    ...(values.basis.presentation_hints?{presentation_hints:values.basis.presentation_hints}:{}),
    source_semantics:'NOT_NEWLY_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {reading,preview,basis:values.basis,search_index:values.search,prepared_detail,receipt,preparationId:receipt.delivery_id,
    unsupported_candidates:values.basis.view_classification_coverage?.unsupported_candidates||values.basis.view_derivation.unsupported_candidates,
    selected_as_latest:false,provider_calls:0};
}
function loadKey(directory,revision){
  if(!digest(revision))fail('EXPLICIT_REVISION_REQUIRED');
  const folder=folderAt(directory),parts=[directory,revision];
  for(const suffix of ['.delivery.json','.json','.basis.json','.search.json']){
    let stat;
    try{stat=fs.lstatSync(path.join(folder,revision+suffix));}
    catch(error){if(suffix==='.delivery.json'&&error.code==='ENOENT')fail('DELIVERY_NOT_REGISTERED');throw error;}
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>20000000)fail('FILE_INVALID');
    parts.push([stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':'));
  }
  return parts.join('|');
}
async function loadCombinedReadingLocalPreview({directory,revision}={}){
  const key=loadKey(directory,revision);
  if(cachedLoad?.key===key)return cachedLoad.value;
  const value=await readCombinedReadingLocalPreview({directory,revision});
  if(loadKey(directory,revision)!==key)fail('FILES_CHANGED_DURING_LOAD');
  cachedLoad={key,value:frozen(value)};
  return cachedLoad.value;
}
module.exports={prepareCombinedReadingLocalPreview,saveCombinedReadingLocalPreview,loadCombinedReadingLocalPreview};
