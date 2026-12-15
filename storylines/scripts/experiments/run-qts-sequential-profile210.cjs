'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createPhase1AAnalysis}=require('../../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {verifyOrdinaryRoleSourceSelection}=require('../../lib/storylines/ordinary-role-source-selection');
const {createModelProvider}=require('../../lib/storylines/phase1a-model-provider');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {REPORTED_OCCURRENCE_PROCESS_PROFILE:profile}=require('../../lib/storylines/phase2-reported-occurrence-profile');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(x).digest('hex');
function assertDiagnosticControls(f,input){
 assert(['qts-sequential-source-diagnostic-freeze/1','qts-sequential-source-diagnostic-freeze/2'].includes(f.schema));
 assert.equal(f.maximum_calls,2);assert.equal(f.retries,0);assert.deepEqual(f.sequence_indices,[40,41]);
 if(f.schema==='qts-sequential-source-diagnostic-freeze/2'){
  assert.deepEqual(f.candidate_proof_processing,{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'});
  assert.deepEqual(input.candidate_proof_processing,f.candidate_proof_processing);
 }else{assert(!Object.hasOwn(input,'candidate_proof_processing'));assert(!Object.hasOwn(f,'candidate_proof_processing'));}
}
async function execute(directory,frozenHash){
 directory=fs.realpathSync(directory);const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n))),save=(n,v)=>saveExclusive(path.join(directory,n),v),f=read('frozen.json');
 assert(['qts-sequential-source-diagnostic-freeze/1','qts-sequential-source-diagnostic-freeze/2'].includes(f.schema));assert.equal(f.maximum_calls,2);assert.equal(f.retries,0);
 const verify=()=>{assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),frozenHash);for(const [p,h]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(path.join(root,p))),h,p);for(const [p,h]of Object.entries(f.external_dependencies))assert.equal(sha(fs.readFileSync(p)),h,p);for(const [p,h]of Object.entries(f.files))assert.equal(sha(fs.readFileSync(path.join(directory,p))),h,p);assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);assert.equal(fs.realpathSync(f.binary),f.binary);};
 verify();const loaded=loadLocalSourceBundle({directory:f.source_directory}),input=read('input.json');
 assertDiagnosticControls(f,input);
 assert.equal(loaded.bundle.bundle_id,input.source_bundle_id);assert.equal(sha(loaded.readCanonicalBytes()),f.canonical_sha256);
 verifyOrdinaryRoleSourceSelection({directory:f.source_directory,extractionProfile:profile,extractionPromptVersion:'1.4.0',assessmentPartition:'DEVELOPMENT',selection:read('role-selection.json').binding});
 assert.deepEqual(f.sequence_indices,[40,41]);assert.deepEqual(f.source_unit_ids,f.sequence_indices.map(i=>loaded.bundle.ordered_section.source_unit_ids[i]));
 save('execution-reservation.json',{frozen_sha256:frozenHash,maximum_calls:2,retries:0,started_at:new Date().toISOString()});
 const store=createFilePhase1AStore({directory:path.join(directory,'diagnostic-analysis')});
 let active=null,calls=0,engine,runId;
 const transport=createCodexCliTransport();
 const native=createCodexCliModelProvider({...f.settings,binaryPath:f.binary,journal:createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:f.settings.maxStdoutBytes}),transport:async options=>{
  verify();assert(active);assert.equal(calls,active.index-40);assert(calls<2);
  const final=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,final);
  assert(args.includes(f.settings.model));assert(args.includes(`model_reasoning_effort="${f.settings.reasoningEffort}"`));assert(args.some(x=>x.includes('request_max_retries=0,stream_max_retries=0')));
  assert.equal(sha(options.stdin),active.encoded_sha256);calls++;
  save(`${active.index}-invocation.json`,{command:options.command,args,stdin_sha256:sha(options.stdin),stdin_bytes:Buffer.byteLength(options.stdin)});
  try{const result=await transport({...options,args});save(`${active.index}-transport.json`,result);return result;}finally{if(fs.existsSync(final))save(`${active.index}-native-final.txt`,fs.readFileSync(final,'utf8'));}
 }});
 const empty=createModelProvider({provider:'OFFLINE_CAPTURE',model:'NO_MODEL',complete:async()=>({candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}})});
 const provider={...native,complete:async request=>{
  assert.equal(request.purpose,'source-unit-extraction');const i=request.sequence_index;
  if(i<40)return empty.complete(request);
  if(i>41)throw Error('LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');
  verify();assert.equal(i,40+calls);assert.equal(request.source_unit.source_unit_id,f.source_unit_ids[i-40]);
  if(i===40)assert.deepEqual(request,read('first-request.json'));
  else {const first=store.getRun(runId).unit_results[f.source_unit_ids[0]];assert(first,'FIRST_RESULT_NOT_VALIDATED');
   if(f.schema==='qts-sequential-source-diagnostic-freeze/2'){
    assert.deepEqual(first.candidate_proof_processing,f.candidate_proof_processing);
    const held=new Set(first.candidates.filter(c=>c.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:')).map(c=>c.candidate_id));
    assert(!request.section_context.candidates.some(c=>held.has(c.candidate_id)),'HELD_PROOF_DELIVERED');
   }
   save('40-validated-result.json',first);}
  let encoded;const renderer=createCodexCliModelProvider({...f.settings,binaryPath:f.binary,transport:async invocation=>{encoded=invocation.stdin;throw Error('RENDER_ONLY');}});
  await assert.rejects(renderer.complete(request),/RENDER_ONLY/);
  save(`${i}-request.json`,request);save(`${i}-request-pin.json`,{request_sha256:sha(fs.readFileSync(path.join(directory,`${i}-request.json`))),encoded_sha256:sha(encoded),encoded_bytes:Buffer.byteLength(encoded),identity:renderer.describeRequestIdentity(request)});
  active={index:i,encoded_sha256:sha(encoded)};
  save(`${i}-reservation.json`,{sequence_index:i,source_unit_id:request.source_unit.source_unit_id,request_sha256:sha(fs.readFileSync(path.join(directory,`${i}-request.json`))),maximum_calls:1,retries:0});
  const response=await native.complete(request);save(`${i}-response.json`,response);active=null;return response;
 }};
 engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,provider,extractionProfile:profile});
 try{
  const started=await engine.startStorylineAnalysis(input);runId=started.analysis_run_id;const status=await engine.resumeStorylineAnalysis(runId),run=store.getRun(runId);
  const complete=f.source_unit_ids.every(id=>run.unit_results[id]);
  if(complete){assert.equal(calls,2);assert.equal(run.failure?.message,'LOCAL_RUN_PAUSED_BEFORE_NEXT_CALL');assert.equal(run.completed_source_unit_ids.length,42);save('41-validated-result.json',run.unit_results[f.source_unit_ids[1]]);}
  const result={state:complete?'TWO_STEPS_VALIDATED_DIAGNOSTIC_PAUSED':'RETAINED_FAILURE',calls,status,analysis_run_id:runId,failure:run.failure,empty_prefix_units:40,full_deal_complete:false,source_review_required:true,acceptance:false,publication:false};save('result.json',result);return result;
 }catch(error){save('failure.json',{error:error.message,calls,analysis_run_id:runId||null});throw error;}
}
module.exports={execute,assertDiagnosticControls};
if(require.main===module){assert.equal(process.argv[2],'execute','EXPLICIT_EXECUTION_MODE_REQUIRED');execute(process.argv[3],process.argv[4]).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});}
