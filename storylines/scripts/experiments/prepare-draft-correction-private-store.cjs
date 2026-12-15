'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {readDraftCorrectionPrivateStore,MAX_BYTES}=require('../../lib/server/draft-correction-private-store');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function prepare({source_directory,destination}){
 const root=path.resolve(__dirname,'../../.extract-runs');source_directory=path.resolve(source_directory);destination=path.resolve(destination);
 assert(source_directory.startsWith(root+path.sep)&&destination.startsWith(root+path.sep)&&!fs.existsSync(destination));
 const pins={},read=name=>{const file=path.join(source_directory,name),bytes=fs.readFileSync(file);pins[file]=sha(bytes);return JSON.parse(bytes);};
 const selections=read('selections.json'),application=read('application.json');assert.deepEqual(application.selections,selections);
 fs.mkdirSync(destination,{mode:0o700});fs.mkdirSync(path.join(destination,'selections'),{mode:0o700});
 const save=(file,value)=>{const bytes=Buffer.from(JSON.stringify(value));assert(bytes.length<=MAX_BYTES);fs.writeFileSync(path.join(destination,file),bytes,{flag:'wx',mode:0o600});return{file,sha256:sha(bytes)};};
 const entries=selections.map((selection,ordinal)=>{const id=selection.selection_id.split(':').at(-1);assert(/^[a-f0-9]{64}$/.test(id));return{ordinal,...save('selections/'+ordinal+'-'+id+'.json',selection),selection_id:selection.selection_id};});
 const index=save('selection-index.json',{schema:'draft-correction-selection-index/1',entries});
 const {selections:removed,...body}=application;
 const application_body=save('application-body.json',{schema:'draft-correction-application-body/1',keys:Object.keys(application),body});
 const descriptor=save('storage.json',{schema:'draft-correction-private-store/1',index,application_body,selections_sha256:sha(JSON.stringify(selections)),application_sha256:sha(JSON.stringify(application))});
 for(const name of ['config.json','receipt.json','input-hashes.json','source-audit-holds.json']){const file=path.join(source_directory,name),bytes=fs.readFileSync(file);pins[file]=sha(bytes);assert(bytes.length<=MAX_BYTES);fs.writeFileSync(path.join(destination,name),bytes,{flag:'wx',mode:0o600});}
 const restored=readDraftCorrectionPrivateStore({directory:destination,expected_manifest_sha256:descriptor.sha256});assert.deepEqual(restored.selections,selections);assert.deepEqual(restored.application,application);restored.verify();
 for(const [file,h]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),h);
 save('storage-receipt.json',{schema:'draft-correction-private-store-derivation/1',source_directory,input_hashes:pins,storage_sha256:descriptor.sha256,selection_count:selections.length,exact_original_objects:true,provider_calls:0,publication:false});
 return {directory:destination,storage_sha256:descriptor.sha256,selection_count:selections.length};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(JSON.parse(fs.readFileSync(process.argv[2])))));
