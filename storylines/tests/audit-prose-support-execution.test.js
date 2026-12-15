'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const preparation=require('../scripts/experiments/prepare-audit-prose-support-diagnostic.cjs');
const execution=require('../scripts/experiments/execute-audit-prose-support-diagnostic.cjs');
const {createOrdinaryAnalysisResultFixture}=require('./helpers/ordinary-analysis-result-fixture');
const profile=require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE;
const root=path.resolve(__dirname,'..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const write=(file,value)=>fs.writeFileSync(file,Buffer.isBuffer(value)?value:JSON.stringify(value),{flag:'wx',mode:0o600});
let runtimePins;
function codeInventory(){
  if(runtimePins)return runtimePins;
  const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const file=path.join(dir,entry.name);
    return entry.isDirectory()?files(file):entry.isFile()&&/\.(js|cjs|json)$/.test(file)?[file]:[];
  });
  runtimePins=Object.fromEntries(['lib','scripts'].flatMap(dir=>files(path.join(root,dir)))
    .map(file=>[path.relative(root,file),sha(fs.readFileSync(file))]));
  return runtimePins;
}
async function fixture(t){
  const saved=await createOrdinaryAnalysisResultFixture(t);
  const audit=JSON.parse(fs.readFileSync(path.join(saved.sourceDirectory,'analysis/candidate-source-audit.json')));
  const record=Object.values(audit.model_runs).find(row=>row.status==='COMPLETED');
  const requestBytes=Buffer.from(JSON.stringify(record.request)),baselineBytes=Buffer.from(preparation.expectedBaseline(record.request,profile));
  const prepared=preparation.prepareDiagnostic({requestBytes,baselineBytes,processProfile:profile,
    requestSha256:sha(requestBytes),baselineSha256:sha(baselineBytes),version:preparation.VERSION,
    baselineProvenance:'RECONSTRUCTED_FROM_FROZEN_RENDERER'});
  const work=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'audit-prose-execution-')));
  t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
  const input=path.join(work,'prepared');fs.mkdirSync(input,{mode:0o700});
  const files={'request.json':prepared.request,'baseline.txt':prepared.baseline,'variant.txt':prepared.variant};
  for(const [name,bytes]of Object.entries(files))write(path.join(input,name),bytes);
  write(path.join(input,'receipt.json'),{...prepared.receipt,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)]))});
  const runtimeFile=path.join(work,'runtime.json'),node=fs.realpathSync(process.execPath);
  write(runtimeFile,{schema:'local-ordinary-development/2',runtime:root,runtime_files:codeInventory(),external_files:{[node]:sha(fs.readFileSync(node))}});
  const config={preparationDirectory:input,preparationReceiptSha256:sha(fs.readFileSync(path.join(input,'receipt.json'))),
    runtimeFrozen:{path:runtimeFile,sha256:sha(fs.readFileSync(runtimeFile))},
    binary:{path:node,sha256:sha(fs.readFileSync(node))},outputDirectory:path.join(work,'execution')};
  const frozen=execution.freeze(config);
  return {config,frozen,work,request:record.request,output:record.raw_response.output};
}
function native(output,mode='valid'){
  return async invocation=>{
    const final=invocation.args[invocation.args.indexOf('--output-last-message')+1],text=JSON.stringify(output);
    if(mode!=='missing')fs.writeFileSync(final,text,{mode:0o600});
    if(mode==='transport'){
      const error=Error('synthetic transport failure');error.transportResult={stdout:'',stderr:'synthetic failure',exitCode:1};throw error;
    }
    const rows=[{type:'thread.started',thread_id:'synthetic'},{type:'turn.started'},
      {type:'item.completed',item:{type:'agent_message',text}},
      {type:'turn.completed',usage:{input_tokens:3,cached_input_tokens:1,cache_write_input_tokens:0,output_tokens:2,reasoning_output_tokens:0}}];
    if(mode==='error')rows.push({type:'error',message:'synthetic error'});
    return {stdout:rows.map(row=>JSON.stringify(row)).join('\n')+'\n',stderr:'',exitCode:mode==='nonzero'?1:0,exitSignal:null};
  };
}
test('two isolated arms bind distinct prompt identities and preserve native output without acceptance',async t=>{
  const f=await fixture(t);let calls=0;const invocations=[];
  for(const arm of ['baseline','variant']){
    const result=await execution.execute({...f.frozen,arm},{transport:async input=>{
      calls++;invocations.push(input);return native(f.output)(input);
    }});
    assert.deepEqual(result.output,f.output);assert.equal(result.semantic_validation,'NOT_ESTABLISHED');
    assert.equal(result.fact_acceptance,false);assert.equal(result.provider_calls,1);
    assert.equal(result.normal_audit_store_changes,false);
    assert(fs.existsSync(path.join(f.frozen.directory,arm,'native-final.txt')));
    await assert.rejects(execution.execute({...f.frozen,arm},{transport:()=>{throw Error('must not call');}}),/RESERVED_OR_DIRTY/);
  }
  assert.equal(calls,2);assert.notEqual(sha(invocations[0].stdin),sha(invocations[1].stdin));
  assert(invocations[1].stdin.endsWith(invocations[0].stdin));
  for(const input of invocations){
    assert.equal(input.args.filter(arg=>arg.includes('request_max_retries=0,stream_max_retries=0')).length,1);
    assert.equal(input.args[input.args.indexOf('--model')+1],'gpt-6-astra');
  }
  const resultFile=path.join(f.frozen.directory,'baseline/result.json'),originalResult=fs.readFileSync(resultFile),changed=JSON.parse(originalResult);
  changed.output={tampered:true};fs.writeFileSync(resultFile,JSON.stringify(changed));
  assert.throws(()=>execution.verify(f.frozen.directory,f.frozen.frozenSha256),/RESULT_CHANGED/);
  const parsedFile=path.join(f.frozen.directory,'baseline/parsed.json'),parsed=JSON.parse(fs.readFileSync(parsedFile));
  parsed.output=changed.output;fs.writeFileSync(parsedFile,JSON.stringify(parsed));
  changed.files['parsed.json']=sha(fs.readFileSync(parsedFile));fs.writeFileSync(resultFile,JSON.stringify(changed));
  assert.throws(()=>execution.verify(f.frozen.directory,f.frozen.frozenSha256),/PARSED_OUTPUT_CHANGED/);
});
for(const mode of ['missing','nonzero','error','invalid','transport'])test(`isolated ${mode} failure retains evidence and cannot retry`,async t=>{
  const f=await fixture(t);let calls=0;
  await assert.rejects(execution.execute({...f.frozen,arm:'baseline'},{transport:async input=>{
    calls++;return native(mode==='invalid'?{}:f.output,mode)(input);
  }}));
  const output=path.join(f.frozen.directory,'baseline');
  assert(fs.existsSync(path.join(output,'reservation.json')));
  assert(fs.existsSync(path.join(output,'failure.json')));
  assert(!fs.existsSync(path.join(output,'result.json')));
  if(mode!=='missing')assert(fs.existsSync(path.join(output,'native-final.txt')));
  if(mode==='invalid')assert(fs.existsSync(path.join(output,'parsed.json')));
  await assert.rejects(execution.execute({...f.frozen,arm:'baseline'},{transport:()=>{calls++;throw Error('unexpected');}}));
  assert.equal(calls,1);
});
test('concurrent second arm refuses while the first native call holds the execution lock',async t=>{
  const f=await fixture(t);
  let enter,release,calls=0;
  const entered=new Promise(resolve=>{enter=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  const first=execution.execute({...f.frozen,arm:'baseline'},{transport:async input=>{
    calls++;enter();await gate;return native(f.output)(input);
  }});
  await entered;
  try{
    await assert.rejects(execution.execute({...f.frozen,arm:'variant'},{transport:()=>{calls++;throw Error('unexpected');}}));
  }finally{release();}
  await first;assert.equal(calls,1);
  assert.equal(fs.readdirSync(path.join(f.frozen.directory,'variant')).length,0);
});
test('changed prepared arm, frozen settings, binary or runtime refuses before transport',async t=>{
  const f=await fixture(t);
  const prompt=path.join(f.config.preparationDirectory,'variant.txt'),original=fs.readFileSync(prompt);
  fs.appendFileSync(prompt,'changed');
  await assert.rejects(execution.execute({...f.frozen,arm:'variant'},{transport:()=>{throw Error('unexpected transport');}}),/PIN_CHANGED/);
  fs.writeFileSync(prompt,original);
  for(const patch of [value=>{value.settings.request_retries=1;},value=>{value.binary.sha256='0'.repeat(64);},
    value=>{value.runtimeFrozen.sha256='0'.repeat(64);}]) {
    const file=path.join(f.frozen.directory,'frozen.json'),bytes=fs.readFileSync(file),value=JSON.parse(bytes);
    patch(value);fs.writeFileSync(file,JSON.stringify(value));
    await assert.rejects(execution.execute({directory:f.frozen.directory,frozenSha256:sha(fs.readFileSync(file)),arm:'baseline'},
      {transport:()=>{throw Error('unexpected transport');}}));
    fs.writeFileSync(file,bytes);
  }
  assert.equal(fs.readdirSync(path.join(f.frozen.directory,'baseline')).length,0);
});
