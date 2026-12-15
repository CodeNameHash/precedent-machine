'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {assertCandidateProposalProvenance,partitionProcessCandidateProposals}=require('../../lib/storylines/phase1a-candidate-exclusion');
const {verifyQuotation}=require('../../lib/storylines/phase1a-analysis');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..');
const packetDirectory=path.join(root,'.extract-runs/kcs-qts-field-support-development-20261018');
const resultDirectory=path.join(root,'.extract-runs/kcs-qts-field-support-development-execution-20261018');
const FROZEN_SHA='d9a163fdeb175c632cd8129b2f84d14029ae8d3f73cd57e9b46a287dcacc4f9a';
const hash=b=>createHash('sha256').update(b).digest('hex');
function verifyPacket() {
  const bytes=fs.readFileSync(path.join(packetDirectory,'frozen.json'));
  assert.equal(hash(bytes),FROZEN_SHA,'Frozen approval packet changed');const frozen=JSON.parse(bytes);
  for(const [file,sha] of Object.entries(frozen.files))assert.equal(hash(fs.readFileSync(path.join(packetDirectory,file))),sha);
  for(const [file,sha] of Object.entries(frozen.dependency_hashes))assert.equal(hash(fs.readFileSync(path.join(root,file))),sha,'Frozen dependency changed: '+file);
  for(const [file,sha] of Object.entries(frozen.previous_results))assert.equal(hash(fs.readFileSync(path.join(root,file))),sha,'Previous result changed: '+file);
  assert.equal(frozen.previous_two_call_authority,'CONSUMED_NOT_REUSABLE');
  for(const item of frozen.cases){
    for(const kind of ['request','response'])assert.equal(hash(fs.readFileSync(path.join(root,item.original[kind+'_path']))),item.original[kind+'_sha256']);
    assert.equal(hash(fs.readFileSync(item.execution.command)),item.execution.command_sha256);
  }
  assert.equal(frozen.settings.max_calls,2);assert.equal(frozen.settings.calls_per_case,1);
  assert.equal(frozen.settings.request_retries,0);assert.equal(frozen.settings.stream_retries,0);
  return frozen;
}
function evaluate(output,request) {
  const failures=[];
  try{
    assert(Array.isArray(output?.candidates)&&output.candidates.length>0,'No material candidates');
    assert(Array.isArray(output.unresolved_references),'Unresolved references missing');
    assert(['COMPLETE','PARTIAL'].includes(output.proposed_coverage?.state),'Coverage state invalid');
    assert(Array.isArray(output.proposed_coverage?.concept_ids),'Coverage concepts missing');
    output.candidates.forEach(proposal=>assertCandidateProposalProvenance({proposal,context_packet:request.section_context}));
    const partition=partitionProcessCandidateProposals({proposals:output.candidates,unit:request.source_unit,
      model_run_id:'development-only',extraction_profile:request.extraction_profile,
      verify_quotation:verifyQuotation,context_packet:request.section_context});
    assert.equal(partition.exclusions.length,0,'Candidate exclusions require review');
  }catch(error){failures.push(error.message);}
  return {mechanical_checks:failures.length?'REFUSED':'PASS',failures,
    candidate_count:output?.candidates?.length??null,source_review:'PENDING_SEPARATE_EXPECTATIONS',
    model_repair_proved:false,fact_acceptance:false,publication:false};
}
async function runCase(caseId,{directory=resultDirectory,transport=createCodexCliTransport()}={}) {
  assert(['kcs','qts'].includes(caseId));assert(path.isAbsolute(directory));
  const frozen=verifyPacket(),item=frozen.cases.find(c=>c.id===caseId),s=frozen.settings;
  const request=JSON.parse(fs.readFileSync(path.join(packetDirectory,caseId+'.request.json')));
  const caseDirectory=path.join(directory,caseId);
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  fs.mkdirSync(caseDirectory,{mode:0o700});
  const save=(name,value)=>saveExclusive(path.join(caseDirectory,name),value);
  save('authority.json',{authority:'User separately approved two further corrected-instruction passage tests on 2026-10-18 after the earlier two-call allowance was consumed. One KCS and one QTS call only.',
    frozen_sha256:FROZEN_SHA,case_id:caseId,max_calls:1,request_retries:0,stream_retries:0,
    executor_sha256:hash(fs.readFileSync(__filename)),request_sha256:frozen.files[caseId+'.request.json'],
    settings:s,original_runs:'UNCHANGED_HELD',fact_acceptance:false});
  const journal=createFileCodexCliResponseJournal({directory:path.join(caseDirectory,'responses'),maxResponseBytes:s.max_stdout_bytes});
  let calls=0,transportMs=null;
  const provider=createCodexCliModelProvider({model:s.model,reasoningEffort:s.reasoning_effort,
    binaryPath:item.execution.command,timeoutMs:s.timeout_ms,maxInputBytes:s.max_input_bytes,
    maxStdoutBytes:s.max_stdout_bytes,maxStderrBytes:s.max_stderr_bytes,journal,
    transport:async options=>{
      verifyPacket();assert.equal(calls,0,'Second call refused');
      assert.equal(hash(options.stdin),item.execution.request_digest,'Exact provider input changed');
      const finalFile=options.args[options.args.indexOf('--output-last-message')+1];
      const args=buildArgs(options.cwd,finalFile);
      assert.deepEqual(buildArgs('/ISOLATED_WORK','/ISOLATED_WORK/final.json'),item.execution.args_template);
      assert.equal(options.timeoutMs,600000);
      save('invocation.json',{command:options.command,args,stdin_sha256:hash(options.stdin),
        stdin_bytes:Buffer.byteLength(options.stdin),timeout_ms:options.timeoutMs});
      save('reservation.json',{started_at:new Date().toISOString(),calls:1,retries:0});calls++;
      const started=Date.now();
      try{
        const result=await transport({...options,args});transportMs=Date.now()-started;
        save('transport.json',{...result,elapsed_ms:transportMs});
        const events=result.stdout.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
        assert(!events.some(event=>event.type==='error'),'Reconnect refused');
        return result;
      }catch(error){transportMs??=Date.now()-started;
        save('transport-failure.json',{error:error.message,elapsed_ms:transportMs,
          ...(error.transportResult?{transport:error.transportResult}:{})});throw error;
      }finally{
        if(fs.existsSync(finalFile)&&fs.statSync(finalFile).size<=s.max_stdout_bytes)save('native-final.txt',fs.readFileSync(finalFile,'utf8'));
      }
    }});
  assert.deepEqual(provider.describeRequestIdentity(request),{request_digest:item.execution.request_digest,
    provider_invocation:item.execution.provider_invocation});
  try{
    const response=await provider.complete(request);save('response.json',response);
    const result={case_id:caseId,request_digest:request.request_digest,provider_calls:calls,
      transport_ms:transportMs,usage:response.usage,...evaluate(response.output,request)};
    save('result.json',result);verifyPacket();return result;
  }catch(error){const result={case_id:caseId,provider_calls:calls,transport_ms:transportMs,
      failure:error.message,fact_acceptance:false,publication:false};save('failure.json',result);verifyPacket();return result;}
}
module.exports={verifyPacket,evaluate,runCase};
if(require.main===module){const id=process.argv[2];runCase(id).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});}
