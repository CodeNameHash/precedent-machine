'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {prepare}=require('./prepare-separated-deal-reading.cjs');
const {recordedGeneration,assemblePrepared}=require('./run-reviewed-grouping-reading.cjs');
const {verifyPriorAttempt}=require('./run-combined-reading-generation.cjs');
const {localPath}=require('./run-separated-deal-reading.cjs');
const {replaceReadingEvent}=require('../../lib/server/combined-reading-event-replacement');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');
async function assembleCorrection({config_file,queue_directory,output_directory}){
  const files=new Map();
  const read=file=>{file=localPath(file);const bytes=fs.readFileSync(file);files.set(file,hash(bytes));return JSON.parse(bytes);};
  const config=read(config_file),grouping=read(config.grouping_config_file);
  const destination=localPath(output_directory,{newDirectory:true});assert(!fs.existsSync(destination));
  read(config.preparation_file);read(config.review_file);
  const directory=localPath(config.destination),binding=read(path.join(directory,'correction-binding.json'));
  for(const [file,digest]of Object.entries(binding.input_hashes))assert.equal(hash(fs.readFileSync(localPath(file))),digest);
  const request=read(path.join(directory,'request.json')),result=read(path.join(directory,'generation.result.json'));
  const review=read(path.join(directory,'source-review.json'));
  assert.equal(review.schema,'reading-source-review/1');assert.equal(review.reviewed_event_count,1);
  assert.equal(review.request_sha256,files.get(path.join(directory,'request.json')));
  assert.equal(review.result_sha256,files.get(path.join(directory,'generation.result.json')));
  assert(['SUPPORTED','SUPPORTED_WITH_EXPLICIT_COVERAGE_LIMIT'].includes(review.claim_semantics));
  assert.equal(binding.request_id,request.request_id);assert.equal(binding.event_id,config.event_id);
  verifyPriorAttempt({request,prior_attempt:{directory:config.destination,result_filename:'generation.result.json',
    request_sha256:files.get(path.join(directory,'request.json')),result_sha256:files.get(path.join(directory,'generation.result.json'))}});
  const prepared=await prepare({config:grouping,preparation_file:config.preparation_file,review_file:config.review_file});
  const queue=localPath(queue_directory);
  const generations=prepared.requests.map((_,index)=>recordedGeneration(path.join(queue,'batch-'+String(index).padStart(2,'0')),prepared));
  const targets=generations.filter(row=>row.request.request_id===binding.original_request_id);assert.equal(targets.length,1);
  const target=targets[0];assert.equal(localPath(target.recorded_run.directory),localPath(config.original_directory));
  const replacement=replaceReadingEvent({original_request:target.request,original_output:target.output,
    replacement_request:request,replacement_output:result.output});
  target.output=replacement.output;
  target.recorded_run={provenance:'DERIVED_FROM_TWO_RECORDED_OUTPUTS',original:target.recorded_run,
    replacement_directory:config.destination,replacement_id:replacement.replacement_id,
    replacement_result_sha256:files.get(path.join(directory,'generation.result.json')),provider_calls:0};
  const assembled=assemblePrepared({prepared,generations});
  const lines=assembled.reading.generation_lineage.filter(row=>row.request_id===target.request.request_id);assert.equal(lines.length,1);
  lines[0].derived_replacement={replacement_id:replacement.replacement_id,original_output_id:replacement.original_output_id,
    replacement_output_id:replacement.replacement_output_id,provenance:replacement.provenance};
  for(const [file,digest]of files)assert.equal(hash(fs.readFileSync(file)),digest);
  for(const [file,digest]of Object.entries(binding.input_hashes))assert.equal(hash(fs.readFileSync(localPath(file))),digest);
  fs.mkdirSync(destination,{mode:0o700});
  for(const [name,value]of Object.entries({reading:assembled.reading,basis:assembled.basis,coverage:assembled.coverage,
    'source-units':assembled.source_units,replacement,'assembly-receipt':{schema:'separated-reading-event-replacement-assembly/1',
      input_hashes:Object.fromEntries(files),replacement_id:replacement.replacement_id,source_review:review,
      provider_calls:0,fact_acceptance:false,human_review:false,publication:false}}))saveExclusive(path.join(destination,name+'.json'),value);
  return {output_directory,event_count:assembled.reading.event_account.events.length,replacement_id:replacement.replacement_id,provider_calls:0};
}
module.exports={assembleCorrection};
if(require.main===module)assembleCorrection({config_file:process.argv[2],queue_directory:process.argv[3],output_directory:process.argv[4]})
  .then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
