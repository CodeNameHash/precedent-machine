'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../../lib/storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE:profile}=require('../../lib/storylines/phase2-meeting-detail-profile');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..');
const directory=path.join(root,'.extract-runs/qts-meeting-detail-development-20261019');
const baseline=path.join(root,'.extract-runs/qts-checked-response-development-20261019');
const original=path.join(root,'.extract-runs/qts-extraction-completion-20261019');
const ids=['source-unit:013ae3c8f2ba93e9c74719e8bd1cca48ccac7a2cbe520a51d115626d52bb708b',
  'source-unit:e10f21440e8085fcb203686991799f782050b7a6121f4a0a1cc088aba8e76f61'];
const settings={model:'gpt-6-astra',reasoningEffort:'medium',timeoutMs:900000,maxInputBytes:262144,maxStdoutBytes:1048576,maxStderrBytes:131072};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const save=(name,v)=>saveExclusive(path.join(directory,name),v);
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
  const f=path.join(dir,e.name);assert(!e.isSymbolicLink());return e.isDirectory()?files(f):[f];
});}
function source(){
  const loaded=loadLocalSourceBundle({directory:original});
  const fixture=read(path.join(root,'tests/fixtures/qts-proposal-response-reference.json'));
  const units=ids.map(id=>fixture.assessment_source_units.find(u=>u.source_unit_id===id));
  assert(units.every(Boolean));assert.equal(units[0].end_byte+1,units[1].start_byte);
  const ordered={section_id:'qts-two-source-meeting-detail-development',document_id:units[0].document_id,
    start_byte:units[0].start_byte,end_byte:units[1].end_byte,source_unit_ids:ids,
    structural_segments:[{kind:'separator',start_byte:units[0].end_byte,end_byte:units[1].start_byte,text_sha256:sha(Buffer.from('\n'))}]};
  return {loaded,units,input:{transaction_id:loaded.bundle.transaction_id,admission_set_id:loaded.bundle.admission_set_id,
    extraction_profile_id:profile.profile_id,idempotency_key:'qts-two-source-meeting-detail/2.7.0',
    extraction_prompt_version:'1.3.0',source_bundle_id:loaded.bundle.bundle_id,ordered_section:ordered}};
}
async function plan(stage){
  const {loaded,input}=source(),store=createMemoryPhase1AStore();let request=null;
  const provider={provider:'codex-cli',model:settings.model,parameters:{},complete:async r=>{
    assert.equal(r.purpose,'source-unit-extraction','EXPERIMENT_RECONCILIATION_NOT_AUTHORISED');
    if(r.sequence_index<stage){const prior=read(path.join(directory,`stage-${r.sequence_index}-request.json`));assert.deepEqual(r,prior);
      return read(path.join(directory,`stage-${r.sequence_index}-response.json`));}
    assert.equal(r.sequence_index,stage);request=r;throw new Error('EXPERIMENT_PREPARATION_ONLY');
  }};
  const engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,provider,extractionProfile:profile});
  const started=await engine.startStorylineAnalysis(input);
  const result=await engine.resumeStorylineAnalysis(started.analysis_run_id);
  const snapshot=store.getSnapshot(result.analysis_snapshot_id),run=store.getRun(started.analysis_run_id);
  if(stage<2){assert(request,JSON.stringify(snapshot?.trust_envelope));assert.equal(request.source_unit.source_unit_id,ids[stage]);}
  else {assert.deepEqual(run.completed_source_unit_ids,ids);assert.deepEqual(run.failed_source_unit_ids,[]);}
  return {request,input,snapshot,completed_source_unit_ids:run.completed_source_unit_ids};
}
async function prepare(){
  assert(!fs.existsSync(directory),'EXPERIMENT_ALREADY_EXISTS');
  const {request,input}=await plan(0),{units}=source();
  const binary=read(path.join(original,'prepared.json')).binary;
  fs.mkdirSync(directory,{mode:0o700});save('input.json',input);save('sources.json',units);save('profile.json',profile);
  save('stage-0-request.json',request);
  save('expected.json',{scope:'Two exact source units only, not complete Background',
    first:['May 12 Blackstone $75.75 per share plus one $0.50 quarterly dividend','No unsupported currency declaration','Keep go-shop refusal, two-tier fee periods, matching rights, reverse fee exclusive remedy and no specific performance qualifications'],
    second:['Material business performance and independent public company prospects discussion attached to the May 13 meeting, not a new event','Urgency to minimise disruption and protect customer relationships if rumours or leaks occur, attached to that meeting without invented decision causation','Newly produced 2.7 bid reference only','May 13 conditional $78 plus regular quarterly dividends requirement for continuing discussions','Limited banks, non-exclusive contact, other terms still open','Preserve reverse-fee versus specific-performance and standalone/disruption reasoning if extracted'],
    acceptance:false,publication:false});
  const immutable=['input.json','sources.json','profile.json','stage-0-request.json','expected.json'];
  save('frozen.json',{version:'qts-meeting-detail-development/1',maximum_calls:2,settings,binary,binary_sha256:sha(fs.readFileSync(binary)),
    original_source_sha256:sha(fs.readFileSync(path.join(original,'local-source-bundle.json'))),
    source_fixture_sha256:sha(fs.readFileSync(path.join(root,'tests/fixtures/qts-proposal-response-reference.json'))),
    baseline_files:Object.fromEntries(files(baseline).map(f=>[path.relative(baseline,f),sha(fs.readFileSync(f))])),
    original_files:Object.fromEntries(files(path.join(original,'analysis')).map(f=>[path.relative(original,f),sha(fs.readFileSync(f))])),
    files:Object.fromEntries(immutable.map(f=>[f,sha(fs.readFileSync(path.join(directory,f)))])),
    dependencies:Object.fromEntries([...files(path.join(root,'lib')),...files(path.join(root,'scripts'))].map(f=>[path.relative(root,f),sha(fs.readFileSync(f))])),
    external_dependencies:Object.fromEntries(Object.keys(require.cache).filter(f=>!f.startsWith(root+path.sep))
      .map(f=>[f,sha(fs.readFileSync(f))])),
    request_retries:0,stream_retries:0,source_review_before_second_call:true,acceptance:false,publication:false});
  return {directory,first_request_bytes:Buffer.byteLength(JSON.stringify(request)),frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json')))};
}
function verify(){const f=read(path.join(directory,'frozen.json'));assert.deepEqual(f.settings,settings);
  for(const [file,hash]of Object.entries(f.external_dependencies))assert.equal(sha(fs.readFileSync(file)),hash,'EXTERNAL_DEPENDENCY_CHANGED:'+file);
  assert.equal(sha(fs.readFileSync(path.join(root,'tests/fixtures/qts-proposal-response-reference.json'))),f.source_fixture_sha256);
  for(const [file,hash]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'DEPENDENCY_CHANGED:'+file);
  for(const [file,hash]of Object.entries(f.files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),hash,'INPUT_CHANGED:'+file);
  for(const [file,hash]of Object.entries(f.baseline_files))assert.equal(sha(fs.readFileSync(path.join(baseline,file))),hash,'BASELINE_CHANGED:'+file);
  for(const [file,hash]of Object.entries(f.original_files))assert.equal(sha(fs.readFileSync(path.join(original,file))),hash,'ORIGINAL_CHANGED:'+file);
  assert.equal(sha(fs.readFileSync(path.join(original,'local-source-bundle.json'))),f.original_source_sha256);
  assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);return f;}
async function prepareSecond(){verify();const {request}=await plan(1);save('stage-1-request.json',request);
  return {request_sha256:sha(fs.readFileSync(path.join(directory,'stage-1-request.json'))),bytes:Buffer.byteLength(JSON.stringify(request))};}
async function validateSaved(){verify();const result=await plan(2);save('saved-output-validation.json',{
  completed_source_unit_ids:result.completed_source_unit_ids,snapshot:result.snapshot,provider_calls:0,
  scope:'Two supplied sources only, reconciliation and whole-deal completeness not assessed',acceptance:false,publication:false});
  return {completed_source_units:2,provider_calls:0};}
async function execute(stage,approvedFrozenSha,approvedRequestSha){
  assert([0,1].includes(stage));const frozen=verify();
  assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),approvedFrozenSha,'FROZEN_APPROVAL_MISMATCH');
  const file=path.join(directory,`stage-${stage}-request.json`),request=read(file);
  assert.equal(sha(fs.readFileSync(file)),approvedRequestSha,'REQUEST_APPROVAL_MISMATCH');
  assert.deepEqual((await plan(stage)).request,request);
  save(`stage-${stage}-reservation.json`,{frozen_sha256:approvedFrozenSha,request_sha256:approvedRequestSha,started_at:new Date().toISOString(),maximum_calls:1});
  const journal=createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:settings.maxStdoutBytes});
  let calls=0;const transport=createCodexCliTransport();
  const provider=createCodexCliModelProvider({...settings,binaryPath:frozen.binary,journal,transport:async options=>{
    verify();assert.equal(calls++,0);const final=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,final);
    assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));
    save(`stage-${stage}-invocation.json`,{command:options.command,args,stdin_sha256:sha(options.stdin),stdin_bytes:Buffer.byteLength(options.stdin)});
    try{const result=await transport({...options,args});save(`stage-${stage}-transport.json`,result);return result;}
    finally{if(fs.existsSync(final))save(`stage-${stage}-native-final.txt`,fs.readFileSync(final,'utf8'));}
  }});
  const started=Date.now();
  try{const response=await provider.complete(request);save(`stage-${stage}-response.json`,response);verify();
    const result={calls,elapsed_ms:Date.now()-started,usage:response.usage,source_review_required:true,acceptance:false,publication:false};
    save(`stage-${stage}-result.json`,result);return result;
  }catch(error){save(`stage-${stage}-failure.json`,{error:error.message,calls});throw error;}
}
module.exports={prepare,verify,prepareSecond,execute,plan,validateSaved,directory};
if(require.main===module)Promise.resolve().then(()=>{
  const [action,stage,frozen,request]=process.argv.slice(2);
  if(action==='--prepare')return prepare();if(action==='--verify')return verify();
  if(action==='--prepare-second')return prepareSecond();if(action==='--execute')return execute(Number(stage),frozen,request);
  if(action==='--validate-saved')return validateSaved();
  throw new Error('UNKNOWN_ACTION');
}).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.stack);process.exitCode=1;});
