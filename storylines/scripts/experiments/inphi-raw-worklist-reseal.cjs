'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const preflight=require('./inphi-final-assembly-preflight.cjs');
const raw=require('./assemble-inphi-raw-full-reading.cjs');
const {createInphiConnectedViewWorklist}=require('./prepare-inphi-connected-view-worklist.cjs');

const SCHEMA='inphi-raw-worklist-reseal/1';
const HASH=/^[a-f0-9]{64}$/;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`INPHI_RAW_WORKLIST_RESEAL_${code}`);};
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,keys)=>plain(value)&&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());

function localPath(root,value,{directory=false,missing=false}={}){
  if(typeof value!=='string'||!value||value.includes('\\'))fail('PATH_INVALID');
  const base=path.resolve(root),target=path.resolve(base,value),local=path.resolve(base,'.extract-runs');
  if(target!==local&&!target.startsWith(local+path.sep))fail('PATH_OUTSIDE_EXTRACT_RUNS');
  if(missing){
    const parent=path.dirname(target);
    if(fs.existsSync(target)||!fs.existsSync(parent)||!fs.lstatSync(parent).isDirectory()
      ||fs.lstatSync(parent).isSymbolicLink()||fs.realpathSync(parent)!==parent)fail('OUTPUT_PATH_INVALID');
  }else{
    if(!fs.existsSync(target))fail('PATH_MISSING');
    const stat=fs.lstatSync(target);
    if(stat.isSymbolicLink()||(directory?!stat.isDirectory():!stat.isFile())||fs.realpathSync(target)!==target)fail('PATH_NOT_REGULAR');
  }
  return target;
}
function repositoryFile(root,value){
  if(typeof value!=='string'||!value||value.includes('\\'))fail('PATH_INVALID');
  const base=path.resolve(root),target=path.resolve(base,value);
  if(target!==base&&!target.startsWith(base+path.sep))fail('PATH_OUTSIDE_ROOT');
  if(!fs.existsSync(target)||fs.lstatSync(target).isSymbolicLink()||!fs.lstatSync(target).isFile()
    ||fs.realpathSync(target)!==target)fail('PATH_NOT_REGULAR');
  return target;
}
function readRegular(file){
  const descriptor=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    const before=fs.fstatSync(descriptor),bytes=fs.readFileSync(descriptor),after=fs.fstatSync(descriptor);
    if(!before.isFile()||before.size<1||bytes.length!==before.size||after.size!==before.size
      ||after.ino!==before.ino||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)fail('INPUT_CHANGED');
    return bytes;
  }finally{fs.closeSync(descriptor);}
}
function parse(bytes,code){try{return JSON.parse(bytes);}catch{fail(code);}}
function directoryInventory(directory){
  const names=fs.readdirSync(directory).sort();
  if(!isDeepStrictEqual(names,['basis.json','connected-view-worklist.json','reading.json']))fail('PARENT_DIRECTORY_INVALID');
  return Object.fromEntries(names.map(name=>{const file=path.join(directory,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file)!==file)fail('PARENT_DIRECTORY_INVALID');
    const bytes=readRegular(file);return[name,{bytes,sha256:sha(bytes)}];}));
}
function publicInventory(value){return Object.fromEntries(Object.entries(value).map(([name,row])=>[name,row.sha256]));}
function worklistCounts(worklist){return Object.fromEntries(['process','documents','advisers'].map(view=>[view,{
  candidates:worklist?.[view]?.candidates?.length,unsupported:worklist?.[view]?.unsupported?.length}]))}
function safeRelative(value,{extract=false}={}){
  return typeof value==='string'&&value.length>0&&!path.isAbsolute(value)&&!value.includes('\\')
    &&value.split('/').every(part=>part&&part!=='.'&&part!=='..')&&(!extract||value.startsWith('.extract-runs/'));
}
function stage(directory,files){
  const temporary=fs.mkdtempSync(path.join(path.dirname(directory),`.${path.basename(directory)}.tmp-`));
  fs.chmodSync(temporary,0o700);
  try{
    for(const [name,bytes]of Object.entries(files))fs.writeFileSync(path.join(temporary,name),bytes,{flag:'wx',mode:0o400});
    for(const [name,bytes]of Object.entries(files))if(sha(fs.readFileSync(path.join(temporary,name)))!==sha(bytes))fail('OUTPUT_CHANGED');
    fs.chmodSync(temporary,0o500);return temporary;
  }catch(error){fs.rmSync(temporary,{recursive:true,force:true});throw error;}
}
function acquireLock(file){
  let descriptor;
  try{descriptor=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);}
  catch{fail('OUTPUT_LOCKED');}
  const stat=fs.fstatSync(descriptor);
  fs.writeFileSync(descriptor,Buffer.from(`${process.pid}\n`));fs.fsyncSync(descriptor);
  return {file,descriptor,dev:stat.dev,ino:stat.ino};
}
function releaseLock(lock){
  try{fs.closeSync(lock.descriptor);}finally{
    try{const stat=fs.lstatSync(lock.file);if(stat.isFile()&&!stat.isSymbolicLink()&&stat.dev===lock.dev&&stat.ino===lock.ino)fs.unlinkSync(lock.file);}
    catch(error){if(error.code!=='ENOENT')throw error;}
  }
}
function sameNode(file,node){try{const stat=fs.lstatSync(file);return stat.dev===node.dev&&stat.ino===node.ino;}catch{return false;}}
function cleanupOwnedOutput(directory,ownedFiles,ownedDirectory){
  for(const [file,node]of [...ownedFiles].reverse())if(sameNode(file,node))fs.unlinkSync(file);
  if(sameNode(directory,ownedDirectory)){try{fs.rmdirSync(directory);}catch(error){if(error.code!=='ENOTEMPTY')throw error;}}
}
function publishNoReplace({temporary,directory,names}){
  try{fs.mkdirSync(directory,{mode:0o700});}catch{fail('OUTPUT_RACED');}
  const directoryStat=fs.lstatSync(directory),ownedDirectory={dev:directoryStat.dev,ino:directoryStat.ino},ownedFiles=[];
  try{
    for(const name of names){
      const target=path.join(directory,name),descriptor=fs.openSync(target,
        fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o400);
      const stat=fs.fstatSync(descriptor);ownedFiles.push([target,{dev:stat.dev,ino:stat.ino}]);
      try{fs.writeFileSync(descriptor,fs.readFileSync(path.join(temporary,name)));fs.fsyncSync(descriptor);}
      finally{fs.closeSync(descriptor);}
    }
    fs.chmodSync(directory,0o500);fs.chmodSync(temporary,0o700);fs.rmSync(temporary,{recursive:true,force:true});
  }catch(error){cleanupOwnedOutput(directory,ownedFiles,ownedDirectory);throw error;}
}

function readPinnedParentWorklist({repositoryRoot,receipt}){
  if(typeof repositoryRoot!=='string'||!path.isAbsolute(repositoryRoot)||fs.realpathSync(repositoryRoot)!==repositoryRoot)fail('PARENT_INVALID');
  const directory=path.resolve(repositoryRoot,receipt?.parent?.directory||''),allowed=path.resolve(repositoryRoot,'.extract-runs');
  if(directory===allowed||!directory.startsWith(allowed+path.sep))fail('PARENT_INVALID');
  const file=path.join(directory,'connected-view-worklist.json');
  if(!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink()||!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)fail('PARENT_INVALID');
  const bytes=readRegular(file);
  if(sha(bytes)!==receipt.parent.files['connected-view-worklist.json'])fail('PARENT_INVALID');
  const value=parse(bytes,'PARENT_INVALID'),{worklist_id,...body}=value||{};
  if(value.schema!=='local-inphi-connected-view-worklist/1'||worklist_id!==receipt.parent.worklist_id
    ||worklist_id!==receipt.parent_worklist_id||worklist_id!==contentId('inphi-connected-view-worklist',body))fail('PARENT_INVALID');
  return value;
}

function readCommittedInphiRawDirectory({repositoryRoot,expectedOutputDirectory,expectedReceiptSchema}){
  if(typeof repositoryRoot!=='string'||!path.isAbsolute(repositoryRoot)||fs.realpathSync(repositoryRoot)!==repositoryRoot
    ||!safeRelative(expectedOutputDirectory,{extract:true}))fail('COMMITTED_OUTPUT_INVALID');
  let directory;try{directory=localPath(repositoryRoot,expectedOutputDirectory,{directory:true});}
  catch{fail('COMMITTED_OUTPUT_INVALID');}
  const names=fs.readdirSync(directory).sort();
  if(!isDeepStrictEqual(names,['basis.json','connected-view-worklist.json','reading.json','receipt.json']))fail('COMMITTED_OUTPUT_INVALID');
  const bytes={};
  for(const name of names){const file=path.join(directory,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file)!==file)fail('COMMITTED_OUTPUT_INVALID');
    bytes[name]=readRegular(file);
  }
  const receipt=parse(bytes['receipt.json'],'COMMITTED_OUTPUT_INVALID');
  if(receipt?.schema!==expectedReceiptSchema||receipt.output_directory!==expectedOutputDirectory
    ||receipt.files?.['basis.json']!==sha(bytes['basis.json'])||receipt.files?.['reading.json']!==sha(bytes['reading.json'])
    ||receipt.files?.['connected-view-worklist.json']!==sha(bytes['connected-view-worklist.json']))fail('COMMITTED_OUTPUT_INVALID');
  if(receipt.schema===SCHEMA){const {receipt_id,...body}=receipt;
    if(receipt_id!==contentId('inphi-raw-worklist-reseal',body))fail('COMMITTED_OUTPUT_INVALID');}
  return {receipt,bytes};
}

function verifyInphiRawLineageReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,inventoryBytes,
  repositoryRoot,correctionManifest,correctionManifestBytes,expectedOutputDirectory,requireCommittedDirectory=true}={}){
  const bodyKeys=['schema','parent','manifest','inventory','output_directory','files','correction_context_binding','reading_revision',
    'fact_account_id','event_account_id','parent_worklist_id','worklist_id','actual_generated_claim_count','worklist_counts',
    'provider_calls','generation_assembly_performed','basis_reused_byte_for_byte','reading_reused_byte_for_byte','fact_acceptance',
    'registration_performed','inputs_preserved','immutable'];
  if(!exact(receipt,[...bodyKeys,'receipt_id']))fail('RECEIPT_INVALID');
  const body=Object.fromEntries(bodyKeys.map(key=>[key,receipt[key]]));
  if(receipt.schema!==SCHEMA||receipt.output_directory!==expectedOutputDirectory
    ||receipt.receipt_id!==contentId('inphi-raw-worklist-reseal',body)
    ||!exact(receipt.parent,['directory','files','worklist_id'])||!exact(receipt.manifest,['file','sha256'])
    ||!exact(receipt.inventory,['file','sha256'])||!exact(receipt.files,['basis.json','reading.json','connected-view-worklist.json'])
    ||!exact(receipt.parent.files,['basis.json','reading.json','connected-view-worklist.json'])
    ||!safeRelative(receipt.parent.directory,{extract:true})||!safeRelative(receipt.output_directory,{extract:true})
    ||receipt.parent.directory===receipt.output_directory||!safeRelative(receipt.manifest.file,{extract:true})
    ||receipt.manifest.file!==basis?.draft_correction_context_binding?.manifest_file||!safeRelative(receipt.inventory.file)
    ||!HASH.test(receipt.manifest.sha256||'')||!HASH.test(receipt.inventory.sha256||'')
    ||Object.values(receipt.parent.files).some(value=>!HASH.test(value))||Object.values(receipt.files).some(value=>!HASH.test(value))
    ||receipt.files['basis.json']!==sha(basisBytes)||receipt.files['reading.json']!==sha(readingBytes)
    ||receipt.files['connected-view-worklist.json']!==sha(worklistBytes)
    ||receipt.parent.files['basis.json']!==receipt.files['basis.json']
    ||receipt.parent.files['reading.json']!==receipt.files['reading.json']
    ||receipt.parent.files['connected-view-worklist.json']===receipt.files['connected-view-worklist.json']
    ||receipt.inventory.sha256!==sha(inventoryBytes)||receipt.manifest.sha256!==sha(correctionManifestBytes)
    ||receipt.manifest.sha256!==basis?.generation_manifest_sha256
    ||!isDeepStrictEqual(receipt.inventory,correctionManifest?.connected_view_inventory)
    ||!isDeepStrictEqual(receipt.correction_context_binding,basis?.draft_correction_context_binding)
    ||receipt.correction_context_binding?.manifest_sha256!==receipt.manifest.sha256
    ||receipt.reading_revision!==reading?.revision||receipt.reading_revision!==worklist?.reading_revision
    ||receipt.fact_account_id!==basis?.fact_account?.account_id||receipt.fact_account_id!==reading?.fact_account_id
    ||receipt.event_account_id!==basis?.event_account?.event_account_id||receipt.event_account_id!==reading?.event_account_id
    ||receipt.parent_worklist_id!==receipt.parent.worklist_id||receipt.worklist_id!==worklist?.worklist_id
    ||!/^inphi-connected-view-worklist:[a-f0-9]{64}$/.test(receipt.parent_worklist_id||'')
    ||!/^inphi-connected-view-worklist:[a-f0-9]{64}$/.test(receipt.worklist_id||'')
    ||receipt.parent_worklist_id===receipt.worklist_id||receipt.actual_generated_claim_count!==worklist?.actual_generated_claim_count
    ||!isDeepStrictEqual(receipt.worklist_counts,worklistCounts(worklist))
    ||!exact(receipt.worklist_counts,['process','documents','advisers'])
    ||Object.values(receipt.worklist_counts).some(row=>!exact(row,['candidates','unsupported'])
      ||!Number.isSafeInteger(row.candidates)||row.candidates<0||!Number.isSafeInteger(row.unsupported)||row.unsupported<0)
    ||Object.values(receipt.worklist_counts).reduce((sum,row)=>sum+row.unsupported,0)!==worklist?.unsupported_count
    ||receipt.correction_context_binding?.schema!=='inphi-raw-correction-context-binding/1'
    ||!Array.isArray(receipt.correction_context_binding.selection_ids)
    ||receipt.correction_context_binding.selection_ids.length!==6
    ||new Set(receipt.correction_context_binding.selection_ids).size!==6
    ||!/^analysis-snapshot:[a-f0-9]{64}$/.test(receipt.correction_context_binding.analysis_snapshot_id||'')
    ||receipt.provider_calls!==0||receipt.generation_assembly_performed!==false
    ||receipt.basis_reused_byte_for_byte!==true||receipt.reading_reused_byte_for_byte!==true
    ||receipt.fact_acceptance!==false||receipt.registration_performed!==false
    ||receipt.inputs_preserved!==true||receipt.immutable!==true)fail('RECEIPT_INVALID');
  if(requireCommittedDirectory){const committed=readCommittedInphiRawDirectory({repositoryRoot,expectedOutputDirectory,
    expectedReceiptSchema:SCHEMA});
    if(!isDeepStrictEqual(committed.receipt,receipt)||!committed.bytes['basis.json'].equals(basisBytes)
      ||!committed.bytes['reading.json'].equals(readingBytes)||!committed.bytes['connected-view-worklist.json'].equals(worklistBytes))fail('RECEIPT_INVALID');}
  readPinnedParentWorklist({repositoryRoot,receipt});
  return receipt;
}

function verifyInphiLegacyRawReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,
  inventoryBytes,correctionManifest,correctionManifestBytes,expectedOutputDirectory,repositoryRoot,
  requireCommittedDirectory=true}={}){
  const keys=['schema','output_directory','files','reading_revision','fact_account_id','event_account_id','counts','worklist_id',
    'provider_calls','fact_acceptance','connected_views_applied','display_preferences_applied','search_prepared','registration_performed'];
  if(!exact(receipt,keys)||receipt.schema!=='inphi-raw-full-reading-assembly/1'
    ||receipt.output_directory!==expectedOutputDirectory||!safeRelative(receipt.output_directory,{extract:true})
    ||!exact(receipt.files,['basis.json','reading.json','connected-view-worklist.json'])
    ||receipt.files['basis.json']!==sha(basisBytes)||receipt.files['reading.json']!==sha(readingBytes)
    ||receipt.files['connected-view-worklist.json']!==sha(worklistBytes)||receipt.reading_revision!==reading?.revision
    ||receipt.fact_account_id!==basis?.fact_account?.account_id||receipt.fact_account_id!==reading?.fact_account_id
    ||receipt.event_account_id!==basis?.event_account?.event_account_id||receipt.event_account_id!==reading?.event_account_id
    ||receipt.worklist_id!==worklist?.worklist_id||!exact(receipt.counts,['facts','events','owned','unassigned','held','batches'])
    ||!isDeepStrictEqual(receipt.counts,{facts:337,events:106,owned:325,unassigned:12,held:4,batches:12})
    ||receipt.provider_calls!==0||receipt.fact_acceptance!==false||receipt.connected_views_applied!==false
    ||receipt.display_preferences_applied!==false||receipt.search_prepared!==false||receipt.registration_performed!==false
    ||sha(correctionManifestBytes)!==basis?.generation_manifest_sha256
    ||!isDeepStrictEqual(correctionManifest?.connected_view_inventory,{file:correctionManifest?.connected_view_inventory?.file,
      sha256:sha(inventoryBytes)}))fail('LEGACY_RECEIPT_INVALID');
  if(requireCommittedDirectory){const committed=readCommittedInphiRawDirectory({repositoryRoot,expectedOutputDirectory,
    expectedReceiptSchema:'inphi-raw-full-reading-assembly/1'});
    if(!isDeepStrictEqual(committed.receipt,receipt)||!committed.bytes['basis.json'].equals(basisBytes)
      ||!committed.bytes['reading.json'].equals(readingBytes)||!committed.bytes['connected-view-worklist.json'].equals(worklistBytes))fail('LEGACY_RECEIPT_INVALID');}
  return receipt;
}

async function resealInphiRawConnectedViewWorklist(input={}){
  if(!exact(input,['root','parent_directory','manifest_file','output_directory']))fail('INPUT_INVALID');
  const root=fs.realpathSync(path.resolve(input.root)),parentDirectory=localPath(root,input.parent_directory,{directory:true});
  const outputDirectory=localPath(root,input.output_directory,{directory:true,missing:true});
  if(outputDirectory===parentDirectory||outputDirectory.startsWith(parentDirectory+path.sep)
    ||parentDirectory.startsWith(outputDirectory+path.sep))fail('OUTPUT_OVERLAPS_PARENT');
  const manifestFile=localPath(root,input.manifest_file),manifestBytes=readRegular(manifestFile),manifest=parse(manifestBytes,'MANIFEST_INVALID');
  preflight.validateManifest(manifest,{requireCorrection:true});
  const manifestPin={file:manifestFile,manifest},manifestBefore=raw.captureInputInventories(root,manifestPin);
  const parentBefore=directoryInventory(parentDirectory),basisBytes=parentBefore['basis.json'].bytes,
    readingBytes=parentBefore['reading.json'].bytes,parentWorklistBytes=parentBefore['connected-view-worklist.json'].bytes;
  const basis=parse(basisBytes,'BASIS_INVALID'),reading=parse(readingBytes,'READING_INVALID'),parentWorklist=parse(parentWorklistBytes,'WORKLIST_INVALID');
  if(basis?.draft_correction_context_binding?.manifest_file!==path.relative(root,manifestFile)
    ||basis?.draft_correction_context_binding?.manifest_sha256!==sha(manifestBytes)
    ||basis?.generation_manifest_sha256!==sha(manifestBytes))fail('MANIFEST_BINDING_INVALID');
  const inventoryPin=manifest.connected_view_inventory,inventoryFile=repositoryFile(root,inventoryPin?.file),inventoryBytes=readRegular(inventoryFile);
  if(!HASH.test(inventoryPin?.sha256||'')||sha(inventoryBytes)!==inventoryPin.sha256)fail('INVENTORY_CHANGED');
  const inventory=parse(inventoryBytes,'INVENTORY_INVALID');
  const loaded=await raw.loadRawInphiCorrectionContext({root,basis});
  if(loaded.provider_calls!==0||loaded.writes!==0)fail('COLD_LOAD_INVALID');
  raw.verifyWorklist(parentWorklist,{basis:loaded.basis,reading,inventory,input_event_account_id:inventory.input?.event_account_id});
  const worklist=createInphiConnectedViewWorklist({basis:loaded.basis,reading,inventory});
  raw.verifyWorklist(worklist,{basis:loaded.basis,reading,inventory,input_event_account_id:inventory.input?.event_account_id});
  if(worklist.worklist_id===parentWorklist.worklist_id)fail('WORKLIST_UNCHANGED');
  const worklistBytes=Buffer.from(JSON.stringify(worklist)),files={'basis.json':sha(basisBytes),'reading.json':sha(readingBytes),
    'connected-view-worklist.json':sha(worklistBytes)};
  const receiptBody={schema:SCHEMA,parent:{directory:path.relative(root,parentDirectory),files:publicInventory(parentBefore),
    worklist_id:parentWorklist.worklist_id},manifest:{file:path.relative(root,manifestFile),sha256:sha(manifestBytes)},
    inventory:{file:path.relative(root,inventoryFile),sha256:sha(inventoryBytes)},output_directory:path.relative(root,outputDirectory),files,
    correction_context_binding:structuredClone(basis.draft_correction_context_binding),reading_revision:reading.revision,
    fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    parent_worklist_id:parentWorklist.worklist_id,worklist_id:worklist.worklist_id,
    actual_generated_claim_count:worklist.actual_generated_claim_count,worklist_counts:worklistCounts(worklist),provider_calls:0,
    generation_assembly_performed:false,basis_reused_byte_for_byte:true,reading_reused_byte_for_byte:true,fact_acceptance:false,
    registration_performed:false,inputs_preserved:true,immutable:true};
  const receipt={...receiptBody,receipt_id:contentId('inphi-raw-worklist-reseal',receiptBody)};
  verifyInphiRawLineageReceipt({receipt,basisBytes,readingBytes,worklistBytes,basis,reading,worklist,inventoryBytes,
    repositoryRoot:root,correctionManifest:manifest,correctionManifestBytes:manifestBytes,
    expectedOutputDirectory:path.relative(root,outputDirectory),requireCommittedDirectory:false});
  if(!isDeepStrictEqual(directoryInventory(parentDirectory),parentBefore)
    ||!isDeepStrictEqual(raw.captureInputInventories(root,manifestPin),manifestBefore))fail('INPUTS_CHANGED');
  const receiptBytes=Buffer.from(JSON.stringify(receipt)),lock=acquireLock(`${outputDirectory}.lock`);let temporary;
  try{
    temporary=stage(outputDirectory,{'basis.json':basisBytes,'reading.json':readingBytes,
      'connected-view-worklist.json':worklistBytes,'receipt.json':receiptBytes});
    if(!isDeepStrictEqual(directoryInventory(parentDirectory),parentBefore)
      ||!isDeepStrictEqual(raw.captureInputInventories(root,manifestPin),manifestBefore))fail('INPUTS_CHANGED_DURING_OUTPUT');
    publishNoReplace({temporary,directory:outputDirectory,
      names:['basis.json','reading.json','connected-view-worklist.json','receipt.json']});temporary=null;
  }catch(error){if(temporary&&fs.existsSync(temporary)){fs.chmodSync(temporary,0o700);fs.rmSync(temporary,{recursive:true,force:true});}throw error;}
  finally{releaseLock(lock);}
  return structuredClone(receipt);
}

module.exports={SCHEMA,readCommittedInphiRawDirectory,resealInphiRawConnectedViewWorklist,
  verifyInphiRawLineageReceipt,verifyInphiLegacyRawReceipt};
if(require.main===module){
  const [parent_directory,manifest_file,output_directory,...rest]=process.argv.slice(2);
  if(rest.length||!parent_directory||!manifest_file||!output_directory)throw Error('Use PARENT_DIRECTORY MANIFEST_FILE NEW_OUTPUT_DIRECTORY');
  resealInphiRawConnectedViewWorklist({root:path.resolve(__dirname,'../..'),parent_directory,manifest_file,output_directory})
    .then(value=>process.stdout.write(`${JSON.stringify(value)}\n`))
    .catch(error=>{process.stderr.write(`${error.stack}\n`);process.exitCode=1;});
}
