'use strict';

const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {createRegisteredCombinedReadingRegistration,createRegisteredCombinedReadingResolver}=require('./registered-combined-reading-binding');
const SCHEMA='storylines-compiled-registered-reading/1.0.0';
const COMPILER_VERSION='registered-reader-checked-package/1';
const MAX_BYTES=64*1024*1024;
const MAX_CORRECTION_BYTES=128*1024*1024;
const CORRECTION_COMPILER_VERSION='registered-reader-checked-package/2';
const selectionKeys=['selection_kind','registration_key','transaction_id','reading_revision'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error('COMPILED_REGISTERED_READING_'+code);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){
  Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

function correctionInputKind(policy,file){
  if(policy===null)return null;
  if(!exact(policy,['selection_directory','expected_receipt_sha256'])
    ||!/^\.extract-runs\/(?:[^./\\][^/\\]*\/)*[^./\\][^/\\]*$/.test(policy.selection_directory)
    ||!/^[a-f0-9]{64}$/.test(policy.expected_receipt_sha256))fail('CORRECTION_TRUST_REQUIRED');
  return ['selections.json','application.json'].find(name=>file===policy.selection_directory+'/'+name)||null;
}
function validatePrivateBytes(relativePath,bytes,correctionPolicy=null){
  if(typeof relativePath!=='string'||!relativePath.startsWith('.extract-runs/')||relativePath.includes('\\')
    ||relativePath.split('/').some(part=>!part||part==='.'||part==='..'))fail('PATH_INVALID');
  const correctionKind=correctionInputKind(correctionPolicy,relativePath);
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>(correctionKind?MAX_CORRECTION_BYTES:MAX_BYTES))fail('FILE_INVALID');
  if(correctionKind){
    let value;try{value=JSON.parse(bytes);}catch{fail('CORRECTION_JSON_INVALID');}
    const selections=correctionKind==='selections.json'?value:value?.selections;
    if(!Array.isArray(selections)||!selections.length||selections.some(s=>s?.schema!=='draft-correction-selection/1'
      ||s.fact_acceptance!==false||s.human_acceptance!==false||s.publication!==false
      ||!Array.isArray(s.records)||!s.records.length||typeof s.selection_id!=='string'))fail('CORRECTION_SCHEMA_INVALID');
    if(correctionKind==='application.json'&&(!value.source_account||!value.fact_account||!Array.isArray(value.lineage)
      ||value.fact_acceptance!==false||value.human_acceptance!==false||value.publication!==false))fail('CORRECTION_SCHEMA_INVALID');
  }
  return bytes;
}
function readPrivateFile(directory,relativePath,correctionPolicy=null){
  if(typeof relativePath!=='string'||!relativePath.startsWith('.extract-runs/')||relativePath.includes('\\')
    ||relativePath.split('/').some(part=>!part||part==='.'||part==='..'))fail('PATH_INVALID');
  let filename=path.resolve(directory);
  for(const part of relativePath.split('/')){filename=path.join(filename,part);if(fs.lstatSync(filename).isSymbolicLink())fail('SYMLINK_REFUSED');}
  const descriptor=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
    const before=fs.fstatSync(descriptor);
    const correctionKind=correctionInputKind(correctionPolicy,relativePath);
    if(!before.isFile()||before.size<=0||before.size>(correctionKind?MAX_CORRECTION_BYTES:MAX_BYTES))fail('FILE_INVALID');
    const bytes=fs.readFileSync(descriptor),after=fs.fstatSync(descriptor);
    if(bytes.length!==before.size||after.size!==before.size||after.ino!==before.ino
      ||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)fail('FILE_CHANGED');
    return validatePrivateBytes(relativePath,bytes,correctionPolicy);
  }finally{fs.closeSync(descriptor);}
}

function validatePackage(value,registration){
  const correctionPolicy=value.compiler_version===CORRECTION_COMPILER_VERSION?value.correction_input_policy:null;
  if(!exact(value,['schema','compiler_version','registration','inputs','binding','preview','event_details','sources','source_paragraphs',...(correctionPolicy?['correction_input_policy']:[])])
    ||value.schema!==SCHEMA||![COMPILER_VERSION,CORRECTION_COMPILER_VERSION].includes(value.compiler_version)
    ||(value.compiler_version===CORRECTION_COMPILER_VERSION&&!correctionPolicy))fail('VERSION_INVALID');
  correctionInputKind(correctionPolicy,'');
  const {registration_id,...body}=registration;
  if(!isDeepStrictEqual(createRegisteredCombinedReadingRegistration(body),registration)
    ||!isDeepStrictEqual(value.registration,registration))fail('REGISTRATION_MISMATCH');
  if(!Array.isArray(value.inputs)||!value.inputs.length||new Set(value.inputs.map(row=>row.path)).size!==value.inputs.length
    ||value.inputs.some(row=>!exact(row,['path','bytes','sha256'])||!Number.isSafeInteger(row.bytes)||row.bytes<=0
      ||row.bytes>(correctionInputKind(correctionPolicy,row.path)?MAX_CORRECTION_BYTES:MAX_BYTES)||!/^[a-f0-9]{64}$/.test(row.sha256)))fail('INPUTS_INVALID');
  if(correctionPolicy&&!value.inputs.some(r=>r.path===correctionPolicy.selection_directory+'/receipt.json'&&r.sha256===correctionPolicy.expected_receipt_sha256))fail('CORRECTION_TRUST_REQUIRED');
  const {binding_id,...bindingBody}=value.binding||{};
  if(binding_id!==contentId('registered-combined-reading-binding',bindingBody)
    ||value.binding.registration_id!==registration_id)fail('BINDING_MISMATCH');
  for(const key of Object.keys(registration).filter(key=>key!=='schema'))if(!isDeepStrictEqual(value.binding[key],registration[key]))fail('BINDING_MISMATCH');
  const preview=value.preview;
  if(preview?.sourceMode!=='shared'||preview.revision!==registration.reading_revision||preview.previewId!==registration.preview_id
    ||preview.issues?.length||!Array.isArray(preview.draft?.events)||!Array.isArray(preview.sourceUnits))fail('PREVIEW_MISMATCH');
  const ids=preview.draft.events.map(row=>row.id);
  if(!isDeepStrictEqual(ids,value.binding.event_ids)||new Set(ids).size!==ids.length
    ||ids.some(id=>!/^occurrence:[a-f0-9]{64}$/.test(id))||!Array.isArray(value.event_details)
    ||value.event_details.length!==ids.length)fail('EVENT_SET_MISMATCH');
  value.event_details.forEach((detail,index)=>{
    const {detail_id,...detailBody}=detail||{};
    if(detail_id!==contentId('combined-event-detail',detailBody)||detail.schema!=='combined-event-detail/1'
      ||detail.event?.event_id!==ids[index])fail('EVENT_DETAIL_MISMATCH');
    for(const key of ['reading_revision','source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'])
      if(detail.binding?.[key]!==registration[key])fail('EVENT_DETAIL_MISMATCH');
  });
  if(!Array.isArray(value.sources)||!Array.isArray(value.source_paragraphs)||value.sources.length!==preview.sourceUnits.length
    ||value.source_paragraphs.length!==value.sources.length)fail('SOURCE_SET_MISMATCH');
  value.sources.forEach((source,index)=>{
    const paragraph=value.source_paragraphs[index];
    if(!exact(source,['index','source_unit_id','text'])||source.index!==index||source.text!==preview.sourceUnits[index].text
      ||preview.sourceUnits[index].index!==index||!/^source-unit:[a-f0-9]{64}$/.test(source.source_unit_id)
      ||paragraph?.index!==index||paragraph.source_unit_id!==source.source_unit_id
      ||paragraph.reading_revision!==registration.reading_revision)fail('SOURCE_SET_MISMATCH');
  });
  if(new Set(value.sources.map(row=>row.source_unit_id)).size!==value.sources.length)fail('SOURCE_SET_MISMATCH');
  return freeze(value);
}

function loadCompiledRegisteredReadingResolver({directory=require('../root').storylinesRoot(),registration,compiled}){
  return loadCompiledRegisteredReadingResolverFromFiles({registration,compiled,
    readFile:(file,policy)=>readPrivateFile(directory,file,policy)});
}
function loadCompiledRegisteredReadingResolverFromFiles({registration,compiled,readFile}){
  if(!exact(compiled,['path','sha256'])||!/^[a-f0-9]{64}$/.test(compiled.sha256))fail('TRUST_REQUIRED');
  const bytes=validatePrivateBytes(compiled.path,readFile(compiled.path,null));
  if(sha(bytes)!==compiled.sha256)fail('PACKAGE_CHANGED');
  let parsed;try{parsed=JSON.parse(bytes);}catch{fail('JSON_INVALID');}
  const value=validatePackage(parsed,registration);
  for(const input of value.inputs){const policy=value.correction_input_policy||null;
    const original=validatePrivateBytes(input.path,readFile(input.path,policy),policy);
    if(original.length!==input.bytes||sha(original)!==input.sha256)fail('INPUT_CHANGED');}
  const selection=Object.fromEntries(selectionKeys.map(key=>[key,registration[key]]));
  const byEvent=new Map(value.event_details.map(row=>[row.event.event_id,row]));
  function check(input,extra=[]){
    if(!exact(input,[...selectionKeys,...extra])||selectionKeys.some(key=>input[key]!==selection[key]))fail('SELECTION_MISMATCH');
  }
  function event(input,groups=false){
    check(input,['event_id']);
    if(!byEvent.has(input.event_id)&&!(groups&&(value.preview.viewSelections?.timeline_groups||[]).some(row=>row.group_id===input.event_id)))fail('EVENT_NOT_BOUND');
    return freeze({binding:value.binding,event_binding:{reading_revision:registration.reading_revision,event_id:input.event_id}});
  }
  function source(input){check(input,['source_index']);
    if(!Number.isSafeInteger(input.source_index)||input.source_index<0||!value.sources[input.source_index])fail('SOURCE_NOT_BOUND');
    return freeze({binding:value.binding,source:value.sources[input.source_index]});}
  return Object.freeze({
    async resolve(input){check(input);return value.binding;},
    async resolvePreview(input){check(input);return freeze({binding:value.binding,preview:value.preview});},
    async resolveEvent(input){return event(input);},
    async resolveCommentTarget(input){return event(input,true);},
    async resolveEventDetail(input){event(input);return freeze({binding:value.binding,event_detail:byEvent.get(input.event_id)});},
    async resolveSource(input){return source(input);},
    async resolveSourceParagraph(input){source(input);return freeze({binding:value.binding,paragraph:value.source_paragraphs[input.source_index]});}
  });
}

async function buildCompiledRegisteredReadingPackage({directory=require('../root').storylinesRoot(),registration,sourceDirectory,sourceDirectories=null,previewDirectory,referenceCorrectionParent,draftCorrectionSelection=null,loadReviewedCorrectionContext=null,boundedCorrectionInputs=false,reportedOccurrenceAnalysis=null}){
  if(typeof boundedCorrectionInputs!=='boolean'||(boundedCorrectionInputs&&draftCorrectionSelection===null))fail('CORRECTION_TRUST_REQUIRED');
  if(draftCorrectionSelection!==null&&(!exact(draftCorrectionSelection,['selection_directory','expected_receipt_sha256'])
    ||typeof draftCorrectionSelection.selection_directory!=='string'
    ||!draftCorrectionSelection.selection_directory.startsWith('.extract-runs/')||draftCorrectionSelection.selection_directory.includes('\\')
    ||draftCorrectionSelection.selection_directory.split('/').some(part=>!part||part==='.'||part==='..')
    ||!/^[a-f0-9]{64}$/.test(draftCorrectionSelection.expected_receipt_sha256)))fail('CORRECTION_TRUST_REQUIRED');
  const paths=[sourceDirectory+'/local-source-bundle.json',previewDirectory+'/'+registration.reading_revision+'.json',
    previewDirectory+'/'+registration.reading_revision+'.basis.json',...(referenceCorrectionParent?[referenceCorrectionParent.file]:[])];
  if(sourceDirectories!==null){
    if(!Array.isArray(sourceDirectories)||sourceDirectories.length!==2||sourceDirectories[0]!==sourceDirectory
      ||new Set(sourceDirectories).size!==2)fail('SOURCE_COLLECTION_INVALID');
    paths.push(sourceDirectories[1]+'/local-source-bundle.json');
  }
  const inputs=paths.map(file=>{const bytes=readPrivateFile(directory,file);return {path:file,bytes:bytes.length,sha256:sha(bytes)};});
  let correctionReceipt=null,correctionVerify=()=>{},correctionDirectory=null;
  const addInput=(file,expected)=>{
    const relative=path.relative(path.resolve(directory),path.resolve(directory,file)).split(path.sep).join('/');
    const bytes=readPrivateFile(directory,relative,boundedCorrectionInputs?draftCorrectionSelection:null),hash=sha(bytes);
    if(expected&&hash!==expected)fail('CORRECTION_INPUT_CHANGED');
    const prior=inputs.find(row=>row.path===relative);
    if(prior&&(prior.sha256!==hash||prior.bytes!==bytes.length))fail('INPUT_CHANGED');
    if(!prior)inputs.push({path:relative,bytes:bytes.length,sha256:hash});
    return bytes;
  };
  let occurrenceAnalysis;
  if(reportedOccurrenceAnalysis!==null){
    const models=Object.hasOwn(reportedOccurrenceAnalysis,'model_runs');
    if(!exact(reportedOccurrenceAnalysis,models?['run','snapshot','model_runs']:['run','snapshot']))fail('REPORTED_OCCURRENCE_INPUT_INVALID');
    occurrenceAnalysis={};
    for(const [key,target]of [['run','analysisRun'],['snapshot','analysisSnapshot'],...(models?[['model_runs','analysisModelStore']]:[])]){
      const descriptor=reportedOccurrenceAnalysis[key];
      if(!exact(descriptor,['path','sha256'])||typeof descriptor.path!=='string'
        ||!descriptor.path.startsWith('.extract-runs/')||descriptor.path.includes('\\')
        ||descriptor.path.split('/').some(part=>!part||part==='.'||part==='..')
        ||!/^[a-f0-9]{64}$/.test(descriptor.sha256))fail('REPORTED_OCCURRENCE_INPUT_INVALID');
      occurrenceAnalysis[target]=JSON.parse(addInput(descriptor.path,descriptor.sha256));
    }
  }
  if(draftCorrectionSelection!==null){
    correctionDirectory=draftCorrectionSelection.selection_directory;
    correctionReceipt=JSON.parse(addInput(correctionDirectory+'/receipt.json',draftCorrectionSelection.expected_receipt_sha256));
    const {receipt_id,...body}=correctionReceipt;
    if(receipt_id!==contentId('draft-correction-source-preparation',body)||body.fact_account_id!==registration.fact_account_id
      ||body.fact_acceptance!==false||body.human_acceptance!==false)fail('CORRECTION_RECEIPT_INVALID');
    const basisForStorage=JSON.parse(readPrivateFile(directory,paths[2]));
    const storage=basisForStorage.correction_selection_storage_sha256
      ?require('./draft-correction-private-store').readDraftCorrectionPrivateStore({directory:path.resolve(directory,correctionDirectory),expected_manifest_sha256:basisForStorage.correction_selection_storage_sha256}):null;
    if(!storage&&fs.existsSync(path.resolve(directory,correctionDirectory,'storage.json')))fail('CORRECTION_STORAGE_PIN_REQUIRED');
    if(storage)for(const [file,hash]of Object.entries(storage.input_hashes))addInput(file,hash);
    const selections=storage?storage.selections:JSON.parse(addInput(correctionDirectory+'/selections.json'));
    if(!isDeepStrictEqual(selections.map(row=>row.selection_id),body.selection_ids)
      ||!isDeepStrictEqual(selections.map(row=>row.source_review_id),body.source_review_ids))fail('CORRECTION_SELECTION_CHANGED');
    for(const name of ['config.json',...(storage?[]:['application.json'])])addInput(correctionDirectory+'/'+name);
    const pins=JSON.parse(addInput(correctionDirectory+'/input-hashes.json'));
    if(!pins||typeof pins!=='object'||Array.isArray(pins)||!Object.keys(pins).length)fail('CORRECTION_PINS_INVALID');
    for(const [file,hash]of Object.entries(pins)){
      if(!/^[a-f0-9]{64}$/.test(hash))fail('CORRECTION_PINS_INVALID');
      addInput(file,hash);
    }
  }
  const resolver=createRegisteredCombinedReadingResolver({registrations:[registration],
    ...(occurrenceAnalysis?{loadReportedOccurrenceAnalysis:()=>occurrenceAnalysis}:{}),
    loadPreview:input=>require('./lawyer-reading-preview').loadLawyerReadingPreview({...input,directory,versionDirectory:previewDirectory}),
    loadBasis:async()=>{
      const basis=JSON.parse(readPrivateFile(directory,paths[2]));
      require('./combined-reference-correction-history').verifyReferenceCorrectionHistory({basis,
        parentBytes:referenceCorrectionParent?readPrivateFile(directory,referenceCorrectionParent.file).toString('utf8'):undefined,
        trustedParent:referenceCorrectionParent,revision:registration.reading_revision});
      if(basis.correction_selection_directory||draftCorrectionSelection!==null){
        if(!correctionReceipt||path.resolve(basis.correction_selection_directory||'')!==path.resolve(directory,correctionDirectory))fail('CORRECTION_TRUST_REQUIRED');
        if(typeof loadReviewedCorrectionContext!=='function')fail('OFFLINE_CORRECTION_LOADER_REQUIRED');
        const checked=await loadReviewedCorrectionContext(basis);
        for(const [file,hash]of Object.entries(checked.input_hashes)){
          const relative=path.relative(path.resolve(directory),file).split(path.sep).join('/');
          if(!inputs.some(row=>row.path===relative&&row.sha256===hash))fail('CORRECTION_INPUT_UNPINNED');
        }
        correctionVerify=checked.verify;correctionVerify();return checked.basis;
      }
      return basis;
    },loadSourceBundle:()=>{
      const load=value=>require('../storylines/local-source-bundle').loadLocalSourceBundle({directory:path.resolve(directory,value)});
      if(sourceDirectories===null)return load(sourceDirectory);
      const sources=sourceDirectories.map(load);return {...sources[0],sources};
    }});
  const selection=Object.fromEntries(selectionKeys.map(key=>[key,registration[key]]));
  const {binding,preview}=await resolver.resolvePreview(selection);
  const event_details=await Promise.all(binding.event_ids.map(async event_id=>(await resolver.resolveEventDetail({...selection,event_id})).event_detail));
  const sources=await Promise.all(preview.sourceUnits.map(async row=>(await resolver.resolveSource({...selection,source_index:row.index})).source));
  const source_paragraphs=await Promise.all(sources.map(async row=>(await resolver.resolveSourceParagraph({...selection,source_index:row.index})).paragraph));
  correctionVerify();
  for(const input of inputs){const bytes=readPrivateFile(directory,input.path,boundedCorrectionInputs?draftCorrectionSelection:null);if(bytes.length!==input.bytes||sha(bytes)!==input.sha256)fail('INPUT_CHANGED');}
  const value=validatePackage({schema:SCHEMA,compiler_version:boundedCorrectionInputs?CORRECTION_COMPILER_VERSION:COMPILER_VERSION,...(boundedCorrectionInputs?{correction_input_policy:structuredClone(draftCorrectionSelection)}:{}),registration:structuredClone(registration),inputs,
    binding,preview,event_details,sources,source_paragraphs},registration);
  const bytes=Buffer.from(JSON.stringify(value)+'\n');if(bytes.length>MAX_BYTES)fail('OUTPUT_TOO_LARGE');
  return {value,bytes};
}

module.exports={SCHEMA,COMPILER_VERSION,loadCompiledRegisteredReadingResolver,loadCompiledRegisteredReadingResolverFromFiles,buildCompiledRegisteredReadingPackage,readPrivateFile};
