'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
async function execute(directory,expected){
 directory=path.resolve(directory);const receiptFile=path.join(directory,'prepared.json');assert.equal(sha(fs.readFileSync(receiptFile)),expected);
 const receipt=read(receiptFile),runtime=path.join(directory,'runtime'),packetFile=path.join(directory,'packet.json'),packet=read(packetFile);
 const driverHash=sha(fs.readFileSync(__filename));
 const verify=()=>{
  assert.equal(sha(fs.readFileSync(__filename)),driverHash);assert.equal(sha(fs.readFileSync(receiptFile)),expected);
  assert.equal(sha(fs.readFileSync(packetFile)),receipt.packet_sha256);assert.equal(sha(JSON.stringify(packet.request)),receipt.request_sha256);
  assert.equal(sha(fs.readFileSync(packet.binary)),packet.binary_sha256);
  for(const [f,h]of Object.entries(receipt.dependencies))assert.equal(sha(fs.readFileSync(path.join(runtime,f))),h);
  for(const [f,h]of Object.entries(receipt.source_files))assert.equal(sha(fs.readFileSync(f)),h);
 };verify();assert.equal(packet.maximum_calls,1);assert.equal(packet.retries,0);
 const {saveExclusive,buildArgs}=require(path.join(runtime,'scripts/experiments/run-metsera-output-pilot.cjs'));
 const save=(name,value)=>saveExclusive(path.join(directory,name),value);
 save('reservation.json',{prepared_sha256:expected,driver_sha256:driverHash,started_at:new Date().toISOString(),maximum_calls:1,retries:0});
 const {createCodexCliModelProvider,createCodexCliTransport}=require(path.join(runtime,'lib/storylines/codex-cli-model-provider'));
 const journal=require(path.join(runtime,'lib/storylines/codex-cli-response-journal')).createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:packet.settings.maxStdoutBytes});
 let calls=0;const transport=createCodexCliTransport();
 const provider=createCodexCliModelProvider({...packet.settings,binaryPath:packet.binary,journal,transport:async options=>{
  verify();assert.equal(calls++,0);const finalFile=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,finalFile);
  assert(args.some(x=>x.includes('request_max_retries=0,stream_max_retries=0')));
  assert.equal(args[args.indexOf('--model')+1],packet.settings.model);
  save('request.txt',options.stdin);save('invocation.json',{args,stdin_sha256:sha(options.stdin)});
  try{const result=await transport({...options,args});save('transport.json',result);return result;}
  catch(error){save('transport-failure.json',{error:error.message,transport:error.transportResult||null});throw error;}
  finally{if(fs.existsSync(finalFile))save('native-final.txt',fs.readFileSync(finalFile,'utf8'));}
 }});
 assert.deepEqual(provider.describeRequestIdentity(packet.request),packet.request_identity);
 const started=Date.now();
 try{
  const response=await provider.complete(packet.request);save('response.json',response);verify();
  const analysis=require(path.join(runtime,'lib/storylines/phase1a-analysis'));
  const model=analysis.createCompletedModelRunRecord({analysis_run_id:packet.analysis_run_id,purpose:packet.request.purpose,request:packet.request,response,
   prompt_template_digest:packet.request.prompt_template.digest,extraction_profile_version:packet.request.extraction_profile.version,
   source_unit_digest:packet.request.source_unit.text_sha256,started_at_ms:started,completed_at_ms:Date.now()});
  save('measured-model-run.json',model);
  const ordinary=analysis.validateRecordedExtractionOutput({request:packet.request,response,model_run_id:model.model_run_id,
   original_candidates:packet.snapshot.candidates,source_units:packet.snapshot.source_units});save('ordinary-validation.json',ordinary);
  const derivation=require(path.join(runtime,'lib/server/recorded-prior-meeting-detail-derivation')).deriveRecordedPriorMeetingDetail({
   snapshot:packet.snapshot,request:packet.request,response,analysis_run_id:packet.analysis_run_id,prior_owner_binding:packet.prior_owner_binding});
  save('derivation.json',derivation);
  const addition=require(path.join(runtime,'lib/server/recorded-prior-meeting-detail-addition')).prepareRecordedPriorMeetingDetailAddition({snapshot:packet.snapshot,derivation});
  save('draft-addition.json',addition);verify();
  const result={state:'DRAFT_REQUIRES_SOURCE_REVIEW',ordinary_extraction_state:derivation.ordinary_extraction_state,calls,elapsed_ms:Date.now()-started,
   correction_id:addition.correction_id,usage:response.usage,acceptance:false,publication:false};save('result.json',result);return result;
 }catch(error){save('failure.json',{error:error.message,calls,elapsed_ms:Date.now()-started,acceptance:false,publication:false});throw error;}
}
module.exports={execute};
if(require.main===module)execute(...process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
