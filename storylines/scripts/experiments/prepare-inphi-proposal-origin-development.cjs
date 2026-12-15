'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../../lib/storylines/phase1a-analysis');
const {PROPOSAL_ORIGIN_PROCESS_PROFILE:profile}=require('../../lib/storylines/phase2-proposal-origin-profile');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/inphi-proposal-origin-development-20261019');
const sha=b=>createHash('sha256').update(b).digest('hex');
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const f=path.join(dir,e.name);assert(!e.isSymbolicLink());return e.isDirectory()?files(f):[f];});}
async function prepare(){
 assert(!fs.existsSync(directory),'DESTINATION_EXISTS');
 const sourceDirectory=path.join(root,'.extract-runs/inphi-selected-audit-source-package-20261019');
 const originalFiles=Object.fromEntries(files(sourceDirectory).map(f=>[f,sha(fs.readFileSync(f))]));
 const loaded=loadLocalSourceBundle({directory:sourceDirectory}),unit=loaded.bundle.source_units[33],role=loaded.bundle.source_units[2];
 const input={transaction_id:loaded.bundle.transaction_id,admission_set_id:loaded.bundle.admission_set_id,extraction_profile_id:profile.profile_id,idempotency_key:'inphi-proposal-origin-development/2.9/source33',extraction_prompt_version:'1.3.0',source_bundle_id:loaded.bundle.bundle_id,
  ordered_section:{section_id:'inphi-proposal-origin-source33-subset',document_id:unit.document_id,start_byte:unit.start_byte,end_byte:unit.end_byte,source_unit_ids:[unit.source_unit_id],structural_segments:[]},
  prior_source_evidence:{version:'storylines-phase1a-prior-source-context/1.0.0',sources:[{transaction_id:loaded.bundle.transaction_id,admission_set_id:loaded.bundle.admission_set_id,document_id:role.document_id,source_unit_id:role.source_unit_id,start_byte:role.start_byte,end_byte:role.end_byte,text_sha256:role.text_sha256}]}};
 let request;const provider={provider:'codex-cli',model:'gpt-6-astra',parameters:{},complete:async r=>{assert.equal(r.purpose,'source-unit-extraction');assert(!request);request=r;throw Error('PREPARATION_ONLY');}};
 const engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store:createMemoryPhase1AStore(),provider,extractionProfile:profile}),started=await engine.startStorylineAnalysis(input);await engine.resumeStorylineAnalysis(started.analysis_run_id);
 assert(request);const {paragraph_ref,...sourceValue}=unit;assert.deepEqual(request.source_unit,sourceValue);assert.equal(request.section_context.candidates.length,0);assert.equal(request.section_context.prior_source_evidence.sources.length,1);
 const baseline=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/inphi-reported-premium-development-20261019/frozen.json'))),settings=baseline.settings;
 const identity=createCodexCliModelProvider({...settings,binaryPath:baseline.binary,transport:async()=>{throw Error('NO_CALL');}}).describeRequestIdentity(request);
 for(const[f,h]of Object.entries(originalFiles))assert.equal(sha(fs.readFileSync(f)),h);
 fs.mkdirSync(directory,{mode:0o700});const save=(n,v)=>saveExclusive(path.join(directory,n),v);
 save('request.json',request);save('input.json',input);save('profile.json',profile);save('source-review-input.json',{current:unit,role_context:role,canonical_sha256:loaded.bundle.package_document.canonical_sha256,source_bundle_id:loaded.bundle.bundle_id});
 const frozen={schema:'inphi-proposal-origin-development/1',scope:'One complete source33 extraction with original source2 role context only. Separate prospective 2.9 instruction test, not a retry or replacement of 2.8.',maximum_calls:1,retries:0,provider_calls:0,acceptance:false,publication:false,selected_candidates:0,settings,binary:baseline.binary,binary_sha256:sha(fs.readFileSync(baseline.binary)),original_files:originalFiles,request_identity:identity,
  files:Object.fromEntries(files(directory).map(f=>[path.basename(f),sha(fs.readFileSync(f))])),dependencies:Object.fromEntries([...files(path.join(root,'lib')),...files(path.join(root,'scripts'))].map(f=>[path.relative(root,f),sha(fs.readFileSync(f))]))};
 save('frozen.json',frozen);return{directory,frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json'))),request_sha256:sha(fs.readFileSync(path.join(directory,'request.json'))),request_bytes:Buffer.byteLength(JSON.stringify(request)),provider_calls:0};
}
module.exports={prepare};
if(require.main===module)prepare().then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
