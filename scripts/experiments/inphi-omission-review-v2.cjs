'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/inphi-omission-review-20261019-v2');
const runtime=path.join(root,'.extract-runs/inphi-full-source-review-20261019/runtime/lib/storylines');
const audit=require(path.join(runtime,'phase1c-candidate-source-audit'));
const runner=require(path.join(runtime,'phase1c-candidate-source-audit-runner'));
const format=require(path.join(runtime,'phase1c-candidate-source-audit-format'));
const {modelRequestDigest}=require(path.join(runtime,'phase1a-model-provider'));
const {createCodexCliModelProvider,createCodexCliTransport}=require(path.join(runtime,'codex-cli-model-provider'));
const {createFileCodexCliResponseJournal}=require(path.join(runtime,'codex-cli-response-journal'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function write(file,value){fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});}
function prepare(){
  const original=path.join(root,'.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI');
  const parent=require(path.join(root,'.extract-runs/inphi-full-source-review-20261019/prepared.json'));
  require('./run-inphi-full-source-review-isolated.cjs').verify(hash(fs.readFileSync(path.join(root,'.extract-runs/inphi-full-source-review-20261019/prepared.json'))));
  const snapshot=require(path.join(runtime,'phase1a-store')).createFilePhase1AStore({directory:path.join(original,'analysis'),readOnly:true}).getSnapshot(parent.snapshot_id);
  const profile=structuredClone(audit.PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE);
  const size=batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile,batch});
  const batches=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[],profile,rendered_prompt_byte_count:size});
  const targets=batches.flatMap(b=>b.omission_target_source_unit_ids);
  assert.equal(targets.length,76);assert.equal(new Set(targets).size,76);
  assert.deepEqual([...targets].sort(),snapshot.source_units.map(s=>s.source_unit_id).sort());
  assert.equal(new Set(batches.flatMap(b=>b.omission_existing_candidate_inventory.map(c=>c.candidate_id))).size,342);
  fs.mkdirSync(directory,{mode:0o700});
  const packets=batches.map((batch,index)=>{
    assert.equal(batch.target_candidate_ids.length,0);
    const request={purpose:'candidate-source-audit',contract_version:profile.contract_version,source_audit_profile:profile,
      prompt:runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:parent.snapshot_id,
      base_analysis_snapshot_digest:parent.snapshot_digest,target_scope:profile.target_scope,...batch};
    request.request_digest=modelRequestDigest(request);
    const file=`packet-${String(index+1).padStart(2,'0')}.json`;write(path.join(directory,file),{batch,request});
    return {file,sha256:hash(fs.readFileSync(path.join(directory,file))),audit_batch_id:batch.audit_batch_id,
      target_source_unit_ids:batch.omission_target_source_unit_ids,supplied_source_units:batch.source_units.length,
      existing_candidates:batch.omission_existing_candidate_inventory.length,rendered_prompt_bytes:size(batch)};
  });
  const files=[path.join(root,'scripts/experiments/run-inphi-full-source-review-isolated.cjs'),path.join(root,'.extract-runs/inphi-full-source-review-20261019/execution-code-pin.json'),...Object.keys(require.cache).filter(f=>f.startsWith(runtime+'/')),__filename,
    path.join(original,'local-source-bundle.json'),path.join(original,'analysis/phase1a-analysis.json'),
    path.join(root,'.extract-runs/inphi-full-source-review-20261019/prepared.json')];
  const {model,reasoningEffort,timeoutMs,maxInputBytes,maxStdoutBytes,maxStderrBytes,binaryPath}=parent.execution;
  write(path.join(directory,'frozen.json'),{schema:'inphi-omission-only-review/2',
    supersedes_unexecuted_preparation:'inphi-omission-review-20261019',
    executable_files:[binaryPath,path.join(root,'.extract-runs/codex-cli/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex')].map(file=>({file,resolved:fs.realpathSync(file),sha256:hash(fs.readFileSync(file))})),created_at:new Date().toISOString(),
    snapshot_id:parent.snapshot_id,snapshot_digest:parent.snapshot_digest,profile,
    settings:{model,reasoningEffort,timeoutMs,maxInputBytes,maxStdoutBytes,maxStderrBytes,binaryPath},
    packets,files:Object.fromEntries(files.map(f=>[path.relative(root,f),hash(fs.readFileSync(f))])),
    source_units:76,existing_candidates:342,maximum_calls:packets.length,retries:0,
    candidate_audit_repeated:false,combined_audit_completion:false,acceptance:false,qualification:false,publication:false});
  console.log(JSON.stringify({packets:packets.length,frozen_sha256:hash(fs.readFileSync(path.join(directory,'frozen.json'))),provider_calls:0}));
}
function verify(sha){
  const bytes=fs.readFileSync(path.join(directory,'frozen.json'));assert.equal(hash(bytes),sha);
  const frozen=JSON.parse(bytes);
  require('./run-inphi-full-source-review-isolated.cjs').verify(frozen.files['.extract-runs/inphi-full-source-review-20261019/prepared.json']);
  for(const executable of frozen.executable_files){assert.equal(fs.realpathSync(executable.file),executable.resolved);assert.equal(hash(fs.readFileSync(executable.file)),executable.sha256,'Executable bytes changed');}
  for(const [file,digest]of Object.entries(frozen.files))assert.equal(hash(fs.readFileSync(path.join(root,file))),digest,file);
  for(const p of frozen.packets)assert.equal(hash(fs.readFileSync(path.join(directory,p.file))),p.sha256,p.file);
  return frozen;
}
async function execute(sha){
  const frozen=verify(sha);
  const next=frozen.packets.find(p=>!fs.existsSync(path.join(directory,p.file+'.result.json')));
  if(!next){console.log(JSON.stringify({status:'OMISSION_PACKETS_RECORDED_NOT_QUALIFICATION'}));return;}
  for(const p of frozen.packets){const f=path.join(directory,p.file+'.result.json');if(fs.existsSync(f))assert.equal(JSON.parse(fs.readFileSync(f)).status,'VALIDATED','Previous failure requires separate inspection');}
  const {batch,request}=JSON.parse(fs.readFileSync(path.join(directory,next.file)));
  assert.equal(request.request_digest,modelRequestDigest(request));
  write(path.join(directory,next.file+'.reservation.json'),{frozen_sha256:sha,request_digest:request.request_digest,max_calls:1,retries:0});
  const native=createCodexCliTransport(),provider=createCodexCliModelProvider({...frozen.settings,
    journal:createFileCodexCliResponseJournal({directory:path.join(directory,'journal')}),transport:async input=>{
      verify(sha);const args=[...input.args],at=args.indexOf('project_doc_max_bytes=0');assert(at>0);
      args.splice(at-1,0,'-c','model_provider="storylines_single_attempt"','-c',
        'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}');
      return native({...input,args});}});
  let result;const start=Date.now();
  try{
    const response=await provider.complete(request);write(path.join(directory,next.file+'.response.json'),response);
    const derived=format.deriveCandidateSourceAuditOutput({batch,raw_output:response.output,
      output_contract_version:response.parameters?.output_contract_version,output_contract_digest:response.parameters?.output_contract_digest});
    const checked=audit.validateCandidateSourceAuditOutput({batch,output:derived.output});
    assert(Array.isArray(checked.missing_omission_source_unit_ids));
    assert.equal(checked.missing_omission_source_unit_ids.length,0);
    if(Object.hasOwn(checked,'missing_source_unit_ids')){assert(Array.isArray(checked.missing_source_unit_ids));assert.equal(checked.missing_source_unit_ids.length,0);}
    assert(Array.isArray(checked.missing_candidate_ids));
    assert.equal(checked.missing_candidate_ids.length,0);
    write(path.join(directory,next.file+'.checked.json'),checked);result={status:'VALIDATED'};
  }catch(error){result={status:'FAILED',failure:error.message};}
  verify(sha);write(path.join(directory,next.file+'.result.json'),{...result,elapsed_ms:Date.now()-start,calls:provider.liveCallCount,
    retries:0,combined_audit_completion:false,acceptance:false,publication:false});
  console.log(JSON.stringify({packet:next.file,...result}));if(result.status!=='VALIDATED')process.exitCode=1;
}
module.exports={prepare,verify};
if(require.main===module){if(process.argv[2]==='--prepare')prepare();else{
  assert.equal(process.argv[2],'--run-max-one');assert.match(process.argv[3]||'',/^[a-f0-9]{64}$/);
  execute(process.argv[3]).catch(error=>{console.error(error.stack);process.exitCode=1;});}}
