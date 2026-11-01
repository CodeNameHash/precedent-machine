'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {freezeRequest,run,promptFor,verifyPriorAttempt}=require('../scripts/experiments/run-combined-reading-generation.cjs');
const {createHash}=require('node:crypto');

function fixture(t,options={}) {
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'combined-reading-runner-test-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const directory=path.join(parent,'experiment');
  const request={request_id:'deliberately-invalid-contract-for-refusal-test',binding:{source_binding:{canonical_sha256:'test'}},
    events:[{event_id:'event:1'}],records:[],evidence_bank:[],source_units:[]};
  freezeRequest({directory,request,selection:[{event_id:'event:1'}],...options});
  return {directory,request};
}
test('explicit Sol high reading profile pins invocation while historical default remains unchanged',async t=>{
  const {providerSettings}=require('../scripts/experiments/run-combined-reading-generation.cjs');
  const {SETTINGS}=require('../scripts/experiments/run-metsera-output-pilot.cjs');
  assert.deepEqual(providerSettings(),SETTINGS);assert.equal(SETTINGS.model,'gpt-6-astra');
  assert.throws(()=>providerSettings('UNKNOWN'),/PROFILE_INVALID/);
  const {directory}=fixture(t,{provider_profile:'SOL_HIGH'});let calls=0;
  await assert.rejects(run({directory,command:process.execPath,transport:async invocation=>{
    calls++;assert.ok(invocation.args.includes('gpt-5.6-sol'));assert.ok(invocation.args.some(arg=>arg.includes('model_reasoning_effort="high"')));
    throw Error('TEST_PROFILE_TRANSPORT');
  }}),/TEST_PROFILE_TRANSPORT/);
  assert.equal(calls,1);
  const reservation=JSON.parse(fs.readFileSync(path.join(directory,'generation.reservation.json')));
  assert.deepEqual(reservation.invocation.settings,providerSettings('SOL_HIGH'));
});
test('profile and settings mismatch refuses reading transport',async t=>{
  const {directory}=fixture(t,{provider_profile:'SOL_HIGH'});let calls=0;
  const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));delete frozen.provider_profile;
  fs.writeFileSync(path.join(directory,'frozen.json'),JSON.stringify(frozen));
  await assert.rejects(run({directory,command:process.execPath,transport:async()=>{calls++;}}),/FROZEN_RUN_CHANGED/);
  assert.equal(calls,0);
});

test('frozen request has one-call authority and contains no previous draft input',t=>{
  const {directory,request}=fixture(t),frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));
  assert.equal(frozen.authorised_calls,1);
  assert.equal(frozen.fact_acceptance,false);
  assert.equal(frozen.human_review_state,'NOT_REVIEWED');
  assert.equal(fs.readFileSync(path.join(directory,'generation.prompt.txt'),'utf8'),promptFor(request));
  assert.throws(()=>freezeRequest({directory,request,selection:[]}),{code:'EEXIST'});
});

test('refused output preserves native final, parsed object and transport, then blocks a second call',async t=>{
  const {directory}=fixture(t);let calls=0;
  const raw={schema:'wrong-output',unsupported:'retained for audit'};
  const transport=async invocation=>{
    calls++;
    const final=JSON.stringify(raw),finalFile=invocation.args[invocation.args.indexOf('--output-last-message')+1];
    fs.writeFileSync(finalFile,final);
    const stdout=[{type:'thread.started',thread_id:'fixture'}, {type:'turn.started'},
      {type:'item.completed',item:{type:'agent_message',text:final}},
      {type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,
        output_tokens:5,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n');
    return {exitCode:0,exitSignal:null,stdout,stderr:''};
  };
  await assert.rejects(run({directory,transport,command:process.execPath}),/COMBINED_READING_GENERATION_ACCOUNT_INVALID/);
  assert.equal(calls,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'generation.parsed.json'))).output,raw);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'generation.final.txt'))),raw);
  assert(fs.existsSync(path.join(directory,'generation.transport.json')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'generation.failure.json'))).fact_acceptance,false);
  await assert.rejects(run({directory,transport,command:process.execPath}),{code:'EEXIST'});
  assert.equal(calls,1);
});

test('changed saved request is refused before the transport is invoked',async t=>{
  const {directory}=fixture(t);let calls=0;
  fs.appendFileSync(path.join(directory,'request.json'),' ');
  await assert.rejects(run({directory,command:process.execPath,transport:async()=>{calls++;}}),/FROZEN_REQUEST_CHANGED/);
  assert.equal(calls,0);
  assert.equal(fs.existsSync(path.join(directory,'generation.reservation.json')),false);
});

test('failed transport is saved and consumes the only permitted attempt',async t=>{
  const {directory}=fixture(t);let calls=0;
  const transport=async()=>{calls++;const error=Error('TEST_TIMEOUT');error.transportResult={stdout:'partial raw output',stderr:'diagnostic'};throw error;};
  await assert.rejects(run({directory,command:process.execPath,transport}),/TEST_TIMEOUT/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'generation.failed-transport.json'))).stdout,'partial raw output');
  await assert.rejects(run({directory,command:process.execPath,transport}),{code:'EEXIST'});
  assert.equal(calls,1);
});

test('repair prompt carries finding locations and categories, not a previous answer',()=>{
  const request={request_id:'request:1'};
  const findings=[{event_id:'event:1',code:'CONDITION_LOSS',output_path:['proposed_claims',0,'summary'],
    source_indices:[87],issue_category:'reconvening_information_condition'}];
  const prompt=promptFor(request,findings);
  assert(prompt.includes(JSON.stringify(findings)));
  assert.equal(prompt.includes('The Board decided'),false);
});

test('an unapproved previous-attempt path is refused before transport',async t=>{
  const {directory}=fixture(t);let calls=0;
  const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));
  frozen.prior_attempt={directory:'../../unapproved',request_sha256:'wrong',result_sha256:'wrong'};
  fs.writeFileSync(path.join(directory,'frozen.json'),JSON.stringify(frozen));
  await assert.rejects(run({directory,command:process.execPath,transport:async()=>{calls++;}}),/PRIOR_ATTEMPT_CHANGED/);
  assert.equal(calls,0);
});

test('saved Board repair keeps original selected facts and fixed source expectations',()=>{
  const base=path.join(__dirname,'../.extract-runs');
  const previous=path.join(base,'combined-reading-generation-boards-20260913');
  const current=path.join(base,'combined-reading-generation-boards-repair-20260913');
  if(!fs.existsSync(path.join(current,'request.json')))return;
  const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const before=read(previous,'request.json'),after=read(current,'request.json');
  for(const field of ['binding','events','records','evidence_bank','source_units','global_chronology'])assert.deepEqual(after[field],before[field]);
  const expected=read(previous,'source-expectations.json');expected.request_id=after.request_id;
  assert.deepEqual(read(current,'source-expectations.json'),expected);
  const findings=read(current,'repair-findings.json');
  for(const finding of findings)assert.deepEqual(Object.keys(finding).sort(),['event_id','code','output_path','source_indices','issue_category'].sort());
  assert.equal(fs.readFileSync(path.join(current,'generation.prompt.txt'),'utf8'),promptFor(after,findings));
});

test('packed calls preserve actual model output and decode IDs before ordinary validation',async t=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'combined-reading-packed-test-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const directory=path.join(parent,'experiment'),event_id='occurrence:'+'a'.repeat(64);
  const request={request_id:'combined-reading-generation-request:'+'b'.repeat(64),binding:{source_binding:{}},
    events:[{event_id}],records:[],evidence_bank:[],source_units:[]};
  freezeRequest({directory,request,selection:[{event_id}],pack_references:true});
  const model=JSON.parse(fs.readFileSync(path.join(directory,'model-request.json')));
  assert.match(model.events[0].event_id,/^ref/);
  const raw={event_id:model.events[0].event_id};
  const transport=async invocation=>{
    const final=JSON.stringify(raw);fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],final);
    return {exitCode:0,exitSignal:null,stderr:'',stdout:[{type:'thread.started',thread_id:'fixture'},
      {type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:final}},
      {type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:5,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n')};
  };
  await assert.rejects(run({directory,transport,command:process.execPath}),/COMBINED_READING_GENERATION_/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'generation.parsed.json'))).output,raw);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'generation.decoded.json'))).output,{event_id});
  assert.equal(fs.readFileSync(path.join(directory,'generation.final.txt'),'utf8'),JSON.stringify(raw));
  assert.equal(JSON.parse(fs.readFileSync(path.join(directory,'generation.failure.json'))).fact_acceptance,false);
});

test('changed packed-reference files are refused before transport',async t=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'combined-reading-packed-test-'));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const directory=path.join(parent,'experiment');
  const request={request_id:'combined-reading-generation-request:'+'b'.repeat(64),binding:{source_binding:{}},
    events:[{event_id:'occurrence:'+'a'.repeat(64)}],records:[],evidence_bank:[],source_units:[]};
  freezeRequest({directory,request,selection:[],pack_references:true});
  const model=JSON.parse(fs.readFileSync(path.join(directory,'model-request.json')));model.events[0].event_id='ref9999';
  fs.writeFileSync(path.join(directory,'model-request.json'),JSON.stringify(model));let calls=0;
  await assert.rejects(run({directory,transport:async()=>{calls++;},command:process.execPath}),/MODEL_REFERENCE_FILES_CHANGED/);
  assert.equal(calls,0);
});

function summaryPriorFixture(t) {
  const root=path.resolve(__dirname,'..');
  const directory=fs.mkdtempSync(path.join(root,'.extract-runs/summary-prior-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const generation_request={request_id:'fixture-original',binding:{source_binding:{}},events:[],records:[],evidence_bank:[],source_units:[]};
  const draft={request_id:generation_request.request_id,proposed_claims:[]};
  const write=(name,value)=>fs.writeFileSync(path.join(directory,name),JSON.stringify(value));
  write('request.json',generation_request);write('generation.result.json',{output:draft});
  const digest=name=>createHash('sha256').update(fs.readFileSync(path.join(directory,name))).digest('hex');
  const prior_attempt={directory:path.relative(root,directory),result_filename:'generation.result.json',
    request_sha256:digest('request.json'),result_sha256:digest('generation.result.json')};
  return {directory,write,digest,prior_attempt,request:{schema:'storylines-combined-reading-summary-repair-request/1.0.0',
    request_id:'fixture-repair',generation_request,draft}};
}

test('summary-only repair accepts an exact local prior batch outside historical folders',async t=>{
  const f=summaryPriorFixture(t);
  assert.deepEqual(verifyPriorAttempt(f).prior_result.output,f.request.draft);
  const directory=path.join(f.directory,'repair');
  freezeRequest({directory,request:f.request,selection:[],prior_attempt:f.prior_attempt});
  let calls=0;
  await assert.rejects(run({directory,command:process.execPath,transport:async()=>{calls++;throw Error('EXPECTED_TEST_TRANSPORT_STOP');}}),/EXPECTED_TEST_TRANSPORT_STOP/);
  assert.equal(calls,1);
});

test('summary prior binding rejects changed or resealed files and a mismatched embedded draft/request',t=>{
  const f=summaryPriorFixture(t);
  for(const field of ['generation_request','draft']) {
    const request=structuredClone(f.request);request[field].extra='changed';
    assert.throws(()=>verifyPriorAttempt({...f,request}),/PRIOR_ATTEMPT_CHANGED/);
  }
  f.write('generation.result.json',{output:{...f.request.draft,extra:'changed'}});
  assert.throws(()=>verifyPriorAttempt(f),/PRIOR_ATTEMPT_CHANGED/);
  f.prior_attempt.result_sha256=f.digest('generation.result.json');
  assert.throws(()=>verifyPriorAttempt(f),/PRIOR_ATTEMPT_CHANGED/);
});

test('new prior path support refuses non-repair requests, traversal, symlinks and alternate filenames',t=>{
  const f=summaryPriorFixture(t);
  assert.throws(()=>verifyPriorAttempt({...f,request:{...f.request,schema:'other'}}),/PRIOR_ATTEMPT_CHANGED/);
  for(const directory of [path.resolve(__dirname),f.directory,f.prior_attempt.directory+'/../'+path.basename(f.directory)]) {
    assert.throws(()=>verifyPriorAttempt({...f,prior_attempt:{...f.prior_attempt,directory}}),/PRIOR_ATTEMPT_CHANGED/);
  }
  assert.throws(()=>verifyPriorAttempt({...f,prior_attempt:{...f.prior_attempt,result_filename:'other.json'}}),/PRIOR_ATTEMPT_CHANGED/);
  const link=path.join(f.directory,'alias');fs.symlinkSync(f.directory,link,'dir');
  assert.throws(()=>verifyPriorAttempt({...f,prior_attempt:{...f.prior_attempt,directory:f.prior_attempt.directory+'/alias'}}),/PRIOR_ATTEMPT_CHANGED/);
  fs.renameSync(path.join(f.directory,'generation.result.json'),path.join(f.directory,'original.json'));
  fs.symlinkSync(path.join(f.directory,'original.json'),path.join(f.directory,'generation.result.json'));
  assert.throws(()=>verifyPriorAttempt(f),/PRIOR_ATTEMPT_CHANGED/);
});

test('same-request generation follow-up requires exact original native result and refuses changed inputs',t=>{
  const root=path.resolve(__dirname,'..'),original=path.join(root,'.extract-runs/combined-summer-reading-generation-20260914');
  const directory=fs.mkdtempSync(path.join(root,'.extract-runs/generation-prior-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  for(const file of ['request.json','generation.result.json','frozen.json','generation.transport.json','generation.final.txt','generation.parsed.json','model-request.json','model-reference-binding.json'])fs.copyFileSync(path.join(original,file),path.join(directory,file));
  const digest=file=>createHash('sha256').update(fs.readFileSync(path.join(directory,file))).digest('hex');
  const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json'))),prior_attempt={directory:path.relative(root,directory),
    result_filename:'generation.result.json',request_sha256:digest('request.json'),result_sha256:digest('generation.result.json')};
  assert.deepEqual(verifyPriorAttempt({request,prior_attempt}).prior_request,request);
  const changed=structuredClone(request);changed.records[0].value.subject='Changed input';
  assert.throws(()=>verifyPriorAttempt({request:changed,prior_attempt}),/PRIOR_ATTEMPT_CHANGED/);
  for(const file of ['generation.final.txt','generation.transport.json','model-request.json','model-reference-binding.json','generation.parsed.json']) {
    const before=fs.readFileSync(path.join(directory,file));fs.writeFileSync(path.join(directory,file),'{}');
    assert.throws(()=>verifyPriorAttempt({request,prior_attempt}),/PRIOR_ATTEMPT_CHANGED/);
    fs.writeFileSync(path.join(directory,file),before);
  }
  const result=JSON.parse(fs.readFileSync(path.join(directory,'generation.result.json')));result.validated.checks.source_semantics.state='PASS';
  fs.writeFileSync(path.join(directory,'generation.result.json'),JSON.stringify(result));
  assert.throws(()=>verifyPriorAttempt({request,prior_attempt}),/PRIOR_ATTEMPT_CHANGED/);
  prior_attempt.result_sha256=digest('generation.result.json');
  assert.throws(()=>verifyPriorAttempt({request,prior_attempt}),/PRIOR_ATTEMPT_CHANGED/);
});
