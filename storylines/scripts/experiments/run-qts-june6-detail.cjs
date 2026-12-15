'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),hash=x=>crypto.createHash('sha256').update(x).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
const {saveExclusive,buildArgs}=require('./run-metsera-output-pilot.cjs');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const directory=path.join(root,'.extract-runs/qts-june6-detail-diagnostic-20261019');
const save=(name,value)=>saveExclusive(path.join(directory,name),value);
const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const f=path.join(dir,e.name);return e.isDirectory()?files(f):[f];});
async function prepare(){
 assert(!fs.existsSync(directory));const pins={},load=f=>{const bytes=fs.readFileSync(f);pins[f]=hash(bytes);return JSON.parse(bytes);};
 const proposal=load(path.join(root,'.extract-runs/qts-june6-meeting-detail-proposal-20261019.json'));
 const basis=load(path.join(root,'.extract-runs/qts-may14-restored-preview-20261019/basis.json')),snapshot=basis.source_origin_snapshot;
 const original=path.join(root,'.extract-runs/qts-extraction-completion-20261019'),loaded=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:original});
 load(path.join(original,'local-source-bundle.json'));
 const profile=require('../../lib/storylines/phase2-meeting-detail-profile').MEETING_DETAIL_PROCESS_PROFILE;
 const unit=proposal.full_current_source_unit;assert.equal(unit.source_unit_id,snapshot.source_units[65].source_unit_id);
 const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../../lib/storylines/phase1a-analysis');
 let request;const store=createMemoryPhase1AStore(),engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,extractionProfile:profile,provider:{provider:'offline',model:'none',complete:async r=>{assert.equal(r.purpose,'source-unit-extraction');assert(!request);request=r;throw Error('PREPARATION_ONLY');}}});
 const run=await engine.startStorylineAnalysis({transaction_id:loaded.bundle.transaction_id,admission_set_id:loaded.bundle.admission_set_id,extraction_profile_id:profile.profile_id,extraction_prompt_version:'1.3.0',source_bundle_id:loaded.bundle.bundle_id,idempotency_key:'qts-june6-negotiation-update-diagnostic/1',ordered_section:{section_id:'qts-june6-negotiation-update',document_id:unit.document_id,start_byte:unit.start_byte,end_byte:unit.end_byte,source_unit_ids:[unit.source_unit_id],structural_segments:[]}});
 await engine.resumeStorylineAnalysis(run.analysis_run_id);assert(request);assert.equal(request.source_unit.text,unit.text);
 const {digest,...template}=request.prompt_template;
 template.text+=' This is a bounded diagnostic addition, not complete extraction of the source unit. Return at most one process.material_event with occurrence_scope MEETING_DETAIL, solely for the Board receiving the update on the status of merger agreement negotiations with Blackstone. Use an exact SOURCE_ANCHOR quotation of the Board meeting opening sentence for meeting_reference. The full current source remains evidence. The presenter and specific negotiation terms are not disclosed: do not invent them or a decision, recommendation or agreed condition. Do not output meeting, attendance, financial-analysis or other candidates. If this detail is unsupported return no candidates and PARTIAL coverage. Coverage is only this specified detail, never complete source-unit or deal coverage.';
 request={...request,prompt_template:{...template,digest:contentId('prompt-template',template)}};delete request.request_digest;
 request.request_digest=require('../../lib/storylines/phase1a-model-provider').modelRequestDigest(request);
 const settings={model:'gpt-6-astra',reasoningEffort:'medium',timeoutMs:900000,maxInputBytes:262144,maxStdoutBytes:1048576,maxStderrBytes:131072},binary=load(path.join(original,'prepared.json')).binary;
 const packet={schema:'same-source-meeting-detail-diagnostic/1',snapshot,request,analysis_run_id:contentId('analysis-run',{kind:'BOUNDED_DIAGNOSTIC',request_digest:request.request_digest}),settings,binary,binary_sha256:hash(fs.readFileSync(binary)),maximum_calls:1,retries:0,provider_calls:0};
 fs.mkdirSync(directory,{mode:0o700});save('packet.json',packet);
 const runtime=path.join(directory,'runtime');fs.mkdirSync(runtime,{mode:0o700});for(const dir of ['lib','scripts'])fs.cpSync(path.join(root,dir),path.join(runtime,dir),{recursive:true});
 const shared=require.resolve('@precedent-machine/shared-source-core');fs.mkdirSync(path.join(runtime,'node_modules/@precedent-machine'),{recursive:true});fs.cpSync(path.dirname(shared),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
 const dependencies=Object.fromEntries(files(runtime).map(f=>[path.relative(runtime,f),hash(fs.readFileSync(f))]));
 for(const [f,h]of Object.entries(pins))assert.equal(hash(fs.readFileSync(f)),h);
 save('prepared.json',{packet_sha256:hash(fs.readFileSync(path.join(directory,'packet.json'))),source_files:pins,dependencies,maximum_calls:1,retries:0});
 return {directory,prepared_sha256:hash(fs.readFileSync(path.join(directory,'prepared.json'))),request_bytes:Buffer.byteLength(JSON.stringify(request)),provider_calls:0};
}
async function execute(expected){
 const receiptFile=path.join(directory,'prepared.json'),receipt=read(receiptFile),packet=read(path.join(directory,'packet.json')),runtime=path.join(directory,'runtime');
 const verify=()=>{assert.equal(hash(fs.readFileSync(receiptFile)),expected);assert.equal(hash(fs.readFileSync(path.join(directory,'packet.json'))),receipt.packet_sha256);assert.equal(hash(fs.readFileSync(packet.binary)),packet.binary_sha256);for(const [f,h]of Object.entries(receipt.source_files))assert.equal(hash(fs.readFileSync(f)),h);for(const [f,h]of Object.entries(receipt.dependencies))assert.equal(hash(fs.readFileSync(path.join(runtime,f))),h);};verify();assert.equal(packet.maximum_calls,1);assert.equal(packet.retries,0);
 save('reservation.json',{prepared_sha256:expected,started_at:new Date().toISOString(),maximum_calls:1,retries:0});
 const providerModule=require(path.join(runtime,'lib/storylines/codex-cli-model-provider')),transport=providerModule.createCodexCliTransport();let calls=0;
 const journal=require(path.join(runtime,'lib/storylines/codex-cli-response-journal')).createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:packet.settings.maxStdoutBytes});
 const provider=providerModule.createCodexCliModelProvider({...packet.settings,binaryPath:packet.binary,journal,transport:async options=>{
  verify();assert.equal(calls++,0);const final=options.args[options.args.indexOf('--output-last-message')+1],args=buildArgs(options.cwd,final);assert(args.some(x=>x.includes('request_max_retries=0,stream_max_retries=0')));save('request.txt',options.stdin);save('invocation.json',{args,stdin_sha256:hash(options.stdin)});
  try{const result=await transport({...options,args});save('transport.json',result);return result;}catch(e){save('transport-failure.json',{error:e.message,transport:e.transportResult||null});throw e;}finally{if(fs.existsSync(final))save('native-final.txt',fs.readFileSync(final,'utf8'));}
 }});
 const started=Date.now();try{
  const response=await provider.complete(packet.request);save('response.json',response);verify();
  const analysis=require(path.join(runtime,'lib/storylines/phase1a-analysis'));
  const model=analysis.createCompletedModelRunRecord({analysis_run_id:packet.analysis_run_id,purpose:packet.request.purpose,request:packet.request,response,prompt_template_digest:packet.request.prompt_template.digest,extraction_profile_version:packet.request.extraction_profile.version,source_unit_digest:packet.request.source_unit.text_sha256,started_at_ms:started,completed_at_ms:Date.now()});save('measured-model-run.json',model);
  const validated=analysis.validateRecordedExtractionOutput({request:packet.request,response,model_run_id:model.model_run_id,original_candidates:packet.snapshot.candidates,source_units:packet.snapshot.source_units});save('ordinary-validation.json',validated);
  assert.equal(validated.candidates.length,1);const candidate=validated.candidates[0];assert.equal(candidate.concept_id,'process.material_event');assert.equal(candidate.value.occurrence_scope,'MEETING_DETAIL');assert.equal(candidate.disposition,'resolved');assert.deepEqual(candidate.value.related_event_references,[]);
  const occurrence_id=contentId('recorded-diagnostic-occurrence',{model_run_id:model.model_run_id,candidate_id:candidate.candidate_id}),revision={candidate_id:candidate.candidate_id,revision_id:analysis.createRevisionId(candidate,occurrence_id),occurrence_id,proposed_value:candidate.value,review_state:'PROPOSED',disposition:'resolved'};
  const body={analysis_run_id:packet.analysis_run_id,extraction_profile:packet.request.extraction_profile,source_units:packet.snapshot.source_units,model_runs:[model],candidates:[candidate],revisions:[revision],unresolved_references:[]},model_snapshot={analysis_snapshot_id:contentId('analysis-snapshot',body),...body};save('model-snapshot.json',model_snapshot);
  const addition=require(path.join(runtime,'lib/server/draft-meeting-detail-addition')).prepareDraftMeetingDetailAddition({snapshot:packet.snapshot,model_snapshot,request:packet.request,response,candidate_id:candidate.candidate_id});save('draft-addition.json',addition);verify();
  const result={state:'DRAFT_REQUIRES_SOURCE_REVIEW',correction_id:addition.correction_id,calls,elapsed_ms:Date.now()-started,usage:response.usage,selection:false,acceptance:false,publication:false};save('result.json',result);return result;
 }catch(e){save('failure.json',{error:e.message,calls,elapsed_ms:Date.now()-started});throw e;}
}
module.exports={prepare,execute};
if(require.main===module)(process.argv[2]==='--prepare'?prepare():execute(process.argv[3])).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.stack);process.exitCode=1;});
