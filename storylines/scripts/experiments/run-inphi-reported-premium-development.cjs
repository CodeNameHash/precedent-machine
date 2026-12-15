'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createPhase1AAnalysis,createMemoryPhase1AStore,validateRecordedExtractionOutput}=require('../../lib/storylines/phase1a-analysis');
const {REPORTED_CALCULATION_PROCESS_PROFILE:profile}=require('../../lib/storylines/phase2-reported-calculation-profile');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/inphi-reported-premium-development-20261019');
const sourceDirectory=path.join(root,'.extract-runs/inphi-selected-audit-source-package-20261019');
const settings={model:'gpt-6-astra',reasoningEffort:'medium',timeoutMs:900000,maxInputBytes:262144,maxStdoutBytes:1048576,maxStderrBytes:131072};
const sha=b=>createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f)),save=(name,value)=>saveExclusive(path.join(directory,name),value);
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const f=path.join(dir,e.name);assert(!e.isSymbolicLink());return e.isDirectory()?files(f):[f];});}
function source(stage){assert([0,1,2].includes(stage));const loaded=loadLocalSourceBundle({directory:sourceDirectory}),unit=loaded.bundle.source_units[[25,33,37][stage]];assert(unit);
 return {loaded,unit,input:{transaction_id:loaded.bundle.transaction_id,admission_set_id:loaded.bundle.admission_set_id,extraction_profile_id:profile.profile_id,idempotency_key:`inphi-reported-premium-development/2.8/${stage}`,extraction_prompt_version:'1.3.0',source_bundle_id:loaded.bundle.bundle_id,ordered_section:{section_id:`inphi-reported-premium-subset-${stage}`,document_id:unit.document_id,start_byte:unit.start_byte,end_byte:unit.end_byte,source_unit_ids:[unit.source_unit_id],structural_segments:[]}}};}
async function plan(stage){const {loaded,unit,input}=source(stage),store=createMemoryPhase1AStore();let request;
 const provider={provider:'codex-cli',model:settings.model,parameters:{},complete:async r=>{assert.equal(r.purpose,'source-unit-extraction');assert(!request);request=r;throw Error('PREPARATION_ONLY');}};
 const engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,provider,extractionProfile:profile}),started=await engine.startStorylineAnalysis(input);await engine.resumeStorylineAnalysis(started.analysis_run_id);
 assert(request);assert.equal(request.source_unit.source_unit_id,unit.source_unit_id);assert.equal(request.section_context.candidates.length,0);return {request,input,unit};}
async function prepare(){assert(!fs.existsSync(directory),'EXPERIMENT_EXISTS');
 const originalFiles=Object.fromEntries(files(sourceDirectory).map(f=>[f,sha(fs.readFileSync(f))]));
 const plans=await Promise.all([0,1,2].map(plan));
 for(const [f,h]of Object.entries(originalFiles))assert.equal(sha(fs.readFileSync(f)),h);
 const binary=read(path.join(root,'.extract-runs/qts-meeting-detail-development-20261019/frozen.json')).binary;
 assert.equal(fs.realpathSync(binary),binary,'NATIVE_BINARY_REQUIRED');
 fs.mkdirSync(directory,{mode:0o700});save('profile.json',profile);
 for(let i=0;i<plans.length;i++){save(`stage-${i}-request.json`,plans[i].request);save(`stage-${i}-input.json`,plans[i].input);}
 const immutable=files(directory);
 save('frozen.json',{schema:'inphi-reported-premium-development/1',scope:'Three separate full source units only, not complete Background; empty prior context; no original candidate reuse',maximum_calls:3,request_retries:0,stream_retries:0,settings,binary,binary_sha256:sha(fs.readFileSync(binary)),original_files:originalFiles,
  files:Object.fromEntries(immutable.map(f=>[path.basename(f),sha(fs.readFileSync(f))])),dependencies:Object.fromEntries([...files(path.join(root,'lib')),...files(path.join(root,'scripts'))].map(f=>[path.relative(root,f),sha(fs.readFileSync(f))])),external_dependencies:Object.fromEntries(Object.keys(require.cache).filter(f=>!f.startsWith(root+path.sep)).map(f=>[f,sha(fs.readFileSync(f))])),acceptance:false,publication:false});
 return {directory,frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json'))),requests:plans.map((p,i)=>({stage:i,source_unit_id:p.unit.source_unit_id,bytes:Buffer.byteLength(JSON.stringify(p.request)),sha256:sha(fs.readFileSync(path.join(directory,`stage-${i}-request.json`)))}))};}
function verify(){const f=read(path.join(directory,'frozen.json'));assert.deepEqual(f.settings,settings);assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);
 for(const [p,h]of Object.entries(f.original_files))assert.equal(sha(fs.readFileSync(p)),h,'ORIGINAL_CHANGED');
 for(const [p,h]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(path.join(root,p))),h,'DEPENDENCY_CHANGED:'+p);
 for(const [p,h]of Object.entries(f.external_dependencies))assert.equal(sha(fs.readFileSync(p)),h,'EXTERNAL_DEPENDENCY_CHANGED:'+p);
 for(const [p,h]of Object.entries(f.files))assert.equal(sha(fs.readFileSync(path.join(directory,p))),h,'INPUT_CHANGED');return f;}
async function execute(stage,frozenHash,requestHash){assert([0,1,2].includes(stage));const frozen=verify();assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),frozenHash);
 const request=read(path.join(directory,`stage-${stage}-request.json`));assert.equal(sha(fs.readFileSync(path.join(directory,`stage-${stage}-request.json`))),requestHash);assert.deepEqual((await plan(stage)).request,request);
 if(stage){const review=read(path.join(directory,`stage-${stage-1}-source-review.json`));assert.equal(review.state,'SOURCE_REVIEWED');assert.equal(review.request_sha256,sha(fs.readFileSync(path.join(directory,`stage-${stage-1}-request.json`))));assert.equal(review.response_sha256,sha(fs.readFileSync(path.join(directory,`stage-${stage-1}-response.json`))));}
 save(`stage-${stage}-reservation.json`,{frozen_sha256:frozenHash,request_sha256:requestHash,maximum_calls:1,started_at:new Date().toISOString()});
 const transport=createCodexCliTransport(),journal=createFileCodexCliResponseJournal({directory:path.join(directory,`journal-${stage}`),maxResponseBytes:settings.maxStdoutBytes});let calls=0;
 const provider=createCodexCliModelProvider({...settings,binaryPath:frozen.binary,journal,transport:async options=>{verify();assert.equal(calls++,0);const final=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,final);assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));
  save(`stage-${stage}-invocation.json`,{command:options.command,args,stdin_sha256:sha(options.stdin),stdin_bytes:Buffer.byteLength(options.stdin)});
  try{const result=await transport({...options,args});save(`stage-${stage}-transport.json`,result);return result;}finally{if(fs.existsSync(final))save(`stage-${stage}-native-final.txt`,fs.readFileSync(final,'utf8'));}}});
 try{const response=await provider.complete(request);save(`stage-${stage}-response.json`,response);verify();const {loaded,unit}=source(stage),document=loaded.bundle.package_document;
  const checked=validateRecordedExtractionOutput({request,response,model_run_id:`reported-premium-development:${stage}:${sha(JSON.stringify(response))}`,original_candidates:[],source_units:loaded.bundle.source_units,
   reported_calculation_source:{canonical_bytes:Buffer.from(document.canonical_utf8_base64,'base64'),expected_source:{document_id:unit.document_id,source_unit_id:unit.source_unit_id,canonical_sha256:document.canonical_sha256,selected_background:{start_byte:unit.start_byte,end_byte:unit.end_byte,units:[{source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]}}}});
  save(`stage-${stage}-checked.json`,checked);const result={calls,usage:response.usage,source_review_required:true,acceptance:false,publication:false};save(`stage-${stage}-result.json`,result);return result;
 }catch(error){save(`stage-${stage}-failure.json`,{error:error.message,calls});throw error;}}
module.exports={prepare,plan,verify,execute,directory};
if(require.main===module)Promise.resolve().then(()=>{const [action,stage,frozen,request]=process.argv.slice(2);if(action==='--prepare')return prepare();if(action==='--verify')return verify();if(action==='--execute')return execute(Number(stage),frozen,request);throw Error('UNKNOWN_ACTION');}).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.stack);process.exitCode=1;});
