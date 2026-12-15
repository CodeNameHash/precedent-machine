'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepare:prepareParent}=require('./prepare-metsera-proposal-development.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../../lib/storylines/phase1a-analysis');
const {createModelProvider}=require('../../lib/storylines/phase1a-model-provider');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {reviseSectionCurrencySupportRequest}=require('../../lib/storylines/phase1a-currency-support-prompt');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function prepare(){
  const parent=await prepareParent();
  const loaded=loadLocalSourceBundle({directory:path.dirname(path.join(ROOT,parent.source_path))});
  let liveCalls=0;
  const settings=parent.settings;
  const identity=createCodexCliModelProvider({model:settings.model,reasoningEffort:settings.reasoning_effort,
    binaryPath:parent.command,timeoutMs:settings.timeout_ms,maxInputBytes:settings.max_input_bytes,
    maxStdoutBytes:settings.max_stdout_bytes,maxStderrBytes:settings.max_stderr_bytes,
    transport:()=>{liveCalls++;throw Error('PREPARATION_CANNOT_CALL_PROVIDER');}});
  const cases=[];
  for(const item of parent.cases){
    const captured=[];
    const provider=createModelProvider({provider:'offline',model:'none',parameters:{live_call:false},complete:async request=>{
      captured.push(request);throw Error('OFFLINE_REQUEST_CAPTURED');
    }});
    const input={...item.input,extraction_prompt_version:'1.3.0',idempotency_key:item.input.idempotency_key+'-currency-1.3'};
    const analysis=createPhase1AAnalysis({sourceCore:loaded.sourceCore,provider,store:createMemoryPhase1AStore(),extractionProfile:parent.profile});
    const started=await analysis.startStorylineAnalysis(input);
    await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    assert.equal(captured.length,1);
    const request=captured[0];
    assert.deepEqual(request,reviseSectionCurrencySupportRequest(item.request).request);
    const expected=structuredClone(item.expected);
    expected.common_checks.push("Literal '$' remains '$' in every currency field. No supplied source explicitly supports USD.");
    cases.push({...item,input,request,expected,execution:identity.describeRequestIdentity(request)});
  }
  assert.equal(liveCalls,0);assert.equal(identity.liveCallCount,0);
  return {...parent,prompt_version:'1.3.0',cases};
}
async function freeze(directory){
  directory=path.resolve(directory);
  assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));assert(!fs.existsSync(directory));
  const prepared=await prepare();fs.mkdirSync(directory,{mode:0o700});
  const files={};
  for(const item of prepared.cases)for(const key of ['input','request','source','expected','execution']){
    const file=item.id+'.'+key+'.json';saveExclusive(path.join(directory,file),item[key]);
    files[file]=hash(fs.readFileSync(path.join(directory,file)));
  }
  const dependencies={},visited=new Set();
  function visit(item){
    if(!item||visited.has(item.filename)||!item.filename.startsWith(ROOT+path.sep))return;
    visited.add(item.filename);dependencies[path.relative(ROOT,item.filename)]=hash(fs.readFileSync(item.filename));
    item.children.forEach(visit);
  }
  visit(module);
  const {cases,...settings}=prepared;
  saveExclusive(path.join(directory,'frozen.json'),{schema:'metsera-currency-development/1.0.0',...settings,
    cases:cases.map(item=>item.id),files,dependency_hashes:dependencies,executor_calls:0,
    source_form:'ONE_CURRENT_UNIT_WITH_EXPLICIT_RAW_PRIOR_EVIDENCE',intake_profile_equivalence:false,
    original_runs:'UNCHANGED',qualification:false,fact_acceptance:false,publication:false});
  return {directory,frozen_sha256:hash(fs.readFileSync(path.join(directory,'frozen.json'))),provider_calls:0};
}
module.exports={prepare,freeze};
if(require.main===module)freeze(process.argv[2]).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
