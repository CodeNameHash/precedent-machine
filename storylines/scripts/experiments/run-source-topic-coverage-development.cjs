'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/source-topic-coverage-development-v2-20261019');
const {prepareSourceTopicCoverageReview,recordSourceTopicCoverageReview,VERSION}=require('../../lib/storylines/source-topic-coverage-review');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f));
const save=(name,value)=>saveExclusive(path.join(directory,name),value);
const settings={model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:900000,max_input_bytes:262144,max_output_bytes:1048576,max_stderr_bytes:131072,request_retries:0,stream_retries:0};
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const f=path.join(dir,e.name);return e.isDirectory()?files(f):[f];});}
function checkPrepared(expected){assert.equal(sha(fs.readFileSync(path.join(directory,'prepared.json'))),expected);
  const p=read(path.join(directory,'prepared.json'));for(const [f,h]of Object.entries(p.files))assert.equal(sha(fs.readFileSync(path.join(root,f))),h,'PREPARED_INPUT_CHANGED:'+f);
  for(let i=0;i<3;i++)assert.deepEqual(read(path.join(directory,`case-${i}-request.json`)),prepareSourceTopicCoverageReview(read(path.join(directory,`case-${i}-input.json`))));return p;}
function freeze(expected){checkPrepared(expected);const binary=read(path.join(root,'.extract-runs/qts-extraction-completion-20261019/prepared.json')).binary;
  const dependencies=[...files(path.join(root,'lib')),...files(path.join(root,'scripts'))];
  save('execution-frozen.json',{schema:'source-topic-coverage-execution/1',prepared_sha256:expected,settings,binary,binary_sha256:sha(fs.readFileSync(binary)),maximum_calls:3,retries:0,
    dependencies:Object.fromEntries(dependencies.map(f=>[path.relative(root,f),sha(fs.readFileSync(f))])),
    external_dependencies:Object.fromEntries(Object.keys(require.cache).filter(f=>!f.startsWith(root+path.sep)).map(f=>[f,sha(fs.readFileSync(f))])),acceptance:false,publication:false});
  return {directory,frozen_sha256:sha(fs.readFileSync(path.join(directory,'execution-frozen.json'))),driver:__filename};}
function verify(expected){assert.equal(sha(fs.readFileSync(path.join(directory,'execution-frozen.json'))),expected);const f=read(path.join(directory,'execution-frozen.json'));
  checkPrepared(f.prepared_sha256);assert.deepEqual(f.settings,settings);assert.equal(f.maximum_calls,3);assert.equal(f.retries,0);
  assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);for(const [file,h]of Object.entries(f.dependencies))assert.equal(sha(fs.readFileSync(path.join(root,file))),h,'RUNTIME_CHANGED:'+file);
  for(const [file,h]of Object.entries(f.external_dependencies))assert.equal(sha(fs.readFileSync(file)),h,'EXTERNAL_RUNTIME_CHANGED:'+file);return f;}
async function execute(expected,index){assert(Number.isSafeInteger(index)&&index>=0&&index<3,'CASE_OUT_OF_RANGE');const f=verify(expected);
  const request=read(path.join(directory,`case-${index}-request.json`)),input=read(path.join(directory,`case-${index}-input.json`));
  const prompt=JSON.stringify(request);assert(Buffer.byteLength(prompt)<=settings.max_input_bytes);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'topic-coverage-'));fs.chmodSync(work,0o700);const finalFile=path.join(work,'final.json'),args=buildArgs(work,finalFile);
  assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));
  const invocation={command:f.binary,args,settings},started=Date.now();
  save(`case-${index}-reservation.json`,{frozen_sha256:expected,request_digest:request.request_digest,invocation,maximum_calls:1});
  const journal=createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:settings.max_output_bytes});
  const attempt=journal.prepareAttempt({request_digest:sha(prompt),provider_invocation:invocation});assert.equal(attempt.action,'EXECUTE');
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';let received=false;
  try{const transport=await createCodexCliTransport()({command:f.binary,args,cwd:work,env,stdin:prompt,timeoutMs:settings.timeout_ms,maxStdoutBytes:settings.max_output_bytes,maxStderrBytes:settings.max_stderr_bytes});
    save(`case-${index}-transport.json`,transport);const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save(`case-${index}-native-final.txt`,final);
    journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:final,exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
    assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(l=>JSON.parse(l).type==='error'));
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    const response={provider:'codex-cli',model:settings.model,parameters:invocation,output:parsed.output,usage:parsed.usage};save(`case-${index}-response.json`,response);
    const checked=recordSourceTopicCoverageReview({input,request,response,reviewed_at:new Date().toISOString()});verify(expected);save(`case-${index}-checked.json`,checked);
    journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:VERSION,state:'ACCEPTED',result_code:'STRUCTURE_VALID_NOT_FACT_ACCEPTANCE'});
    const result={state:'RECORDED_OBSERVATIONS_REQUIRE_SOURCE_REVIEW',calls:1,elapsed_ms:Date.now()-started,usage:response.usage,acceptance:false,publication:false};save(`case-${index}-result.json`,result);return result;
  }catch(e){if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:VERSION,state:'REFUSED',result_code:'OUTPUT_REFUSED'});
    else journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'TOPIC_REVIEW_TRANSPORT_FAILED',stdout:e.transportResult?.stdout||null,final_response:fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null});
    save(`case-${index}-failure.json`,{error:e.message,calls:1,elapsed_ms:Date.now()-started,acceptance:false});throw e;}
}
module.exports={freeze,verify,execute};
if(require.main===module)Promise.resolve().then(()=>{const [action,hash,index]=process.argv.slice(2);if(action==='--freeze')return freeze(hash);if(action==='--verify')return verify(hash);if(action==='--execute')return execute(hash,Number(index));throw new Error('UNKNOWN_ACTION');}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
