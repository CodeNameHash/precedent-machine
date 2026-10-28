'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {withSavedCode}=require('../scripts/experiments/saved-code-loader.cjs');
const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
 const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'saved-code-test-'))),root=path.join(base,'root'),runtime=path.join(base,'runtime');
 for(const dir of [root,runtime])fs.mkdirSync(path.join(dir,'lib'),{recursive:true});
 const code="module.exports={directory:__dirname,value:'saved',bytes:require('fs').readFileSync(__filename,'utf8')};";
 fs.writeFileSync(path.join(root,'lib/example.js'),"module.exports={value:'changed'};");
 fs.writeFileSync(path.join(runtime,'lib/example.js'),code);
 const queue_file=path.join(base,'queue.json');fs.writeFileSync(queue_file,JSON.stringify({input_fingerprints:{[path.join(root,'lib/example.js')]:{type:'file',sha256:sha(code)}}}));
 const receipt_file=path.join(base,'receipt.json');fs.writeFileSync(receipt_file,JSON.stringify({directory:runtime,verified_queues:[{queue_inputs_file:queue_file,queue_inputs_sha256:sha(fs.readFileSync(queue_file))}],runtime_hashes:{'lib/example.js':sha(code)}}));
 return {root,runtime,queue_file,receipt_file,receipt_sha256:sha(fs.readFileSync(receipt_file))};
}
test('saved code retains original paths and reads while preserving current files',async()=>{
 const f=fixture(),result=await withSavedCode(f,({load})=>load('lib/example.js'));
 assert.equal(result.value,'saved');assert.equal(result.directory,path.join(f.root,'lib'));
 assert.match(result.bytes,/value:'saved'/);assert.match(fs.readFileSync(path.join(f.root,'lib/example.js'),'utf8'),/changed/);
 assert.equal(require(path.join(f.root,'lib/example.js')).value,'changed');
});
test('changed saved bytes or queue refuse before loading',async()=>{
 const a=fixture();fs.appendFileSync(path.join(a.runtime,'lib/example.js'),' ');
 await assert.rejects(withSavedCode(a,()=>assert.fail()),/Saved code bytes changed/);
 const b=fixture();fs.appendFileSync(b.queue_file,' ');
 await assert.rejects(withSavedCode(b,()=>assert.fail()),/Queue changed/);
});
test('unrecorded project code refuses and restores hooks after failure',async()=>{
 const f=fixture(),before=fs.readFileSync;fs.writeFileSync(path.join(f.root,'lib/extra.js'),'module.exports=1;');
 await assert.rejects(withSavedCode(f,({load})=>load('lib/extra.js')),/Unrecorded project code/);
 assert.equal(fs.readFileSync,before);
});
test('unrecorded JSON and shared source dependencies cannot leak from current code',async()=>{
 const f=fixture();fs.writeFileSync(path.join(f.root,'lib/extra.json'),'{}');
 await assert.rejects(withSavedCode(f,({load})=>load('lib/extra.json')),/Unrecorded project code/);
 const dir=path.join(f.root,'node_modules/@precedent-machine/shared-source-core');fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(path.join(dir,'extra.js'),'module.exports=1;');
 await assert.rejects(withSavedCode(f,({load})=>load('node_modules/@precedent-machine/shared-source-core/extra.js')),/Unrecorded project code/);
});
test('overlapping saved code scopes refuse',async()=>{
 const f=fixture();await withSavedCode(f,async()=>{
   await assert.rejects(withSavedCode(f,()=>{}),/already active/);
 });
});
