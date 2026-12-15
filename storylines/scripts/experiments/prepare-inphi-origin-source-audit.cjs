'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis'),audit=require('../../lib/storylines/phase1c-candidate-source-audit'),runner=require('../../lib/storylines/phase1c-candidate-source-audit-runner');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),source=path.join(root,'.extract-runs/inphi-proposal-origin-development-20261019'),destination=path.join(root,'.extract-runs/inphi-proposal-origin-source-audit-20261019');
const sha=b=>createHash('sha256').update(b).digest('hex'),read=n=>JSON.parse(fs.readFileSync(path.join(source,n)));
async function prepare(){
 assert(!fs.existsSync(destination));const names=['request.json','response.json','offline-checked.json','offline-replay-receipt.json','source-review-input.json','source-review.json','comparison-limit.json','failure.json','frozen.json'];
 const inputs=Object.fromEntries(names.map(n=>[path.join(source,n),sha(fs.readFileSync(path.join(source,n)))]));
 const original=read('frozen.json'),checked=read('offline-checked.json'),sources=read('source-review-input.json'),profile=read('profile.json');
 const units=[sources.role_context,sources.current],manifest={schema:'diagnostic-source-audit-inventory/1',units:units.map((u,sequence_index)=>({...u,sequence_index})),scope:'Only current source33 was extracted. Source2 supplies roles, not additional extraction coverage.'};
 manifest.section_manifest_id=contentId('diagnostic-source-audit-inventory',manifest);
 const body={status:'DIAGNOSTIC_ONLY',extraction_profile:profile,section_manifest:manifest,source_units:units,candidates:checked.candidates,unresolved_references:checked.unresolved_references,whole_background_complete:false,selected_candidates:0};
 const snapshot={...body,analysis_snapshot_id:contentId('analysis-snapshot',body)},auditProfile=audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
 const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,profile:auditProfile,target_candidate_ids:checked.candidates.map(c=>c.candidate_id),rendered_prompt_byte_count:batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile:auditProfile,batch})});
 assert.equal(batches.length,1);const batch=batches[0];assert.deepEqual(new Set(batch.source_units.map(u=>u.source_unit_id)),new Set(units.map(u=>u.source_unit_id)));assert.equal(batch.candidates.length,4);
 const request={purpose:'candidate-source-audit',contract_version:auditProfile.contract_version,source_audit_profile:auditProfile,prompt:runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,target_scope:'ORIGINAL_CANDIDATE_PROPOSALS',...batch};request.request_digest=modelRequestDigest(request);
 let encoded;const provider=createCodexCliModelProvider({...original.settings,binaryPath:original.binary,transport:async o=>{encoded=o.stdin;throw Error('OFFLINE_CAPTURE');}});await assert.rejects(provider.complete(request),/OFFLINE_CAPTURE/);assert(encoded.includes(sources.current.text));assert(encoded.includes(sources.role_context.text));assert(encoded.includes('target or its representative as position_owner'));
 for(const[f,h]of Object.entries(inputs))assert.equal(sha(fs.readFileSync(f)),h);
 fs.mkdirSync(destination,{mode:0o700});const save=(n,v)=>saveExclusive(path.join(destination,n),v);save('snapshot.json',snapshot);save('request.json',request);
 save('prepared.json',{schema:'origin-source-audit-preparation/1',scope:'Four fresh2.9 candidates only, complete source33 plus source2 role context; no whole-deal coverage claim.',input_hashes:inputs,files:Object.fromEntries(['snapshot.json','request.json'].map(n=>[n,sha(fs.readFileSync(path.join(destination,n)))])),request_identity:provider.describeRequestIdentity(request),encoded_request_sha256:sha(encoded),encoded_request_bytes:Buffer.byteLength(encoded),settings:original.settings,binary:original.binary,binary_sha256:original.binary_sha256,maximum_calls:1,retries:0,provider_calls:0,selection:false,acceptance:false,publication:false});
 return{destination,request_sha256:sha(fs.readFileSync(path.join(destination,'request.json'))),prepared_sha256:sha(fs.readFileSync(path.join(destination,'prepared.json'))),encoded_bytes:Buffer.byteLength(encoded)};
}
module.exports={prepare};if(require.main===module)prepare().then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
