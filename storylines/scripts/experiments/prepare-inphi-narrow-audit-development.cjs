'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const audit=require('../../lib/storylines/phase1c-candidate-source-audit');
const {candidateSourceAuditRenderedPromptByteCount}=require('../../lib/storylines/phase1c-candidate-source-audit-runner');
const root=path.resolve(__dirname,'../..');
const source='.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI';
const destination='.extract-runs/inphi-narrow-audit-development-20261018';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function prepare(){
  const store=createFilePhase1AStore({directory:path.join(root,source,'analysis'),readOnly:true});
  const saved=JSON.parse(fs.readFileSync(path.join(root,source,'analysis/candidate-source-audit.json')));
  const oldRun=Object.values(saved.runs)[0],failed=Object.values(saved.model_runs)[0];
  assert.equal(failed.status,'FAILED');assert.equal(oldRun.completed_batch_ids.length,0);
  const snapshot=store.getSnapshot(oldRun.base_analysis_snapshot_id);
  const profile=structuredClone(oldRun.profile);profile.limits.max_candidates_per_batch=8;
  const size=batch=>candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile,batch});
  const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,
    target_candidate_ids:snapshot.candidates.map(row=>row.candidate_id),profile,rendered_prompt_byte_count:size});
  const batch=batches[0];assert.equal(batch.candidates.length,8);
  const request={purpose:'candidate-source-audit',contract_version:profile.contract_version,
    source_audit_profile:profile,prompt:structuredClone(oldRun.prompt),base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
    base_analysis_snapshot_digest:oldRun.base_analysis_snapshot_digest,target_scope:oldRun.target_scope,...structuredClone(batch)};
  request.request_digest=modelRequestDigest(request);
  const ids=batches.flatMap(row=>row.target_candidate_ids);
  assert.equal(new Set(ids).size,snapshot.candidates.length);assert.equal(ids.length,snapshot.candidates.length);
  return {request,batch,original_failure:{audit_run_id:oldRun.audit_run_id,model_run_id:failed.model_run_id,
    request_digest:failed.request_digest,status:failed.status,elapsed_ms:Date.parse(failed.ended_at)-Date.parse(failed.started_at),
    original_request:failed.request,completed_batches:0,planned_batches:oldRun.batch_ids.length},
    preparation:{request_bytes:Buffer.byteLength(JSON.stringify(request)),rendered_prompt_bytes:size(batch),
      target_facts:batch.candidates.length,passages:batch.source_units.length,
      alternative_plan_batches:batches.length,alternative_plan_targets:ids.length,
      scope:'FIRST_NARROWED_BATCH_ONLY_NOT_HELD_RUN_RESUMPTION'},
    expected:{target_candidate_ids:batch.target_candidate_ids,source_unit_ids:batch.source_units.map(row=>row.source_unit_id),
      checks:['Every target has complete field-support and concept-fit findings under the unchanged audit contract.',
        'Citations must be exact source text with correct actor, timing and qualifications.',
        'No field support from an unrelated quote, invented source or prior-only occurrence.',
        'Successful transport alone is not a successful semantic review.',
        'This tests eight saved draft facts, not all 342 facts or complete Background omissions.'],
      acceptance:false,publication:false,qualification:false,full_run_resume:false}};
}
function save(){
  const prepared=prepare(),dest=path.join(root,destination);fs.mkdirSync(dest,{mode:0o700});
  const write=(name,value)=>fs.writeFileSync(path.join(dest,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  const files=[source+'/analysis/candidate-source-audit.json',source+'/analysis/phase1a-analysis.json',
    source+'/cli-responses/874b9378d96746e4196b5d594da16d1fd864bf3057cdaf7f1b8d1487be2eb561.json',
    'scripts/experiments/prepare-inphi-narrow-audit-development.cjs','lib/storylines/phase1c-candidate-source-audit.js',
    'lib/storylines/phase1c-candidate-source-audit-runner.js','lib/storylines/candidate-source-audit-prompt.js',
    'lib/storylines/phase1c-candidate-source-audit-format.js','lib/storylines/codex-cli-model-provider.js'];
  write('prepared.json',prepared);write('request.json',prepared.request);write('expected.json',prepared.expected);
  write('frozen.json',{files:Object.fromEntries(files.map(file=>[file,hash(fs.readFileSync(path.join(root,file)))])),
    request_sha256:hash(fs.readFileSync(path.join(dest,'request.json'))),maximum_future_calls:1,retries:0,
    provider_calls:0,state:'PREPARED_NOT_EXECUTED',held_run_changed:false});
  console.log(JSON.stringify(prepared.preparation));
}
module.exports={prepare,destination};
if(require.main===module){assert.equal(process.argv[2],'--prepare');save();}
