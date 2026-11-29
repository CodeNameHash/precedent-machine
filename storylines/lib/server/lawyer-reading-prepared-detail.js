'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {constants}=require('node:fs');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventDetailPreparation}=require('./combined-event-detail');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {inspectSharedPreview,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,SHARED_PREVIEW_RELATIVE_PATH}=require('./lawyer-reading-preview');
const MAX_BASIS_BYTES=20000000,cache=new Map();
const LEGACY_BASIS='.extract-runs/combined-product-metsera-20260913/lawyer-reading-preview-basis.json';
const LEGACY_ORDER_VERSION={revision:'0578aaf997af9a1e2c45ca5e6cd53d84a8a3fea064e1096a3d0def11af5de6b9',
  preview_id:'combined-lawyer-reading-preview:c4a1a4c0dc8c70cf3a15194542bde2bd2a046afbbea4001f91dcc33a133577b9',
  basis_id:'legacy-reading-detail-basis:3fcb2e8c24268be6c7596c0503129afa618c401aca6636f92b0d7bd504ee6acc'};
function fail(code){throw Error('READING_DEMAND_BASIS_'+code);}
function savedShape(preview){return {schema:'storylines-combined-lawyer-reading-preview/1.0.0',
  source_account_id:preview.sourceAccountId,fact_account_id:preview.factAccountId,event_account_id:preview.eventAccountId,
  source_index_id:preview.sourceIndexId,layout_id:preview.layoutId,revision:preview.revision,draft:preview.draft,
  viewSelections:preview.viewSelections,sourceUnits:preview.sourceUnits,preview_id:preview.previewId,
  ...(preview.sourceOriginId?{source_origin_id:preview.sourceOriginId}:{}),
  ...(preview.previewStatus?{preview_status:preview.previewStatus}:{})};}
function assertPreview(preview){
  if(preview?.sourceMode!=='shared'||inspectSharedPreview(savedShape(preview)).length)fail('PREVIEW_INVALID');
}
function exactSavedOrder(prepared,preview,basis){
  const receipt=basis.display_preferences,{preference_id,...body}=receipt||{};
  if(!receipt||receipt.revision!==preview.revision
    ||preference_id!==contentId('combined-reading-display-preferences',body))return false;
  const rebuilt=createCombinedLawyerReadingDraft(basis),saved=preview.draft.events;
  if(prepared.event_ids.length!==saved.length||new Set(prepared.event_ids).size!==saved.length
    ||new Set(saved.map(row=>row.id)).size!==saved.length)return false;
  const byId=new Map(rebuilt.draft.events.map(row=>[row.id,row]));
  if(saved.some(row=>!isDeepStrictEqual(byId.get(row.id),row)))return false;
  return isDeepStrictEqual({...prepared.viewSelections,draft_revision:preview.revision},preview.viewSelections);
}
function createBoundSharedEventDetails({preview,basis,reportedOccurrenceContext}){
  assertPreview(preview);
  if(!basis||basis.fact_account?.account_id!==preview.factAccountId||basis.fact_account.source_account_id!==preview.sourceAccountId
    ||basis.event_account?.event_account_id!==preview.eventAccountId||basis.source_index?.source_index_id!==preview.sourceIndexId
    ||basis.layout?.layout_id!==preview.layoutId)fail('VERSION_MISMATCH');
  let prepared=createCombinedEventDetailPreparation(basis,reportedOccurrenceContext===undefined?{}:{reported_occurrence_source:
    require('./registered-reported-occurrence-context').reportedOccurrenceSourceForBasis(reportedOccurrenceContext,basis)});
  if(prepared.reading_revision!==preview.revision){
    if(!exactSavedOrder(prepared,preview,basis))fail('REVISION_MISMATCH');
    const parent=prepared;prepared={...parent,reading_revision:preview.revision,event_ids:preview.draft.events.map(row=>row.id),
      viewSelections:preview.viewSelections,getEventDetail(eventId){
        const {detail_id,...original}=parent.getEventDetail(eventId),body={...original,
          binding:{...original.binding,reading_revision:preview.revision}};
        return {...body,detail_id:contentId('combined-event-detail',body)};
      },getSourceParagraph(index){
        return {...parent.getSourceParagraph(index),reading_revision:preview.revision};
      }};
  }
  if(!isDeepStrictEqual(prepared.viewSelections,preview.viewSelections))fail('VIEWS_MISMATCH');
  const units=new Map(basis.source_index.source_units.map(s=>[s.source_unit_id,s.index]));
  if(units.size!==preview.sourceUnits.length)fail('SOURCE_MISMATCH');
  for(const evidence of basis.fact_account.evidence_catalog){const source=preview.sourceUnits[units.get(evidence.source_unit_id)];
    if(!source||typeof evidence.quotation!=='string'||!source.text.includes(evidence.quotation))fail('SOURCE_MISMATCH');
  }
  if(!isDeepStrictEqual(prepared.event_ids,preview.draft.events.map(e=>e.id)))fail('EVENT_SET_MISMATCH');
  if(Array.isArray(basis.account_summary_applications)&&basis.account_summary_applications.length)return {...prepared,
    getEventDetail(eventId){const {detail_id,...original}=prepared.getEventDetail(eventId);
      const body={...original,reading_notes_origin:'EARLIER_GENERATION'};
      return {...body,detail_id:contentId('combined-event-detail',body)};}};
  return prepared;
}
async function readBounded(filename,limit=MAX_BASIS_BYTES){
  const handle=await fs.open(filename,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const stat=await handle.stat();if(!stat.isFile()||stat.size>limit)fail('FILE_INVALID');
    const bytes=Buffer.alloc(limit+1);let length=0;
    while(length<bytes.length){const {bytesRead}=await handle.read(bytes,length,bytes.length-length,null);if(!bytesRead)break;length+=bytesRead;}
    if(length>limit)fail('FILE_INVALID');
    return JSON.parse(bytes.subarray(0,length).toString('utf8'));
  }finally{await handle.close();}
}
async function loadPreparedSharedEventDetails({preview,directory=require('../root').storylinesRoot()}={}){
  assertPreview(preview);
  if(!path.isAbsolute(directory))fail('DIRECTORY_INVALID');
  let filename=path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,preview.revision+'.basis.json');
  let stat;
  try{stat=await fs.lstat(filename);}catch(error){
    if(error.code!=='ENOENT')throw error;
    let legacy;try{legacy=await readBounded(path.join(directory,SHARED_PREVIEW_RELATIVE_PATH),2000000);}catch{fail('MISSING');}
    if(inspectSharedPreview(legacy).length||legacy.revision!==preview.revision||legacy.preview_id!==preview.previewId)fail('MISSING');
    filename=path.join(directory,LEGACY_BASIS);
    try{stat=await fs.lstat(filename);}catch{fail('MISSING');}
  }
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>MAX_BASIS_BYTES)fail('FILE_INVALID');
  const key=[filename,preview.previewId,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join('|');
  if(cache.has(key))return cache.get(key);
  const basis=await readBounded(filename);let prepared;
  try{prepared=createBoundSharedEventDetails({preview,basis});}catch(error){
    if(error.message!=='READING_DEMAND_BASIS_REVISION_MISMATCH'||preview.revision!==LEGACY_ORDER_VERSION.revision
      ||preview.previewId!==LEGACY_ORDER_VERSION.preview_id||contentId('legacy-reading-detail-basis',basis)!==LEGACY_ORDER_VERSION.basis_id)throw error;
    prepared={reading_revision:preview.revision,capability:'ORIGINAL_SAVED_DETAIL_ONLY',
      status:{state:'ORIGINAL_SAVED_DETAIL_ONLY',reason:'This immutable preview used an earlier event-ordering rule. Its original detail is preserved; no newly prepared fields are substituted.',
        revision:preview.revision,preview_id:preview.previewId,basis_id:LEGACY_ORDER_VERSION.basis_id}};
  }
  if(cache.size>=3)cache.delete(cache.keys().next().value);
  cache.set(key,prepared);return prepared;
}
module.exports={MAX_BASIS_BYTES,createBoundSharedEventDetails,loadPreparedSharedEventDetails};
