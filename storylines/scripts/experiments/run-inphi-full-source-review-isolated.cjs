'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/inphi-full-source-review-20261019');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const {createFilePhase1AStore}=require('../../.extract-runs/inphi-full-source-review-20261019/runtime/lib/storylines/phase1a-store');
const {createFileCandidateSourceAuditStore}=require('../../.extract-runs/inphi-full-source-review-20261019/runtime/lib/storylines/phase1c-candidate-source-audit-store');
const {runCandidateSourceAudit}=require('../../.extract-runs/inphi-full-source-review-20261019/runtime/lib/storylines/phase1c-candidate-source-audit-runner');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../.extract-runs/inphi-full-source-review-20261019/runtime/lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../.extract-runs/inphi-full-source-review-20261019/runtime/lib/storylines/codex-cli-response-journal');
function verify(expected){
  const bytes=fs.readFileSync(path.join(directory,'prepared.json'));assert.equal(hash(bytes),expected);
  const p=JSON.parse(bytes);assert.equal(p.coverage.candidates,342);assert.equal(p.batches.length,45);
  for(const [file,sha]of Object.entries(p.files))assert.equal(hash(fs.readFileSync(path.join(root,file.startsWith('lib/')?'.extract-runs/inphi-full-source-review-20261019/runtime/'+file:file))),sha,'Frozen input changed: '+file);
  const code=JSON.parse(fs.readFileSync(path.join(directory,'execution-code-pin.json')));
  for(const [file,sha]of Object.entries(code.files))assert.equal(hash(fs.readFileSync(path.join(root,file.startsWith('lib/')?'.extract-runs/inphi-full-source-review-20261019/runtime/'+file:file))),sha,'Frozen execution changed: '+file);
  return p;
}
async function main(){
  assert.equal(process.argv[2],'--run-max-one');assert.equal(process.argv[3],'--prepared-sha');
  const sha=process.argv[4];assert.match(sha||'',/^[a-f0-9]{64}$/);
  const p=verify(sha),original=path.join(root,'.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI');
  const snapshot=createFilePhase1AStore({directory:path.join(original,'analysis'),readOnly:true}).getSnapshot(p.snapshot_id);
  for(const name of ['analysis','cli-responses'])fs.mkdirSync(path.join(directory,name),{recursive:true,mode:0o700});
  const store=createFileCandidateSourceAuditStore({directory:path.join(directory,'analysis')});
  const native=createCodexCliTransport();
  const {model,reasoningEffort,timeoutMs,maxInputBytes,maxStdoutBytes,maxStderrBytes,binaryPath}=p.execution;
  const provider=createCodexCliModelProvider({model,reasoningEffort,timeoutMs,maxInputBytes,maxStdoutBytes,maxStderrBytes,binaryPath,
    journal:createFileCodexCliResponseJournal({directory:path.join(directory,'cli-responses')}),transport:async input=>{
      verify(sha);
      const args=[...input.args],at=args.indexOf('project_doc_max_bytes=0');assert(at>0);
      args.splice(at-1,0,'-c','model_provider="storylines_single_attempt"','-c',
        'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}');
      return native({...input,args});
    }});
  const checked={...provider,complete:async request=>{
    const batch=p.batches.find(b=>b.audit_batch_id===request.audit_batch_id);assert(batch,'Unplanned batch');
    assert.deepEqual(request.target_candidate_ids,batch.target_candidate_ids);
    assert.deepEqual(request.source_units.map(s=>s.source_unit_id),batch.source_unit_ids);
    assert.deepEqual(request.source_audit_profile,p.profile);return provider.complete(request);
  }};
  const start=Date.now();const result=await runCandidateSourceAudit({analysis_snapshot:snapshot,profile:p.profile,store,
    idempotency_key:p.execution.idempotency_key,provider:checked,max_model_calls:1});
  verify(sha);assert(provider.liveCallCount<=1);
  console.log(JSON.stringify({result,live_calls:provider.liveCallCount,elapsed_ms:Date.now()-start,acceptance:false,publication:false,omission_audit:false}));
}
module.exports={verify};
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
