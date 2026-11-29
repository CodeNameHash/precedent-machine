'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {replay}=require('./replay-metsera-sequential-currency.cjs');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),hash=b=>createHash('sha256').update(b).digest('hex');
async function freeze(directory){
  directory=path.resolve(directory);assert(!fs.existsSync(directory));
  const parentPath='.extract-runs/metsera-currency-development-20261018/';
  const parent=JSON.parse(fs.readFileSync(parentPath+'frozen.json'));
  const replayed=await replay(),request=replayed.requests.at(-1),settings={...parent.settings,max_calls:1};
  assert.equal(request.source_unit.source_unit_id,replayed.run.failure.source_unit_id);
  assert(request.section_context.candidates.some(row=>row.concept_id==='bid.proposal'&&row.value.bidder==='Pfizer'));
  const provider=createCodexCliModelProvider({model:settings.model,reasoningEffort:settings.reasoning_effort,
    binaryPath:parent.command,timeoutMs:settings.timeout_ms,maxInputBytes:settings.max_input_bytes,
    maxStdoutBytes:settings.max_stdout_bytes,maxStderrBytes:settings.max_stderr_bytes,
    transport:()=>{throw Error('PREPARATION_CANNOT_CALL_PROVIDER');}});
  const expected=JSON.parse(fs.readFileSync(parentPath+'party2.expected.json'));
  expected.common_checks.push('Collective August 11 Proposals resolves to both the actual prior Pfizer proposal and current Party 2 proposal, without invented IDs.');
  fs.mkdirSync(directory,{mode:0o700});
  const files={};
  for(const [file,value]of Object.entries({'party2.request.json':request,'party2.expected.json':expected,
    'party2.execution.json':provider.describeRequestIdentity(request),'prior-replay.json':replayed})){
    saveExclusive(path.join(directory,file),value);files[file]=hash(fs.readFileSync(path.join(directory,file)));
  }
  const dependencies={},visited=new Set();
  function visit(item){if(!item||visited.has(item.filename)||!item.filename.startsWith(ROOT+path.sep))return;
    visited.add(item.filename);dependencies[path.relative(ROOT,item.filename)]=hash(fs.readFileSync(item.filename));item.children.forEach(visit);}
  visit(module);
  const savedResponse='.extract-runs/metsera-currency-development-execution-20261018/pfizer/response.json';
  dependencies[savedResponse]=hash(fs.readFileSync(savedResponse));
  saveExclusive(path.join(directory,'frozen.json'),{...parent,schema:'metsera-sequential-currency-development/1.0.0',
    settings,cases:['party2'],files,dependency_hashes:dependencies,executor_calls:0,
    source_form:'SEQUENTIAL_REAL_PRIOR_CANDIDATES_WITH_RAW_EARLIER_LEAD_IN'});
  return {directory,frozen_sha256:hash(fs.readFileSync(path.join(directory,'frozen.json'))),provider_calls:0};
}
module.exports={freeze};
if(require.main===module)freeze(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
