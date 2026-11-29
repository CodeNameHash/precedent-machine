'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {readDraftCorrectionPrivateStore:read,MAX_BYTES}=require('../lib/server/draft-correction-private-store');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
test('cumulative storage bytes are bounded before reads without giant fixtures',()=>{
 const {createStoreByteBudget,MAX_TOTAL_BYTES}=require('../lib/server/draft-correction-private-store'),budget=createStoreByteBudget();
 for(let i=0;i<MAX_TOTAL_BYTES/MAX_BYTES;i++)budget('file:'+i,MAX_BYTES);
 budget('file:0',MAX_BYTES);assert.throws(()=>budget('extra',1),/CORRECTION_STORE_TOTAL_SIZE/);
 assert.throws(()=>budget('file:0',MAX_BYTES-1),/CORRECTION_STORE_SIZE_CHANGED/);
});
function fixture(t){const directory=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'correction-store-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));fs.mkdirSync(path.join(directory,'selections'));
 const save=(file,x)=>{const bytes=Buffer.from(JSON.stringify(x));fs.writeFileSync(path.join(directory,file),bytes);return{file,sha256:sha(bytes)};};
 const selections=[1,2].map(n=>({schema:'draft-correction-selection/1',selection_id:'draft-correction-selection:'+String(n).repeat(64),records:[{value:n}],fact_acceptance:false,human_acceptance:false,publication:false}));
 const application={source_account:{id:'source'},selections,fact_account:{id:'facts'},lineage:[],fact_acceptance:false,human_acceptance:false,publication:false};
 const index={schema:'draft-correction-selection-index/1',entries:selections.map((s,i)=>({ordinal:i,...save('selections/'+i+'-'+String(i+1).repeat(64)+'.json',s),selection_id:s.selection_id}))};
 const {selections:removed,...body}=application;
 const manifest={schema:'draft-correction-private-store/1',index:save('selection-index.json',index),application_body:save('application-body.json',{schema:'draft-correction-application-body/1',keys:Object.keys(application),body}),selections_sha256:sha(JSON.stringify(selections)),application_sha256:sha(JSON.stringify(application))};
 const pin=()=>save('storage.json',manifest).sha256;return{directory,save,selections,application,index,manifest,pin,expected_manifest_sha256:pin()};}
test('private store rehydrates exact ordered original objects and pins every file',t=>{const x=fixture(t),r=read(x);assert.deepEqual(r.selections,x.selections);assert.deepEqual(r.application,x.application);assert.equal(JSON.stringify(r.application),JSON.stringify(x.application));assert.equal(Object.keys(r.input_hashes).length,5);r.verify();fs.appendFileSync(path.join(x.directory,x.index.entries[0].file),' ');assert.throws(()=>r.verify(),/CORRECTION_STORE_(?:SIZE_)?CHANGED/);});
test('missing, duplicate, reordered or escaping selection references refuse',t=>{for(const mutate of [x=>{x.index.entries.pop();},x=>{x.index.entries[1]={...x.index.entries[0],ordinal:1};},x=>{x.index.entries.reverse();x.index.entries.forEach((e,i)=>e.ordinal=i);},x=>{x.index.entries[0].file='../outside.json';}]){const x=fixture(t);mutate(x);x.manifest.index=x.save('selection-index.json',x.index);assert.throws(()=>read({...x,expected_manifest_sha256:x.pin()}));}});
test('changed descriptor, symlink and files over64MiB refuse',t=>{
 const x=fixture(t);assert.throws(()=>read({...x,expected_manifest_sha256:'a'.repeat(64)}),/CORRECTION_STORE_CHANGED/);
 const file=path.join(x.directory,x.index.entries[0].file);fs.renameSync(file,file+'.original');fs.symlinkSync(file+'.original',file);assert.throws(()=>read(x),/CORRECTION_STORE_SYMLINK/);fs.unlinkSync(file);fs.renameSync(file+'.original',file);fs.truncateSync(file,MAX_BYTES+1);assert.throws(()=>read(x),/CORRECTION_STORE_SIZE/);
});
test('actual KCS store rehydrates the exact large originals before semantic verification',{skip:!fs.existsSync('.extract-runs/kcs-march3-reference-private-store-20261019/storage.json')},async()=>{
 const directory=path.resolve('.extract-runs/kcs-march3-reference-private-store-20261019'),expected_manifest_sha256=sha(fs.readFileSync(path.join(directory,'storage.json'))),stored=read({directory,expected_manifest_sha256});
 const original=JSON.parse(fs.readFileSync('.extract-runs/kcs-march3-reference-selected-20261019/application.json'));
 assert.deepEqual(stored.application,original);assert.equal(sha(JSON.stringify(stored.application)),sha(fs.readFileSync('.extract-runs/kcs-march3-reference-selected-20261019/application.json')));
 const basis=JSON.parse(fs.readFileSync('.extract-runs/kcs-march3-reference-event-extension-20261019/basis.json'));
 const input={...basis,correction_selection_directory:directory,correction_selection_storage_sha256:expected_manifest_sha256};
 const checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(input);checked.verify();assert.deepEqual(checked.basis.fact_account,original.fact_account);
 assert.equal(original.fact_account.records.length,532);assert.equal(stored.selections.length,24);
 await assert.rejects(()=>require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext({...input,correction_selection_storage_sha256:undefined}),/CORRECTION_STORAGE_PIN_REQUIRED/);
});
