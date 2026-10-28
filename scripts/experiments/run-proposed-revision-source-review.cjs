'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
const {localPath}=require('./run-separated-deal-reading.cjs');
const {saveExclusive,buildArgs}=require('./run-metsera-output-pilot.cjs');
const settings={model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:900000,max_input_bytes:262144,max_output_bytes:1048576,max_stderr_bytes:131072,request_retries:0,stream_retries:0};
const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{assert(!entry.isSymbolicLink());const file=path.join(dir,entry.name);return entry.isDirectory()?files(file):[file];});
function prepare(configFile,destination){
  configFile=localPath(configFile);const config=read(configFile),snapshotFile=localPath(config.snapshot_file),snapshot=read(snapshotFile);
  const originalFiles=Object.fromEntries([configFile,snapshotFile].map(file=>[file,sha(fs.readFileSync(file))]));
  const input={snapshot,selections:config.selections};
  const request=require('../../lib/storylines/proposed-revision-source-review').prepareProposedRevisionSourceReview(input);
  destination=localPath(destination,{newDirectory:true});assert(!fs.existsSync(destination));fs.mkdirSync(destination,{mode:0o700});
  const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime,{mode:0o700});
  for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});
  fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
  assert.deepEqual(request,require(path.join(runtime,'lib/storylines/proposed-revision-source-review')).prepareProposedRevisionSourceReview(input));
  const binary=fs.realpathSync(config.binary);assert(['cffaedfe','feedfacf','cefaedfe','feedface','cafebabe','bebafeca','7f454c46'].includes(fs.readFileSync(binary).subarray(0,4).toString('hex')));
  saveExclusive(path.join(destination,'input.json'),input);saveExclusive(path.join(destination,'request.json'),request);
  const frozen={schema:'proposed-revision-source-review-execution/1',settings,binary,binary_sha256:sha(fs.readFileSync(binary)),maximum_calls:1,retries:0,
    original_files:originalFiles,runtime_files:Object.fromEntries(files(runtime).map(file=>[path.relative(runtime,file),sha(fs.readFileSync(file))])),
    input_files:Object.fromEntries(['input.json','request.json'].map(name=>[name,sha(fs.readFileSync(path.join(destination,name)))])),request_digest:request.request_digest};
  for(const [file,digest]of Object.entries(originalFiles))assert.equal(sha(fs.readFileSync(file)),digest);
  saveExclusive(path.join(destination,'frozen.json'),frozen);return{frozen_sha256:sha(fs.readFileSync(path.join(destination,'frozen.json'))),provider_calls:0};
}
function verify(directory,expected){
  directory=localPath(directory);assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),expected);
  const frozen=read(path.join(directory,'frozen.json')),runtime=path.join(directory,'runtime');assert.deepEqual(frozen.settings,settings);
  assert.equal(frozen.maximum_calls,1);assert.equal(frozen.retries,0);
  assert.equal(sha(fs.readFileSync(__filename)),frozen.runtime_files[path.relative(root,__filename)]);
  for(const [file,digest]of Object.entries(frozen.runtime_files))assert.equal(sha(fs.readFileSync(path.join(runtime,file))),digest);
  for(const [file,digest]of Object.entries(frozen.original_files))assert.equal(sha(fs.readFileSync(file)),digest);
  for(const [file,digest]of Object.entries(frozen.input_files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),digest);
  assert.equal(sha(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
  const input=read(path.join(directory,'input.json')),request=read(path.join(directory,'request.json'));
  const helper=require(path.join(runtime,'lib/storylines/proposed-revision-source-review'));
  assert.deepEqual(request,helper.prepareProposedRevisionSourceReview(input));assert.equal(request.request_digest,frozen.request_digest);
  return{directory,runtime,frozen,input,request,helper};
}
async function execute(directory,expected){
  const checked=verify(directory,expected),{runtime,frozen,input,request,helper}=checked;directory=checked.directory;
  const save=(name,value)=>saveExclusive(path.join(directory,name),value);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'revision-source-review-'));fs.chmodSync(work,0o700);const final=path.join(work,'final.json');
  const args=buildArgs(work,final);assert.equal(args[args.indexOf('--model')+1],settings.model);
  assert(args.includes(`model_reasoning_effort="${settings.reasoning_effort}"`));assert(args.some(arg=>arg.includes('request_max_retries=0,stream_max_retries=0')));
  const invocation={command:frozen.binary,args,settings},stdin=JSON.stringify(request);assert(Buffer.byteLength(stdin)<=settings.max_input_bytes);
  save('reservation.json',{frozen_sha256:expected,request_digest:request.request_digest,invocation,maximum_calls:1});
  const provider=require(path.join(runtime,'lib/storylines/codex-cli-model-provider'));
  const journal=require(path.join(runtime,'lib/storylines/codex-cli-response-journal')).createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:settings.max_output_bytes});
  const attempt=journal.prepareAttempt({request_digest:sha(stdin),provider_invocation:invocation});assert.equal(attempt.action,'EXECUTE');
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));env.NO_COLOR='1';
  let received=false;const started=Date.now();
  try{
    const transport=await provider.createCodexCliTransport()({command:frozen.binary,args,cwd:work,env,stdin,timeoutMs:settings.timeout_ms,maxStdoutBytes:settings.max_output_bytes,maxStderrBytes:settings.max_stderr_bytes});save('transport.json',transport);
    const finalText=fs.existsSync(final)?fs.readFileSync(final,'utf8'):null;if(finalText!==null)save('native-final.txt',finalText);
    journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:finalText,exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;assert.equal(transport.exitCode,0);
    const response=provider.parseCodexJsonLines(transport.stdout,{nativeFinalState:finalText===null?'MISSING':'PRESENT',nativeFinalResponse:finalText,nativeFinalRequired:true});save('response.json',response);
    const review=helper.validateProposedRevisionSourceReview({snapshot:input.snapshot,request,output:response.output});verify(directory,expected);save('review.json',review);
    journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:request.version,state:'ACCEPTED',result_code:'SOURCE_REVIEW_REQUIRED'});
    const result={state:'SOURCE_REVIEW_REQUIRED',review_id:review.review_id,calls:1,elapsed_ms:Date.now()-started,usage:response.usage,selection_applied:false,fact_acceptance:false};save('result.json',result);return result;
  }catch(error){
    if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:request.version,state:'REFUSED',result_code:'OUTPUT_REFUSED'});
    else journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'REVISION_REVIEW_TRANSPORT_FAILED',stdout:error.transportResult?.stdout||null,final_response:fs.existsSync(final)?fs.readFileSync(final,'utf8'):null});
    save('failure.json',{error:error.message,calls:1,selection_applied:false,fact_acceptance:false});throw error;
  }
}
module.exports={prepare,verify,execute};
if(require.main===module){const [action,a,b]=process.argv.slice(2);Promise.resolve().then(()=>{if(action==='--prepare')return prepare(a,b);if(action==='--verify'){verify(a,b);return{verified:true,calls:0};}if(action==='--execute')return execute(a,b);throw Error('UNKNOWN_ACTION');}).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});}
