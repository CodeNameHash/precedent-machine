'use strict';

const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {READING_DEMAND_SCHEMA,READING_DEMAND_PROCESS_SUMMARY_SCOPE,READING_DEMAND_MAX_BYTES}
  =require('../storylines/lawyer-reading-demand-contract');
const SCHEMA='prepared-process-summary/1',INDEX_SCHEMA='prepared-process-summaries/1';
const DIRECTORY='server-data/prepared-process-summaries';
const SELECTION_KEYS=['selection_kind','registration_key','transaction_id','reading_revision'];
const HASH=/^[a-f0-9]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error('PREPARED_PROCESS_'+code);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){
  Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

function readChecked(root,relative,expected=null,max=128*1024*1024){
  if(typeof relative!=='string'||path.isAbsolute(relative)||relative.includes('\\')
    ||relative.split('/').some(part=>!part||part==='.'||part==='..'))fail('PATH_INVALID');
  let filename=fs.realpathSync(root);
  for(const part of relative.split('/')){filename=path.join(filename,part);if(fs.lstatSync(filename).isSymbolicLink())fail('SYMLINK_REFUSED');}
  const fd=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try{
    const before=fs.fstatSync(fd);if(!before.isFile()||before.size<=0||before.size>max)fail('FILE_INVALID');
    const bytes=fs.readFileSync(fd),after=fs.fstatSync(fd);
    if(bytes.length!==before.size||after.size!==before.size||after.ino!==before.ino
      ||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)fail('FILE_CHANGED');
    if(expected!==null&&(!HASH.test(expected)||sha(bytes)!==expected))fail('HASH_CHANGED');
    return bytes;
  }finally{fs.closeSync(fd);}
}

function sourceFiles(entry,root=require('../root').storylinesRoot()){
  const installed=require('./completed-reading-packages').loadCompletedPackageDescriptors({repositoryRoot:root});
  const descriptor=installed.find(row=>equal(row.selection,entry.selection));
  if(descriptor){
    const receiptPath=descriptor.directory+'/receipt.json';
    const receipt=JSON.parse(readChecked(root,receiptPath,descriptor.receiptSha256));
    return [...new Set([receiptPath,...(receipt.schema==='completed-reading-package/2'
      ?Object.values(receipt.objects).map(object=>descriptor.directory+'/'+object.path)
      :Object.keys(receipt.files).map(file=>descriptor.directory+'/'+file))])].sort();
  }
  if(entry.key==='inphi'){
    const directory='server-data/inphi-compiled-reader-20261031',original='server-data/inphi-reviewed-connected-private-20261028-v1';
    const pinPath='server-data/inphi-compiled-reader-pin.json',pin=JSON.parse(readChecked(root,pinPath));
    const receiptPath=directory+'/receipt.json',receipt=JSON.parse(readChecked(root,receiptPath,pin.receipt_sha256));
    return [pinPath,receiptPath,...Object.keys(receipt.files).map(file=>directory+'/'+file),
      ...Object.keys(receipt.inputs).map(file=>original+'/'+file)].sort();
  }
  if(entry.key==='secureworks'){
    const directory='server-data/secureworks-hosted';
    const compiledPath=directory+'/.extract-runs/compiled-private-readers-20261018/secureworks.json';
    const compiled=JSON.parse(readChecked(root,compiledPath));
    if(!equal(Object.fromEntries(SELECTION_KEYS.map(key=>[key,compiled.registration[key]])),entry.selection))fail('SELECTION_MISMATCH');
    return [compiledPath,...compiled.inputs.map(row=>directory+'/'+row.path)].sort();
  }
  fail('UNSUPPORTED_SOURCE');
}

function filePins(files,root=require('../root').storylinesRoot()){
  return Object.fromEntries([...new Set(files)].sort().map(file=>[file,sha(readChecked(root,file))]));
}

function fileState(root,files){
  const checked=new Map(),base=fs.realpathSync(root);
  return files.map(relative=>{
    if(path.isAbsolute(relative)||relative.includes('\\')||relative.split('/').some(part=>!part||part==='.'||part==='..'))fail('PATH_INVALID');
    let filename=base,stat;
    for(const part of relative.split('/')){
      filename=path.join(filename,part);
      if(!checked.has(filename))checked.set(filename,fs.lstatSync(filename,{bigint:true}));
      stat=checked.get(filename);if(stat.isSymbolicLink())fail('SYMLINK_REFUSED');
    }
    if(!stat.isFile())fail('FILE_INVALID');
    return [relative,...['dev','ino','size','mtimeNs','ctimeNs','mode'].map(key=>String(stat[key]))];
  });
}

function loadedCodeFiles(root=require('../root').storylinesRoot()){
  const roots=['./prepared-process-summary','./registered-combined-reading-page','./registered-combined-reading-runtime',
    './completed-reading-packages','./inphi-compiled-reading','./inphi-reader-presentation','./compiled-registered-reading'];
  const seen=new Set(),files=new Set(['server-data/completed-reading-packages.json',
    'server-data/completed-deal-catalogue.json','server-data/inphi-compiled-reader-pin.json']);
  function visit(module){
    if(!module||seen.has(module.id))return;seen.add(module.id);
    const relative=path.relative(root,module.filename||module.id).split(path.sep).join('/');
    if(/^(?:lib\/|server-data\/[^/]+\.json$)/.test(relative))files.add(relative);
    for(const child of module.children||[])visit(child);
  }
  for(const file of roots)visit(require.cache[require.resolve(file)]);
  return [...files].sort();
}

function validateSummary(value,selection){
  const summaryKeys=['schema','key','selection','source_hashes','page','process'];
  if(value?.documents!==undefined)summaryKeys.push('documents');
  if(!exact(value,summaryKeys)||value.schema!==SCHEMA
    ||!equal(value.selection,selection)||!exact(selection,SELECTION_KEYS)||selection.selection_kind!=='COMBINED_READING'
    ||!HASH.test(selection.transaction_id)||!HASH.test(selection.reading_revision))fail('SELECTION_MISMATCH');
  const {page,process:summary}=value,binding=page?.binding,preview=page?.preview;
  if(!binding||!preview||SELECTION_KEYS.some(key=>binding[key]!==selection[key])
    ||preview.revision!==selection.reading_revision||preview.demand?.preview_id!==binding.preview_id
    ||!Array.isArray(preview.draft?.events)||!Array.isArray(preview.sourceUnits)||preview.sourceUnits.length
    ||preview.demand.initial_process_view!==undefined)fail('PAGE_INVALID');
  if(!exact(summary,['schema','revision','preview_id','mode','view','event_ids','events','detail_scope','registration_id','binding_id'])
    ||summary.schema!==READING_DEMAND_SCHEMA||summary.mode!=='view'||summary.view!=='process'
    ||summary.revision!==selection.reading_revision||summary.preview_id!==binding.preview_id
    ||summary.registration_id!==binding.registration_id||summary.binding_id!==binding.binding_id
    ||summary.detail_scope!==READING_DEMAND_PROCESS_SUMMARY_SCOPE||!Array.isArray(summary.events)
    ||!equal(summary.event_ids,summary.events.map(event=>event?.id))
    ||new Set(summary.event_ids).size!==summary.event_ids.length
    ||Buffer.byteLength(JSON.stringify(summary))>READING_DEMAND_MAX_BYTES)fail('SUMMARY_INVALID');
  const events=new Map(preview.draft.events.map(event=>[event.id,event]));
  for(const event of summary.events){
    const original=events.get(event.id),detail=event.preparedDetail;
    // Inphi's checked page adds notes that its existing demand response omits.
    const inphiSubset=value.key==='inphi'&&original&&equal({...event.card,points:[]},{...original.card,points:[]})
      &&(event.card.points===undefined||Array.isArray(event.card.points))
      &&(event.card.points||[]).every(point=>(original.card.points||[]).some(row=>equal(row,point)));
    if(!original||event.detail_scope!==READING_DEMAND_PROCESS_SUMMARY_SCOPE
      ||(!equal(event.card,original.card)&&!inphiSubset)||!equal(event.date,original.date)||!equal(event.source_units,original.source_units)
      ||(detail&&(detail.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id
        ||detail.binding?.reading_revision!==selection.reading_revision
        ||detail.binding?.fact_account_id!==binding.fact_account_id)))fail('EVENT_INVALID');
  }
  if(value.documents!==undefined)validateDocuments(value.documents,value.page,selection,value.key);
  if(!value.source_hashes||!Object.keys(value.source_hashes).length||Object.entries(value.source_hashes).some(([file,hash])=>
    !file.startsWith('server-data/')||!HASH.test(hash)))fail('SOURCE_PINS_INVALID');
  return value;
}

function validateDocuments(documents,page,selection,key){
  const binding=page.binding,preview=page.preview;
  if(!exact(documents,['schema','revision','preview_id','mode','view','event_ids','events','registration_id','binding_id'])
    ||documents.schema!==READING_DEMAND_SCHEMA||documents.mode!=='view'||documents.view!=='documents'
    ||documents.revision!==selection.reading_revision||documents.preview_id!==binding.preview_id
    ||documents.registration_id!==binding.registration_id||documents.binding_id!==binding.binding_id
    ||!Array.isArray(documents.event_ids)||!Array.isArray(documents.events)
    ||!equal(documents.event_ids,documents.events.map(event=>event?.id))
    ||new Set(documents.event_ids).size!==documents.event_ids.length
    ||Buffer.byteLength(JSON.stringify(documents))>READING_DEMAND_MAX_BYTES)fail('DOCUMENTS_INVALID');
  const events=new Map(preview.draft.events.map(event=>[event.id,event]));
  for(const event of documents.events){
    const original=events.get(event.id),detail=event.preparedDetail;
    const inphiSubset=valueKey(key,event,original);
    if(!original||(!equal(event.card,original.card)&&!inphiSubset)
      ||!equal(event.date,original.date)||!equal(event.source_units,original.source_units))fail('DOCUMENTS_EVENT_INVALID');
    if(detail!==undefined&&(!detail||detail.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id
      ||detail.binding?.reading_revision!==selection.reading_revision
      ||detail.binding?.fact_account_id!==binding.fact_account_id
      ||detail.binding?.event_account_id!==binding.event_account_id
      ||detail.binding?.source_account_id!==binding.source_account_id
      ||detail.binding?.layout_id!==binding.layout_id
      ||detail.binding?.source_index_id!==binding.source_index_id))fail('DOCUMENTS_EVENT_INVALID');
    if(detail===undefined&&(binding.fact_account_id||binding.event_account_id||binding.layout_id)
      &&event.preparedDetailStatus===undefined)fail('DOCUMENTS_EVENT_INVALID');
    if(event.preparedDetailStatus!==undefined
      &&(event.preparedDetailStatus?.revision!==selection.reading_revision
        ||event.preparedDetailStatus?.preview_id!==binding.preview_id))fail('DOCUMENTS_EVENT_INVALID');
  }
}

function valueKey(key,event,original){
  if(key!=='inphi'||!original)return false;
  return equal({...event.card,points:[]},{...original.card,points:[]})
    &&(event.card.points===undefined||Array.isArray(event.card.points))
    &&(event.card.points||[]).every(point=>(original.card.points||[]).some(row=>equal(row,point)));
}

function compileSummary({entry,page,process,documents,sourceHashes}){
  return validateSummary({schema:SCHEMA,key:entry.key,selection:entry.selection,
    source_hashes:sourceHashes,page,process,...(documents===undefined?{}:{documents})},entry.selection);
}

function validateIndex(index){
  if(!exact(index,['schema','code_hashes','entries'])||index.schema!==INDEX_SCHEMA
    ||!index.code_hashes||!Object.keys(index.code_hashes).length||!Array.isArray(index.entries)||index.entries.length>100
    ||Object.entries(index.code_hashes).some(([file,hash])=>!HASH.test(hash)||!file.startsWith('lib/')&&!file.startsWith('server-data/'))
    ||new Set(index.entries.map(row=>row.key)).size!==index.entries.length)fail('INDEX_INVALID');
  for(const entry of index.entries)if(!exact(entry,['key','selection','path','sha256'])
    ||!exact(entry.selection,SELECTION_KEYS)||!/^[a-z0-9][a-z0-9-]*$/.test(entry.key)
    ||entry.path!==`${DIRECTORY}/${entry.key}.json`||!HASH.test(entry.sha256))fail('INDEX_INVALID');
  return index;
}

function createPreparedProcessLoader({root=require('../root').storylinesRoot(),read=readChecked}={}){
  let checkedIndex=null;const cache=new Map();
  return function load(selection){
    try{
      const bytes=read(root,DIRECTORY+'/index.json',null,1024*1024),identity=sha(bytes);
      if(checkedIndex?.identity!==identity||!equal(checkedIndex.state,fileState(root,Object.keys(checkedIndex.value.code_hashes)))){
        const value=validateIndex(JSON.parse(bytes));
        const state=fileState(root,Object.keys(value.code_hashes));
        for(const [file,hash]of Object.entries(value.code_hashes))read(root,file,hash);
        if(!equal(state,fileState(root,Object.keys(value.code_hashes))))fail('CODE_CHANGED');
        checkedIndex={identity,value,state};cache.clear();
      }
      const entry=checkedIndex.value.entries.find(row=>equal(row.selection,selection));
      if(!entry)return null;
      const cached=cache.get(entry.sha256);
      if(cached&&equal(cached.state,fileState(root,cached.files)))return cached.prepared;
      const value=validateSummary(JSON.parse(read(root,entry.path,entry.sha256,8*1024*1024)),selection);
      if(value.key!==entry.key)fail('KEY_CHANGED');
      const files=[entry.path,...Object.keys(value.source_hashes)],state=fileState(root,files);
      read(root,entry.path,entry.sha256,8*1024*1024);
      for(const [file,hash]of Object.entries(value.source_hashes))read(root,file,hash);
      if(!equal(state,fileState(root,files)))fail('SOURCE_CHANGED');
      const prepared=freeze({page:{...value.page,preview:{...value.page.preview,
        demand:{...value.page.preview.demand,initial_process_view:value.process}}},process:value.process,
        ...(value.documents===undefined?{}:{documents:value.documents})});
      cache.set(entry.sha256,{prepared,files,state});return prepared;
    }catch{return null;}
  };
}

let defaultLoader;
function loadPreparedProcessSummary(selection){
  return (defaultLoader||(defaultLoader=createPreparedProcessLoader()))(selection);
}

module.exports={SCHEMA,INDEX_SCHEMA,DIRECTORY,sha,readChecked,sourceFiles,filePins,loadedCodeFiles,
  validateSummary,compileSummary,validateIndex,createPreparedProcessLoader,loadPreparedProcessSummary};
