'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const original=require('./run-qts-background-topic-review.cjs');
const {deriveSourceTopicReferenceRepair:derive}=require('../../lib/storylines/source-topic-reference-repair');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p));
const assertSourceReviewReceipt=original.assertSourceReviewReceipt;
function checkedArgs(m,work,finalFile){
 const args=m.pilot.buildArgs(work,finalFile);
 assert.equal(args[args.indexOf('--model')+1],'gpt-6-astra');assert(args.includes('model_reasoning_effort="medium"'));
 assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));return args;
}
function rederive(destination,receipt){
 return derive({input:read(path.join(destination,'packet-0-input.json')),request:read(path.join(destination,'packet-0-request.json')),
 response:read(path.join(destination,'packet-0-response.json')),selection:receipt.selection,reviewed_at:receipt.reviewed_at});
}
function prepare(destination,originalHash){
 const {m}=original.verify(destination,originalHash),input=read(path.join(destination,'packet-0-input.json'));
 assert.equal(read(path.join(destination,'packet-0-failure.json')).error,'TOPIC_REVIEW_FOREIGN_REFERENCE');
 const result=derive({input,request:read(path.join(destination,'packet-0-request.json')),response:read(path.join(destination,'packet-0-response.json')),
 selection:{unit_index:0,topic_index:2,reference_index:5,candidate_id:input.candidates[0].candidate_id},reviewed_at:new Date().toISOString()});
 for(const [name,value]of Object.entries({'packet-0-derived-response.json':result.response,'packet-0-derived-checked.json':result.checked,'packet-0-reference-repair.json':result.receipt}))m.pilot.saveExclusive(path.join(destination,name),value);
 return {provider_calls:0,review_id:result.checked.review_id,repair_id:result.receipt.repair_id};
}
function freeze(destination,originalHash){
 const {m}=original.verify(destination,originalHash),receipt=read(path.join(destination,'packet-0-reference-repair.json')),result=rederive(destination,receipt);
 assert.deepEqual(result.receipt,receipt);assert.deepEqual(result.response,read(path.join(destination,'packet-0-derived-response.json')));
 assert.deepEqual(result.checked,read(path.join(destination,'packet-0-derived-checked.json')));
 assertSourceReviewReceipt(read(path.join(destination,'packet-0-source-review.json')),read(path.join(destination,'packet-0-request.json')),result.checked);
 const names=['packet-0-input.json','packet-0-request.json','packet-0-response.json','packet-0-failure.json','packet-0-reservation.json','packet-0-derived-response.json','packet-0-derived-checked.json','packet-0-reference-repair.json','packet-0-source-review.json'];
 const dependencies=Object.fromEntries(Object.keys(require.cache).map(p=>[p,sha(fs.readFileSync(p))]));
 const manifest={version:'qts-topic-continuation/1',original_frozen_sha256:originalHash,maximum_total_calls:9,retries:0,repair_packet:0,dependencies,
 files:Object.fromEntries(names.map(n=>[n,sha(fs.readFileSync(path.join(destination,n)))]))};
 m.pilot.saveExclusive(path.join(destination,'continuation-frozen.json'),manifest);
 return {continuation_sha256:sha(fs.readFileSync(path.join(destination,'continuation-frozen.json'))),provider_calls:0};
}
function verify(destination,expected){
 const file=path.join(destination,'continuation-frozen.json');assert.equal(sha(fs.readFileSync(file)),expected);
 const c=read(file);assert.equal(c.maximum_total_calls,9);assert.equal(c.retries,0);assert.equal(c.repair_packet,0);
 for(const [p,h]of Object.entries(c.dependencies))assert.equal(sha(fs.readFileSync(p)),h,'CONTINUATION_DEPENDENCY_CHANGED');
 for(const [p,h]of Object.entries(c.files))assert.equal(sha(fs.readFileSync(path.join(destination,p))),h,'CONTINUATION_INPUT_CHANGED');
 const result=original.verify(destination,c.original_frozen_sha256),receipt=read(path.join(destination,'packet-0-reference-repair.json')),derived=rederive(destination,receipt);
 assert.deepEqual(derived.receipt,receipt);assert.deepEqual(derived.response,read(path.join(destination,'packet-0-derived-response.json')));
 assert.deepEqual(derived.checked,read(path.join(destination,'packet-0-derived-checked.json')));
 assertSourceReviewReceipt(read(path.join(destination,'packet-0-source-review.json')),read(path.join(destination,'packet-0-request.json')),derived.checked);
 return result;
}
async function execute(destination,expected,index){
  assert(Number.isSafeInteger(index)&&index>=1&&index<9,'PACKET_OUT_OF_RANGE');const {f,m}=verify(destination,expected);const settings=f.settings;
  const save=(name,value)=>m.pilot.saveExclusive(path.join(destination,name),value);
  for(let prior=0;prior<index;prior++){
    const priorRequest=read(path.join(destination,`packet-${prior}-request.json`));
    const priorChecked=read(path.join(destination,prior===0?'packet-0-derived-checked.json':`packet-${prior}-checked.json`));
    assert.deepEqual(priorChecked,m.topic.recordSourceTopicCoverageReview({input:read(path.join(destination,`packet-${prior}-input.json`)),
      request:priorRequest,response:read(path.join(destination,prior===0?'packet-0-derived-response.json':`packet-${prior}-response.json`)),reviewed_at:priorChecked.reviewed_at}));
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
module.exports={prepare,freeze,verify,execute};
if(require.main===module)Promise.resolve().then(()=>{
 const [action,destination,hash,index]=process.argv.slice(2);assert(path.isAbsolute(destination));
 if(action==='--prepare')return prepare(destination,hash);if(action==='--freeze')return freeze(destination,hash);
 if(action==='--verify'){verify(destination,hash);return {verified:true,provider_calls:0};}
 if(action==='--execute')return execute(destination,hash,Number(index));throw Error('UNKNOWN_ACTION');
}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
