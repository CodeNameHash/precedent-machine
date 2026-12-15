'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createRegisteredCombinedReadingRegistration}=require('../../lib/server/registered-combined-reading-binding');
const {filesFor}=require('./prepare-metsera-combined-search.cjs');

const INPUT='.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1';
const OUTPUT='.extract-runs/inphi-reviewed-connected-private-20261028-v1';
const SOURCE='.extract-runs/inphi-ordinary214-audit27-20261020-v2/registry/intake/7d2f750640528fa469ea536d709002bf53dfa84f1fe5050c8990f5bce0f003f0/source';
const RECEIPT_SHA256='13d725c11fc3654f95ddc357419a0a95c44669caaf984a0dd92a35a250a39c65';
const SOURCE_BUNDLE_ID='local-source-bundle:b48c935aa83430cebe08470031414b32b1f2ed0384fe37a62adc497684f024b2';
const INPUT_FILES=['assembly-receipt.json','basis.json','preview.json','reading.json','registration.json','search-binding.json','search.json','save-receipt.json'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=bytes=>JSON.parse(bytes.toString('utf8'));
const fail=code=>{throw Error('INPHI_PRIVATE_INSTALL_'+code);};

function identity(stat){return{dev:stat.dev,ino:stat.ino};}
function identical(stat,owned){return stat.dev===owned.dev&&stat.ino===owned.ino;}
function boundDirectory(directory,code='INPUT_INVALID'){
  let stat;try{stat=fs.lstatSync(directory);}catch{fail(code);}
  if(stat.isSymbolicLink()||!stat.isDirectory()||fs.realpathSync(directory)!==directory)fail(code);
  return identity(stat);
}
function regular(directory,directoryIdentity,name,code='INPUT_INVALID'){
  const file=path.join(directory,name);let before,descriptor;
  try{before=fs.lstatSync(file);descriptor=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);}catch{fail(code);}
  try{
    const opened=fs.fstatSync(descriptor);if(before.isSymbolicLink()||!before.isFile()||!opened.isFile()
      ||!identical(opened,identity(before))||fs.realpathSync(file)!==file)fail(code);
    const bytes=fs.readFileSync(descriptor),after=fs.lstatSync(file),directoryAfter=fs.lstatSync(directory);
    if(!identical(after,identity(opened))||!identical(directoryAfter,directoryIdentity))fail(code);return bytes;
  }finally{try{fs.closeSync(descriptor);}catch{}}
}
function loadFinal(root){
  const directory=path.join(root,INPUT);
  const directoryIdentity=boundDirectory(directory);
  if(!equal(fs.readdirSync(directory).sort(),[...INPUT_FILES].sort()))fail('INPUT_INVALID');
  const bytes=Object.fromEntries(INPUT_FILES.map(name=>[name,regular(directory,directoryIdentity,name)]));
  if(!identical(fs.lstatSync(directory),directoryIdentity)||!equal(fs.readdirSync(directory).sort(),[...INPUT_FILES].sort()))fail('INPUT_INVALID');
  if(sha(bytes['save-receipt.json'])!==RECEIPT_SHA256)fail('RECEIPT_PIN_CHANGED');
  const receipt=json(bytes['save-receipt.json']),{save_id,...body}=receipt;
  if(save_id!==contentId('inphi-reviewed-connected-reading-final-save',body)
    ||receipt.immutable!==true||receipt.latest_changed!==false||receipt.defaults_changed!==false
    ||receipt.provider_calls!==0||receipt.registration_performed!==false
    ||!equal(Object.keys(receipt.files).sort(),INPUT_FILES.filter(name=>name!=='save-receipt.json'))
    ||Object.entries(receipt.files).some(([name,digest])=>sha(bytes[name])!==digest))fail('RECEIPT_INVALID');
  const basis=json(bytes['basis.json']),preview=json(bytes['preview.json']),registration=json(bytes['registration.json']),savedSearch=json(bytes['search.json']);
  if(!equal(createRegisteredCombinedReadingRegistration(Object.fromEntries(Object.entries(registration).filter(([key])=>key!=='registration_id'))),registration)
    ||registration.registration_id!==receipt.registration_id||registration.reading_revision!==receipt.reading_revision
    ||registration.preview_id!==receipt.preview_id||registration.source_bundle_id!==SOURCE_BUNDLE_ID
    ||preview.preview_id!==registration.preview_id||preview.revision!==registration.reading_revision
    ||preview.draft.events.length!==106||preview.sourceUnits.length!==76
    ||preview.draft.events.filter(event=>event.timeline_visibility==='DETAIL_ONLY').length!==15
    ||!equal(['process','documents','advisers'].map(key=>basis.layout.views[key].length),[1,6,2])
    ||savedSearch.registration_id!==registration.registration_id||savedSearch.reading_revision!==registration.reading_revision
    ||savedSearch.index_id!==savedSearch.index.index_id||savedSearch.index.background_passages.length!==76
    ||savedSearch.index.events.length!==106)fail('PACKAGE_INVALID');
  return {bytes,receipt,basis,preview,registration,index:savedSearch.index};
}
function searchPreparation(loaded){
  const canonical=json(loaded.bytes['search-binding.json']).canonical_sha256,index=loaded.index;
  const body={schema:'combined-search-preparation/1',basis:{source_account_id:index.source_account_id,
    fact_account_id:index.fact_account_id,event_account_id:index.event_account_id,
    analysis_snapshot_id:loaded.registration.analysis_snapshot_id,canonical_sha256:canonical},semantic_review_id:null,
    reference_limitations_id:index.reference_limitations_id,index_id:index.index_id,
    files:{'semantic-review.json':sha(Buffer.from('null')),'search-index.json':sha(Buffer.from(JSON.stringify(index)))},
    raw_background_search:{state:'AVAILABLE',passage_count:76},provider_calls:0,human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  const preparation={...body,preparation_id:contentId('combined-search-preparation',body)},prepared={preparation,semantic_review:null,index};
  filesFor(prepared);return prepared;
}
function write(file,bytes){
  const descriptor=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o400);
  const stat=fs.fstatSync(descriptor),owned={dev:stat.dev,ino:stat.ino};let error;
  try{fs.writeFileSync(descriptor,bytes);fs.fsyncSync(descriptor);}catch(cause){error=cause;}
  try{fs.closeSync(descriptor);}catch(cause){if(!error)error=cause;}
  if(error){try{const current=fs.lstatSync(file);if(current.dev===owned.dev&&current.ino===owned.ino)fs.unlinkSync(file);}catch{}throw error;}
  return owned;
}
function inode(file){try{const stat=fs.lstatSync(file);return{dev:stat.dev,ino:stat.ino};}catch{return null;}}
function same(file,owned){const current=inode(file);return !!current&&current.dev===owned.dev&&current.ino===owned.ino;}
function chmodOwnedDirectory(directory,owned,mode){
  let descriptor;try{descriptor=fs.openSync(directory,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);}catch{fail('OUTPUT_REPLACED');}
  try{
    const opened=fs.fstatSync(descriptor);if(!opened.isDirectory()||!identical(opened,owned))fail('OUTPUT_REPLACED');
    fs.fchmodSync(descriptor,mode);const completed=fs.fstatSync(descriptor);
    if(!completed.isDirectory()||!identical(completed,owned)||(completed.mode&0o777)!==mode)fail('OUTPUT_REPLACED');
  }finally{try{fs.closeSync(descriptor);}catch{}}
}
function expectedFiles(loaded,prepared){
  const revision=loaded.registration.reading_revision,version=prepared.preparation.preparation_id.split(':')[1],searchFiles=filesFor(prepared);
  return {[revision+'.json']:loaded.bytes['preview.json'],[revision+'.basis.json']:loaded.bytes['basis.json'],
    ...Object.fromEntries(Object.entries(searchFiles).map(([name,value])=>[version+'/'+name,Buffer.from(value)]))};
}
function verifyInstalled(directory,files,receiptBytes){
  const directoryIdentity=boundDirectory(directory,'OUTPUT_INVALID');
  if((fs.lstatSync(directory).mode&0o777)!==0o500)fail('OUTPUT_INVALID');
  const actual=[];for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    if(entry.isFile())actual.push(entry.name);
    else if(entry.isDirectory()){
      const nested=path.join(directory,entry.name);if((fs.lstatSync(nested).mode&0o777)!==0o500)fail('OUTPUT_INVALID');
      for(const child of fs.readdirSync(nested,{withFileTypes:true})){
      if(!child.isFile())fail('OUTPUT_INVALID');actual.push(entry.name+'/'+child.name);}
    }else fail('OUTPUT_INVALID');
  }
  const names=[...Object.keys(files),'install-receipt.json'].sort();if(!equal(actual.sort(),names))fail('OUTPUT_INVALID');
  for(const [name,bytes]of Object.entries(files)){
    const parent=path.dirname(name)==='.'?directory:path.join(directory,path.dirname(name)),parentIdentity=parent===directory?directoryIdentity:boundDirectory(parent,'OUTPUT_INVALID');
    const file=path.join(directory,name);if((fs.lstatSync(file).mode&0o777)!==0o400||!regular(parent,parentIdentity,path.basename(name),'OUTPUT_INVALID').equals(bytes))fail('OUTPUT_INVALID');
  }
  const receiptFile=path.join(directory,'install-receipt.json');
  if((fs.lstatSync(receiptFile).mode&0o777)!==0o400||!regular(directory,directoryIdentity,'install-receipt.json','OUTPUT_INVALID').equals(receiptBytes))fail('OUTPUT_INVALID');
  if(!identical(fs.lstatSync(directory),directoryIdentity)||!equal(fs.readdirSync(directory).sort(),[...new Set(names.map(name=>name.split('/')[0]))].sort()))fail('OUTPUT_INVALID');
}
function installFixedInphiPrivateReading(){
  if(arguments.length)fail('ARGUMENTS_INVALID');
  const root=fs.realpathSync(path.resolve(__dirname,'../..')),loaded=loadFinal(root),source=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,SOURCE)});
  if(source.bundle.bundle_id!==SOURCE_BUNDLE_ID)fail('SOURCE_BUNDLE_CHANGED');
  const prepared=searchPreparation(loaded),files=expectedFiles(loaded,prepared),directory=path.join(root,OUTPUT),receiptBody={schema:'inphi-reviewed-connected-private-install/1',
    final_save_id:loaded.receipt.save_id,final_save_receipt_sha256:RECEIPT_SHA256,registration_id:loaded.registration.registration_id,
    reading_revision:loaded.registration.reading_revision,preview_id:loaded.registration.preview_id,preparation_id:prepared.preparation.preparation_id,
    index_id:prepared.index.index_id,source_bundle_id:SOURCE_BUNDLE_ID,files:Object.fromEntries(Object.entries(files).map(([name,value])=>[name,sha(value)])),
    immutable:true,latest_changed:false,defaults_changed:false,current_private_readings_changed:false,
    registration_performed:false,production_enabled:false,provider_calls:0};
  const receipt={...receiptBody,install_id:contentId('inphi-reviewed-connected-private-install',receiptBody)},receiptBytes=Buffer.from(JSON.stringify(receipt));
  if(fs.existsSync(directory)){verifyInstalled(directory,files,receiptBytes);return{directory,receipt,reused:true};}
  const parent=path.dirname(directory),parentIdentity=boundDirectory(parent,'OUTPUT_INVALID');
  const stage=fs.mkdtempSync(path.join(parent,'.inphi-reviewed-connected-private.stage-')),stageIdentity=inode(stage),stageFiles=[];let stageVersionIdentity;
  try{
    const version=prepared.preparation.preparation_id.split(':')[1],stageVersion=path.join(stage,version);fs.mkdirSync(stageVersion,{mode:0o700});stageVersionIdentity=inode(stageVersion);
    for(const [name,bytes]of Object.entries(files)){const target=path.join(stage,name);stageFiles.push([target,write(target,bytes)]);}
    const stageReceipt=path.join(stage,'install-receipt.json');stageFiles.push([stageReceipt,write(stageReceipt,receiptBytes)]);
    let ownedDirectory,ownedVersion,ownedFiles=[];
    try{
      if(!identical(fs.lstatSync(parent),parentIdentity))fail('OUTPUT_INVALID');
      fs.mkdirSync(directory,{mode:0o700});ownedDirectory=inode(directory);const finalVersion=path.join(directory,version);
      if(!same(directory,ownedDirectory))fail('OUTPUT_REPLACED');
      fs.mkdirSync(finalVersion,{mode:0o700});ownedVersion=inode(finalVersion);
      for(const name of Object.keys(files).sort()){
        if(!same(directory,ownedDirectory)||!same(finalVersion,ownedVersion))fail('OUTPUT_REPLACED');
        const target=path.join(directory,name),owned=write(target,fs.readFileSync(path.join(stage,name)));ownedFiles.push([target,owned]);
        if(!same(directory,ownedDirectory)||!same(finalVersion,ownedVersion)){
          if(same(target,owned))fs.unlinkSync(target);fail('OUTPUT_REPLACED');
        }
      }
      if(!same(directory,ownedDirectory)||!same(finalVersion,ownedVersion))fail('OUTPUT_REPLACED');
      const receiptFile=path.join(directory,'install-receipt.json'),receiptOwned=write(receiptFile,fs.readFileSync(path.join(stage,'install-receipt.json')));ownedFiles.push([receiptFile,receiptOwned]);
      if(!same(directory,ownedDirectory)||!same(finalVersion,ownedVersion)){
        if(same(receiptFile,receiptOwned))fs.unlinkSync(receiptFile);fail('OUTPUT_REPLACED');
      }
      if(!same(directory,ownedDirectory)||!same(finalVersion,ownedVersion))fail('OUTPUT_REPLACED');
      chmodOwnedDirectory(finalVersion,ownedVersion,0o500);if(!same(directory,ownedDirectory)||!same(finalVersion,ownedVersion))fail('OUTPUT_REPLACED');
      chmodOwnedDirectory(directory,ownedDirectory,0o500);
    }catch(error){
      for(const [file,owned]of ownedFiles.reverse())if(same(file,owned))fs.unlinkSync(file);
      if(ownedDirectory&&same(directory,ownedDirectory)){try{chmodOwnedDirectory(directory,ownedDirectory,0o700);}catch{}
        const finalVersion=path.join(directory,version);if(ownedVersion&&same(finalVersion,ownedVersion)){try{chmodOwnedDirectory(finalVersion,ownedVersion,0o700);if(same(finalVersion,ownedVersion))fs.rmdirSync(finalVersion);}catch(cause){if(cause.code!=='ENOTEMPTY'&&!/^INPHI_PRIVATE_INSTALL_OUTPUT_REPLACED$/.test(cause.message))throw cause;}}
        if(same(directory,ownedDirectory)){try{fs.rmdirSync(directory);}catch(cause){if(cause.code!=='ENOTEMPTY')throw cause;}}
      }throw error;
    }
  }finally{
    if(same(stage,stageIdentity)){
      for(const [file,owned]of stageFiles.reverse())if(same(file,owned))fs.unlinkSync(file);
      const stageVersion=path.join(stage,prepared.preparation.preparation_id.split(':')[1]);
      if(stageVersionIdentity&&same(stageVersion,stageVersionIdentity)){try{fs.rmdirSync(stageVersion);}catch(error){if(error.code!=='ENOTEMPTY')throw error;}}
      if(same(stage,stageIdentity)){try{fs.rmdirSync(stage);}catch(error){if(error.code!=='ENOTEMPTY')throw error;}}
    }
  }
  if(!identical(fs.lstatSync(parent),parentIdentity))fail('OUTPUT_INVALID');
  verifyInstalled(directory,files,receiptBytes);return{directory,receipt,reused:false};
}
module.exports={installFixedInphiPrivateReading};
if(require.main===module){if(process.argv.length!==2)fail('ARGUMENTS_INVALID');installFixedInphiPrivateReading();}
