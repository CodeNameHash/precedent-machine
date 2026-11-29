'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const runner=require('./run-combined-account-summary.cjs');
const {buildShortCardEditorInput}=require('./prepare-combined-short-card-editor.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=value=>createHash('sha256').update(value).digest('hex');
const CLEARED={request_id:'combined-reading-account-summary-request:5815486ec0b5fa67e3528c0c0df6721d3dc1bd0103115c6cdbe8136e46e5dd92',
  model_input_sha256:'30fe0ad0f66583ba79eac8e78af826471bb30d26bbc3fae43a0222c2df4dafe4',
  prompt_sha256:'b28006281710a9d01708dc76b3978f954a57870a54d0b1b747694e22babea9d1'};
async function checkedDependencies(){
  const files={},ownCode=sha(fs.readFileSync(__filename));
  const bytes=file=>{
    file=path.resolve(ROOT,file);assert(file.startsWith(ROOT+path.sep));assert.equal(fs.realpathSync(file),file);
    const value=fs.readFileSync(file),key=path.relative(ROOT,file),digest=sha(value);
    if(files[key])assert.equal(files[key],digest);files[key]=digest;return value;
  };
  const read=file=>JSON.parse(bytes(file));
  const compact=path.join(ROOT,'.extract-runs/combined-account-short-card-editor-20260914-compact'),metadata=read(path.join(compact,'preparation.json'));
  for(const [key,value]of Object.entries(CLEARED))assert.equal(metadata[key],value,key);
  assert.equal(metadata.provider_calls,0);assert.equal(metadata.applied,false);assert.equal(metadata.fact_acceptance,false);
  assert.deepEqual(metadata.dependency_hashes,runner.dependencyHashes());
  for(const [file,digest]of Object.entries(metadata.input_files))assert.equal(sha(bytes(file)),digest,file);
  const prior=read('.extract-runs/combined-account-summary-scopes-20260914/scope-00/frozen.json');
  const {event_ids,...options}=prior.input_options;
  const prepared=await runner.prepare(options);
  assert.deepEqual(prepared.request,read(path.join(compact,'request.json')));
  const manifest=read('.extract-runs/combined-account-summary-scopes-20260914-checked-native/revalidation-manifest.json');
  const scope_results=manifest.receipts.map(row=>{
    read(row.receipt_file);const replayed=runner.replayRevalidatedScope(row.receipt_file,prepared);
    for(const [name,digest]of Object.entries(replayed.receipt.file_sha256))assert.equal(sha(bytes(path.join(replayed.receipt.directory,name))),digest);
    for(const [name,digest]of Object.entries(replayed.receipt.revalidation.syntax_repair?.derived_file_sha256||{}))
      assert.equal(sha(bytes(path.join(path.dirname(row.receipt_file),name))),digest);
    return {scope:replayed.scope,output:replayed.output};
  });
  assert.deepEqual(scope_results,read(path.join(compact,'scope-results.json')));
  const saved=read(path.join(compact,'model-input.json'));
  const projected=buildShortCardEditorInput({request:prepared.request,scope_results,critique:saved.critique}).input;
  assert.deepEqual(projected,saved);assert.equal(sha(JSON.stringify(projected)),CLEARED.model_input_sha256);
  assert.equal(sha(bytes(path.join(compact,'generation.prompt.txt'))),CLEARED.prompt_sha256);
  read(path.join(compact,'model-request.json'));read(path.join(compact,'model-reference-binding.json'));
  files[path.relative(ROOT,__filename)]=ownCode;
  const input={...prepared.input,input_files:{...prepared.input.input_files,...files}};
  for(const [file,digest]of Object.entries(input.input_files))assert.equal(sha(fs.readFileSync(path.resolve(ROOT,file))),digest,file);
  const dependencies={loadInput:()=>input,project:request=>{assert.deepEqual(request,prepared.request);return structuredClone(projected);},apply:()=>null};
  return {options,dependencies};
}
async function freezeAndRun({directory}={}){
  if(!directory)throw Error('SHORT_CARD_OUTPUT_DIRECTORY_REQUIRED');
  const {options,dependencies}=await checkedDependencies();
  const frozen=await runner.freeze({directory,...options},dependencies);
  const saved=JSON.parse(fs.readFileSync(path.join(frozen.directory,'frozen.json')));
  for(const [key,value]of Object.entries(CLEARED))assert.equal(saved[key],value,key);
  saveExclusive(path.join(frozen.directory,'short-card-authorisation.json'),{...CLEARED,maximum_calls:1,retries:0,
    authority:'Root authorised one native call on the independently cleared compact whole-account input.',
    application_policy:'VALIDATE_ONLY_NO_APPLY_NO_SELECTION',fact_acceptance:false,human_review_state:'NOT_REVIEWED'});
  console.log(JSON.stringify({state:'FROZEN_EXACT_CLEARED_INPUT',directory:frozen.directory,...CLEARED,sizes:frozen.sizes}));
  const result=await runner.run({directory:frozen.directory,authorised_request_id:CLEARED.request_id},dependencies);
  assert(!fs.existsSync(path.join(frozen.directory,'candidate-reading.json')));
  assert(!fs.existsSync(path.join(frozen.directory,'application-receipt.json')));
  saveExclusive(path.join(frozen.directory,'short-card-execution.json'),{...result,application_policy:'VALIDATE_ONLY_NO_APPLY_NO_SELECTION',applied:false});
  return {...result,directory:frozen.directory,applied:false};
}
if(require.main===module)freezeAndRun({directory:process.argv[2]}).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={checkedDependencies,freezeAndRun};
