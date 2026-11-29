'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepare:preparePrior}=require('./prepare-context-support-development.cjs');
const {verifyPacket}=require('./run-context-support-development.cjs');
const {reviseSectionFieldSupportRequest}=require('../../lib/storylines/phase1a-field-support-prompt');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),hash=b=>createHash('sha256').update(b).digest('hex');
function dependencies(){
  const seen=new Set();function visit(m){if(!m||seen.has(m.filename)||!m.filename.startsWith(root+path.sep))return;
    seen.add(m.filename);m.children.forEach(visit);}visit(module);
  return Object.fromEntries([...seen].sort().map(f=>[path.relative(root,f),hash(fs.readFileSync(f))]));
}
function prepare(){
  verifyPacket();const prior=preparePrior();
  const cases=prior.cases.map(item=>{
    const original=JSON.parse(fs.readFileSync(path.join(root,item.original.request_path)));
    const {request,receipt}=reviseSectionFieldSupportRequest(original);
    const s=prior.settings,provider=createCodexCliModelProvider({model:s.model,reasoningEffort:s.reasoning_effort,
      binaryPath:item.execution.command,timeoutMs:s.timeout_ms,maxInputBytes:s.max_input_bytes,
      maxStdoutBytes:s.max_stdout_bytes,maxStderrBytes:s.max_stderr_bytes,
      transport:()=>{throw Error('PREPARATION_CANNOT_CALL_PROVIDER');}});
    const identity=provider.describeRequestIdentity(request);assert.equal(provider.liveCallCount,0);
    assert.equal(identity.provider_invocation.output_contract_digest,item.execution.provider_invocation.output_contract_digest);
    const expected={...structuredClone(item.expected),additional_shared_checks:[
      'Every CURRENT_EVIDENCE field must obtain every stated detail from the current source, not merely a related subject. Fields with prior-only detail must cite eligible exact prior support.',
      'Reporting, discussing or learning about a position at a meeting does not establish the date or relative time when the underlying position was taken. Preserve the distinction or keep that timing unknown.',
      'Under the unchanged profile, same-unit SOURCE_ANCHOR references must match a unique correct target candidate quotation exactly; a matching substring alone is not a resolved relationship.'
    ],previous_development_result:'SOURCE_REVIEW_FAILED',model_repair_proved:false};
    return {...item,request,receipt,expected,execution:{...item.execution,...identity}};
  });
  const reviewFile='.extract-runs/kcs-qts-context-support-development-execution-20261018/source-review.json';
  const previous_results=Object.fromEntries(['kcs','qts'].map(id=>{
    const file='.extract-runs/kcs-qts-context-support-development-execution-20261018/'+id+'/response.json';
    return [file,hash(fs.readFileSync(path.join(root,file)))];
  }));
  previous_results[reviewFile]=hash(fs.readFileSync(path.join(root,reviewFile)));
  return {cases,settings:prior.settings,previous_results,dependency_hashes:dependencies(),provider_calls:0};
}
function freeze(directory){
  directory=path.resolve(directory);assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep));
  assert(!fs.existsSync(directory));const prepared=prepare();fs.mkdirSync(directory,{mode:0o700});
  const files={};
  for(const item of prepared.cases)for(const [name,value] of Object.entries({request:item.request,revision:item.receipt,expected:item.expected})){
    const file=item.id+'.'+name+'.json';saveExclusive(path.join(directory,file),value);files[file]=hash(fs.readFileSync(path.join(directory,file)));
  }
  const frozen={schema:'field-support-development-packet/1.0.0',state:'FROZEN_NOT_AUTHORISED',
    authority_granted:false,authorised_calls:0,provider_calls:0,proposed_max_calls:2,
    previous_two_call_authority:'CONSUMED_NOT_REUSABLE',expected_sent_to_model:false,
    fact_acceptance:false,publication:false,original_runs:'UNCHANGED_HELD',
    settings:prepared.settings,files,dependency_hashes:prepared.dependency_hashes,previous_results:prepared.previous_results,
    cases:prepared.cases.map(({id,original,execution})=>({id,original,execution})),
    execution_ready:false,execution_requirement:'A separately authorised one-shot executor must bind this new exact packet before any call. This preparer has no run operation.'};
  saveExclusive(path.join(directory,'frozen.json'),frozen);
  return {directory,frozen_sha256:hash(fs.readFileSync(path.join(directory,'frozen.json'))),files,state:frozen.state,provider_calls:0};
}
module.exports={prepare,freeze};
if(require.main===module){assert.equal(process.argv[2],'freeze');console.log(JSON.stringify(freeze(process.argv[3])));}
