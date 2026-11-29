'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {inspectLawyerReadingDraft}=require('../storylines/lawyer-reading-draft');
const {inspectViewSelections}=require('../storylines/lawyer-reading-selections');

const SHARED_PREVIEW_RELATIVE_PATH='.extract-runs/combined-product-metsera-20260913/lawyer-reading-preview.json';
const SHARED_PREVIEW_VERSIONS_RELATIVE_PATH='.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews';
const SHARED_PREVIEW_LATEST_RELATIVE_PATH=SHARED_PREVIEW_VERSIONS_RELATIVE_PATH+'/latest.json';
const SHARED_PREVIEW_SCHEMA='storylines-combined-lawyer-reading-preview/1.0.0';
const SHARED_PREVIEW_SELECTION_SCHEMA='storylines-combined-lawyer-reading-preview-selection/1.0.0';
const ID=/^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const REVISION=/^[a-f0-9]{64}$/;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());

function sourceBundleHash(sourceUnits) {
  return createHash('sha256').update(JSON.stringify(sourceUnits)).digest('hex');
}

function inspectPreviewSource(result,sourceUnits) {
  if(!Array.isArray(sourceUnits)||!sourceUnits.length||sourceUnits.some((unit,index)=>!unit||unit.index!==index||typeof unit.text!=='string'||!unit.text.trim())) {
    return [{path:'source',message:'The ordered Background passages are unavailable.'}];
  }
  if(result?.source_bundle_sha256!==sourceBundleHash(sourceUnits)) {
    return [{path:'source',message:'The draft does not match the saved Background input.'}];
  }
  return [];
}

function applyReviewedChanges(draft,review,sourceHash) {
  if(review.source_bundle_sha256!==sourceHash||review.base_output_sha256!==sourceBundleHash(draft)
    ||!Array.isArray(review.changes))throw Error('Review source mismatch');
  const revised=structuredClone(draft);
  for(const change of review.changes) {
    const event=revised.events.find(row=>row.id===change.event_id);
    const target=change.field==='assessment'?event?.card:change.field==='point'?event?.card.points?.[change.index]:null;
    const key=change.field==='assessment'?'assessment':'text';
    const citations=change.field==='assessment'?event?.card_sources.assessment:target?.source_units;
    if(!target||target[key]!==change.before||typeof change.after!=='string'||!change.after.trim()
      ||!Array.isArray(change.source_units)||!change.source_units.length
      ||JSON.stringify(change.source_units)!==JSON.stringify(citations))throw Error('Review target mismatch');
    target[key]=change.after;
  }
  return revised;
}

async function boundedJson(filename) {
  const handle=await fs.open(filename,'r');
  try {
    if((await handle.stat()).size>2000000)throw new Error('Draft file exceeds the display limit.');
    const bytes=Buffer.alloc(2000001);
    let length=0;
    while(length<bytes.length) {
      const {bytesRead}=await handle.read(bytes,length,bytes.length-length,null);
      if(!bytesRead)break;
      length+=bytesRead;
    }
    if(length>2000000)throw new Error('Draft file exceeds the display limit.');
    return JSON.parse(bytes.subarray(0,length).toString('utf8'));
  } finally {await handle.close();}
}

function inspectSharedPreview(value) {
  const keys=['schema','source_account_id','fact_account_id','event_account_id','source_index_id',
    'layout_id','revision','draft','viewSelections','sourceUnits','preview_id'];
  if(Object.hasOwn(value||{},'preview_status'))keys.push('preview_status');
  if(Object.hasOwn(value||{},'source_origin_id'))keys.push('source_origin_id');
  if(!exact(value,keys)||value.schema!==SHARED_PREVIEW_SCHEMA||!ID.test(value.preview_id||'')) {
    return [{path:'shared',message:'The shared reading artifact has an unsupported shape.'}];
  }
  const body=structuredClone(value),previewId=body.preview_id;delete body.preview_id;
  if(previewId!==contentId('combined-lawyer-reading-preview',body)) {
    return [{path:'shared',message:'The shared reading artifact has changed since it was saved.'}];
  }
  const references=[['ordinary-chronological-account',value.source_account_id],['combined-fact-account',value.fact_account_id],
    ['combined-event-account',value.event_account_id],['combined-lawyer-reading-source-index',value.source_index_id],
    ['combined-lawyer-reading-layout',value.layout_id]];
  if(references.some(([kind,item])=>!ID.test(item||'')||!item.startsWith(kind+':'))
    ||!REVISION.test(value.revision||'')) {
    return [{path:'shared',message:'The shared reading artifact has invalid version references.'}];
  }
  if(!Array.isArray(value.sourceUnits)||!value.sourceUnits.length
    ||value.sourceUnits.some((unit,index)=>!exact(unit,['index','text'])||unit.index!==index
      ||typeof unit.text!=='string'||!unit.text.trim())) {
    return [{path:'source',message:'The ordered shared Background passages are unavailable.'}];
  }
  if(value.preview_status) {
    const status=value.preview_status;
    if(!exact(status,['kind','generated_event_count','total_event_count','held_event_count','human_review_state'])
      ||status.kind!=='GENERATED_SAMPLE'||status.human_review_state!=='NOT_REVIEWED'
      ||!Number.isSafeInteger(status.generated_event_count)||status.generated_event_count!==value.draft?.events?.length
      ||!Number.isSafeInteger(status.total_event_count)||status.total_event_count<=status.generated_event_count
      ||!Number.isSafeInteger(status.held_event_count)||status.held_event_count<0
      ||status.held_event_count>status.total_event_count-status.generated_event_count) {
      return [{path:'shared',message:'The generated sample coverage label is invalid.'}];
    }
  } else if(Object.hasOwn(value,'preview_status'))return [{path:'shared',message:'The generated sample coverage label is invalid.'}];
  if(Object.hasOwn(value,'source_origin_id')&&!/^selected-source-origins:[a-f0-9]{64}$/.test(value.source_origin_id||''))
    return [{path:'source',message:'The saved source-order reference is invalid.'}];
  const expectedRevision=createHash('sha256').update(JSON.stringify({draft:value.draft,
    source_account_id:value.source_account_id,fact_account_id:value.fact_account_id,
    event_account_id:value.event_account_id,source_index_id:value.source_index_id,
    layout_id:value.layout_id,...(value.source_origin_id?{source_origin_id:value.source_origin_id}:{})})).digest('hex');
  if(value.revision!==expectedRevision) {
    return [{path:'shared',message:'The selected shared reading revision does not match its saved accounts.'}];
  }
  const issues=inspectLawyerReadingDraft(value.draft,value.sourceUnits.length,{detailWordLimit:15000});
  if(issues.length)return issues;
  const viewIssues=inspectViewSelections(value.viewSelections,value.draft,value.revision);
  return viewIssues.map(message=>({path:'views',message}));
}

function inspectSharedPreviewSelection(value) {
  const keys=['schema','revision','preview_id','selection_id'];
  if(!exact(value,keys)||value.schema!==SHARED_PREVIEW_SELECTION_SCHEMA||!REVISION.test(value.revision||'')
    ||!ID.test(value.preview_id||'')||!value.preview_id.startsWith('combined-lawyer-reading-preview:')) {
    return [{path:'shared',message:'The latest shared draft selection has an unsupported shape.'}];
  }
  const body=structuredClone(value),selectionId=body.selection_id;delete body.selection_id;
  return selectionId===contentId('combined-lawyer-reading-preview-selection',body)?[]:
    [{path:'shared',message:'The latest shared draft selection has changed since it was saved.'}];
}

async function optionalJson(filename) {
  try {return await boundedJson(filename);}
  catch(error) {if(error.code==='ENOENT')return null;throw error;}
}

async function savedSharedPreview(directory,revision) {
  const legacy=await optionalJson(path.join(directory,SHARED_PREVIEW_RELATIVE_PATH));
  if(legacy?.revision===revision)return legacy;
  return boundedJson(path.join(directory,SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,revision+'.json'));
}

async function loadSharedLawyerReadingPreview(directory,requestedRevision=null,
  reportUnavailable=value=>console.error('SHARED_READING_UNAVAILABLE',value),versionDirectory=null) {
  const empty={draft:null,sourceUnits:[],revision:null,fixture:false,issues:[],viewSelections:null,
    viewIssues:[],sourceMode:'shared'};
  if(requestedRevision!==null&&!REVISION.test(requestedRevision)) {
    return {...empty,issues:[{path:'revision',message:'The requested shared draft version is invalid.'}]};
  }
  try {
    let value,selection=null;
    if(versionDirectory){
      const root=path.resolve(directory),versions=path.resolve(root,versionDirectory);
      if(!requestedRevision||!versions.startsWith(path.join(root,'.extract-runs')+path.sep))throw new Error('UNTRUSTED_PREVIEW_DIRECTORY');
      value=await boundedJson(path.join(versions,requestedRevision+'.json'));
    }else if(requestedRevision!==null)value=await savedSharedPreview(directory,requestedRevision);
    else {
      selection=await optionalJson(path.join(directory,SHARED_PREVIEW_LATEST_RELATIVE_PATH));
      if(selection) {
        const selectionIssues=inspectSharedPreviewSelection(selection);
        if(selectionIssues.length)return {...empty,issues:selectionIssues};
        value=await savedSharedPreview(directory,selection.revision);
      } else value=await boundedJson(path.join(directory,SHARED_PREVIEW_RELATIVE_PATH));
    }
    const issues=inspectSharedPreview(value);
    if(issues.length){
      reportUnavailable({stage:'validation',code:['shared','source','revision','views'].includes(issues[0].path)
        ?issues[0].path.toUpperCase():'DRAFT'});
      return {...empty,issues};
    }
    const selectedRevision=requestedRevision||selection?.revision;
    if(selectedRevision&&value.revision!==selectedRevision) {
      return {...empty,issues:[{path:'revision',message:'The saved shared draft does not match the selected version.'}]};
    }
    if(selection&&value.preview_id!==selection.preview_id) {
      return {...empty,issues:[{path:'shared',message:'The latest shared draft selection does not match its saved artifact.'}]};
    }
    return {draft:value.draft,sourceUnits:value.sourceUnits,revision:value.revision,fixture:false,issues:[],
      viewSelections:value.viewSelections,viewIssues:[],sourceMode:'shared',previewId:value.preview_id,
      sourceAccountId:value.source_account_id,factAccountId:value.fact_account_id,
      eventAccountId:value.event_account_id,sourceIndexId:value.source_index_id,layoutId:value.layout_id,
      ...(value.source_origin_id?{sourceOriginId:value.source_origin_id}:{}),
      ...(value.preview_status?{previewStatus:value.preview_status}:{})};
  } catch(error) {
    reportUnavailable({stage:'file',code:['ENOENT','ELOOP','EACCES'].includes(error.code)?error.code
      :error instanceof SyntaxError?'JSON_INVALID':'UNEXPECTED'});
    return {...empty,issues:[{path:'file',message:'The saved shared draft could not be read. It has not been displayed.'}]};
  }
}

async function loadLawyerReadingPreview({fixture=false,directory=require('../root').storylinesRoot(),version=null,source='historical',revision=null,reportUnavailable,versionDirectory=null}={}) {
  if(source==='shared')return loadSharedLawyerReadingPreview(directory,revision,reportUnavailable,versionDirectory);
  const empty={draft:null,sourceUnits:[],revision:null,fixture,issues:[],viewSelections:null,
    viewIssues:[],sourceMode:'historical'};
  if(source!=='historical')return {...empty,issues:[{path:'source',message:'The requested draft source is unavailable.'}]};
  let draft,sourceUnits;
  try {
    if(fixture) ({draft,sourceUnits}=require('../../tests/fixtures/lawyer-reading-account.cjs').readingFixture());
    else {
      const inputs=await boundedJson(path.join(directory,'.extract-runs/output-method-pilot-20260913/inputs.json'));
      let result;
      try {
        if(version==='generation')throw Object.assign(new Error('Use initial draft'),{code:'ENOENT'});
        result=await boundedJson(path.join(directory,'.extract-runs/lawyer-reading-20260913/correction.result.json'));
      }
      catch(error) {
        if(error.code!=='ENOENT')throw error;
        result=await boundedJson(path.join(directory,'.extract-runs/lawyer-reading-20260913/generation.result.json'));
      }
      const issues=inspectPreviewSource(result,inputs.source_units);
      if(issues.length)return {...empty,issues};
      sourceUnits=inputs.source_units.map(({index,text})=>({index,text}));
      draft=result.output;
      if(!version) {
        let review;
        try {review=await boundedJson(path.join(directory,'.extract-runs/lawyer-reading-20260913/manual-review.json'));}
        catch(error) {if(error.code!=='ENOENT')throw error;}
        if(review)draft=applyReviewedChanges(draft,review,result.source_bundle_sha256);
      }
    }
    const issues=inspectLawyerReadingDraft(draft,sourceUnits.length);
    if(issues.length)return {...empty,issues};
    const revision=createHash('sha256').update(JSON.stringify({draft,sourceUnits})).digest('hex');
    let viewSelections=null,viewIssues=[];
    if(!fixture&&!version) {
      let selections;
      try {selections=await boundedJson(path.join(directory,'.extract-runs/lawyer-reading-20260913/view-selections.json'));}
      catch(error) {if(error.code!=='ENOENT')viewIssues=['Detailed view selections could not be read.'];}
      if(selections) {
        viewIssues=inspectViewSelections(selections,draft,revision);
        if(!viewIssues.length)viewSelections=selections;
      }
    }
    return {draft,sourceUnits,revision,fixture,issues:[],viewSelections,viewIssues,sourceMode:'historical'};
  } catch(error) {
    if(error.code==='ENOENT')return empty;
    return {...empty,issues:[{path:'file',message:'The saved draft could not be read. It has not been displayed.'}]};
  }
}

module.exports={loadLawyerReadingPreview,sourceBundleHash,inspectPreviewSource,applyReviewedChanges,
  inspectSharedPreview,inspectSharedPreviewSelection,SHARED_PREVIEW_RELATIVE_PATH,
  SHARED_PREVIEW_VERSIONS_RELATIVE_PATH,SHARED_PREVIEW_LATEST_RELATIVE_PATH,
  SHARED_PREVIEW_SCHEMA,SHARED_PREVIEW_SELECTION_SCHEMA};
