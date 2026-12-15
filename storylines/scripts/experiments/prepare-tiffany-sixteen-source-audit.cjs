'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const audit=require('../../lib/storylines/phase1c-candidate-source-audit'),runner=require('../../lib/storylines/phase1c-candidate-source-audit-runner');
const {BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE:prior}=require('../../lib/server/ordinary-analysis-profile-resolver');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(x).digest('hex');
async function prepare(){
 const source=path.join(root,'.extract-runs/tiffany-ordinary-role-source-audit-20261019'),destination=source+'-16source-v1';
 assert(!fs.existsSync(destination),'DESTINATION_EXISTS');
 const read=n=>JSON.parse(fs.readFileSync(path.join(source,n))),saved=read('prepared.json'),snapshot=read('snapshot.json');
 assert.equal(saved.error,'SOURCE_AUDIT_BATCH_BOUND_EXCEEDED');assert.equal(sha(fs.readFileSync(path.join(source,'snapshot.json'))),saved.snapshot_sha256);
 const pins={...saved.input_hashes,...Object.fromEntries(['snapshot.json','prepared.json'].map(n=>[path.join(source,n),sha(fs.readFileSync(path.join(source,n)))]))};
 const verify=()=>{for(const [file,hash]of Object.entries(pins))assert.equal(sha(fs.readFileSync(file)),hash);};verify();
 const profile={...structuredClone(prior),limits:{...prior.limits,max_source_units_per_batch:16}};
 const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,profile,target_candidate_ids:snapshot.candidates.map(c=>c.candidate_id),rendered_prompt_byte_count:batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile,batch})});assert.equal(batches.length,1);
 const request={purpose:'candidate-source-audit',contract_version:profile.contract_version,source_audit_profile:profile,prompt:runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,target_scope:'ORIGINAL_CANDIDATE_PROPOSALS',...batches[0]};request.request_digest=modelRequestDigest(request);
 assert.equal(request.source_units.length,13);assert.equal(request.candidates.length,5);
 for(const id of saved.mandatory_role_source_ids)assert(request.source_units.some(u=>u.source_unit_id===id));
 const frozen=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/proposal-origin-ordinary-requests-20261019-v2/tiffany-02/frozen.json')));
 assert.equal(sha(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
 let encoded;const renderer=createCodexCliModelProvider({...frozen.settings,binaryPath:frozen.binary,transport:async o=>{encoded=o.stdin;throw Error('OFFLINE_CAPTURE');}});
 await assert.rejects(renderer.complete(request),/OFFLINE_CAPTURE/);verify();
 fs.mkdirSync(destination,{mode:0o700});saveExclusive(path.join(destination,'request.json'),request);saveExclusive(path.join(destination,'snapshot.json'),snapshot);
 const receipt={...saved,schema:'ordinary-role-source-audit-preparation/2',state:'PREPARED_NOT_DISPATCHED',prior_refusal:path.join(source,'prepared.json'),input_hashes:pins,
  diagnostic_profile:{key:'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',assessment_partition:'DEVELOPMENT',profile,profile_id:contentId('ordinary-analysis-profile',profile),installed_policy:false},
  request_sha256:sha(fs.readFileSync(path.join(destination,'request.json'))),encoded_request_sha256:sha(encoded),encoded_request_bytes:Buffer.byteLength(encoded),request_identity:renderer.describeRequestIdentity(request),settings:frozen.settings,binary:frozen.binary,binary_sha256:frozen.binary_sha256,full_source_passages:13,candidates:5};
 delete receipt.error;saveExclusive(path.join(destination,'prepared.json'),receipt);return {destination,request_sha256:receipt.request_sha256,encoded_request_bytes:receipt.encoded_request_bytes,source_passages:13,candidates:5,provider_calls:0};
}
module.exports={prepare};if(require.main===module)prepare().then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
