'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createPhase1AAnalysis}=require('../../lib/storylines/phase1a-analysis');
const {createModelProvider}=require('../../lib/storylines/phase1a-model-provider');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {deriveOrdinaryRoleSourceSelection}=require('../../lib/storylines/ordinary-role-source-selection');
const {REPORTED_OCCURRENCE_PROCESS_PROFILE:profile}=require('../../lib/storylines/phase2-reported-occurrence-profile');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(x).digest('hex');
const cases=[
 {key:'qts-may13',deal:'qts',target:'source-unit:e10f21440e8085fcb203686991799f782050b7a6121f4a0a1cc088aba8e76f61',scope:['source-unit:013ae3c8f2ba93e9c74719e8bd1cca48ccac7a2cbe520a51d115626d52bb708b','source-unit:e10f21440e8085fcb203686991799f782050b7a6121f4a0a1cc088aba8e76f61']},
 {key:'tiffany-nov24',deal:'tiffany',target:'source-unit:a13e70d5ffc65957b4702d671652fa5279f0032009507a3c56c0887d10c1289b',scope:['source-unit:a76fe7839aa1ecf1ac31338760f7a45cd2157bc5c46114c4e7e96f8b3d0b96e2','source-unit:4ca1c16bbde9325a2aa2d3717b89cd46bcda658e3813f35f246830cf58a3a2b6','source-unit:77404119aaa2e5e7459137fabe5acb743dfe807039d4f5db9f76013134b583aa','source-unit:a13e70d5ffc65957b4702d671652fa5279f0032009507a3c56c0887d10c1289b']},
 {key:'kcs-may21',deal:'kcs',target:'source-unit:8869e3c149574a6b1284ccbd020d078e4e74197afcd6a94e0267368861d964ef',scope:['source-unit:a83385e8d2f3e5a3b5dfc6b691eec5d165824d8435c3638773d8a47acd3f8ed2','source-unit:8869e3c149574a6b1284ccbd020d078e4e74197afcd6a94e0267368861d964ef']}
];
async function capture(c,settings,{candidateProofProcessing}={}){
 const directory=path.join(root,`.extract-runs/${c.deal}-selected-audit-source-package-20261019`);
 const loaded=loadLocalSourceBundle({directory}),b=loaded.bundle,bytes=loaded.readCanonicalBytes();
 const index=b.ordered_section.source_unit_ids.indexOf(c.target);assert(index>=0);
 for(const id of c.scope)assert(b.ordered_section.source_unit_ids.includes(id));
 const selection=deriveOrdinaryRoleSourceSelection({directory,extractionProfile:profile,extractionPromptVersion:'1.4.0',assessmentPartition:'DEVELOPMENT',selectionVersion:'ordinary-role-source-selection/2'});
 const input={transaction_id:b.transaction_id,admission_set_id:b.admission_set_id,extraction_prompt_version:'1.4.0',ordered_section:b.ordered_section,extraction_profile_id:profile.profile_id,source_bundle_id:b.bundle_id,idempotency_key:`CONTINUATION_210_14_EMPTY_PREFIX_${c.key}`,...(selection.binding.persistent_source_evidence?{persistent_source_evidence:selection.binding.persistent_source_evidence}:{})};
 if(candidateProofProcessing!==undefined)input.candidate_proof_processing=structuredClone(candidateProofProcessing);
 let request,count=0;
 const provider=createModelProvider({provider:'OFFLINE_CAPTURE',model:'NO_MODEL',complete:async r=>{
  assert.equal(r.purpose,'source-unit-extraction');
  if(r.sequence_index===index){request=r;throw Error('CAPTURE_ONLY');}
  assert(r.sequence_index<index);count++;
  return {candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};
 }});
 const engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,provider,extractionProfile:profile});
 const started=await engine.startStorylineAnalysis(input);await engine.resumeStorylineAnalysis(started.analysis_run_id);
 assert(request);assert.equal(count,index);assert.equal(request.source_unit.source_unit_id,c.target);
 const delivered=request.section_context.prior_source_evidence?.sources||[];
 for(const row of delivered){const u=b.source_units.find(u=>u.source_unit_id===row.evidence.source_unit_id);assert(u);assert.equal(row.evidence.quotation,u.text);assert(b.ordered_section.source_unit_ids.indexOf(u.source_unit_id)<index);}
 let encoded;
 const renderer=createCodexCliModelProvider({...settings.settings,binaryPath:settings.binary,transport:async invocation=>{encoded=invocation.stdin;throw Error('RENDER_ONLY');}});
 await assert.rejects(renderer.complete(request),/RENDER_ONLY/);
 return {request,input,encoded,selection,bundle:b,canonical:bytes,index,identity:renderer.describeRequestIdentity(request),scope:b.source_units.filter(u=>c.scope.includes(u.source_unit_id))};
}
async function main(){
 const destination=path.join(root,'.extract-runs/continuation-profile210-prompt14-preparation-20261019');assert(!fs.existsSync(destination));
 const baselineFile=path.join(root,'.extract-runs/inphi-proposal-origin-development-20261019/frozen.json');
 const settings=JSON.parse(fs.readFileSync(baselineFile));fs.mkdirSync(destination,{mode:0o700});const rows=[];
 for(const c of cases){
  const a=await capture(c,settings),b=await capture(c,settings);
  assert.deepEqual(a.request,b.request);assert.deepEqual(a.input,b.input);assert.equal(a.encoded,b.encoded);assert.deepEqual(a.selection,b.selection);assert.equal(sha(a.canonical),sha(b.canonical));
  const d=path.join(destination,c.key);fs.mkdirSync(d,{mode:0o700});
  for(const [name,value] of Object.entries({'request.json':a.request,'input.json':a.input,'role-selection.json':a.selection,'source-bundle.json':a.bundle,'source-only-scope.json':{source_bundle_id:a.bundle.bundle_id,ordered_section:a.bundle.ordered_section,units:a.scope},'encoded-request-check.json':{bytes:Buffer.byteLength(a.encoded),sha256:sha(a.encoded),identity:a.identity}}))saveExclusive(path.join(d,name),value);
  fs.writeFileSync(path.join(d,'canonical.bin'),a.canonical,{flag:'wx',mode:0o600});
  const delivered=a.request.section_context.prior_source_evidence?.sources||[];
  const row={case_key:c.key,source_bundle_id:a.bundle.bundle_id,current_source_index:a.index,current_source_unit_id:c.target,full_background_sha256:sha(JSON.stringify(a.bundle.ordered_section)),canonical_sha256:sha(a.canonical),request_sha256:sha(fs.readFileSync(path.join(d,'request.json'))),encoded_bytes:Buffer.byteLength(a.encoded),encoded_sha256:sha(a.encoded),simulated_empty_prefix_units:a.index,scope_delivery:c.scope.map(id=>({source_unit_id:id,current:id===c.target,automatic_prior_role_delivery:delivered.some(r=>r.evidence.source_unit_id===id)})),clean_reconstruction_equal:true};
  saveExclusive(path.join(d,'isolation-receipt.json'),{schema:'continuation-request-isolation/1',...row,expected_answers_read:false,old_outputs_read:false,manual_context:false,provider_calls:0,limitation:'EMPTY_PREFIX_NO_CHECKED_PRIOR_CANDIDATES_OR_REFERENCES'});rows.push(row);
 }
 saveExclusive(path.join(destination,'prepared.json'),{schema:'continuation-source-only-preparation/1',state:'PREPARED_NOT_DISPATCHED',extraction_profile:profile,extraction_prompt_version:'1.4.0',role_selection_version:'ordinary-role-source-selection/2',assessment_partition:'DEVELOPMENT',settings_source:baselineFile,settings_sha256:sha(fs.readFileSync(baselineFile)),provider_calls:0,selection:false,acceptance:false,publication:false,limitation:'Empty prior results cannot test use of populated prior meeting/proposal references. Missing automatic context is retained, never supplied manually.',cases:rows});
 console.log(JSON.stringify({destination,cases:rows},null,2));
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={capture,cases};
