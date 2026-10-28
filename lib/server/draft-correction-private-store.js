'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const MAX_BYTES=64*1024*1024,sha=b=>crypto.createHash('sha256').update(b).digest('hex');
// The largest retained package is about 160 MiB; bound aggregate reads with limited growth headroom.
const MAX_TOTAL_BYTES=512*1024*1024;
function createStoreByteBudget(){const sizes=new Map();let total=0;return(file,size)=>{
 assert(Number.isSafeInteger(size)&&size>0&&size<=MAX_BYTES,'CORRECTION_STORE_SIZE');
 if(sizes.has(file)){assert.equal(sizes.get(file),size,'CORRECTION_STORE_SIZE_CHANGED');return;}
 assert(total+size<=MAX_TOTAL_BYTES,'CORRECTION_STORE_TOTAL_SIZE');sizes.set(file,size);total+=size;
};}
const exact=(value,keys)=>assert.deepEqual(Object.keys(value).sort(),[...keys].sort());
const digest=x=>assert(/^[a-f0-9]{64}$/.test(x));
function readDraftCorrectionPrivateStore({directory,expected_manifest_sha256}){
 digest(expected_manifest_sha256);directory=path.resolve(directory);const pins={},budget=createStoreByteBudget();
 const root=path.parse(directory).root;let cursor=root;
 for(const part of directory.slice(root.length).split(path.sep)){cursor=path.join(cursor,part);assert(!fs.lstatSync(cursor).isSymbolicLink(),'CORRECTION_STORE_SYMLINK');}
 function read(relative,expected){
  assert(typeof relative==='string'&&!relative.includes('\\')&&!path.isAbsolute(relative)&&relative.split('/').every(p=>p&&p!=='.'&&p!=='..'),'CORRECTION_STORE_PATH');
  let file=directory;for(const part of relative.split('/')){file=path.join(file,part);assert(!fs.lstatSync(file).isSymbolicLink(),'CORRECTION_STORE_SYMLINK');}
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);let bytes;
  try{const before=fs.fstatSync(fd);assert(before.isFile(),'CORRECTION_STORE_SIZE');budget(file,before.size);bytes=fs.readFileSync(fd);const after=fs.fstatSync(fd);assert.equal(bytes.length,before.size);for(const key of ['size','ino','mtimeMs','ctimeMs'])assert.equal(after[key],before[key]);}finally{fs.closeSync(fd);}
  assert.equal(sha(bytes),expected,'CORRECTION_STORE_CHANGED');pins[file]=expected;return JSON.parse(bytes);
 }
 const manifest=read('storage.json',expected_manifest_sha256);exact(manifest,['schema','index','application_body','selections_sha256','application_sha256']);assert.equal(manifest.schema,'draft-correction-private-store/1');
 for(const [ref,filename]of [[manifest.index,'selection-index.json'],[manifest.application_body,'application-body.json']]){exact(ref,['file','sha256']);assert.equal(ref.file,filename);digest(ref.sha256);}
 digest(manifest.selections_sha256);digest(manifest.application_sha256);
 const index=read(manifest.index.file,manifest.index.sha256);exact(index,['schema','entries']);assert.equal(index.schema,'draft-correction-selection-index/1');assert(Array.isArray(index.entries)&&index.entries.length>0&&index.entries.length<=10000);
 const paths=new Set(),ids=new Set(),selections=index.entries.map((entry,i)=>{
  exact(entry,['ordinal','file','sha256','selection_id']);assert.equal(entry.ordinal,i);assert(/^selections\/[0-9]+-[a-f0-9]{64}\.json$/.test(entry.file));digest(entry.sha256);
  assert(!paths.has(entry.file)&&!ids.has(entry.selection_id),'CORRECTION_STORE_DUPLICATE');paths.add(entry.file);ids.add(entry.selection_id);
  const value=read(entry.file,entry.sha256);assert.equal(value.schema,'draft-correction-selection/1');assert.equal(value.selection_id,entry.selection_id);assert.equal(value.fact_acceptance,false);assert.equal(value.human_acceptance,false);assert.equal(value.publication,false);return value;
 });
 const stored=read(manifest.application_body.file,manifest.application_body.sha256);exact(stored,['schema','keys','body']);assert.equal(stored.schema,'draft-correction-application-body/1');assert(Array.isArray(stored.keys));assert.equal(new Set(stored.keys).size,stored.keys.length);assert(!Object.hasOwn(stored.body,'selections'));assert.deepEqual([...stored.keys].sort(),[...Object.keys(stored.body),'selections'].sort());
 const application=Object.fromEntries(stored.keys.map(key=>[key,key==='selections'?selections:stored.body[key]]));
 assert.equal(application.fact_acceptance,false);assert.equal(application.human_acceptance,false);assert.equal(application.publication,false);assert(application.fact_account&&application.source_account&&Array.isArray(application.lineage));
 assert.equal(sha(JSON.stringify(selections)),manifest.selections_sha256,'CORRECTION_STORE_REHYDRATION_CHANGED');assert.equal(sha(JSON.stringify(application)),manifest.application_sha256,'CORRECTION_STORE_REHYDRATION_CHANGED');
 const verify=()=>{for(const [file,hash]of Object.entries(pins)){const relative=path.relative(directory,file).split(path.sep).join('/');read(relative,hash);}};
 return {selections,application,input_hashes:pins,verify};
}
module.exports={readDraftCorrectionPrivateStore,MAX_BYTES,MAX_TOTAL_BYTES,createStoreByteBudget};
