'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createPhase1AAnalysis}=require('../../lib/storylines/phase1a-analysis');
const {createModelProvider,modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {sourceAuditExtractionContext}=require('../../lib/storylines/source-audit-extraction-context');
const audit=require('../../lib/storylines/phase1c-candidate-source-audit'),runner=require('../../lib/storylines/phase1c-candidate-source-audit-runner');
const {BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE:profile}=require('../../lib/server/ordinary-analysis-profile-resolver');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(x).digest('hex');
async function prepare(options={}){
 assert(Object.keys(options).every(key=>key==='case_key'),'UNKNOWN_PREPARATION_OPTION');
 assert(options.case_key===undefined||['qts-profile210-01','qts-profile210-01-prompt14','tiffany-02-prompt14'].includes(options.case_key),'UNKNOWN_PREPARATION_CASE');
 const qts=options.case_key?.startsWith('qts-')||false,prompt14=options.case_key?.endsWith('-prompt14')||false;
 const source=path.join(root,qts?`.extract-runs/proposal-origin-ordinary-requests-20261019-v2-profile210-qts-01${prompt14?'-prompt14':''}/qts-01`:prompt14?'.extract-runs/proposal-origin-ordinary-requests-20261019-v2-tiffany-02-prompt14/tiffany-02':'.extract-runs/proposal-origin-ordinary-requests-20261019-v2/tiffany-02'),destination=path.join(root,`.extract-runs/${qts?'qts-profile210':'tiffany-ordinary'}-role-source-audit-20261019${prompt14?'-prompt14':''}`);
 const selectedProfile=!qts&&prompt14?require('../../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE:profile;
 assert(!fs.existsSync(destination),'DESTINATION_EXISTS');
 const names=['request.json','input.json','response.json','checked.json','frozen.json','source-review-input.json','result.json'];
 const pins=Object.fromEntries(names.map(n=>[path.join(source,n),sha(fs.readFileSync(path.join(source,n)))]));
 const read=n=>JSON.parse(fs.readFileSync(path.join(source,n))),original=read('request.json'),input=read('input.json'),response=read('response.json'),checked=read('checked.json'),frozen=read('frozen.json');
 for(const [file,hash]of Object.entries(frozen.original_files)){assert.equal(sha(fs.readFileSync(file)),hash);pins[file]=hash;}
 for(const [file,hash]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(source,file))),hash);
 const packageFile=Object.keys(frozen.original_files).find(p=>path.basename(p)==='local-source-bundle.json');
 const loaded=loadLocalSourceBundle({directory:path.dirname(packageFile)}),sourceInput=read('source-review-input.json');
 assert.equal(sha(loaded.readCanonicalBytes()),sourceInput.canonical_sha256);
 if(!qts&&!prompt14)assert.equal(checked.candidates.length,5);else assert(checked.candidates.length>0);let replayed=0,empty=0;
 const provider=createModelProvider({provider:'OFFLINE_DIAGNOSTIC_STUB',model:'NO_MODEL',complete:async request=>{
  assert.equal(request.purpose,'source-unit-extraction');
  if(request.sequence_index<original.sequence_index){empty++;return {candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};}
  if(request.sequence_index===original.sequence_index){assert.deepEqual(request,original);replayed++;return structuredClone(response.output);}
  throw Error('DIAGNOSTIC_STOP_AFTER_RECORDED_RESPONSE');
 }});
 const engine=createPhase1AAnalysis({sourceCore:loaded.sourceCore,provider,extractionProfile:original.extraction_profile});
 const started=await engine.startStorylineAnalysis(input);await engine.resumeStorylineAnalysis(started.analysis_run_id);
 const run=engine.store.getRun(started.analysis_run_id),snapshot=engine.store.getSnapshot(run.analysis_snapshot_id);
 assert(snapshot,'PARTIAL_SNAPSHOT_REQUIRED');assert.equal(replayed,1);assert.equal(empty,original.sequence_index);
 assert.equal(snapshot.candidates.length,checked.candidates.length);
 const context=sourceAuditExtractionContext(snapshot);
 const mandatory=original.section_context.prior_source_evidence.sources.map(x=>x.evidence.source_unit_id);
 const mapping=snapshot.candidates.map(candidate=>{const matches=checked.candidates.filter(original=>original.concept_id===candidate.concept_id&&require('node:util').isDeepStrictEqual(original.value,candidate.value)&&require('node:util').isDeepStrictEqual(original.evidence,candidate.evidence));assert.equal(matches.length,1,'EXACT_UNIQUE_REPLAY_CANDIDATE_REQUIRED');const original=matches[0];assert.deepEqual(candidate.field_evidence,original.field_evidence);assert.deepEqual(context(candidate),mandatory);return {original_candidate_id:original.candidate_id,audit_candidate_id:candidate.candidate_id};});
 assert.equal(new Set(mapping.map(row=>row.original_candidate_id)).size,checked.candidates.length);
 for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash);
 fs.mkdirSync(destination,{mode:0o700});saveExclusive(path.join(destination,'snapshot.json'),snapshot);
 const receipt={schema:'ordinary-role-source-audit-preparation/1',scope:qts?'Recorded QTS profile2.10 source28 candidates only. Synthetic empty prefix retained explicitly; no whole-deal coverage claim.':'Five recorded Tiffany source131 candidates only. Synthetic empty prefix retained explicitly; no whole-deal coverage claim.',input_hashes:pins,original_candidate_mapping:mapping,mandatory_role_source_ids:mandatory,simulated_empty_prefix_units:empty,recorded_response_replays:replayed,provider_calls:0,maximum_calls:1,retries:0,selection:false,acceptance:false,publication:false};
 try{
  const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,profile:selectedProfile,target_candidate_ids:snapshot.candidates.map(c=>c.candidate_id),rendered_prompt_byte_count:batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile:selectedProfile,batch})});
  assert.equal(batches.length,1);const request={purpose:'candidate-source-audit',contract_version:selectedProfile.contract_version,source_audit_profile:selectedProfile,prompt:runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,target_scope:'ORIGINAL_CANDIDATE_PROPOSALS',...batches[0]};request.request_digest=modelRequestDigest(request);
  let encoded;const renderer=createCodexCliModelProvider({...frozen.settings,binaryPath:frozen.binary,transport:async options=>{encoded=options.stdin;throw Error('OFFLINE_CAPTURE');}});
  await assert.rejects(renderer.complete(request),/OFFLINE_CAPTURE/);
  for(const id of mandatory)assert(request.source_units.some(u=>u.source_unit_id===id));
  saveExclusive(path.join(destination,'request.json'),request);Object.assign(receipt,{state:'PREPARED_NOT_DISPATCHED',request_sha256:sha(fs.readFileSync(path.join(destination,'request.json'))),encoded_request_sha256:sha(encoded),encoded_request_bytes:Buffer.byteLength(encoded),request_identity:renderer.describeRequestIdentity(request),settings:frozen.settings,binary:frozen.binary,binary_sha256:frozen.binary_sha256});
 }catch(error){receipt.state='PREPARATION_REFUSED';receipt.error=error.message;}
 for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash);
 receipt.snapshot_sha256=sha(fs.readFileSync(path.join(destination,'snapshot.json')));saveExclusive(path.join(destination,'prepared.json'),receipt);return {destination,...receipt};
}
module.exports={prepare};if(require.main===module)prepare().then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
