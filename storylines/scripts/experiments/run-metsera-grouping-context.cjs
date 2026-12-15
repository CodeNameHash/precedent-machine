'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {DIRECTORY:OWNERSHIP_DIRECTORY}=require('./run-metsera-event-grouping.cjs');
const {buildCombinedGroupingContextRequest,validateCombinedGroupingContext,validateCombinedGrouping,assembleReviewedCombinedGrouping}=require('../../lib/server/combined-event-grouping-generation');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..'),DIRECTORY=path.join(OWNERSHIP_DIRECTORY,'context-v2');
const SETTINGS_V2={...SETTINGS,timeout_ms:600000,max_input_bytes:500000,max_output_bytes:524288};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name)));
const bytes=name=>fs.readFileSync(path.join(DIRECTORY,name));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);
const moduleHashes=()=>[__filename,require.resolve('../../lib/server/combined-event-grouping-generation'),require.resolve('../../lib/server/combined-model-reference-codec'),
  require.resolve('./run-metsera-output-pilot.cjs')].map(file=>({file,sha256:hash(fs.readFileSync(file))}));
function loadOwnership() {
  const frozen=read(OWNERSHIP_DIRECTORY,'frozen.json'),request=read(OWNERSHIP_DIRECTORY,'request.json'),model_request=read(OWNERSHIP_DIRECTORY,'model-request.json'),
    reference_binding=read(OWNERSHIP_DIRECTORY,'reference-binding.json'),validation=read(OWNERSHIP_DIRECTORY,'validation.json'),result=read(OWNERSHIP_DIRECTORY,'result.json');
  const final=fs.readFileSync(path.join(OWNERSHIP_DIRECTORY,'final.txt'),'utf8'),transport=read(OWNERSHIP_DIRECTORY,'transport.json');
  if(hash(fs.readFileSync(path.join(OWNERSHIP_DIRECTORY,'request.json')))!==frozen.request_sha256
    ||hash(fs.readFileSync(path.join(OWNERSHIP_DIRECTORY,'model-request.json')))!==frozen.model_request_sha256
    ||hash(fs.readFileSync(path.join(OWNERSHIP_DIRECTORY,'reference-binding.json')))!==frozen.reference_binding_sha256
    ||hash(final)!==result.final_sha256||transport.exitCode!==0)throw Error('CONTEXT_ORIGINAL_CALL_BINDING_INVALID');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  const decoded=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});
  if(JSON.stringify(validateCombinedGrouping(decoded,request))!==JSON.stringify(validation)||result.validation_id!==validation.validation_id)throw Error('CONTEXT_ORIGINAL_OUTPUT_CHANGED');
  const source_review=read(OWNERSHIP_DIRECTORY,'source-review.json'),prepared=read(OWNERSHIP_DIRECTORY,'reviewed-preparation.json');
  const basisBytes=fs.readFileSync(frozen.basis_file);if(hash(basisBytes)!==frozen.basis_sha256)throw Error('CONTEXT_BASIS_CHANGED');
  const basis=JSON.parse(basisBytes),input={validation,request,source_review,fact_account:basis.fact_account,source_account:basis.source_account};
  if(JSON.stringify(assembleReviewedCombinedGrouping(input))!==JSON.stringify(prepared))throw Error('CONTEXT_OWNERSHIP_CHANGED');
  return {input,prepared,frozen};
}
function freeze() {
  if(fs.existsSync(DIRECTORY))throw Error('CONTEXT_ALREADY_FROZEN');
  const loaded=loadOwnership(),request=buildCombinedGroupingContextRequest(loaded.input),encoded=encodeCombinedModelReferences(request);
  if(request.records.length!==10||JSON.stringify(request.source_units)!==JSON.stringify(loaded.input.request.source_units))throw Error('CONTEXT_SCOPE_CHANGED');
  const evaluation={schema:'metsera-context-frozen-expectations/2',sent_to_model:false,request_id:request.request_id,
    expectations:[
      'Context-only generation must preserve five separately source-checked proposed owners and all ten selected records.',
      'Where the June 2 proposal is shown as context for the June 3 meeting or later letter, the destination is the meeting or letter anchor and the source context record is the proposal.',
      'The later letter may receive the Board decision as context. It must not become owned by the Board meeting.',
      'Source 60 does not itself establish causal or in-meeting status for the VDR grant. Do not turn mere shared paragraph/date/party into a context assertion.',
      'No context edge is human accepted. A separately reviewed edge may be reused without changing its original record owner.'
    ],source_units:request.source_units,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const modelBytes=Buffer.byteLength(JSON.stringify(encoded.model_request));if(modelBytes>SETTINGS_V2.max_input_bytes)throw Error('CONTEXT_INPUT_LIMIT');
  fs.mkdirSync(DIRECTORY,{mode:0o700});save('expected-cases.json',evaluation);save('request.json',request);
  save('model-request.json',encoded.model_request);save('reference-binding.json',encoded.reference_binding);
  save('frozen.json',{schema:'metsera-grouping-context-experiment/2',authorised_calls:1,
    authority:'Parent authorises one narrow context-only call for the same ten records and three passages. No ownership rerun or retries.',
    request_sha256:hash(bytes('request.json')),model_request_sha256:hash(bytes('model-request.json')),reference_binding_sha256:hash(bytes('reference-binding.json')),
    evaluation_sha256:hash(bytes('expected-cases.json')),ownership_event_account_id:loaded.prepared.event_account.event_account_id,
    ownership_source_review_id:loaded.prepared.source_review_id,original_request_id:loaded.input.request.request_id,
    module_hashes:moduleHashes(),settings:SETTINGS_V2,created_at:new Date().toISOString(),human_review:'NOT_REVIEWED',fact_acceptance:false});
  return {state:'FROZEN_CONTEXT_ONLY_NO_CALL',request_id:request.request_id,records:request.records.length,source_indices:request.source_units.map(u=>u.index),model_input_bytes:modelBytes};
}
async function run() {
  const frozen=read(DIRECTORY,'frozen.json'),request=read(DIRECTORY,'request.json'),model_request=read(DIRECTORY,'model-request.json'),reference_binding=read(DIRECTORY,'reference-binding.json');
  if(frozen.authorised_calls!==1||hash(bytes('request.json'))!==frozen.request_sha256||hash(bytes('model-request.json'))!==frozen.model_request_sha256
    ||hash(bytes('reference-binding.json'))!==frozen.reference_binding_sha256||hash(bytes('expected-cases.json'))!==frozen.evaluation_sha256
    ||JSON.stringify(frozen.module_hashes)!==JSON.stringify(moduleHashes())||JSON.stringify(frozen.settings)!==JSON.stringify(SETTINGS_V2))throw Error('CONTEXT_FROZEN_CHANGED');
  const loaded=loadOwnership();
  if(JSON.stringify(buildCombinedGroupingContextRequest(loaded.input))!==JSON.stringify(request))throw Error('CONTEXT_REQUEST_CHANGED');
  decodeCombinedModelReferences({}, {request,model_request,reference_binding});
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-grouping-context-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM',
    'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';
  save('reservation.json',{request_sha256:frozen.request_sha256,model_request_sha256:frozen.model_request_sha256,
    frozen_sha256:hash(bytes('frozen.json')),started_at:new Date().toISOString(),authorised_calls:1,request_retries:0,stream_retries:0,fact_acceptance:false});
  save('invocation.json',{command,binary_real_path:fs.realpathSync(command),args,settings:SETTINGS_V2});
  console.log(JSON.stringify({state:'STARTED_CONTEXT_ONLY',request_id:request.request_id}));const start=Date.now();
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:bytes('model-request.json').toString('utf8'),timeoutMs:SETTINGS_V2.timeout_ms,
      maxStdoutBytes:SETTINGS_V2.max_output_bytes,maxStderrBytes:SETTINGS_V2.max_stderr_bytes});save('transport.json',{...transport,elapsed_ms:Date.now()-start});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
    if(transport.exitCode!==0)throw Error('CONTEXT_CALL_FAILED');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('CONTEXT_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});save('parsed.json',parsed);
    const output=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});save('decoded-output.json',output);
    const validation=validateCombinedGroupingContext(output,request);save('validation.json',validation);
    const result={state:'CONTEXT_FORMAT_VALID_SOURCE_REVIEW_REQUIRED',request_id:request.request_id,validation_id:validation.validation_id,
      context_edges:output.context_edges.length,record_checks:output.record_checks.length,usage:parsed.usage,elapsed_ms:Date.now()-start,provider_calls:1,
      final_sha256:hash(final),request_sha256:frozen.request_sha256,human_review:'NOT_REVIEWED',fact_acceptance:false};save('result.json',result);return result;
  } catch(error) {
    if(error.transportResult)save('failed-transport.json',error.transportResult);
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(DIRECTORY,'final.txt')))save('final.txt',fs.readFileSync(finalFile,'utf8'));
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-start,fact_acceptance:false});throw error;
  }
}
module.exports={loadOwnership,freeze,run,DIRECTORY};
if(require.main===module) {
  if(process.argv.length!==3||!['freeze','run'].includes(process.argv[2]))throw Error('Use freeze or run.');
  Promise.resolve().then(()=>process.argv[2]==='freeze'?freeze():run()).then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
