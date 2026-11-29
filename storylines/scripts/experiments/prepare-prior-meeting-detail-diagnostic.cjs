'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {modelRequestDigest,createModelProvider}=require('../../lib/storylines/phase1a-model-provider');
const {createPhase1AAnalysis,createFilePhase1AStore,verifyQuotation}=require('../../lib/storylines/phase1a-analysis');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {MEETING_DETAIL_PROCESS_PROFILE:profile}=require('../../lib/storylines/phase2-meeting-detail-profile');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),root=path.resolve(__dirname,'../..');
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const f=path.join(dir,e.name);return e.isDirectory()?files(f):[f];});}
async function prepare(configFile,destination){
 assert(!fs.existsSync(destination));const pins={},read=file=>{const bytes=fs.readFileSync(file);pins[path.resolve(file)]=sha(bytes);return JSON.parse(bytes);};
 const config=read(configFile),basis=read(config.basis_file),snapshot=basis.source_origin_snapshot;
 const {analysis_snapshot_id,...body}=snapshot;assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',body));
 const bundle=loadLocalSourceBundle({directory:path.resolve(config.source_directory)}),store=createFilePhase1AStore({directory:path.resolve(config.source_directory,'analysis'),readOnly:true});
 const run=store.getRun(snapshot.analysis_run_id);assert(run&&run.status!=='running');
 for(const file of files(path.join(config.source_directory,'analysis')))pins[path.resolve(file)]=sha(fs.readFileSync(file));
 pins[path.resolve(config.source_directory,'local-source-bundle.json')]=sha(fs.readFileSync(path.join(config.source_directory,'local-source-bundle.json')));
 let calls=0;const provider=createModelProvider({provider:'offline-preparation',model:'none',complete:async()=>{calls++;throw Error('NO_PROVIDER_CALLS');}});
 const analysis=createPhase1AAnalysis({sourceCore:bundle.sourceCore,store,provider,extractionProfile:run.extraction_profile});
 const predecessor=await analysis.preparePriorSourceWindowDiagnostic({analysisRunId:run.analysis_run_id,sequenceIndex:config.sequence_index,
  priorSourceWindow:{version:'1.0.0',max_prior_units:3,max_window_bytes:65536}});assert.equal(calls,0);
 const owner=snapshot.candidates.find(c=>c.candidate_id===config.meeting_candidate_id);assert(owner);
 const ownerIndex=snapshot.source_units.findIndex(u=>u.source_unit_id===owner.source_unit_id),unit=snapshot.source_units[config.sequence_index];
 assert(ownerIndex>=0&&ownerIndex<config.sequence_index);
 for(const field of ['source_unit_id','document_id','text','text_sha256','start_byte','end_byte'])assert.deepEqual(predecessor.request.source_unit[field],unit[field]);
 const item={kind:'candidate',sequence_index:ownerIndex,candidate_id:owner.candidate_id,concept_id:owner.concept_id,value:owner.value,
  source_unit_id:owner.source_unit_id,evidence_span_id:owner.evidence.evidence_span_id,quotation:owner.evidence.quotation,evidence:owner.evidence,
  field_evidence:owner.field_evidence||{},supporting_evidence:owner.supporting_evidence||[]};
 const adjacent=predecessor.request.section_context.adjacent_source_evidence;assert(adjacent);
 const contextBody={candidates:[item],unresolved_references:[],adjacent_source_evidence:adjacent,
  delivery_summary:{state:'DEGRADED',scope:'One explicitly selected prior meeting only; not complete earlier context',omitted_candidate_count:snapshot.candidates.filter(c=>snapshot.source_units.findIndex(u=>u.source_unit_id===c.source_unit_id)<config.sequence_index&&c.candidate_id!==owner.candidate_id).length}};
 const context={context_checkpoint_id:contentId('diagnostic-context-checkpoint',contextBody),...contextBody};
 const template={...predecessor.request.prompt_template};delete template.digest;
 template.text+=' This is a separate bounded diagnostic, not a complete source-unit extraction. Return exactly one process.material_event MEETING_DETAIL only if the current passage discloses a material discussion at the supplied earlier meeting. Preserve the complete current passage but do not add its separate later-week activity to that meeting. Use the supplied original meeting candidate identity unchanged. Do not treat its older extraction profile as a new producer. If support is insufficient, return no candidates and state PARTIAL coverage. Do not invent a decision or Board attribution.';
 const request={...predecessor.request,extraction_profile:profile,section_context:context,
  preceding_context_checkpoint:context.context_checkpoint_id,prompt_template:{...template,digest:contentId('prompt-template',template)}};
 delete request.request_digest;request.request_digest=modelRequestDigest(request);
 const binding={original_candidate_id:owner.candidate_id,target_candidate_id:owner.candidate_id,original_value:owner.value,target_value:owner.value,
  explanation:'Exact unchanged original meeting is supplied with the full preceding passage and intervening page-break units.'};
 require('../../lib/server/draft-prior-meeting-owner').verifyDraftPriorMeetingOwner({snapshot,model_snapshot:snapshot,request,
  reference:{kind:'PRIOR_CONTEXT',concept_id:'meeting.occurrence',candidate_id:owner.candidate_id,evidence_span_id:owner.evidence.evidence_span_id},binding,unit});
 assert(Buffer.byteLength(JSON.stringify(request))<=profile.limits.max_extraction_request_bytes);
 const preparedOriginal=read(config.original_prepared_file),settings={model:'gpt-6-astra',reasoningEffort:'medium',timeoutMs:900000,maxInputBytes:262144,maxStdoutBytes:1048576,maxStderrBytes:131072};
 const binary=preparedOriginal.binary,binary_sha256=sha(fs.readFileSync(binary));
 const description=require('../../lib/storylines/codex-cli-model-provider').createCodexCliModelProvider({...settings,binaryPath:binary}).describeRequestIdentity(request);
 const packet={schema:'recorded-prior-meeting-detail-diagnostic/1',analysis_run_id:contentId('analysis-run',{kind:'RECORDED_DIAGNOSTIC',analysis_snapshot_id,request_digest:request.request_digest}),
  snapshot,predecessor_diagnostic:predecessor,request,prior_owner_binding:binding,settings,binary,binary_sha256,
  request_identity:description,ordinary_success_expected:false,source_review_required:true,maximum_calls:1,retries:0,provider_calls:0,acceptance:false,publication:false};
 for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash);
 fs.mkdirSync(destination,{mode:0o700});saveExclusive(path.join(destination,'packet.json'),packet);
 const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime,{mode:0o700});
 for(const dir of ['lib','scripts'])fs.cpSync(path.join(root,dir),path.join(runtime,dir),{recursive:true});
 const shared=require.resolve('@precedent-machine/shared-source-core');fs.mkdirSync(path.join(runtime,'node_modules/@precedent-machine'),{recursive:true});
 fs.cpSync(path.dirname(shared),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
 const dependencies=Object.fromEntries(files(runtime).map(f=>[path.relative(runtime,f),sha(fs.readFileSync(f))]));
 const receipt={schema:'recorded-prior-meeting-detail-preparation/1',packet_sha256:sha(fs.readFileSync(path.join(destination,'packet.json'))),
  request_sha256:sha(JSON.stringify(request)),source_files:pins,dependencies,maximum_calls:1,retries:0,provider_calls:0};
 saveExclusive(path.join(destination,'prepared.json'),receipt);
 for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash);
 return {destination,request_bytes:Buffer.byteLength(JSON.stringify(request)),request_digest:request.request_digest,prepared_sha256:sha(fs.readFileSync(path.join(destination,'prepared.json'))),provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare(...process.argv.slice(2)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
