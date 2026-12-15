'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function checkedSelection(original,selected,review){
 assert.equal(review.schema,'qts-summary-source-review/1');
 assert.equal(review.request_id,original.request_id);assert.equal(review.scope_id,original.scope_id);
 assert.equal(review.fact_acceptance,false);assert.equal(review.human_review_state,'NOT_REVIEWED');
 assert.equal(review.selected_output_sha256,sha(JSON.stringify(selected)));
 assert.deepEqual({...selected,events:[]},{...original,events:[]});
 assert.deepEqual(selected.events.map(e=>e.event_id),original.events.map(e=>e.event_id));
 assert.deepEqual(review.reviewed_events.map(e=>e.event_id),original.events.map(e=>e.event_id));
 for(let i=0;i<original.events.length;i++){
  const status=review.reviewed_events[i].state;
  if(status==='EDIT_DECLINED_KEEP_ORIGINAL'){
   assert.deepEqual(selected.events[i],{event_id:original.events[i].event_id,outcome:'KEEP'});
   assert(review.issues.some(x=>x.event_id===original.events[i].event_id&&typeof x.reason==='string'&&x.reason.trim()));
  }else{assert.equal(status,'SOURCE_CHECKED_PRESENTATION_ONLY');assert.deepEqual(selected.events[i],original.events[i]);}
 }
 return selected;
}
async function assemble(){
 const root=path.resolve(__dirname,'../..'),runtime=path.join(root,'.extract-runs/qts-account-concision-runtime-20261019'),
  scopesDirectory=path.join(root,'.extract-runs/qts-account-concision-scopes-20261019'),destination=path.join(root,'.extract-runs/qts-concise-reviewed-reading-20261019');
 assert(!fs.existsSync(destination));const pins={};
 const read=file=>{assert.equal(fs.realpathSync(file),file);const bytes=fs.readFileSync(file);pins[file]=sha(bytes);return JSON.parse(bytes);};
 pins[__filename]=sha(fs.readFileSync(__filename));
 const runtimeReceipt=read(path.join(runtime,'runtime-receipt.json'));read(path.join(runtime,'queue-inputs.json'));
 for(const [relative,hash]of Object.entries(runtimeReceipt.runtime_hashes)){
  const file=path.resolve(runtime,relative);assert(file.startsWith(runtime+path.sep));assert.equal(fs.realpathSync(file),file);pins[file]=hash;
 }
 const preparation=read(path.join(scopesDirectory,'scope-preparation.json'));
 const inputs=preparation.scopes.map(row=>{
  assert.equal(path.dirname(row.directory),scopesDirectory);
  for(const entry of fs.readdirSync(row.directory,{withFileTypes:true}))if(entry.isFile()){
   const file=path.join(row.directory,entry.name);assert.equal(fs.realpathSync(file),file);pins[file]=sha(fs.readFileSync(file));
  }
  return {directory:row.directory,review:read(path.join(row.directory,'source-review.json')),selected:read(path.join(row.directory,'source-reviewed-output.json'))};
 });
 const verify=()=>{for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash,file);};
 return require(path.join(runtime,'scripts/experiments/saved-code-loader.cjs')).withSavedCode({root,runtime,
  receipt_file:path.join(runtime,'runtime-receipt.json'),receipt_sha256:'5f5fc6d0281b1315856056620d5a8fd8999b1401445485a2c43618e1eaf1262b',
  queue_file:path.join(runtime,'queue-inputs.json')},async({queue,load})=>{
   const runner=load('scripts/experiments/run-combined-account-summary.cjs'),api=load('lib/server/combined-reading-account-summary.js');
   const prepared=await runner.prepare(queue.options,{loadInput:load('scripts/experiments/load-reviewed-summary-input.cjs').loadReviewedSummaryInput});
   verify();const lineage=[],results=[];
   for(const input of inputs){
    const replay=runner.replayRecordedScope(input.directory,prepared);
    for(const [name,hash]of Object.entries(input.review.input_hashes)){assert.equal(path.basename(name),name);assert.equal(sha(fs.readFileSync(path.join(input.directory,name))),hash);}
    const output=checkedSelection(replay.output,input.selected,input.review);
    api.validateCombinedReadingAccountSummaryScopeOutput(output,prepared.request,replay.scope);
    results.push({scope:replay.scope,output});lineage.push({native:replay.receipt,review:input.review});
   }
   const combined=api.combineCombinedReadingAccountSummaryScopes({request:prepared.request,results});
   const applied=api.applyCombinedReadingAccountSummary({...prepared.input,request:prepared.request,output:combined.output,scope_results:results});
   api.validateAppliedCombinedReadingAccountSummary({basis:applied.basis,application:applied.receipt,request:prepared.request,output:combined.output});
   for(const original of prepared.input.basis.event_account.events){
    const next=applied.basis.event_account.events.find(e=>e.event_id===original.event_id);assert(next);
    for(const key of ['anchor','members','context'])assert.deepEqual(next[key],original[key]);
    for(const claim of original.claims)assert.deepEqual(next.claims.find(c=>c.claim_id===claim.claim_id),claim);
   }
   for(const [file,hash]of Object.entries(prepared.input.input_files))pins[path.resolve(root,file)]=hash;
   verify();fs.mkdirSync(destination,{mode:0o700});
   const basis={...applied.basis};delete basis.draft_correction_input;delete basis.canonical_bytes;
   const save=(name,value)=>fs.writeFileSync(path.join(destination,name),JSON.stringify(value),{flag:'wx',mode:0o600});
   for(const [name,value]of Object.entries({'reading.json':applied.reading,'basis.json':basis,'request.json':prepared.request,
    'combined-output.json':combined.output,'scope-results.json':results,'source-review-lineage.json':lineage,'application-receipt.json':applied.receipt}))save(name,value);
   save('receipt.json',{schema:'qts-concise-reviewed-reading/1',input_hashes:pins,reading_sha256:sha(fs.readFileSync(path.join(destination,'reading.json'))),
    basis_sha256:sha(fs.readFileSync(path.join(destination,'basis.json'))),revision:applied.reading.revision,events:applied.reading.draft.events.length,
    validation:applied.validation,provider_calls:0,source_review:'CHECKED_PRESENTATION_NOT_ACCEPTED_FACTS',human_acceptance:false,publication:false});
   verify();return {destination,revision:applied.reading.revision,words:applied.validation.rendered_card_words,events:applied.reading.draft.events.length};
  });
}
module.exports={assemble,checkedSelection};
if(require.main===module)assemble().then(console.log).catch(error=>{console.error(error.stack);process.exitCode=1;});
