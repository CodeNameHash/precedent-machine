'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {prepare}=require('./prepare-existing-deal-reading.cjs');
const generation=require('./run-combined-reading-generation.cjs');
const {verifyBatch,recordedGeneration,assemblePrepared}=require('./run-reviewed-grouping-reading.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const APPROVAL='One bounded reading-generation call under the approved existing-deal reuse item in docs/core/PLAN.md. No retries, new deals, remote writes or fact acceptance.';
function localPath(value,{newDirectory=false}={}) {
  assert(typeof value==='string'&&value,'Explicit local path required');
  const file=path.resolve(ROOT,value);
  assert(file.startsWith(LOCAL+path.sep),'Outside local extraction directory');
  const existing=newDirectory?path.dirname(file):file;
  assert.equal(fs.realpathSync(existing),existing,'Symbolic links are not permitted');
  return file;
}
const read=file=>JSON.parse(fs.readFileSync(localPath(file)));
function bindingOptions(binding) {
  assert(binding?.existing_deal_inputs?.config&&binding.existing_deal_inputs.input_sha256,
    'Existing-deal input binding required');
  return {config:binding.existing_deal_inputs.config,preparation_file:binding.preparation_file,limits:binding.limits};
}
async function freeze({directory,batch_index,...options}) {
  directory=localPath(directory,{newDirectory:true});
  assert(!fs.existsSync(directory),'Generation directory already exists');
  const prepared=await prepare(options);
  assert(Number.isSafeInteger(batch_index)&&batch_index>=0&&batch_index<prepared.requests.length,'Invalid reading batch');
  const request=prepared.requests[batch_index],binding={...prepared.binding,batch_index,batch_request_id:request.request_id};
  const result=generation.freezeRequest({directory,request,selection:binding,pack_references:true,approval:APPROVAL,
    provider_profile:options.config.provider_profile??null});
  saveExclusive(path.join(directory,'reviewed-grouping-binding.json'),binding);
  return {...result,directory,provider_calls:0};
}
async function run({directory}) {
  directory=localPath(directory);
  const binding=read(path.join(directory,'reviewed-grouping-binding.json'));
  const prepared=await prepare(bindingOptions(binding));
  verifyBatch(directory,prepared);
  assert.equal(read(path.join(directory,'frozen.json')).approval,APPROVAL,'Reading authority changed');
  return generation.run({directory});
}
async function assemble({directories,output_directory,...options}) {
  assert(Array.isArray(directories)&&directories.length,'Generation directories required');
  const paths=directories.map(directory=>localPath(directory));
  assert.equal(new Set(paths).size,paths.length,'Duplicate generation directory');
  const prepared=await prepare(options);
  for(const directory of paths)assert.equal(read(path.join(directory,'frozen.json')).approval,APPROVAL,
    'Reading authority changed');
  const result=assemblePrepared({prepared,generations:paths.map(directory=>recordedGeneration(directory,prepared))});
  if(output_directory) {
    const directory=localPath(output_directory,{newDirectory:true});
    fs.mkdirSync(directory,{recursive:false,mode:0o700});
    for(const [name,value] of Object.entries({reading:result.reading,basis:result.basis,
      coverage:result.coverage,'source-units':result.source_units}))saveExclusive(path.join(directory,name+'.json'),value);
  }
  return result;
}
module.exports={freeze,run,assemble,bindingOptions,localPath};
if(require.main===module) {
  const [action,first,second,third,...rest]=process.argv.slice(2);
  let operation;
  if(action==='run'&&first&&!second)operation=run({directory:first});
  else if(action==='freeze'&&first&&second&&third&&rest.length===1)
    operation=freeze({config:read(first),preparation_file:second,batch_index:Number(third),directory:rest[0]});
  else if(action==='assemble'&&first&&second&&third&&rest.length)
    operation=assemble({config:read(first),preparation_file:second,output_directory:third,directories:rest})
      .then(result=>({output_directory:third,event_account_id:result.reading.event_account.event_account_id,
        provider_calls:0,fact_acceptance:false,source_semantic_review:result.source_semantic_review}));
  else throw Error('Use freeze CONFIG PREPARATION BATCH NEW_DIRECTORY, run DIRECTORY, or assemble CONFIG PREPARATION NEW_OUTPUT BATCH_DIRECTORY...');
  operation.then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
