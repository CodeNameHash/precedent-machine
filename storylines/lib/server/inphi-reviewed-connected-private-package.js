'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const OUTPUT='.extract-runs/inphi-reviewed-connected-private-20261028-v1';
const RECEIPT_SHA256='85af81fd19ba50c1b00724255fba4f4575dc50f3f4c71efb631320ff74b068a0';
const INSTALL_ID='inphi-reviewed-connected-private-install:52cf148f6034678e3e9e260792153fe958b5721c89f618382ab90e6ca3957596';
const EXPECTED={registration_id:'registered-combined-reading:aeb342dbdf45ad64349c802dc9c19b909de93aba569769f89dcbde0457586520',
  reading_revision:'f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b',
  preview_id:'combined-lawyer-reading-preview:18753555596ae16c13665a290e84cadde03a2976eca8cb6f15dce5d83f0b1ca4',
  preparation_id:'combined-search-preparation:ad1d5544dc246eb8bb26f4f1cd31e63ae7cde5d12f30210c6bca82d6234de22e',
  index_id:'combined-search-index:052a2caf032dab1bcba4311675023a21d096fd4d554e692eb2cc228b5a2fb231',
  source_bundle_id:'local-source-bundle:b48c935aa83430cebe08470031414b32b1f2ed0384fe37a62adc497684f024b2'};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex'),fail=code=>{throw Error('INPHI_PRIVATE_PACKAGE_'+code);};
const identity=stat=>({dev:stat.dev,ino:stat.ino}),same=(stat,id)=>stat.dev===id.dev&&stat.ino===id.ino;
function freeze(value){if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
function directoryIdentity(directory,mode){
  let stat;try{stat=fs.lstatSync(directory);}catch{fail('UNAVAILABLE');}
  if(stat.isSymbolicLink()||!stat.isDirectory()||(stat.mode&0o777)!==mode||fs.realpathSync(directory)!==directory)fail('DIRECTORY_INVALID');
  return identity(stat);
}
function readBound(directory,parentIdentity,name){
  const file=path.join(directory,name);let before,descriptor;
  try{before=fs.lstatSync(file);descriptor=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);}catch{fail('FILE_INVALID');}
  try{
    const opened=fs.fstatSync(descriptor);if(before.isSymbolicLink()||!before.isFile()||!opened.isFile()
      ||(opened.mode&0o777)!==0o400||!same(opened,identity(before))||fs.realpathSync(file)!==file)fail('FILE_INVALID');
    const bytes=fs.readFileSync(descriptor),after=fs.lstatSync(file),parentAfter=fs.lstatSync(directory);
    if(!same(after,identity(opened))||!same(parentAfter,parentIdentity))fail('FILE_CHANGED');return bytes;
  }finally{try{fs.closeSync(descriptor);}catch{}}
}
function verifyFixedInphiPrivatePackage(){
  if(arguments.length)fail('ARGUMENTS_INVALID');
  const root=fs.realpathSync(require('../root').storylinesRoot()),directory=path.join(root,OUTPUT),rootIdentity=directoryIdentity(directory,0o500);
  const receiptBytes=readBound(directory,rootIdentity,'install-receipt.json');
  if(sha(receiptBytes)!==RECEIPT_SHA256)fail('RECEIPT_CHANGED');
  let receipt;try{receipt=JSON.parse(receiptBytes);}catch{fail('RECEIPT_INVALID');}
  const {install_id,...body}=receipt;
  if(install_id!==INSTALL_ID||install_id!==contentId('inphi-reviewed-connected-private-install',body)
    ||receipt.schema!=='inphi-reviewed-connected-private-install/1'
    ||Object.entries(EXPECTED).some(([key,value])=>receipt[key]!==value)
    ||receipt.immutable!==true||receipt.latest_changed!==false||receipt.defaults_changed!==false
    ||receipt.current_private_readings_changed!==false||receipt.registration_performed!==false
    ||receipt.production_enabled!==false||receipt.provider_calls!==0)fail('RECEIPT_INVALID');
  const expectedNames=[...Object.keys(receipt.files),'install-receipt.json'].sort(),expectedTop=[...new Set(expectedNames.map(name=>name.split('/')[0]))].sort();
  if(!equal(fs.readdirSync(directory).sort(),expectedTop))fail('FILE_SET_INVALID');
  const bytes={};
  for(const name of Object.keys(receipt.files)){
    const parts=name.split('/');if(parts.length>2)fail('FILE_SET_INVALID');
    if(parts.length===1)bytes[name]=readBound(directory,rootIdentity,name);
    else{
      const nested=path.join(directory,parts[0]),nestedIdentity=directoryIdentity(nested,0o500),expectedChildren=Object.keys(receipt.files)
        .filter(file=>file.startsWith(parts[0]+'/')).map(file=>file.split('/')[1]).sort();
      if(!equal(fs.readdirSync(nested).sort(),expectedChildren))fail('FILE_SET_INVALID');
      bytes[name]=readBound(nested,nestedIdentity,parts[1]);
    }
    if(receipt.files[name]!==sha(bytes[name]))fail('FILE_HASH_CHANGED');
  }
  if(!same(fs.lstatSync(directory),rootIdentity))fail('FILE_SET_INVALID');
  if(!readBound(directory,rootIdentity,'install-receipt.json').equals(receiptBytes)
    ||!same(fs.lstatSync(directory),rootIdentity))fail('RECEIPT_CHANGED');
  let preview,basis,preparation,semantic_review,index;
  try{
    preview=JSON.parse(bytes[EXPECTED.reading_revision+'.json']);basis=JSON.parse(bytes[EXPECTED.reading_revision+'.basis.json']);
    const version=EXPECTED.preparation_id.split(':')[1];preparation=JSON.parse(bytes[version+'/preparation.json']);
    semantic_review=JSON.parse(bytes[version+'/semantic-review.json']);index=JSON.parse(bytes[version+'/search-index.json']);
  }catch{fail('JSON_INVALID');}
  return freeze({root,directory,receipt:structuredClone(receipt),preview,basis,
    search:{preparation,semantic_review,index},file_bytes_base64:Object.fromEntries([...Object.entries(bytes),['install-receipt.json',receiptBytes]]
      .map(([name,value])=>[name,value.toString('base64')]))});
}
module.exports={verifyFixedInphiPrivatePackage};
