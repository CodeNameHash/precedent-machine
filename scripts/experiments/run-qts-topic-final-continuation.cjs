'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const continuation=require('./run-qts-topic-reference-continuation.cjs');
const original=require('./run-qts-background-topic-review.cjs');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p));
const assertSourceReviewReceipt=original.assertSourceReviewReceipt;
function checkedArgs(m,work,finalFile){const args=m.pilot.buildArgs(work,finalFile);assert.equal(args[args.indexOf('--model')+1],'gpt-6-astra');assert(args.includes('model_reasoning_effort="medium"'));assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));return args;}
function refusedReview(destination){
 const request=read(path.join(destination,'packet-7-request.json')),response=read(path.join(destination,'packet-7-response.json')),receipt=read(path.join(destination,'packet-7-refused-source-review.json'));
 assert.equal(read(path.join(destination,'packet-7-failure.json')).error,'TOPIC_REVIEW_QUOTE_INVALID');
 assert.equal(receipt.state,'SOURCE_REVIEWED_STRUCTURALLY_REFUSED_NOT_ACCEPTED');assert.equal(receipt.request_digest,request.request_digest);
 assert.equal(receipt.response_digest,contentId('model-response',response));assert.equal(receipt.checked_review_id,null);
 for(const k of ['application','acceptance','publication'])assert.equal(receipt[k],false);
 assert.equal(receipt.source_units_reviewed,7);assert.equal(receipt.raw_topics_reviewed,response.output.units.flatMap(u=>u.topics).length);
 assert.equal(receipt.structural_failures.length,4);return receipt;
}
function freeze(destination,previous){
 const {m}=continuation.verify(destination,previous);refusedReview(destination);
 const names=['packet-7-input.json','packet-7-request.json','packet-7-response.json','packet-7-failure.json','packet-7-reservation.json','packet-7-refused-source-review.json'];
 const dependencies=Object.fromEntries(Object.keys(require.cache).map(p=>[p,sha(fs.readFileSync(p))]));
 m.pilot.saveExclusive(path.join(destination,'final-continuation-frozen.json'),{version:'qts-topic-final-continuation/1',previous_sha256:previous,maximum_total_calls:9,only_packet:8,retries:0,dependencies,files:Object.fromEntries(names.map(n=>[n,sha(fs.readFileSync(path.join(destination,n)))]))});
 return {frozen_sha256:sha(fs.readFileSync(path.join(destination,'final-continuation-frozen.json'))),calls:0};
}
function verify(destination,expected){
 assert.equal(sha(fs.readFileSync(path.join(destination,'final-continuation-frozen.json'))),expected);
 const f=read(path.join(destination,'final-continuation-frozen.json'));assert.equal(f.only_packet,8);assert.equal(f.maximum_total_calls,9);assert.equal(f.retries,0);
 for(const [p,h]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(p)),h);
 for(const [p,h]of Object.entries(f.files))assert.equal(sha(fs.readFileSync(path.join(destination,p))),h);
 const result=continuation.verify(destination,f.previous_sha256);refusedReview(destination);return result;
}
async function execute(destination,expected,index){
  assert(Number.isSafeInteger(index)&&index===8,'PACKET_OUT_OF_RANGE');const {f,m}=verify(destination,expected);const settings=f.settings;
  const save=(name,value)=>m.pilot.saveExclusive(path.join(destination,name),value);
  for(let prior=0;prior<7;prior++){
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

module.exports={freeze,verify,execute};
if(require.main===module)Promise.resolve().then(()=>{const [action,destination,hash]=process.argv.slice(2);assert(path.isAbsolute(destination));
 if(action==='--freeze')return freeze(destination,hash);if(action==='--verify'){verify(destination,hash);return {verified:true,calls:0};}
 if(action==='--execute')return execute(destination,hash,8);throw Error('UNKNOWN_ACTION');
}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
