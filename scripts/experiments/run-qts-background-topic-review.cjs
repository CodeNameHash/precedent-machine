'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
const settings={model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:900000,max_input_bytes:262144,max_output_bytes:1048576,max_stderr_bytes:131072,request_retries:0,stream_retries:0};
function assertNativeBinary(binary){
  assert.equal(fs.realpathSync(binary),binary,'TOPIC_NATIVE_BINARY_REQUIRED');
  const magic=fs.readFileSync(binary).subarray(0,4).toString('hex');
  assert(['cffaedfe','feedfacf','cefaedfe','feedface','cafebabe','bebafeca','7f454c46'].includes(magic),'TOPIC_NATIVE_BINARY_REQUIRED');
}
function assertSourceReviewReceipt(receipt,request,checked){
  assert(receipt&&receipt.state==='SOURCE_REVIEWED_NOT_ACCEPTED','PRIOR_SOURCE_REVIEW_REQUIRED');
  assert.equal(checked.request_digest,request.request_digest);
  assert.equal(receipt.request_digest,request.request_digest);assert.equal(receipt.review_id,checked.review_id);
  assert.equal(receipt.application,false);assert.equal(receipt.acceptance,false);assert.equal(receipt.publication,false);
}
function checkedArgs(m,work,finalFile){
  const args=m.pilot.buildArgs(work,finalFile);
  assert.equal(args[args.indexOf('--model')+1],settings.model,'TOPIC_MODEL_MISMATCH');
  assert(args.includes(`model_reasoning_effort="${settings.reasoning_effort}"`),'TOPIC_REASONING_MISMATCH');
  assert(args.some(arg=>arg.includes('request_max_retries=0,stream_max_retries=0')));
  return args;
}
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const file=path.join(dir,e.name);return e.isDirectory()?files(file):[file];});}
function modules(runtime){return {topic:require(path.join(runtime,'lib/storylines/source-topic-coverage-review')),
  planner:require(path.join(runtime,'lib/storylines/source-topic-coverage-plan')),
  provider:require(path.join(runtime,'lib/storylines/codex-cli-model-provider')),
  journal:require(path.join(runtime,'lib/storylines/codex-cli-response-journal')),
  pilot:require(path.join(runtime,'scripts/experiments/run-metsera-output-pilot.cjs'))};}
function prepare(source,destination){
  assert(path.isAbsolute(source)&&path.isAbsolute(destination));assert(!fs.existsSync(destination),'TOPIC_DESTINATION_EXISTS');
  const prior=read(path.join(source,'prepared.json')),snapshot=read(path.join(source,'snapshot.json'));
  assertNativeBinary(prior.binary);
  require('./run-pilot-candidate-review.cjs').verify(source,sha(fs.readFileSync(path.join(source,'prepared.json'))));
  const savedAudit=read(path.join(source,'analysis/candidate-source-audit.json')),runs=Object.values(savedAudit.runs);
  assert.equal(runs.length,1);const auditRun=runs[0];assert.equal(auditRun.status,'ready','TOPIC_SOURCE_AUDIT_NOT_READY');
  assert.equal(auditRun.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
  assert.deepEqual([...auditRun.completed_batch_ids].sort(),[...auditRun.batch_ids].sort());
  assert(savedAudit.audits[auditRun.candidate_source_audit_id]);
  const planner=require('../../lib/storylines/source-topic-coverage-plan');
  const plan=planner.planSourceTopicCoverageReview({source_units:snapshot.source_units,candidates:snapshot.candidates,scope_id:'qts-full-background-topic-review'});
  assert.equal(plan.source_unit_ids.length,74);assert.equal(plan.candidate_ids.length,265);assert.equal(plan.maximum_calls,9);
  assert.equal(plan.packets[4].transport_input_bytes,196593);
  fs.mkdirSync(destination,{mode:0o700});const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime,{mode:0o700});
  for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
  const m=modules(runtime),save=(name,value)=>m.pilot.saveExclusive(path.join(destination,name),value);
  checkedArgs(m,'/tmp/topic-argument-check','/tmp/topic-argument-check/final.json');
  assert.deepEqual(m.planner.planSourceTopicCoverageReview({source_units:snapshot.source_units,candidates:snapshot.candidates,scope_id:plan.scope_id}),plan);
  save('snapshot.json',snapshot);save('completed-source-audit.json',savedAudit);
  plan.packets.forEach((packet,index)=>{save(`packet-${index}-input.json`,packet.input);save(`packet-${index}-request.json`,packet.request);});
  const originalFiles=[path.join(source,'snapshot.json'),path.join(source,'prepared.json'),path.join(source,'analysis/candidate-source-audit.json'),
    path.join(prior.source,'local-source-bundle.json'),path.join(prior.source,'analysis/phase1a-analysis.json'),
    ...files(path.join(root,'.extract-runs/source-topic-coverage-development-v2-20261019')).filter(file=>!file.includes('/runtime/'))];
  const dependencies=Object.fromEntries(files(runtime).map(file=>[path.relative(runtime,file),sha(fs.readFileSync(file))]));
  const external=Object.fromEntries(Object.keys(require.cache).filter(file=>!file.startsWith(runtime+path.sep)&&!file.startsWith(path.join(root,'lib')+path.sep)&&!file.startsWith(path.join(root,'scripts')+path.sep)).map(file=>[file,sha(fs.readFileSync(file))]));
  const local=Object.fromEntries(fs.readdirSync(destination).filter(name=>name!=='runtime').map(name=>[name,sha(fs.readFileSync(path.join(destination,name)))]));
  save('frozen.json',{schema:'qts-background-topic-review/1',source,settings,binary:prior.binary,binary_sha256:sha(fs.readFileSync(prior.binary)),
    dependencies,external_dependencies:external,original_files:Object.fromEntries(originalFiles.map(file=>[file,sha(fs.readFileSync(file))])),files:local,
    scope:plan.scope_id,source_unit_ids:plan.source_unit_ids,candidate_ids:plan.candidate_ids,
    candidate_source_audit_id:auditRun.candidate_source_audit_id,
    packets:plan.packets.map((packet,index)=>({index,request_digest:packet.request.request_digest,transport_input_bytes:packet.transport_input_bytes,
      source_unit_ids:packet.input.source_units.map(unit=>unit.source_unit_id),candidate_ids:packet.input.candidates.map(c=>c.candidate_id)})),
    maximum_calls:9,maximum_calls_per_execution:1,retries:0,applies_audit_proposals:false,acceptance:false,publication:false});
  return {destination,frozen_sha256:sha(fs.readFileSync(path.join(destination,'frozen.json'))),calls:0,packet_bytes:plan.packets.map(p=>p.transport_input_bytes)};
}
function verify(destination,expected){
  const file=path.join(destination,'frozen.json');assert.equal(sha(fs.readFileSync(file)),expected);const f=read(file),runtime=path.join(destination,'runtime');
  assert.deepEqual(f.settings,settings);assert.equal(f.maximum_calls,9);assert.equal(f.retries,0);
  assert.equal(sha(fs.readFileSync(__filename)),f.dependencies['scripts/experiments/run-qts-background-topic-review.cjs']);
  for(const [name,hash]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(path.join(runtime,name))),hash,'RUNTIME_CHANGED:'+name);
  for(const table of [f.external_dependencies,f.original_files])for(const [name,hash]of Object.entries(table))assert.equal(sha(fs.readFileSync(name)),hash,'PINNED_INPUT_CHANGED:'+name);
  for(const [name,hash]of Object.entries(f.files))assert.equal(sha(fs.readFileSync(path.join(destination,name))),hash,'PACKET_CHANGED:'+name);
  assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);
  assertNativeBinary(f.binary);
  const m=modules(runtime);
  for(const row of f.packets){const request=read(path.join(destination,`packet-${row.index}-request.json`));
    assert.deepEqual(request,m.topic.prepareSourceTopicCoverageReview(read(path.join(destination,`packet-${row.index}-input.json`))));
    assert.equal(Buffer.byteLength(JSON.stringify(request)),row.transport_input_bytes);assert(row.transport_input_bytes<=settings.max_input_bytes);}
  return {f,m};
}
async function execute(destination,expected,index){
  assert(Number.isSafeInteger(index)&&index>=0&&index<9,'PACKET_OUT_OF_RANGE');const {f,m}=verify(destination,expected);
  const save=(name,value)=>m.pilot.saveExclusive(path.join(destination,name),value);
  for(let prior=0;prior<index;prior++){
    const priorRequest=read(path.join(destination,`packet-${prior}-request.json`));
    const priorChecked=read(path.join(destination,`packet-${prior}-checked.json`));
    assert.deepEqual(priorChecked,m.topic.recordSourceTopicCoverageReview({input:read(path.join(destination,`packet-${prior}-input.json`)),
      request:priorRequest,response:read(path.join(destination,`packet-${prior}-response.json`)),reviewed_at:priorChecked.reviewed_at}));
    assertSourceReviewReceipt(read(path.join(destination,`packet-${prior}-source-review.json`)),priorRequest,priorChecked);
  }
  const request=read(path.join(destination,`packet-${index}-request.json`)),input=read(path.join(destination,`packet-${index}-input.json`));
  const stdin=JSON.stringify(request);assert.equal(Buffer.byteLength(stdin),f.packets[index].transport_input_bytes);
  assert(Buffer.byteLength(stdin)<=settings.max_input_bytes);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'qts-topic-review-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final.json'),args=checkedArgs(m,work,finalFile);
  const invocation={command:f.binary,args,settings},started=Date.now();
  save(`packet-${index}-reservation.json`,{frozen_sha256:expected,request_digest:request.request_digest,invocation,maximum_calls:1});
  const journal=m.journal.createFileCodexCliResponseJournal({directory:path.join(destination,'journal'),maxResponseBytes:settings.max_output_bytes});
  const attempt=journal.prepareAttempt({request_digest:sha(stdin),provider_invocation:invocation});assert.equal(attempt.action,'EXECUTE');
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';let received=false;
  try{
    const transport=await m.provider.createCodexCliTransport()({command:f.binary,args,cwd:work,env,stdin,timeoutMs:settings.timeout_ms,maxStdoutBytes:settings.max_output_bytes,maxStderrBytes:settings.max_stderr_bytes});
    save(`packet-${index}-transport.json`,transport);const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save(`packet-${index}-native-final.txt`,final);
    journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:final,exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
    assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
    const parsed=m.provider.parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    const response={provider:'codex-cli',model:settings.model,parameters:invocation,output:parsed.output,usage:parsed.usage};save(`packet-${index}-response.json`,response);
    const checked=m.topic.recordSourceTopicCoverageReview({input,request,response,reviewed_at:new Date().toISOString()});verify(destination,expected);save(`packet-${index}-checked.json`,checked);
    journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:m.topic.VERSION,state:'ACCEPTED',result_code:'STRUCTURE_VALID_NOT_FACT_ACCEPTANCE'});
    const result={state:'RECORDED_OBSERVATIONS_REQUIRE_SOURCE_REVIEW',calls:1,elapsed_ms:Date.now()-started,usage:response.usage,acceptance:false,publication:false};save(`packet-${index}-result.json`,result);return result;
  }catch(error){
    if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:m.topic.VERSION,state:'REFUSED',result_code:'OUTPUT_REFUSED'});
    else journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'TOPIC_REVIEW_TRANSPORT_FAILED',stdout:error.transportResult?.stdout||null,final_response:fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null});
    save(`packet-${index}-failure.json`,{error:error.message,calls:1,elapsed_ms:Date.now()-started,acceptance:false});throw error;
  }
}
module.exports={prepare,verify,execute,assertSourceReviewReceipt};
if(require.main===module)Promise.resolve().then(()=>{const [action,destination,hash,index]=process.argv.slice(2);assert(path.isAbsolute(destination));
  if(action==='--prepare')return prepare(destination,hash);if(action==='--verify'){verify(destination,hash);return {verified:true,calls:0};}
  if(action==='--execute')return execute(destination,hash,Number(index));throw Error('UNKNOWN_ACTION');
}).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
