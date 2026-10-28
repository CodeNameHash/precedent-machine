'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {runLocalStorylineAnalysis}=require('../../lib/storylines/local-analysis-runner');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),original=path.join(root,'.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1/prepared-two-run-v1/prior-source');
const directory=path.join(root,'.extract-runs/qts-final-repair-continuation-20261019');
const correctionDirectory=path.join(root,'.extract-runs/qts-final-joint-attribution-correction-20261019');
const {applyJointAttributionRepair}=require('../../lib/storylines/joint-attribution-response-repair');
const {createCompletedModelRunRecord}=require('../../lib/storylines/phase1a-analysis');
const parentDirectory=path.join(root,'.extract-runs/qts-final-stage-continuation-20261019');
const sha=value=>createHash('sha256').update(value).digest('hex');
const settings={model:'gpt-6-astra',reasoningEffort:'medium',timeoutMs:900000,maxInputBytes:262144,maxStdoutBytes:1048576,maxStderrBytes:131072};
function runtimeFiles(directory){
  return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{
    const file=path.join(directory,entry.name);
    if(entry.isDirectory())return runtimeFiles(file);
    assert(entry.isFile(),'Runtime symlink refused: '+file);return [file];
  });
}
function privateCopy(source,target){
  fs.cpSync(source,target,{recursive:true,errorOnExist:true,force:false});
  function modes(file){const directory=fs.statSync(file).isDirectory();fs.chmodSync(file,directory?0o700:0o600);if(directory)for(const name of fs.readdirSync(file))modes(path.join(file,name));}
  modes(target);
}
function prepare(){
  const inventory=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/pilot-request-preparation-inventory-20261018.json'))).deals.find(row=>row.directory.includes('qts-blackstone'));
  const source=fs.readFileSync(path.join(original,'local-source-bundle.json'));
  assert.equal(sha(source),inventory.source_bundle_sha256);
  const run=createFilePhase1AStore({directory:path.join(original,'analysis'),readOnly:true}).getRun(inventory.analysis_run_id);
  assert.equal(sha(JSON.stringify(run)),inventory.run_sha256);assert.equal(run.extraction_profile.version,'2.1.0');
  const tested=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/kcs-qts-field-support-development-20261018/frozen.json')));
  const binary=tested.cases.find(row=>row.id==='qts').execution.command;
  fs.mkdirSync(directory,{mode:0o700});
  fs.copyFileSync(path.join(original,'local-source-bundle.json'),path.join(directory,'local-source-bundle.json'),fs.constants.COPYFILE_EXCL);
  saveExclusive(path.join(directory,'profile.json'),require('../../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE);
  for(const name of ['analysis','cli-responses'])privateCopy(path.join(parentDirectory,name),path.join(directory,name));
  const parentFiles=['analysis','cli-responses'].flatMap(name=>runtimeFiles(path.join(parentDirectory,name)));
  const continuation={parent_directory:parentDirectory,received_responses:66,completed_source_units:65,first_new_sequence_index:66,original_state_changed:false,files:Object.fromEntries(parentFiles.map(file=>[path.relative(parentDirectory,file),sha(fs.readFileSync(file))]))};
  for(const [file,hash]of Object.entries(continuation.files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),hash,'Copied state mismatch: '+file);
  saveExclusive(path.join(directory,'continuation.json'),continuation);
  const readCorrection=name=>JSON.parse(fs.readFileSync(path.join(correctionDirectory,name)));
  const originalModel=readCorrection('original-model-run.json');
  const applied=applyJointAttributionRepair({original_model_run:originalModel,request:readCorrection('request.json'),correction_response:readCorrection('correction-response.json')});
  assert.deepEqual(applied,readCorrection('derived.json'));
  const store=createFilePhase1AStore({directory:path.join(directory,'analysis')});
  const copiedRun=store.getRun(originalModel.analysis_run_id),oldRecords=store.listModelRuns(originalModel.analysis_run_id);
  assert.equal(copiedRun.completed_source_unit_ids.length,65);
  assert.deepEqual(oldRecords.find(m=>m.model_run_id===originalModel.model_run_id),originalModel);
  const started=Date.parse(readCorrection('reservation.json').started_at);
  const derived=createCompletedModelRunRecord({...originalModel,response:applied.response,started_at_ms:started,completed_at_ms:started+readCorrection('result.json').elapsed_ms});
  store.putModelRun(derived);
  store.updateRun(copiedRun.analysis_run_id,copiedRun.status,{extraction_response_repairs:[...(copiedRun.extraction_response_repairs||[]),{original_model_run_id:originalModel.model_run_id,derived_model_run_id:derived.model_run_id}]});
  const updated=store.getRun(copiedRun.analysis_run_id);
  assert.deepEqual(updated.unit_results,copiedRun.unit_results);
  assert.deepEqual(require('../../lib/storylines/extraction-response-repair').selectRepairedExtractionModelRun({records:store.listModelRuns(copiedRun.analysis_run_id),request:originalModel.request,selections:updated.extraction_response_repairs}),derived);
  for(const old of oldRecords)assert.deepEqual(store.listModelRuns(copiedRun.analysis_run_id).find(m=>m.model_run_id===old.model_run_id),old);
  saveExclusive(path.join(directory,'repair-selection.json'),{selections:updated.extraction_response_repairs,prior_units_unchanged:65,prior_records_unchanged:oldRecords.length,original_usage_counted_once:true,derived_usage:'CORRECTION_CALL_ONLY'});

  const files=[...runtimeFiles(path.join(root,'lib')),...runtimeFiles(path.join(root,'scripts'))].sort();
  const manifest={schema:'qts-final-repair-continuation/1',stop_before_source_audit:true,correction_files:Object.fromEntries(runtimeFiles(correctionDirectory).map(f=>[path.relative(correctionDirectory,f),sha(fs.readFileSync(f))])),continuation_sha256:sha(fs.readFileSync(path.join(directory,'continuation.json'))),authority:'Ben released QTS full-run hold on 2026-10-19. Production and 50-deal expansion excluded.',
    original_run_id:run.analysis_run_id,original_run_sha256:inventory.run_sha256,source_sha256:sha(source),
    profile_sha256:sha(fs.readFileSync(path.join(directory,'profile.json'))),settings,binary,binary_sha256:sha(fs.readFileSync(binary)),
    extraction_prompt_version:'1.3.0',calls_per_batch:4,request_retries:0,stream_retries:0,
    dependencies:Object.fromEntries(files.map(file=>[path.relative(root,file),sha(fs.readFileSync(file))])),
    original_run_resume:false,acceptance:false,publication:false};
  saveExclusive(path.join(directory,'prepared.json'),manifest);return manifest;
}
function verify(){
  const m=JSON.parse(fs.readFileSync(path.join(directory,'prepared.json')));
  for(const [file,hash]of Object.entries(m.correction_files))assert.equal(sha(fs.readFileSync(path.join(correctionDirectory,file))),hash,'Correction changed: '+file);
  assert.equal(sha(fs.readFileSync(path.join(directory,'continuation.json'))),m.continuation_sha256);
  const continuation=JSON.parse(fs.readFileSync(path.join(directory,'continuation.json')));
  for(const [file,hash]of Object.entries(continuation.files))assert.equal(sha(fs.readFileSync(path.join(parentDirectory,file))),hash,'Original state changed: '+file);
  assert.deepEqual(m.settings,settings);assert.equal(m.extraction_prompt_version,'1.3.0');assert.equal(m.calls_per_batch,4);
  for(const [file,hash]of Object.entries(m.dependencies))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'Dependency changed: '+file);
  for(const file of [path.join(original,'local-source-bundle.json'),path.join(directory,'local-source-bundle.json')])assert.equal(sha(fs.readFileSync(file)),m.source_sha256);
  assert.equal(sha(fs.readFileSync(path.join(directory,'profile.json'))),m.profile_sha256);
  assert.equal(sha(fs.readFileSync(m.binary)),m.binary_sha256);
  const old=createFilePhase1AStore({directory:path.join(original,'analysis'),readOnly:true}).getRun(m.original_run_id);
  assert.equal(sha(JSON.stringify(old)),m.original_run_sha256);return m;
}
async function execute(){
  const m=verify(),batch=fs.mkdtempSync(path.join(directory,'batch-'));
  const abort=new AbortController(),stop=()=>abort.abort();
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  const save=(name,value)=>saveExclusive(path.join(batch,name),value);
  save('started.json',{at:new Date().toISOString(),maximum_calls:4,prepared_sha256:sha(fs.readFileSync(path.join(directory,'prepared.json')))});
  const transport=createCodexCliTransport();let calls=0;
  const journal=createFileCodexCliResponseJournal({directory:path.join(directory,'cli-responses'),maxResponseBytes:settings.maxStdoutBytes});
  const provider=createCodexCliModelProvider({...settings,binaryPath:m.binary,journal,signal:abort.signal,transport:async options=>{
    verify();assert(calls<4);const number=++calls,finalFile=options.args[options.args.indexOf('--output-last-message')+1];
    const args=buildArgs(options.cwd,finalFile);
    assert(args.some(arg=>arg.includes('request_max_retries=0,stream_max_retries=0')));
    save(number+'-invocation.json',{command:options.command,args,stdin_sha256:sha(options.stdin),stdin_bytes:Buffer.byteLength(options.stdin),at:new Date().toISOString()});
    save(number+'-request.txt',options.stdin);
    try{const result=await transport({...options,args});save(number+'-transport.json',result);return result;}
    catch(error){save(number+'-failure.json',{message:error.message,...(error.transportResult?{transport:error.transportResult}:{})});throw error;}
    finally{if(fs.existsSync(finalFile))save(number+'-native-final.txt',fs.readFileSync(finalFile,'utf8'));}
  }});
  try{
    const result=await runLocalStorylineAnalysis({directory,extractionProfile:JSON.parse(fs.readFileSync(path.join(directory,'profile.json'))),
      extractionPromptVersion:'1.3.0',stopBeforeSourceAudit:true,provider,maxModelCalls:4,signal:abort.signal,onProgress:p=>console.log(JSON.stringify(p))});
    verify();save('result.json',{...result,transport_calls:calls,acceptance:false,publication:false});console.log(JSON.stringify(result));
    return result;
  }catch(error){save('failure.json',{message:error.message,transport_calls:calls});throw error;}
  finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);}
}
module.exports={prepare,verify,execute,directory};
if(require.main===module){const action=process.argv[2];assert(['--prepare','--verify','--execute'].includes(action));
  Promise.resolve(action==='--prepare'?prepare():action==='--verify'?verify():execute()).then(result=>{
    if(action!=='--execute')console.log(JSON.stringify({directory,action,model_calls:0,profile:'2.5.0',prompt:'1.3.0'}));
  }).catch(error=>{console.error(error.stack);process.exitCode=1;});}
